// Server-only: idempotent payment fulfilment shared by the Stripe webhook and the
// redirect-back verify routes.
//
// Both paths can run for the same payment (the webhook usually wins, the verify route
// runs when the buyer lands back on the site), so EVERY write here is keyed on the
// Stripe payment id (Checkout Session id or PaymentIntent id):
//   - one-off records use deterministic doc ids + create() (fails if it already exists)
//   - state updates (boost, subscriptions) run in transactions that no-op on replay
//   - the confirmation email is sent only by whoever first creates payments/{id}
// So a payment can be fulfilled any number of times without double-crediting.

import admin from "firebase-admin";
import type Stripe from "stripe";
import { getAdminApp } from "./firebaseAdmin";
import { ACTIVE_SUB_STATES } from "./stripeServer";
import {
  getUserEmail, sendEmail,
  badgeConfirmationEmail, subscriptionConfirmationEmail,
  tipConfirmationEmail, ppvConfirmationEmail,
  giftConfirmationEmail, boostConfirmationEmail,
  premiumConfirmationEmail, trainingSessionConfirmationEmail, adConfirmationEmail,
} from "./emailTemplates";

export type Meta = Record<string, string>;
export type PaymentKind =
  | "badge" | "badge_gift" | "subscription" | "tip" | "ppv" | "gift"
  | "boost" | "ad" | "training" | "premium";

const KINDS = new Set<PaymentKind>([
  "badge", "badge_gift", "subscription", "tip", "ppv", "gift", "boost", "ad", "training", "premium",
]);

export interface PaymentCtx {
  /** Checkout Session id or PaymentIntent id — the idempotency key for everything. */
  id: string;
  /** Amount actually charged, in cents. */
  amount: number;
  /** When the payment object was created (ms) — used for deterministic expiry dates. */
  createdMs: number;
  source: "session" | "pi" | "verify";
}

// Creator revenue shares (platform fee %) — keep in sync with the checkout routes.
export const FEE_PCT = { tip: 20, ppv: 20, subscription: 30, gift: 30, training: 20 } as const;
export const SUB_DAYS = 30;
export const PPV_COLLECTIONS = new Set(["posts", "reels", "ghostWorkouts"]);

const ALREADY_EXISTS = 6; // gRPC status code Firestore uses for create() collisions

function db() {
  const app = getAdminApp();
  if (!app) throw new Error("Firebase Admin not configured");
  return app.firestore();
}

/** create() that returns false instead of throwing when the doc already exists. */
async function createOnce(ref: admin.firestore.DocumentReference, data: admin.firestore.DocumentData): Promise<boolean> {
  try {
    await ref.create(data);
    return true;
  } catch (e: unknown) {
    const code = (e as { code?: number | string })?.code;
    if (code === ALREADY_EXISTS || code === "already-exists" || code === "ALREADY_EXISTS") return false;
    throw e;
  }
}

/** Creator earnings ledger entry. Doc id = payment id → never double-counted. amountUsd is CENTS. */
async function writeEarning(creatorUid: string, ctx: PaymentCtx, fields: Record<string, unknown>) {
  if (!creatorUid) return;
  await createOnce(db().doc(`users/${creatorUid}/earnings/${ctx.id}`), {
    ...fields,
    sessionId: ctx.id,
    source: ctx.source,
    // Field MUST be `timestamp` — the earnings list orders by it.
    timestamp: admin.firestore.FieldValue.serverTimestamp(),
  });
}

function share(amount: number, feePct: number) {
  return amount - Math.round((amount * feePct) / 100);
}

async function displayName(uid: string | undefined, fallback: string) {
  if (!uid) return fallback;
  const snap = await db().doc(`users/${uid}`).get().catch(() => null);
  return (snap?.data()?.displayName ?? snap?.data()?.username ?? fallback) as string;
}

export function classifyPayment(meta: Meta): PaymentKind | null {
  // The Stripe account is shared with another app — never act on its objects.
  if (meta.app && meta.app !== "felcin") return null;
  if (meta.kind && KINDS.has(meta.kind as PaymentKind)) return meta.kind as PaymentKind;
  // Legacy shapes — sessions created before checkouts stamped `kind`.
  if (meta.badgeId && meta.uid) return "badge";
  if (meta.tier && meta.fromUid && meta.toUid) return "badge_gift";
  if (meta.buyerUid && meta.creatorUid) return "subscription";
  if (meta.fromUid && meta.creatorUid) return "tip";
  if (meta.postId && meta.fromUid) return "ppv";
  if (meta.giftType && (meta.hostId || meta.recipientUid)) return "gift";
  if (meta.postId && meta.uid && meta.reach) return "boost";
  if (meta.uid && meta.impressions && meta.mediaUrl) return "ad";
  if (meta.trainerId && meta.traineeId) return "training";
  if (meta.plan && meta.uid) return "premium";
  return null;
}

