export const dynamic = "force-dynamic";
import { verifyToken, getCreatorStripeId, getCreatorFollowersCount, MONETIZATION_FOLLOWER_THRESHOLD } from "@/lib/firebaseAdmin";
import Stripe from "stripe";
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { getStripe, serverError } from "@/lib/stripeServer";

const PLATFORM_FEE_PCT = 20;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

    const { creatorUid, creatorName } = body;
    const amountCents = Math.round(Number(body.amountCents));
    if (!creatorUid || !amountCents) return NextResponse.json({ error: "Missing fields" }, { status: 400 });
    if (amountCents < 100 || amountCents > 100000) return NextResponse.json({ error: "Amount out of range" }, { status: 400 });

    const fromUid = await verifyToken(req.headers.get("authorization") ?? body?.token);
    if (!fromUid) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!await rateLimit(`tip-pi:${fromUid}`, 5, 60_000)) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    if (fromUid === creatorUid) return NextResponse.json({ error: "Cannot tip yourself" }, { status: 400 });

    // Same eligibility rules as tip-checkout: the money must reach the creator, so
    // refuse (instead of silently keeping 100%) when they have no payout account.
    const [followers, creatorStripeId] = await Promise.all([
      getCreatorFollowersCount(creatorUid),
      getCreatorStripeId(creatorUid),
    ]);
    if (followers < MONETIZATION_FOLLOWER_THRESHOLD) return NextResponse.json({ error: "Creator not eligible for monetization" }, { status: 403 });
    if (!creatorStripeId) return NextResponse.json({ error: "Creator has not connected a payout account" }, { status: 402 });

    const platformFee = Math.round(amountCents * PLATFORM_FEE_PCT / 100);
    const params: Stripe.PaymentIntentCreateParams = {
      amount: amountCents,
      currency: "usd",
      automatic_payment_methods: { enabled: true },
      metadata: { app: "felcin", kind: "tip", creatorUid, fromUid, amountCents: String(amountCents), creatorName: String(creatorName || "Creator").slice(0, 100) },
      application_fee_amount: platformFee,
      transfer_data: { destination: creatorStripeId },
    };

    const pi = await getStripe().paymentIntents.create(params);
    return NextResponse.json({ clientSecret: pi.client_secret, amount: amountCents });
  } catch (e) {
    return serverError("tip-payment-intent", e);
  }
}
