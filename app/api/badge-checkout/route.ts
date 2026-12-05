export const dynamic = "force-dynamic";
import { verifyToken, getCreatorStripeId } from "@/lib/firebaseAdmin";
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { getStripe, safeReturnUrl, serverError, siteOrigin } from "@/lib/stripeServer";

// Supporter-gifted creator badge: a supporter pays and 70% goes to the creator (toUid),
// so this IS creator money → requires the creator's Connect account.
const PLATFORM_FEE_PCT = 30;

const TIERS: Record<string, { label: string; price: number; emoji: string }> = {
  bronze:  { label: "Bronze Badge",  price: 199,  emoji: "🥉" },
  silver:  { label: "Silver Badge",  price: 499,  emoji: "🥈" },
  gold:    { label: "Gold Badge",    price: 999,  emoji: "🥇" },
  diamond: { label: "Diamond Badge", price: 1999, emoji: "💎" },
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

    const { tier, toUid, message = "", returnUrl } = body;

    const tierData = TIERS[tier];
    if (!tierData) return NextResponse.json({ error: "Invalid badge tier" }, { status: 400 });
    if (!toUid || typeof toUid !== "string") return NextResponse.json({ error: "Missing required fields" }, { status: 400 });

    const fromUid = await verifyToken(req.headers.get("authorization") ?? body?.token);
    if (!fromUid) return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    if (!await rateLimit(`badge:${fromUid}`, 5, 60_000)) {
      return NextResponse.json({ error: "Too many requests — slow down" }, { status: 429 });
    }
    if (fromUid === toUid) return NextResponse.json({ error: "Cannot gift yourself" }, { status: 400 });

    const creatorStripeId = await getCreatorStripeId(toUid);
    if (!creatorStripeId) return NextResponse.json({ error: "Creator has not connected a payout account" }, { status: 402 });
    const platformFee = Math.round(tierData.price * PLATFORM_FEE_PCT / 100);

    // Same-site paths only — a client-supplied absolute URL would make our Checkout an
    // open redirect.
    const base = safeReturnUrl(returnUrl, "/badges", siteOrigin()).replace(/[/?]+$/, "");
    const sep = base.includes("?") ? "&" : "?";

    const session = await getStripe().checkout.sessions.create({
      payment_method_types: ["card"],
      line_items: [{
        price_data: {
          currency: "usd",
          product_data: {
            name: `${tierData.emoji} ${tierData.label}`,
            description: "Creator badge for Felcin · sent by a supporter",
            images: ["https://felcin.com/favicon.ico"],
          },
          unit_amount: tierData.price,
        },
        quantity: 1,
      }],
      mode: "payment",
      success_url: `${base}${sep}uid=${encodeURIComponent(toUid)}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}${sep}uid=${encodeURIComponent(toUid)}`,
      metadata: { app: "felcin", kind: "badge_gift",
        tier,
        fromUid,
        toUid,
        message: String(message).slice(0, 500),
        priceUsd: String(tierData.price),
        creatorShareUsd: String(tierData.price - platformFee),
      },
      payment_intent_data: {
        application_fee_amount: platformFee,
        transfer_data: { destination: creatorStripeId },
      },
    });
    return NextResponse.json({ url: session.url });
  } catch (e) {
    return serverError("badge-checkout", e);
  }
}