/** The uid that paid, per metadata shape. Verify routes require it to equal the caller. */
export function payerUid(meta: Meta): string {
  return meta.uid || meta.fromUid || meta.buyerUid || meta.traineeId || meta.senderUid || "";
}

// ───────────────────────── per-product fulfilment ─────────────────────────

async function fulfilBadge(meta: Meta) {
  const label = meta.badgeLabel ?? meta.badgeId;
  const d = db();
  await Promise.all([
    d.doc(`users/${meta.uid}`).set({ badge: meta.badgeId, badgeLabel: label, badgeActive: true }, { merge: true }),
    d.doc(`users/${meta.uid}/public/profile`).set({ badge: meta.badgeId, badgeLabel: label }, { merge: true }),
  ]);
}

async function fulfilSubscription(meta: Meta, ctx: PaymentCtx) {
  const { buyerUid, creatorUid } = meta;
  if (!buyerUid || !creatorUid) return;
  const tier = meta.tier ?? "standard";
  const d = db();
  const startedAt = new Date(ctx.createdMs);
  const expiresAt = new Date(ctx.createdMs + SUB_DAYS * 86400000);
  const buyerRef = d.doc(`users/${buyerUid}/subscriptions/${creatorUid}`);
  const subscriberRef = d.doc(`users/${creatorUid}/subscribers/${buyerUid}`);
  // Only move expiry FORWARD — replaying an older session must not shorten a newer one.
  await d.runTransaction(async (tx) => {
    const [b, s] = await Promise.all([tx.get(buyerRef), tx.get(subscriberRef)]);
    const isNewer = (snap: admin.firestore.DocumentSnapshot) => {
      const cur = snap.data()?.expiresAt;
      const curMs = cur?.toMillis ? cur.toMillis() : 0;
      return curMs < expiresAt.getTime();
    };
    if (isNewer(b)) {
      tx.set(buyerRef, {
        creatorUid, tier, expiresAt, amountCents: ctx.amount, purchasedAt: startedAt, stripePaymentId: ctx.id,
      }, { merge: true });
    }
    if (isNewer(s)) {
      tx.set(subscriberRef, {
        uid: buyerUid, tier, stripeSessionId: ctx.id, subscribedAt: startedAt, expiresAt, active: true,
      }, { merge: true });
    }
  });
  await writeEarning(creatorUid, ctx, {
    type: "subscription", fromUid: buyerUid, tier, amountUsd: share(ctx.amount, FEE_PCT.subscription),
  });
}

