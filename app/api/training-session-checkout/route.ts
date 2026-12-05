export const dynamic = "force-dynamic";
import { verifyToken, getAdminApp, getCreatorStripeId } from "@/lib/firebaseAdmin";
import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/rateLimit";
import { getStripe, safeReturnUrl, serverError, siteOrigin } from "@/lib/stripeServer";

const PLATFORM_FEE_PCT = 20;

async function getTrainerData(uid: string): Promise<{ stripeAccountId?: string; displayName?: string; ratePerSession?: number } | null> {
  const app = getAdminApp();
  if (!app) return null;
  try {
    const snap = await app.firestore().doc(`trainerProfiles/${uid}`).get();
    if (!snap.exists) return null;
    const d = snap.data()!;
    return { stripeAccountId: d.stripeAccountId, displayName: d.displayName, ratePerSession: d.ratePerSession };
  } catch { return null; }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body) return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });

    const { trainerId, sessionDate, returnUrl } = body;
    if (!trainerId || typeof trainerId !== "string" || !sessionDate || typeof sessionDate !== "string") {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }
    const when = new Date(sessionDate);
    if (isNaN(when.getTime())) return NextResponse.json({ error: "Invalid date" }, { status: 400 });

    const traineeId = await verifyToken(req.headers.get("authorization") ?? body?.token);
    if (!traineeId) return NextResponse.json({ error: "Invalid or expired token" }, { status: 401 });
    if (!await rateLimit(`training:${traineeId}`, 5, 60_000)) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }
    if (traineeId === trainerId) return NextResponse.json({ error: "Cannot book yourself" }, { status: 400 });

    const trainer = await getTrainerData(trainerId);
    if (!trainer || !trainer.ratePerSession) return NextResponse.json({ error: "Trainer not found or has no rate set" }, { status: 400 });

    // The trainer's 80% must reach them. trainerProfiles.stripeAccountId is the
    // dedicated field; fall back to the creator Connect account on their public profile.
    const destination = trainer.stripeAccountId || await getCreatorStripeId(trainerId);
    if (!destination) return NextResponse.json({ error: "Trainer has not connected a payout account" }, { status: 402 });

    const price = Math.round(Number(trainer.ratePerSession));
    const platformFee = Math.round(price * PLATFORM_FEE_PCT / 100);
    // Same-site paths only — never redirect Checkout to a client-supplied absolute URL.
    const base = safeReturnUrl(returnUrl, "/training-sessions", siteOrigin()).replace(/[/?]+$/, "");
    const sep = base.includes("?") ? "&" : "?";

    const session = await getStripe().checkout.sessions.create({
      payment_method_types: ["card"],
      line_items: [{
        price_data: {
          currency: "usd",
          product_data: {
            name: `Training Session with ${trainer.displayName || "Trainer"}`,
            description: `Felcin personal training — ${when.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}`,
            images: ["https://felcin.com/favicon.ico"],
          },
          unit_amount: price,
        },
        quantity: 1,
      }],
      mode: "payment",
      success_url: `${base}${sep}trainer=${encodeURIComponent(trainerId)}&date=${encodeURIComponent(sessionDate)}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: base,
      metadata: {
        app: "felcin",
        kind: "training",
        trainerId,
        traineeId,
        sessionDate: sessionDate.slice(0, 100),
        price: String(price),
        platformFee: String(platformFee),
      },
      payment_intent_data: {
        application_fee_amount: platformFee,
        transfer_data: { destination },
      },
    });
    return NextResponse.json({ url: session.url });
  } catch (e) {
    return serverError("training-session-checkout", e);
  }
}
