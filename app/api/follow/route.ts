/**
 * Server-side follow / unfollow (creator-fund eligibility depends on this).
 *
 * The follower relationship docs were written client-side fine, but the denormalized
 * `followersCount` on the *followed* user is a cross-user write — denied by rules and
 * silently .catch-swallowed — so followersCount never grew. That counter gates the whole
 * creator fund (earnings page + payout cron both read `followersCount >= 10000`), the
 * explore ranking, and profile stats. This route does the whole thing with the Admin SDK
 * in a transaction so the relationship docs and both counters always stay in sync, and
 * only mutates counters when the relationship actually changes (idempotent — a double-tap
 * or retry can never double-count).
 */
export const dynamic = "force-dynamic";
import { verifyToken, getAdminApp } from "@/lib/firebaseAdmin";
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import admin from "firebase-admin";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

  const { targetUid, action } = body;
  if (!targetUid || (action !== "follow" && action !== "unfollow")) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }

  const callerUid = await verifyToken(req.headers.get("authorization") ?? body?.token);
  if (!callerUid) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (callerUid === targetUid) return NextResponse.json({ error: "Cannot follow yourself" }, { status: 400 });
  if (!await rateLimit(`follow:${callerUid}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const app = getAdminApp();
  if (!app) return NextResponse.json({ error: "Server not configured" }, { status: 500 });
  const db = app.firestore();

  const followerRef  = db.doc(`users/${targetUid}/followers/${callerUid}`);
  const followingRef = db.doc(`users/${callerUid}/following/${targetUid}`);
  const targetRef    = db.doc(`users/${targetUid}`);
  const callerRef    = db.doc(`users/${callerUid}`);
  // The profile UI displays users/{uid}/public/profile, so the counts must be kept in sync
  // there too — but only when that mirror already exists (never create a partial profile
  // that would shadow a root-only user's name/photo).
  const targetPubRef = db.doc(`users/${targetUid}/public/profile`);
  const callerPubRef = db.doc(`users/${callerUid}/public/profile`);
  const now = admin.firestore.FieldValue.serverTimestamp();
  const inc = (n: number) => admin.firestore.FieldValue.increment(n);

  let changed: boolean;
  try {
  changed = await db.runTransaction(async (tx) => {
    // All reads before any writes (Firestore transaction rule).
    const [followerSnap, targetPubSnap, callerPubSnap] = await Promise.all([
      tx.get(followerRef), tx.get(targetPubRef), tx.get(callerPubRef),
    ]);
    const exists = followerSnap.exists;
    const delta = action === "follow" ? 1 : -1;
    if (action === "follow" && exists) return false;   // already following → no-op (idempotent)
    if (action === "unfollow" && !exists) return false; // not following → no-op

    if (action === "follow") {
      // create() (not set): if a concurrent request created the edge first, the
      // commit fails/retries and the re-read sees `exists` → no double increment.
      // /api/follow is the only writer of these docs (client writes are denied).
      tx.create(followerRef, { followerId: callerUid, createdAt: now });
      tx.set(followingRef, { followingId: targetUid, createdAt: now });
    } else {
      tx.delete(followerRef);
      tx.delete(followingRef);
    }
    tx.set(targetRef, { followersCount: inc(delta) }, { merge: true });
    tx.set(callerRef, { followingCount: inc(delta) }, { merge: true });
    if (targetPubSnap.exists) tx.set(targetPubRef, { followersCount: inc(delta) }, { merge: true });
    if (callerPubSnap.exists) tx.set(callerPubRef, { followingCount: inc(delta) }, { merge: true });
    return true;
  });
  } catch (e: unknown) {
    // ALREADY_EXISTS from create(): a concurrent request already followed → no-op.
    if ((e as { code?: number })?.code === 6) return NextResponse.json({ ok: true, changed: false });
    console.error("[follow]", e);
    return NextResponse.json({ error: "Something went wrong — please try again" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, changed });
}
