export const dynamic = "force-dynamic";
import { verifyToken, getCreatorStripeId, getCreatorFollowersCount, MONETIZATION_FOLLOWER_THRESHOLD } from "@/lib/firebaseAdmin";
import Stripe from "stripe";
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { getStripe, serverError } from "@/lib/stripeServer";

const PLATFORM_FEE_PCT = 30;

const TIERS: Record<string, { name: string; amount: number }> = {
  basic: { name: "Basic Support (30 days)", amount: 399 },
  pro:   { name: "Pro Support (30 days)",   amount: 999 },
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    const { tier, creatorUid, creatorName = "Creator" } = body;
    const tierData = TIERS[tier];
    if (!tierData || !creatorUid) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

    const buyerUid = await verifyToken(req.headers.get("authorization") ?? body.token);
    if (!buyerUid) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
    if (!await rateLimit(`sub-pi:${buyerUid}`, 5, 60_000)) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    if (buyerUid === creatorUid) return NextResponse.json({ error: "Cannot subscribe to yourself" }, { status: 400 });

    const [followers, creatorStripeId] = await Promise.all([
      getCreatorFollowersCount(creatorUid),
      getCreatorStripeId(creatorUid),
    ]);
    if (followers < MONETIZATION_FOLLOWER_THRESHOLD) return NextResponse.json({ error: "Creator not eligible for monetization" }, { status: 403 });
    // The creator's 70% must actually reach them — refuse rather than keep it all.
    if (!creatorStripeId) return NextResponse.json({ error: "Creator has not connected a payout account" }, { status: 402 });

    const platformFee = Math.round(tierData.amount * PLATFORM_FEE_PCT / 100);
    const params: Stripe.PaymentIntentCreateParams = {
      amount: tierData.amount,
      currency: "usd",
      automatic_payment_methods: { enabled: true },
      metadata: { app: "felcin", kind: "subscription", buyerUid, creatorUid, tier, creatorName: String(creatorName).slice(0, 100) },
      application_fee_amount: platformFee,
      transfer_data: { destination: creatorStripeId },
    };

    const pi = await getStripe().paymentIntents.create(params);
    return NextResponse.json({ clientSecret: pi.client_secret, tierName: tierData.name, amount: tierData.amount });
  } catch (e) {
    return serverError("subscribe-payment-intent", e);
  }
}
