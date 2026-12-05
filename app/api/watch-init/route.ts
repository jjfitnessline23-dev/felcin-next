export const dynamic = "force-dynamic";
import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAdminApp } from "@/lib/firebaseAdmin";
import { rateLimit } from "@/lib/rateLimit";
import { clientIp } from "@/lib/watchAuth";

export async function POST(req: NextRequest) {
  try {
    if (!(await rateLimit(`watch-init:${clientIp(req)}`, 10, 60_000))) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const app = getAdminApp();
    if (!app) return NextResponse.json({ error: "Server error" }, { status: 500 });

    const db = app.firestore();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    // Cryptographically random 6-digit code; create() fails if the id is already taken,
    // so a live pairing can never be overwritten — retry with a fresh code.
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = String(crypto.randomInt(100000, 1000000));
      try {
        await db.collection("watchPairings").doc(code).create({
          uid: null,
          createdAt: new Date(),
          expiresAt,
        });
        return NextResponse.json({ code });
      } catch { /* collision — try another code */ }
    }
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  } catch {
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