async function fulfilTip(meta: Meta, ctx: PaymentCtx) {
  const { creatorUid, fromUid } = meta;
  if (!creatorUid || !fromUid) return;
  const creatorShare = share(ctx.amount, FEE_PCT.tip);
  await createOnce(db().doc(`users/${creatorUid}/tips/${ctx.id}`), {
    fromUid, amountCents: ctx.amount, creatorShare, sessionId: ctx.id,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  await writeEarning(creatorUid, ctx, { type: "tip", fromUid, amountUsd: creatorShare });
}

async function fulfilPpv(meta: Meta, ctx: PaymentCtx) {
  const { postId, fromUid } = meta;
  const col = meta.col && PPV_COLLECTIONS.has(meta.col) ? meta.col : "posts";
  if (!postId || !fromUid) return;
  // ppvUnlocks/{uid} is what the client checks and what the ppvMedia rule gates on.
  await db().doc(`${col}/${postId}/ppvUnlocks/${fromUid}`).set(
    { unlockedAt: admin.firestore.FieldValue.serverTimestamp(), sessionId: ctx.id, priceCents: ctx.amount },
    { merge: true },
  );
  const authorId = meta.authorId || meta.creatorUid;
  if (authorId) {
    await writeEarning(authorId, ctx, {
      type: "ppv", fromUid, postId, col, amountUsd: share(ctx.amount, FEE_PCT.ppv),
    });
  }
}

async function fulfilGift(meta: Meta, ctx: PaymentCtx) {
  const recipient = meta.hostId || meta.recipientUid;
  const fromUid = meta.fromUid ?? meta.senderUid;
  if (!recipient || !fromUid) return;
  const d = db();
  if (meta.streamId) {
    // The on-stream gift feed entry, written server-side (was a forgeable client write).
    const pub = await d.doc(`users/${fromUid}/public/profile`).get().catch(() => null);
    const p = pub?.data() ?? {};
    await createOnce(d.doc(`streams/${meta.streamId}/gifts/${ctx.id}`), {
      senderId: fromUid,
      senderName: p.displayName || "User",
      senderPhoto: p.photoURL || null,
      badgeId: p.badge || null,
      giftType: meta.giftType ?? "",
      giftEmoji: meta.giftEmoji ?? "",
      priceUsd: ctx.amount,
      creatorShareUsd: meta.creatorShareUsd ? parseInt(meta.creatorShareUsd, 10) : share(ctx.amount, FEE_PCT.gift),
      sessionId: ctx.id,
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
    });
  }
  await writeEarning(recipient, ctx, {
    type: "gift", fromUid, giftType: meta.giftType ?? null, giftEmoji: meta.giftEmoji ?? null,
    amountUsd: meta.creatorShareUsd ? parseInt(meta.creatorShareUsd, 10) : share(ctx.amount, FEE_PCT.gift),
  });
}

async function fulfilBoost(meta: Meta, ctx: PaymentCtx) {
  const { postId, uid, tier } = meta;
  if (!postId || !uid) return;
  const days = parseInt(meta.days || "1", 10) || 1;
  const reach = parseInt(meta.reach || "0", 10) || 0;
  const d = db();
  const ref = d.doc(`posts/${postId}`);
  await d.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;
    // Already applied for this payment → no-op (prevents re-boosting on every replay).
    if (snap.data()?.boostSessionId === ctx.id) return;
    tx.update(ref, {
      boosted: true,
      boostExpiresAt: admin.firestore.Timestamp.fromMillis(ctx.createdMs + days * 86400000),
      boostReach: reach,
      boostTier: tier ?? null,
      boostSessionId: ctx.id,
    });
  });
}

