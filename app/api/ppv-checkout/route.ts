export const dynamic = "force-dynamic";
import { verifyToken, getCreatorStripeId, getCreatorFollowersCount, getAdminApp, MONETIZATION_FOLLOWER_THRESHOLD } from "@/lib/firebaseAdmin";
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { getStripe, serverError, siteOrigin } from "@/lib/stripeServer";

const PLATFORM_FEE_PCT = 20;

// Purchasable collections and how to read author / price / labels from each.
// ghostWorkouts store the price as `price` (cents) and the creator as authorId|hostId.
type Col = "posts" | "reels" | "ghostWorkouts";
function readItem(col: Col, d: Record<string, unknown>) {
  if (col === "ghostWorkouts") {
    return {
      authorId: String(d.authorId || d.hostId || ""),
      priceCents: Math.round(Number(d.price) || 0),
      authorName: String(d.hostName || "creator"),
      caption: String(d.title || ""),
    };
  }
  return {
    authorId: String(d.authorId || ""),
    priceCents: Math.round(Number(d.ppvPrice) || 0),
    authorName: String(d.authorName || "creator"),
    caption: String(d.caption || d.text || ""),
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

    const { postId, postCol } = body;
    if (!postId || typeof postId !== "string") return NextResponse.json({ error: "Missing fields" }, { status: 400 });

    const fromUid = await verifyToken(req.headers.get("authorization") ?? body?.token);
    if (!fromUid) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (!await rateLimit(`ppv:${fromUid}`, 5, 60_000)) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

    // Load the item server-side — NEVER trust client-supplied price/author (a client
    // could otherwise set their own price or unlock a non-PPV post).
    const app = getAdminApp();
    if (!app) return NextResponse.json({ error: "Server not configured" }, { status: 500 });
    const col: Col = postCol === "reels" ? "reels" : postCol === "ghostWorkouts" ? "ghostWorkouts" : "posts";
    const snap = await app.firestore().collection(col).doc(postId).get();
    if (!snap.exists) return NextResponse.json({ error: "Post not found" }, { status: 404 });
    const { authorId, priceCents, authorName, caption } = readItem(col, snap.data() || {});
    if (!authorId || priceCents <= 0) return NextResponse.json({ error: "This post is not available for purchase" }, { status: 400 });
    if (fromUid === authorId) return NextResponse.json({ error: "Cannot purchase own post" }, { status: 400 });

    // Already unlocked → don't charge twice.
    const unlocked = await app.firestore().doc(`${col}/${postId}/ppvUnlocks/${fromUid}`).get();
    if (unlocked.exists) return NextResponse.json({ error: "Already unlocked", alreadyUnlocked: true }, { status: 409 });

    const [followers, creatorStripeId] = await Promise.all([
      getCreatorFollowersCount(authorId),
      getCreatorStripeId(authorId),
    ]);
    if (followers < MONETIZATION_FOLLOWER_THRESHOLD) return NextResponse.json({ error: "Creator not eligible for monetization" }, { status: 403 });
    if (!creatorStripeId) return NextResponse.json({ error: "Creator has not connected a payout account" }, { status: 402 });

    const platformFee = Math.round(priceCents * PLATFORM_FEE_PCT / 100);
    const origin = siteOrigin();
    const successPath = col === "ghostWorkouts"
      ? `/ghost/${encodeURIComponent(postId)}?ppv_session_id={CHECKOUT_SESSION_ID}`
      : `/comments?postId=${encodeURIComponent(postId)}&col=${col}&ppv_session_id={CHECKOUT_SESSION_ID}`;

    const session = await getStripe().checkout.sessions.create({
      payment_method_types: ["card"],
      line_items: [{ price_data: { currency: "usd", product_data: { name: `Unlock ${col === "ghostWorkouts" ? "workout" : "post"} by ${authorName}`, description: caption ? caption.slice(0, 100) : "Exclusive content on Felcin" }, unit_amount: priceCents }, quantity: 1 }],
      mode: "payment",
      success_url: `${origin}${successPath}`,
      cancel_url: col === "ghostWorkouts" ? `${origin}/ghost/${encodeURIComponent(postId)}` : `${origin}/`,
      metadata: { app: "felcin", kind: "ppv", postId, col, authorId, fromUid, priceCents: String(priceCents), creatorShare: String(priceCents - platformFee) },
      payment_intent_data: { application_fee_amount: platformFee, transfer_data: { destination: creatorStripeId } },
    });
    return NextResponse.json({ url: session.url });
  } catch (e) {
    return serverError("ppv-checkout", e);
  }
}
