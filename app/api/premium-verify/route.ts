export const dynamic = "force-dynamic";
import Stripe from "stripe";
import { NextRequest, NextResponse } from "next/server";
import { verifyToken, getAdminApp } from "@/lib/firebaseAdmin";
import admin from "firebase-admin";

export async function GET(req: NextRequest) {
  if (!process.env.STRIPE_SECRET_KEY) return NextResponse.json({});
  const stripe = new Stripe((process.env.STRIPE_SECRET_KEY ?? "").replace(/^﻿/, "").trim(), { httpClient: Stripe.createFetchHttpClient() });
  const sessionId = req.nextUrl.searchParams.get("session_id");
  if (!sessionId) return NextResponse.json({ error: "Missing session_id" }, { status: 400 });

  const callerUid = await verifyToken(req.headers.get("authorization"));
  if (!callerUid) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.payment_status !== "paid" && session.status !== "complete") return NextResponse.json({ ok: false }, { status: 402 });

  const { uid, plan } = session.metadata ?? {};
  if (uid !== callerUid) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  // Tag the Stripe customer with the app id so cross-app revenue attribution
  // (Command Center) can credit renewals to Felcin — subscription invoice
  // charges don't inherit the subscription metadata, but they carry the
  // customer. Best-effort: never block the Premium grant on it.
  const premiumCustomerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
  if (premiumCustomerId) {
    try {
      await stripe.customers.update(premiumCustomerId, { metadata: { app: "felcin", uid: uid ?? "", kind: "premium" } });
    } catch { /* tagging is non-critical */ }
  }

  const app = getAdminApp();
  if (app && uid) {
    const db = app.firestore();
    const premiumRef = db.collection("users").doc(uid).collection("settings").doc("premium");
    const existing = await premiumRef.get();
    if (!existing.exists || existing.data()?.sessionId !== sessionId) {
      const expiresAt = plan === "yearly"
        ? new Date(Date.now() + 365 * 24 * 3600 * 1000)
        : new Date(Date.now() + 31 * 24 * 3600 * 1000);
      // Store the Stripe subscription id so the daily reconcile cron can end
      // Premium when the subscription is cancelled or goes unpaid.
      const subscriptionId = typeof session.subscription === "string" ? session.subscription : null;
      await premiumRef.set({ active: true, plan, sessionId, subscriptionId, cancelAtPeriodEnd: false, expiresAt, grantedAt: admin.firestore.FieldValue.serverTimestamp() });
      await db.collection("users").doc(uid).set({ premium: true, premiumSubscriptionId: subscriptionId }, { merge: true });
      await db.collection("users").doc(uid).collection("public").doc("profile").set({ premium: true }, { merge: true });
    }
  }

  return NextResponse.json({ ok: true, uid, plan });
}
