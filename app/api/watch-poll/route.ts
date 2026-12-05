export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { getAdminApp } from "@/lib/firebaseAdmin";
import { rateLimit } from "@/lib/rateLimit";
import { clientIp } from "@/lib/watchAuth";

export async function GET(req: NextRequest) {
  try {
    const code = new URL(req.url).searchParams.get("code") ?? "";
    if (!code) return NextResponse.json({ error: "Missing code" }, { status: 400 });
    if (!/^\d{6}$/.test(code)) return NextResponse.json({ error: "Invalid code" }, { status: 404 });

    // The Watch polls every few seconds for up to 10 minutes; this only stops code scanning.
    if (!(await rateLimit(`watch-poll:${clientIp(req)}`, 60, 60_000))) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const app = getAdminApp();
    if (!app) return NextResponse.json({ error: "Server error" }, { status: 500 });
    const db = app.firestore();

    const snap = await db.collection("watchPairings").doc(code).get();
    if (!snap.exists) return NextResponse.json({ error: "Invalid code" }, { status: 404 });

    const data = snap.data()!;
    if (data.expiresAt.toDate() < new Date()) {
      return NextResponse.json({ expired: true });
    }
    if (data.uid) {
      // Hand the per-pairing sync token to the Watch exactly once, then delete it.
      // (Older Watch builds ignore `token` and keep using the legacy shared secret.)
      const secretRef = db.collection("watchPairingSecrets").doc(code);
      const token = await db.runTransaction(async (tx) => {
        const s = await tx.get(secretRef);
        if (!s.exists) return null;
        tx.delete(secretRef);
        return (s.data()?.token as string) ?? null;
      }).catch(() => null);
      return NextResponse.json(token ? { uid: data.uid, token } : { uid: data.uid });
    }
    return NextResponse.json({ pending: true });
  } catch {
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
