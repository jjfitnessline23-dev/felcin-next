export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { loadPaidSession, sessionCtx } from "@/lib/verifyCheckout";
import { classifyPayment, fulfilPayment } from "@/lib/fulfilment";

// Redirect-back confirmation for a supporter-gifted creator badge (badge-checkout).
export async function GET(req: NextRequest) {
  try {
    const v = await loadPaidSession(req, req.nextUrl.searchParams.get("session_id"));
    if (!v.ok) return v.response;
    if (classifyPayment(v.meta) !== "badge_gift") return NextResponse.json({ error: "Not a badge gift" }, { status: 400 });
    await fulfilPayment(v.meta, sessionCtx(v.session));
    const meta = v.meta;
    return NextResponse.json({
      ok: true,
      tier: meta.tier ?? "",
      fromUid: meta.fromUid ?? "",
      toUid: meta.toUid ?? "",
      message: meta.message ?? "",
      amountCents: v.session.amount_total ?? 0,
      sessionId: v.session.id,
    });
  } catch (e) {
    console.error("[badge-verify]", e);
    return NextResponse.json({ ok: false, error: "Verification failed" }, { status: 500 });
  }
}
