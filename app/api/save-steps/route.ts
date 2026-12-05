export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { getAdminApp } from "@/lib/firebaseAdmin";
import { rateLimit } from "@/lib/rateLimit";
import { resolveWatchUid } from "@/lib/watchAuth";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    const { steps, date } = body;

    // uid comes from the per-pairing Bearer token (or, while allowed, the legacy secret).
    const uid = await resolveWatchUid(req, body);
    if (!uid) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // date is used as a doc id — any short string without a path separator.
    if (typeof date !== "string" || !date || date.length > 32 || date.includes("/") ||
        typeof steps !== "number" || !Number.isFinite(steps) || steps < 0 || steps > 500_000) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    if (!(await rateLimit(`save-steps:${uid}`, 60, 60_000))) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const app = getAdminApp();
    if (!app) return NextResponse.json({ error: "Server error" }, { status: 500 });

    await app.firestore()
      .collection("users").doc(uid)
      .collection("steps").doc(date)
      .set({ steps: Math.round(steps), date, updatedAt: new Date() }, { merge: true });

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[save-steps]", e);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
