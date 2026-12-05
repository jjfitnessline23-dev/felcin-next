export const dynamic = "force-dynamic";
import { verifyToken } from "@/lib/firebaseAdmin";
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { getStripe, serverError, siteOrigin } from "@/lib/stripeServer";

const AD_TIERS: Record<string, { label: string; price: number; impressions: number; days: number }> = {
  starter: { label: "Starter",  price: 2900,  impressions: 10_000,  days: 7  },
  growth:  { label: "Growth",   price: 7900,  impressions: 35_000,  days: 14 },
  pro:     { label: "Pro",      price: 19900, impressions: 100_000, days: 30 },
};

// Stripe metadata values are capped at 500 chars — URLs longer than that must be
// rejected, not truncated (a truncated URL is a broken ad).
const MAX_META = 500;

function isHttpUrl(s: string, httpsOnly = false) {
  try {
    const u = new URL(s);
    return httpsOnly ? u.protocol === "https:" : u.protocol === "https:" || u.protocol === "http:";
  } catch { return false; }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

    const { tier, title, adBody, mediaUrl, mediaType, linkUrl } = body;
    if (!tier || typeof title !== "string" || !title.trim() || typeof mediaUrl !== "string" || typeof linkUrl !== "string") {
      return NextResponse.json({ error: "Missing fields" }, { status: 400 });
    }

    const tierData = AD_TIERS[tier];
    if (!tierData) return NextResponse.json({ error: "Invalid tier" }, { status: 400 });
    if (mediaUrl.length > MAX_META || !isHttpUrl(mediaUrl, true)) return NextResponse.json({ error: "Invalid media URL" }, { status: 400 });
    if (linkUrl.length > MAX_META || !isHttpUrl(linkUrl.trim())) return NextResponse.json({ error: "Link must be a valid http(s) URL under 500 characters" }, { status: 400 });

    const uid = await verifyToken(req.headers.get("authorization") ?? body?.token);
    if (!uid) return NextResponse.json({ error: "Invalid token" }, { status: 401 });
    if (!await rateLimit(`ad:${uid}`, 5, 60_000)) {
      return NextResponse.json({ error: "Too many requests — slow down" }, { status: 429 });
    }

    const origin = siteOrigin();
    // Everything the advertiser entered travels in the session metadata; ad-verify and
    // the webhook create ads/{sessionId} from it server-side once the payment is paid.
    const session = await getStripe().checkout.sessions.create({
      payment_method_types: ["card"],
      mode: "payment",
      line_items: [{
        price_data: {
          currency: "usd",
          unit_amount: tierData.price,
          product_data: {
            name: `Felcin Ad — ${tierData.label} (${tierData.impressions.toLocaleString()} impressions)`,
            description: `${tierData.days} days · ${tierData.impressions.toLocaleString()} guaranteed impressions`,
          },
        },
        quantity: 1,
      }],
      success_url: `${origin}/advertise?ad_session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/advertise`,
      metadata: { app: "felcin", kind: "ad",
        uid,
        tier,
        title: title.trim().slice(0, 200),
        adBody: (typeof adBody === "string" ? adBody : "").trim().slice(0, 400),
        mediaUrl,
        mediaType: mediaType === "video" ? "video" : "image",
        linkUrl: linkUrl.trim(),
        impressions: String(tierData.impressions),
        days: String(tierData.days),
        amountPaid: String(tierData.price),
      },
      // Also tag the PaymentIntent/Charge (session metadata doesn't reach the charge),
      // so the admin revenue dashboard can tell Felcin charges apart from Drivoagent's
      // on the shared Stripe account. (No `kind` here — the session event fulfils.)
      payment_intent_data: { metadata: { app: "felcin", uid, tier } },
    });

    return NextResponse.json({ url: session.url });
  } catch (e) {
    return serverError("ad-checkout", e);
  }
}
