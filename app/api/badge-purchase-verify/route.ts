export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { loadPaidSession, sessionCtx } from "@/lib/verifyCheckout";
import { fulfilPayment, grantSubscriptionFromSession } from "@/lib/fulfilment";

// Redirect-back confirmation for a self-purchased profile badge.
//  - subscription mode (badge-subscribe, current): grant only while the Stripe
//    subscription is active, so a stale session can't re-grant after cancellation.
//  - payment mode (legacy one-time badge-purchase): idempotent one-off fulfilment.
export async function GET(req: NextRequest) {
  try {
    const v = await loadPaidSession(req, req.nextUrl.searchParams.get("session_id"));
    if (!v.ok) return v.response;
    if (!v.meta.badgeId) return NextResponse.json({ error: "Not a badge purchase" }, { status: 400 });
    if (v.session.mode === "subscription") {
      const r = await grantSubscriptionFromSession(v.stripe, v.session);
      if (!r.ok) return NextResponse.json({ ok: false, error: "Subscription is not active" }, { status: 402 });
    } else {
      await fulfilPayment(v.meta, sessionCtx(v.session));
    }
    return NextResponse.json({ ok: true, uid: v.callerUid, badgeId: v.meta.badgeId });
  } catch (e) {
    console.error("[badge-purchase-verify]", e);
    return NextResponse.json({ ok: false, error: "Verification failed" }, { status: 500 });
  }
}
