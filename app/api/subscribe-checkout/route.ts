export const dynamic = "force-dynamic";
import { verifyToken, getCreatorStripeId, getCreatorFollowersCount, MONETIZATION_FOLLOWER_THRESHOLD } from "@/lib/firebaseAdmin";
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { getStripe, serverError, siteOrigin } from "@/lib/stripeServer";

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
    if (!tierData || !creatorUid || typeof creatorUid !== "string") return NextResponse.json({ error: "Invalid request" }, { status: 400 });

    const buyerUid = await verifyToken(req.headers.get("authorization") ?? body.token);
    if (!buyerUid) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
    if (!await rateLimit(`subscribe:${buyerUid}`, 5, 60_000)) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }
    if (buyerUid === creatorUid) return NextResponse.json({ error: "Cannot subscribe to yourself" }, { status: 400 });

    const [followers, creatorStripeId] = await Promise.all([
      getCreatorFollowersCount(creatorUid),
      getCreatorStripeId(creatorUid),
    ]);
    if (followers < MONETIZATION_FOLLOWER_THRESHOLD) return NextResponse.json({ error: "Creator not eligible for monetization" }, { status: 403 });
    if (!creatorStripeId) return NextResponse.json({ error: "Creator has not connected a payout account" }, { status: 402 });

    const platformFee = Math.round(tierData.amount * PLATFORM_FEE_PCT / 100);
    // Never build redirect URLs from the request Origin header (spoofable / native scheme).
    const origin = siteOrigin();
    const session = await getStripe().checkout.sessions.create({
      mode: "payment",
      line_items: [{ price_data: { currency: "usd", unit_amount: tierData.amount, product_data: { name: `${tierData.name} - ${String(creatorName).slice(0, 100)}` } }, quantity: 1 }],
      success_url: `${origin}/subscribe/${encodeURIComponent(creatorUid)}?sub_session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/user-profile?uid=${encodeURIComponent(creatorUid)}`,
      metadata: { app: "felcin", kind: "subscription", buyerUid, creatorUid, tier },
      payment_intent_data: {
        application_fee_amount: platformFee,
        transfer_data: { destination: creatorStripeId },
      },
    });
    return NextResponse.json({ url: session.url });
  } catch (e) {
    return serverError("subscribe-checkout", e);
  }
}
