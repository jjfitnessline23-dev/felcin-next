export const dynamic = "force-dynamic";
// Up to 1000 creators x (Firestore + Stripe calls) — use the full function window.
export const maxDuration = 300;
import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import Stripe from "stripe";
import admin from "firebase-admin";

const RATE_CENTS_PER_1K = 40;      // $0.40 per 1,000 views
const MIN_MONTHLY_VIEWS = 100_000; // must hit 100K views in the month to qualify
const MIN_FOLLOWERS = 10_000;
const MIN_PAYOUT_CENTS = 100;      // $1.00 minimum transfer

function getAdmin() {
  if (admin.apps.length) return admin;
  const sa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!sa) return null;
  try {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(sa)) });
    return admin;
  } catch { return null; }
}

function prevMonth(): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// Vercel Cron invokes the path with GET (Authorization: Bearer $CRON_SECRET), so GET
// must be handled or the monthly payout job 405s and never runs. Delegate to POST.
export async function GET(req: NextRequest) {
  return POST(req);
}

export async function POST(req: NextRequest) {
  // Accept EITHER the manual PAYOUT_SECRET or Vercel Cron's CRON_SECRET. Endpoint is
  // closed if neither is configured. (Payout is idempotent per month: claimed in a transaction, Stripe idempotency key.)
  const payoutSecret = process.env.PAYOUT_SECRET;
  const cronSecret = process.env.CRON_SECRET;
  if (!payoutSecret && !cronSecret) {
    console.error("Neither PAYOUT_SECRET nor CRON_SECRET configured — endpoint disabled");
    return NextResponse.json({ error: "Endpoint not configured" }, { status: 503 });
  }
  const auth = req.headers.get("authorization") ?? "";
  // Timing-safe comparison against each configured secret.
  const ok = [payoutSecret, cronSecret]
    .filter((s): s is string => !!s)
    .map((s) => `Bearer ${s}`)
    .some((expected) =>
      auth.length === expected.length && timingSafeEqual(Buffer.from(auth), Buffer.from(expected))
    );
  if (!ok) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const a = getAdmin();
  if (!a) return NextResponse.json({ error: "Firebase Admin not configured" }, { status: 500 });
  if (!process.env.STRIPE_SECRET_KEY) return NextResponse.json({ error: "Stripe not configured" }, { status: 500 });

  const stripe = new Stripe((process.env.STRIPE_SECRET_KEY ?? "").replace(/^﻿/, "").trim(), { httpClient: Stripe.createFetchHttpClient() });
  const db = a.firestore();
  const month = prevMonth();
  // Dry-run: compute who would be paid and how much, WITHOUT transferring money or
  // marking anything paid. Trigger with ?dryRun=1. Safe to run anytime.
  const dryRun = req.nextUrl.searchParams.get("dryRun") === "1";

  // Query creators with enough followers — limit to 1000 to avoid full collection scan
  const usersSnap = await db.collection("users").where("followersCount", ">=", MIN_FOLLOWERS).limit(1000).get();

  const results: { uid: string; status: string; payout?: number }[] = [];

  for (const userDoc of usersSnap.docs) {
    const uid = userDoc.id;
    const data = userDoc.data();

    // Get Stripe account ID from public profile
    const profileSnap = await db.doc(`users/${uid}/public/profile`).get();
    const stripeAccountId: string | undefined = profileSnap.data()?.stripeAccountId;
    if (!stripeAccountId) {
      results.push({ uid, status: "skipped_no_stripe" });
      continue;
    }

    // Get monthly view count
    const mvSnap = await db.doc(`users/${uid}/monthlyViews/${month}`).get();
    if (!mvSnap.exists) {
      results.push({ uid, status: "skipped_no_views" });
      continue;
    }
    const mvData = mvSnap.data()!;
    if (mvData.paid === true) {
      results.push({ uid, status: "already_paid" });
      continue;
    }
    const views: number = mvData.views ?? 0;
    if (views < MIN_MONTHLY_VIEWS) {
      results.push({ uid, status: "skipped_under_100k" });
      continue;
    }
    const payoutCents = Math.floor(views / 1000) * RATE_CENTS_PER_1K;
    if (payoutCents < MIN_PAYOUT_CENTS) {
      results.push({ uid, status: "skipped_below_minimum" });
      continue;
    }

    if (dryRun) {
      results.push({ uid, status: "would_pay", payout: payoutCents });
      continue;
    }

    const mvRef = db.doc(`users/${uid}/monthlyViews/${month}`);
    try {
      // 1) Claim the month BEFORE moving money. Only one run can flip it to "paying";
      //    the amount is frozen in the claim so a retry re-sends identical params.
      const claim = await db.runTransaction(async (tx) => {
        const s = await tx.get(mvRef);
        const d = s.data() ?? {};
        if (d.paid === true) return { state: "already_paid" as const };
        if (d.payoutStatus === "paying") {
          return { state: "resume" as const, amount: Number(d.payoutCents) || payoutCents, views: Number(d.payoutViews) || views };
        }
        tx.set(mvRef, {
          payoutStatus: "paying", payoutCents, payoutViews: views,
          payoutClaimedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        return { state: "claimed" as const, amount: payoutCents, views };
      });
      if (claim.state === "already_paid") { results.push({ uid, status: "already_paid" }); continue; }

      // 2) Transfer. On a resumed claim (a previous run died mid-way) first look for a
      //    transfer that already went out — Stripe idempotency keys only last 24h.
      let transfer: Stripe.Transfer | undefined;
      if (claim.state === "resume") {
        const recent = await stripe.transfers.list({ destination: stripeAccountId, limit: 100 });
        transfer = recent.data.find((t) => t.metadata?.type === "creator_fund" && t.metadata?.month === month && t.metadata?.creatorUid === uid);
      }
      if (!transfer) {
        transfer = await stripe.transfers.create({
          amount: claim.amount,
          currency: "usd",
          destination: stripeAccountId,
          metadata: { month, viewCount: String(claim.views), creatorUid: uid, type: "creator_fund" },
        }, { idempotencyKey: `creator-fund-${uid}-${month}` });
      }

      // 3) Record + mark paid. Deterministic earnings id → re-running never duplicates.
      await db.doc(`users/${uid}/earnings/creator-fund-${month}`).set({
        type: "views",
        month,
        views: claim.views,
        amountUsd: claim.amount,
        stripeTransferId: transfer.id,
        timestamp: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
      await mvRef.set({
        paid: true, payoutStatus: "paid", stripeTransferId: transfer.id,
        paidAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });

      results.push({ uid, status: claim.state === "resume" ? "paid_resumed" : "paid", payout: claim.amount });
    } catch (e: unknown) {
      // Leave the "paying" claim in place: the next run resumes it safely (idempotency
      // key + transfer lookup) instead of double-paying.
      console.error(`[creator-fund-payout] ${uid} ${month}`, e);
      results.push({ uid, status: "error" });
    }
  }

  const payable = results.filter((r) => r.status === "paid" || r.status === "paid_resumed" || r.status === "would_pay");
  const totalCents = payable.reduce((sum, r) => sum + (r.payout ?? 0), 0);
  return NextResponse.json({
    month,
    dryRun,
    processed: results.length,
    payableCount: payable.length,
    totalUsd: (totalCents / 100).toFixed(2),
    results,
  });
}
