export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { loadPaidSession, sessionCtx } from "@/lib/verifyCheckout";
import { classifyPayment, fulfilPayment } from "@/lib/fulfilment";

// Redirect-back confirmation for a post boost. Applying the boost is idempotent: the
// post records boostSessionId, so a replayed session id can't re-boost (or extend) it.
export async function GET(req: NextRequest) {
  try {
    const v = await loadPaidSession(req, req.nextUrl.searchParams.get("session_id"));
    if (!v.ok) return v.response;
    if (classifyPayment(v.meta) !== "boost") return NextResponse.json({ error: "Not a boost purchase" }, { status: 400 });
    await fulfilPayment(v.meta, sessionCtx(v.session));
    const { postId, tier, reach, days } = v.meta;
    return NextResponse.json({ ok: true, postId, tier, reach: parseInt(reach || "0", 10), days: parseInt(days || "0", 10), sessionId: v.session.id });
  } catch (e) {
    console.error("[boost-verify]", e);
    return NextResponse.json({ ok: false, error: "Verification failed" }, { status: 500 });
  }
}
