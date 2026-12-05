export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { loadPaidSession, sessionCtx } from "@/lib/verifyCheckout";
import { classifyPayment, fulfilPayment } from "@/lib/fulfilment";

// Redirect-back confirmation for a pay-per-view unlock (posts, reels, ghostWorkouts).
// Writes {col}/{postId}/ppvUnlocks/{uid} (what the client + ppvMedia rule check) and an
// idempotent earnings row — same code path as the webhook.
export async function GET(req: NextRequest) {
  try {
    const v = await loadPaidSession(req, req.nextUrl.searchParams.get("session_id"));
    if (!v.ok) return v.response;
    if (classifyPayment(v.meta) !== "ppv") return NextResponse.json({ error: "Not a PPV purchase" }, { status: 400 });
    await fulfilPayment(v.meta, sessionCtx(v.session));
    const { postId, fromUid, col } = v.meta;
    return NextResponse.json({ ok: true, postId, col: col || "posts", fromUid });
  } catch (e) {
    console.error("[ppv-verify]", e);
    return NextResponse.json({ ok: false, error: "Verification failed" }, { status: 500 });
  }
}
