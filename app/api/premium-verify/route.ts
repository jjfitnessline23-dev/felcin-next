export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { loadPaidSession } from "@/lib/verifyCheckout";
import { grantSubscriptionFromSession } from "@/lib/fulfilment";

// Redirect-back confirmation for Premium. Grants only while the Stripe subscription is
// active — an old session replayed after cancellation can't re-grant Premium.
export async function GET(req: NextRequest) {
  try {
    const v = await loadPaidSession(req, req.nextUrl.searchParams.get("session_id"));
    if (!v.ok) return v.response;
    if (v.session.mode !== "subscription" || !v.meta.plan) {
      return NextResponse.json({ error: "Not a Premium purchase" }, { status: 400 });
    }
    const r = await grantSubscriptionFromSession(v.stripe, v.session);
    if (!r.ok) return NextResponse.json({ ok: false, error: "Subscription is not active" }, { status: 402 });
    return NextResponse.json({ ok: true, uid: v.callerUid, plan: v.meta.plan });
  } catch (e) {
    console.error("[premium-verify]", e);
    return NextResponse.json({ ok: false, error: "Verification failed" }, { status: 500 });
  }
}
