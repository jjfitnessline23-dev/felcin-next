export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { loadPaidSession, sessionCtx } from "@/lib/verifyCheckout";
import { classifyPayment, fulfilPayment } from "@/lib/fulfilment";

// Redirect-back confirmation for an ad purchase. The ad doc is created SERVER-SIDE
// from the Checkout Session metadata (ads/{sessionId}, idempotent with the webhook) —
// the client no longer writes ads at all.
export async function GET(req: NextRequest) {
  try {
    const v = await loadPaidSession(req, req.nextUrl.searchParams.get("session_id"));
    if (!v.ok) return v.response;
    if (classifyPayment(v.meta) !== "ad") return NextResponse.json({ error: "Not an ad purchase" }, { status: 400 });
    await fulfilPayment(v.meta, sessionCtx(v.session));
    return NextResponse.json({ ok: true, adId: v.session.id, title: v.meta.title ?? "", days: parseInt(v.meta.days || "0", 10) });
  } catch (e) {
    console.error("[ad-verify]", e);
    return NextResponse.json({ ok: false, error: "Verification failed" }, { status: 500 });
  }
}