async function fulfilAd(meta: Meta, ctx: PaymentCtx) {
  const uid = meta.uid;
  if (!uid || !meta.mediaUrl || !meta.linkUrl) return;
  const d = db();
  const days = parseInt(meta.days || "7", 10) || 7;
  const pub = await d.doc(`users/${uid}/public/profile`).get().catch(() => null);
  const p = pub?.data() ?? {};
  await createOnce(d.doc(`ads/${ctx.id}`), {
    advertiserId: uid,
    advertiserName: p.displayName || "Advertiser",
    advertiserPhoto: p.photoURL || "",
    title: meta.title ?? "",
    adBody: meta.adBody ?? "",
    mediaUrl: meta.mediaUrl,
    mediaType: meta.mediaType === "video" ? "video" : "image",
    linkUrl: meta.linkUrl,
    tier: meta.tier ?? "",
    impressionsTarget: parseInt(meta.impressions || "0", 10) || 0,
    impressions: 0,
    clicks: 0,
    status: "active",
    amountPaid: ctx.amount,
    stripeSessionId: ctx.id,
    expiresAt: admin.firestore.Timestamp.fromMillis(ctx.createdMs + days * 86400000),
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

async function fulfilTraining(meta: Meta, ctx: PaymentCtx) {
  const { trainerId, traineeId, sessionDate } = meta;
  if (!trainerId || !traineeId) return;
  await createOnce(db().doc(`trainingSessions/${ctx.id}`), {
    trainerId, traineeId, sessionDate: sessionDate ?? "",
    price: Number(meta.price) || ctx.amount, stripeSessionId: ctx.id,
    status: "pending", exercises: "", notes: "",
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

async function sendConfirmation(kind: PaymentKind, meta: Meta, ctx: PaymentCtx) {
  const usd = ctx.amount / 100;
  const to = await getUserEmail(payerUid(meta));
  if (!to) return;
  switch (kind) {
    case "badge": {
      const label = meta.badgeLabel ?? meta.badgeId;
      await sendEmail(to, `Your ${label} badge is now live on Felcin`, badgeConfirmationEmail(label, meta.badgeId, usd));
      break;
    }
    case "badge_gift":
      await sendEmail(to, `Your ${meta.tier} badge is now live on Felcin`, badgeConfirmationEmail(meta.tier, meta.tier, usd));
      break;
    case "subscription": {
      const name = await displayName(meta.creatorUid, "the creator");
      await sendEmail(to, `You're subscribed to ${name} on Felcin`, subscriptionConfirmationEmail(name, meta.tier ?? "standard", usd));
      break;
    }
    case "tip": {
      const name = await displayName(meta.creatorUid, "the creator");
      await sendEmail(to, `Your tip to ${name} was delivered`, tipConfirmationEmail(name, usd));
      break;
    }
    case "ppv": {
      const name = await displayName(meta.authorId || meta.creatorUid, "a creator");
      await sendEmail(to, "Your Felcin content is unlocked", ppvConfirmationEmail(name, usd));
      break;
    }
    case "gift": {
      const name = await displayName(meta.hostId || meta.recipientUid, "someone");
      await sendEmail(to, "Your Felcin gift was delivered", giftConfirmationEmail(name, usd));
      break;
    }
    case "boost":
      await sendEmail(to, "Your Felcin post boost is live", boostConfirmationEmail(usd));
      break;
    case "ad":
      await sendEmail(to, "Your Felcin ad campaign is live", adConfirmationEmail(usd));
      break;
    case "training": {
      const name = await displayName(meta.trainerId, "your trainer");
      await sendEmail(to, `Training session booked with ${name}`, trainingSessionConfirmationEmail(name, usd));
      break;
    }
    case "premium":
      await sendEmail(to, "Felcin Premium activated", premiumConfirmationEmail(meta.plan ?? "", usd));
      break;
  }
}

/**
 * Fulfil a paid one-off purchase. Safe to call repeatedly for the same ctx.id.
 * Returns the detected kind and whether this call was the first to record it.
 */
export async function fulfilPayment(meta: Meta, ctx: PaymentCtx): Promise<{ kind: PaymentKind | null; fresh: boolean }> {
  const kind = classifyPayment(meta);
  if (!kind) return { kind: null, fresh: false };

  switch (kind) {
    case "badge": await fulfilBadge(meta); break;
    case "subscription": await fulfilSubscription(meta, ctx); break;
    case "tip": await fulfilTip(meta, ctx); break;
    case "ppv": await fulfilPpv(meta, ctx); break;
    case "gift": await fulfilGift(meta, ctx); break;
    case "boost": await fulfilBoost(meta, ctx); break;
    case "ad": await fulfilAd(meta, ctx); break;
    case "training": await fulfilTraining(meta, ctx); break;
    case "badge_gift": // nothing to grant beyond the payment record
    case "premium":    // granted via grantSubscriptionFromSession (needs the Stripe subscription)
      break;
  }

  // Payment ledger + "send the email once" claim.
  const fresh = await createOnce(db().doc(`payments/${ctx.id}`), {
    type: kind, sessionId: ctx.id, amountCents: ctx.amount, ...meta,
    createdAt: new Date(), source: ctx.source,
  });
  if (fresh) {
    try { await sendConfirmation(kind, meta, ctx); } catch (e) { console.error("[fulfil] email failed", e); }
  }
  return { kind, fresh };
}

// ───────────────────────── recurring (badge / Premium) ─────────────────────────

function periodEndMs(sub: Stripe.Subscription): number | null {
  const ends = (sub.items?.data ?? []).map((i) => i.current_period_end).filter((n): n is number => typeof n === "number");
  return ends.length ? Math.min(...ends) * 1000 : null;
}

/**
 * Grant a monthly badge or Premium from a subscription-mode Checkout Session — only if
 * the Stripe subscription is CURRENTLY active. A stale session (e.g. replayed after the
 * user cancelled) therefore can't re-grant anything.
 */
export async function grantSubscriptionFromSession(
  stripe: Stripe, session: Stripe.Checkout.Session,
): Promise<{ ok: boolean; kind?: "badge" | "premium"; reason?: string }> {
  const meta = (session.metadata ?? {}) as Meta;
  if (meta.app && meta.app !== "felcin") return { ok: false, reason: "other_app" };
  const uid = meta.uid;
  const subId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
  if (!uid || !subId) return { ok: false, reason: "not_subscription" };
  const kind: "badge" | "premium" | null = meta.badgeId ? "badge" : meta.plan ? "premium" : null;
  if (!kind) return { ok: false, reason: "unknown" };

  const sub = await stripe.subscriptions.retrieve(subId);
  if (!ACTIVE_SUB_STATES.has(sub.status)) return { ok: false, kind, reason: "inactive" };

  // Tag the customer so cross-app revenue attribution credits renewals to Felcin
  // (invoice charges don't inherit subscription metadata). Best-effort.
  const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
  if (customerId) {
    try { await stripe.customers.update(customerId, { metadata: { app: "felcin", uid, kind } }); } catch { /* non-critical */ }
  }

  const d = db();
  if (kind === "badge") {
    const label = meta.badgeLabel ?? meta.badgeId;
    await Promise.all([
      d.doc(`users/${uid}`).set({
        badge: meta.badgeId, badgeLabel: label, badgeActive: true,
        badgeSubscriptionId: subId, badgeCancelAtPeriodEnd: !!sub.cancel_at_period_end,
      }, { merge: true }),
      d.doc(`users/${uid}/public/profile`).set({ badge: meta.badgeId, badgeLabel: label }, { merge: true }),
    ]);
  } else {
    const end = periodEndMs(sub);
    const fallbackDays = meta.plan === "yearly" ? 366 : 31;
    await Promise.all([
      d.doc(`users/${uid}/settings/premium`).set({
        active: true, plan: meta.plan, sessionId: session.id, subscriptionId: subId,
        cancelAtPeriodEnd: !!sub.cancel_at_period_end,
        expiresAt: new Date(end ?? Date.now() + fallbackDays * 86400000),
        grantedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true }),
      d.doc(`users/${uid}`).set({ premium: true, premiumSubscriptionId: subId }, { merge: true }),
      d.doc(`users/${uid}/public/profile`).set({ premium: true }, { merge: true }),
    ]);
  }

  // Payment ledger + one-time confirmation email.
  const fresh = await createOnce(d.doc(`payments/${session.id}`), {
    type: kind, sessionId: session.id, amountCents: session.amount_total ?? 0, ...meta,
    subscriptionId: subId, createdAt: new Date(), source: "session",
  });
  if (fresh) {
    try {
      await sendConfirmation(kind, meta, { id: session.id, amount: session.amount_total ?? 0, createdMs: session.created * 1000, source: "session" });
    } catch (e) { console.error("[fulfil] email failed", e); }
  }
  return { ok: true, kind };
}

/**
 * Remove a badge / Premium perk when its subscription is no longer active — but ONLY
 * if `sub` is the subscription currently stored on the user. Otherwise an old, replaced
 * subscription ending would strip a perk the user is still paying for.
 */
export async function revokeIfCurrentSubscription(sub: Stripe.Subscription): Promise<"revoked" | "skipped"> {
  const meta = (sub.metadata ?? {}) as Meta;
  const uid = meta.uid;
  if (!uid || (meta.app && meta.app !== "felcin")) return "skipped";
  if (ACTIVE_SUB_STATES.has(sub.status)) return "skipped";
  const d = db();
  const del = admin.firestore.FieldValue.delete();
  const userSnap = await d.doc(`users/${uid}`).get();
  const user = userSnap.data() ?? {};

  if (meta.kind === "badge" || meta.badgeId) {
    if (user.badgeSubscriptionId !== sub.id) return "skipped";
    await Promise.all([
      d.doc(`users/${uid}`).set({ badge: del, badgeLabel: del, badgeActive: false }, { merge: true }),
      d.doc(`users/${uid}/public/profile`).set({ badge: del, badgeLabel: del }, { merge: true }),
    ]);
    return "revoked";
  }
  if (meta.kind === "premium" || meta.plan) {
    const premSnap = await d.doc(`users/${uid}/settings/premium`).get();
    const stored = premSnap.data()?.subscriptionId ?? user.premiumSubscriptionId;
    if (stored !== sub.id) return "skipped";
    await Promise.all([
      d.doc(`users/${uid}/settings/premium`).set({ active: false }, { merge: true }),
      d.doc(`users/${uid}`).set({ premium: false }, { merge: true }),
      d.doc(`users/${uid}/public/profile`).set({ premium: false }, { merge: true }),
    ]);
    return "revoked";
  }
  return "skipped";
}
