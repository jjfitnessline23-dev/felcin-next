/**
 * Admin cascade user-delete. The admin panel used to delete only the user's root doc +
 * public profile client-side, leaving their posts/reels/podcasts, their subcollections,
 * and their follow edges on OTHER users orphaned (stale followersCount, ghost authors on
 * old content). This route (owner-verified, Admin SDK) removes:
 *   - authored content: posts, reels, podcasts, ghostWorkouts (recursively, incl. their subcollections)
 *   - reciprocal follow edges on other users + the matching followersCount/followingCount decrements
 *   - the user doc itself and ALL its subcollections (recursiveDelete)
 *
 * NOT removed (bounded on purpose — note for future): individual comments the user left
 * on other people's posts/reels (scattered across subcollections) and chat messages. Those
 * are cosmetic leftovers, not access/security issues.
 */
export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { verifyToken, getAdminApp } from "@/lib/firebaseAdmin";
import { deleteUserCascade } from "@/lib/deleteUserCascade";

const OWNER_UIDS = ["GnpVhd5SRMQGxm0lExe5Ycd6btf2", "FoQAHsSnbdeHayMSl85wR5EliYm1"];

export async function POST(req: NextRequest) {
  const callerUid = await verifyToken(req.headers.get("authorization"));
  if (!callerUid || !OWNER_UIDS.includes(callerUid)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const targetUid: string | undefined = body?.targetUid;
  if (!targetUid) return NextResponse.json({ error: "Missing targetUid" }, { status: 400 });
  if (OWNER_UIDS.includes(targetUid)) return NextResponse.json({ error: "Refusing to delete an owner account" }, { status: 400 });

  const app = getAdminApp();
  if (!app) return NextResponse.json({ error: "Server not configured" }, { status: 500 });

  const summary = await deleteUserCascade(app.firestore(), targetUid);
  return NextResponse.json({ ok: true, targetUid, deleted: summary });
}
