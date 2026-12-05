export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { verifyToken } from "@/lib/firebaseAdmin";
import { getStripe } from "@/lib/stripeServer";
import { classifyPayment, fulfilPayment } from "@/lib/fulfilment";

// Confirmation for a badge bought through the embedded card sheet (PaymentIntent).
export async function POST(req: NextRequest) {
  try {
    const callerUid = await verifyToken(req.headers.get("authorization"));
    if (!callerUid) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { paymentIntentId } = await req.json().catch(() => ({}));
    if (!paymentIntentId || typeof paymentIntentId !== "string") return NextResponse.json({ error: "Missing paymentIntentId" }, { status: 400 });

    const pi = await getStripe().paymentIntents.retrieve(paymentIntentId);
    if (pi.status !== "succeeded") return NextResponse.json({ ok: false, status: pi.status }, { status: 402 });

    const meta = (pi.metadata ?? {}) as Record<string, string>;
    if (!meta.uid || meta.uid !== callerUid) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (classifyPayment(meta) !== "badge") return NextResponse.json({ error: "Not a badge purchase" }, { status: 400 });
    await fulfilPayment(meta, { id: pi.id, amount: pi.amount_received || pi.amount, createdMs: pi.created * 1000, source: "verify" });

    return NextResponse.json({ ok: true, badgeId: meta.badgeId });
  } catch (e) {
    console.error("[badge-intent-verify]", e);
    return NextResponse.json({ error: "Verification failed" }, { status: 500 });
  }
}
