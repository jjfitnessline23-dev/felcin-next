export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { loadPaidSession, sessionCtx } from "@/lib/verifyCheckout";
import { classifyPayment, fulfilPayment } from "@/lib/fulfilment";

// Redirect-back confirmation for a live-stream gift. The stream gift entry
// (streams/{id}/gifts/{sessionId}) and the creator earnings row are written
// server-side, idempotently with the webhook.
export async function GET(req: NextRequest) {
  try {
    const v = await loadPaidSession(req, req.nextUrl.searchParams.get("session_id"));
    if (!v.ok) return v.response;
    if (classifyPayment(v.meta) !== "gift") return NextResponse.json({ error: "Not a gift purchase" }, { status: 400 });
    await fulfilPayment(v.meta, sessionCtx(v.session));
    const meta = v.meta;
    return NextResponse.json({
      ok: true,
      giftType: meta.giftType ?? "",
      giftEmoji: meta.giftEmoji ?? "",
      streamId: meta.streamId ?? "",
      fromUid: meta.fromUid ?? "",
      hostId: meta.hostId ?? "",
      priceUsd: parseInt(meta.priceUsd ?? "0", 10),
      creatorShareUsd: parseInt(meta.creatorShareUsd ?? "0", 10),
      sessionId: v.session.id,
    });
  } catch (e) {
    console.error("[gift-verify]", e);
    return NextResponse.json({ ok: false, error: "Verification failed" }, { status: 500 });
  }
}
