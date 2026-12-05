export const dynamic = "force-dynamic";
import { verifyToken, getAdminApp } from "@/lib/firebaseAdmin";
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { getStripe, serverError, siteOrigin } from "@/lib/stripeServer";

const BOOST_TIERS: Record<string, { label: string; price: number; reach: number; days: number }> = {
  basic:    { label: "Basic",    price: 500,  reach: 1_000, days: 1 },
  standard: { label: "Standard", price: 1000, reach: 2_100, days: 1 },
  plus:     { label: "Plus",     price: 1500, reach: 3_680, days: 1 },
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

    const { postId, tier } = body;
    if (!postId || typeof postId !== "string" || !tier) return NextResponse.json({ error: "Missing fields" }, { status: 400 });

    const tierData = BOOST_TIERS[tier];
    if (!tierData) return NextResponse.json({ error: "Invalid tier" }, { status: 400 });

    const uid = await verifyToken(req.headers.get("authorization") ?? body?.token);
    if (!uid) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
    if (!await rateLimit(`boost:${uid}`, 5, 60_000)) {
      return NextResponse.json({ error: "Too many requests — slow down" }, { status: 429 });
    }

    // Only the author can boost their own (existing) post.
    const app = getAdminApp();
    if (!app) return NextResponse.json({ error: "Server not configured" }, { status: 500 });
    const post = await app.firestore().doc(`posts/${postId}`).get();
    if (!post.exists) return NextResponse.json({ error: "Post not found" }, { status: 404 });
    if (post.data()?.authorId !== uid) return NextResponse.json({ error: "You can only boost your own posts" }, { status: 403 });

    const origin = siteOrigin();
    const session = await getStripe().checkout.sessions.create({
      payment_method_types: ["card"],
      mode: "payment",
      line_items: [{
        price_data: {
          currency: "usd",
          unit_amount: tierData.price,
          product_data: {
            name: `${tierData.label} — ${tierData.reach.toLocaleString()} extra views`,
            description: `Your post reaches ${tierData.reach.toLocaleString()} more people over ${tierData.days} days`,
          },
        },
        quantity: 1,
      }],
      success_url: `${origin}/?boost_session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/`,
      metadata: { app: "felcin", kind: "boost", postId, tier, uid, reach: String(tierData.reach), days: String(tierData.days) },
      // Also tag the PaymentIntent/Charge (session metadata doesn't reach the charge),
      // so the admin revenue dashboard can distinguish Felcin from Drivoagent on the
      // shared Stripe account. (No `kind`/`reach` here — the session event fulfils.)
      payment_intent_data: { metadata: { app: "felcin", postId, tier, uid } },
    });

    return NextResponse.json({ url: session.url });
  } catch (e) {
    return serverError("boost-checkout", e);
  }
}
