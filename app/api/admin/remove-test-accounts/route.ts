/**
 * One-shot cleanup (admin item 5): remove the test/demo accounts the admin review flagged.
 *
 * Defaults to DRY_RUN — lists exactly which accounts WOULD be deleted (name + uid) and
 * touches nothing. Pass { apply: true } to actually cascade-delete them (shared
 * deleteUserCascade: authored content + follow edges + user tree).
 *
 * Scoped by EXACT displayName to the six flagged accounts, and hard-guarded so it can never
 * touch an owner or a keep-listed account (Applereview owns a real post; the two "Apple"
 * accounts are kept). Auth: PAYOUT_SECRET bearer OR a signed-in owner's ID token.
 */
export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { getAdminApp, verifyToken } from "@/lib/firebaseAdmin";
import { deleteUserCascade } from "@/lib/deleteUserCascade";

const OWNER_UIDS = ["GnpVhd5SRMQGxm0lExe5Ycd6btf2", "FoQAHsSnbdeHayMSl85wR5EliYm1"];

// Exact displayNames flagged as test/demo accounts (admin review, 23 Nov 2026).
const TEST_NAMES = ["Prueba 1", "Probe 1794954002", "Logintest", "Demo User", "Paymnl Test", "r/RedditStories"];
// Never delete these even if a name somehow matches.
const KEEP_NAMES = ["Applereview", "Apple"];

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  const secret = process.env.PAYOUT_SECRET;
  const secretOk = !!secret
    && auth.length === `Bearer ${secret}`.length
    && timingSafeEqual(Buffer.from(auth), Buffer.from(`Bearer ${secret}`));
  const callerUid = secretOk ? null : await verifyToken(auth);
  const ownerOk = !!callerUid && OWNER_UIDS.includes(callerUid);
  if (!secretOk && !ownerOk) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const app = getAdminApp();
  if (!app) return NextResponse.json({ error: "Firebase Admin not configured" }, { status: 500 });
  const db = app.firestore();

  const body = await req.json().catch(() => ({}));
  const apply = body?.apply === true;

  const usersSnap = await db.collection("users").get();
  const matches: { uid: string; name: string }[] = [];
  for (const d of usersSnap.docs) {
    if (OWNER_UIDS.includes(d.id)) continue;                 // never an owner
    const name = String(d.data()?.displayName ?? "").trim();
    if (KEEP_NAMES.includes(name)) continue;                 // never a keep-listed account
    if (TEST_NAMES.includes(name)) matches.push({ uid: d.id, name });
  }

  const results: { uid: string; name: string; deleted?: unknown; error?: string }[] = [];
  if (apply) {
    for (const m of matches) {
      try {
        const deleted = await deleteUserCascade(db, m.uid);
        results.push({ ...m, deleted });
      } catch (e) {
        results.push({ ...m, error: (e as Error).message });
      }
    }
  }

  return NextResponse.json({
    ok: true,
    mode: apply ? "APPLIED" : "DRY_RUN",
    matched: matches.length,
    accounts: apply ? results : matches,
    // Surface which target names were NOT found, so an already-deleted / renamed account is obvious.
    notFound: TEST_NAMES.filter((n) => !matches.some((m) => m.name === n)),
  });
}
