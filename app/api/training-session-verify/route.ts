export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { loadPaidSession, sessionCtx } from "@/lib/verifyCheckout";
import { classifyPayment, fulfilPayment } from "@/lib/fulfilment";

// Redirect-back confirmation for a paid training session booking. The booking doc is
// trainingSessions/{stripeSessionId} (create(), idempotent with the webhook).
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const v = await loadPaidSession(req, body?.stripeSessionId);
    if (!v.ok) return v.response;
    if (classifyPayment(v.meta) !== "training") return NextResponse.json({ error: "Not a training booking" }, { status: 400 });
    await fulfilPayment(v.meta, sessionCtx(v.session));
    return NextResponse.json({ ok: true, sessionId: v.session.id });
  } catch (e) {
    console.error("[training-session-verify]", e);
    return NextResponse.json({ ok: false, error: "Verification failed" }, { status: 500 });
  }
}
