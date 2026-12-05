export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { loadPaidSession, sessionCtx } from "@/lib/verifyCheckout";
import { classifyPayment, fulfilPayment } from "@/lib/fulfilment";

// Redirect-back confirmation for a Checkout tip. tips/{sessionId} and
// earnings/{sessionId} are created with create(), so this and the webhook can both
// run without double-recording the creator's earnings.
export async function GET(req: NextRequest) {
  try {
    const v = await loadPaidSession(req, req.nextUrl.searchParams.get("session_id"));
    if (!v.ok) return v.response;
    if (classifyPayment(v.meta) !== "tip") return NextResponse.json({ error: "Not a tip" }, { status: 400 });
    await fulfilPayment(v.meta, sessionCtx(v.session));
    const { creatorUid, fromUid } = v.meta;
    return NextResponse.json({ ok: true, creatorUid, fromUid, amountCents: v.session.amount_total ?? 0 });
  } catch (e) {
    console.error("[tip-verify]", e);
    return NextResponse.json({ ok: false, error: "Verification failed" }, { status: 500 });
  }
}
