export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { getAdminApp } from "@/lib/firebaseAdmin";
import { rateLimit } from "@/lib/rateLimit";
import { newWatchToken, sha256Hex } from "@/lib/watchAuth";

class ClaimError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function POST(req: NextRequest) {
  try {
    const auth = req.headers.get("authorization") ?? "";
    const idToken = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!idToken) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const app = getAdminApp();
    if (!app) return NextResponse.json({ error: "Server error" }, { status: 500 });

    let uid: string;
    try { uid = (await app.auth().verifyIdToken(idToken)).uid; }
    catch { return NextResponse.json({ error: "Unauthorized" }, { status: 401 }); }

    // Brute-forcing 6-digit codes must be impractical.
    if (!(await rateLimit(`watch-claim:${uid}`, 10, 10 * 60_000))) {
      return NextResponse.json({ error: "Too many attempts — try again in a few minutes" }, { status: 429 });
    }

    const { code } = await req.json().catch(() => ({}));
    if (typeof code !== "string" && typeof code !== "number") {
      return NextResponse.json({ error: "Missing code" }, { status: 400 });
    }
    const codeStr = String(code).trim();
    if (!/^\d{6}$/.test(codeStr)) return NextResponse.json({ error: "Invalid code" }, { status: 404 });

    const db = app.firestore();
    const pairingRef = db.collection("watchPairings").doc(codeStr);
    // Raw token goes to a rules-locked side doc (no client access) until the Watch
    // collects it once via /api/watch-poll; only its hash is kept long-term.
    const secretRef = db.collection("watchPairingSecrets").doc(codeStr);
    const token = newWatchToken();
    const tokenRef = db.collection("watchTokens").doc(sha256Hex(token));

    try {
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(pairingRef);
        if (!snap.exists) throw new ClaimError(404, "Invalid code");
        const data = snap.data()!;
        if (data.expiresAt?.toDate?.() < new Date()) {
          throw new ClaimError(410, "Code expired — get a new one on your Watch");
        }
        if (data.uid) throw new ClaimError(409, "This code has already been used — get a new one on your Watch");
        tx.update(pairingRef, { uid, claimedAt: new Date() });
        tx.set(secretRef, { token, uid, createdAt: new Date(), expiresAt: data.expiresAt });
        tx.set(tokenRef, { uid, code: codeStr, createdAt: new Date() });
      });
    } catch (e) {
      if (e instanceof ClaimError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
