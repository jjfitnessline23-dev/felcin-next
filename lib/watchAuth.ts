import "server-only";
import crypto from "crypto";
import type { NextRequest } from "next/server";
import { getAdminApp } from "@/lib/firebaseAdmin";

// Apple Watch sync auth.
//
// New flow: when a pairing code is claimed, the server mints a random per-pairing
// token. Only its sha256 is stored (watchTokens/{hash} → { uid }); the raw token is
// handed to the Watch exactly once via /api/watch-poll. The Watch then sends
// `Authorization: Bearer <token>` and the uid is derived from the token server-side.
//
// Legacy flow: the shipped Watch app sends { uid, secret: WATCH_SYNC_SECRET } in the
// body. That trusts a client-supplied uid behind one shared secret, so it is only
// accepted while WATCH_ALLOW_LEGACY_SECRET is not "false" (default: allowed, so the
// App Store build keeps working). Flip it to "false" once the updated Watch app ships.

export function sha256Hex(s: string): string {
  return crypto.createHash("sha256").update(s).digest("hex");
}

export function newWatchToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

function legacyAllowed(): boolean {
  return process.env.WATCH_ALLOW_LEGACY_SECRET !== "false";
}

function isValidUid(uid: unknown): uid is string {
  return typeof uid === "string" && uid.length > 0 && uid.length <= 128 && !uid.includes("/");
}

/** Resolve the uid for a Watch sync request, or null if unauthenticated. */
export async function resolveWatchUid(
  req: NextRequest,
  body: { uid?: unknown; secret?: unknown },
): Promise<string | null> {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (bearer) {
    const app = getAdminApp();
    if (!app) return null;
    try {
      const snap = await app.firestore().collection("watchTokens").doc(sha256Hex(bearer)).get();
      const uid = snap.exists ? snap.data()?.uid : null;
      if (snap.exists && snap.data()?.revoked !== true && isValidUid(uid)) return uid;
    } catch { /* fall through */ }
    return null;
  }

  if (!legacyAllowed()) return null;
  const expected = process.env.WATCH_SYNC_SECRET;
  if (!expected || typeof body.secret !== "string") return null;
  const a = Buffer.from(body.secret);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return isValidUid(body.uid) ? body.uid : null;
}

export function clientIp(req: NextRequest): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
}
