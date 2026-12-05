export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { loadPaidSession, sessionCtx } from "@/lib/verifyCheckout";
import { classifyPayment, fulfilPayment } from "@/lib/fulfilment";

// Redirect-back confirmation for a creator subscription (30-day pass). Writes the
// buyer's subscriptions/{creator} doc, the creator's subscribers/{buyer} doc and the
// earnings row server-side, idempotently with the webhook.
export async function GET(req: NextRequest) {
  try {
    const v = await loadPaidSession(req, req.nextUrl.searchParams.get("session_id"));
    if (!v.ok) return v.response;
    if (classifyPayment(v.meta) !== "subscription") return NextResponse.json({ error: "Not a subscription purchase" }, { status: 400 });
    await fulfilPayment(v.meta, sessionCtx(v.session));
    const { buyerUid, creatorUid, tier } = v.meta;
    return NextResponse.json({ ok: true, buyerUid, creatorUid, tier, amountCents: v.session.amount_total ?? 0 });
  } catch (e) {
    console.error("[subscribe-verify]", e);
    return NextResponse.json({ ok: false, error: "Verification failed" }, { status: 500 });
  }
}
