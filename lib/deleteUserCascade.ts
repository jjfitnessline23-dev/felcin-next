import admin from "firebase-admin";

export interface DeleteUserSummary {
  posts: number; reels: number; podcasts: number; ghostWorkouts: number;
  followingEdges: number; followerEdges: number;
}

/**
 * Admin-SDK cascade delete of a user: authored content (posts/reels/podcasts/ghostWorkouts
 * incl. their subcollection trees), reciprocal follow edges + count decrements on other
 * users, and the user doc + all its subcollections. Shared by /api/admin/delete-user and
 * /api/admin/remove-test-accounts so the cleanup logic stays in one place.
 *
 * NOT removed (bounded on purpose): individual comments/chat messages the user left on
 * other people's content — cosmetic leftovers, not access/security issues.
 */
export async function deleteUserCascade(
  db: FirebaseFirestore.Firestore,
  targetUid: string,
): Promise<DeleteUserSummary> {
  const summary: DeleteUserSummary = { posts: 0, reels: 0, podcasts: 0, ghostWorkouts: 0, followingEdges: 0, followerEdges: 0 };

  // 1. Authored content — recursiveDelete each so their comment/subcollection trees go too.
  for (const [col, field, key] of [
    ["posts", "authorId", "posts"],
    ["reels", "authorId", "reels"],
    ["podcasts", "hostId", "podcasts"],
    ["ghostWorkouts", "hostId", "ghostWorkouts"],
  ] as const) {
    const snap = await db.collection(col).where(field, "==", targetUid).get();
    for (const d of snap.docs) {
      await db.recursiveDelete(d.ref);
      summary[key]++;
    }
  }

  // 2a. This user followed others → remove their follower entry + decrement followersCount.
  const followingSnap = await db.collection(`users/${targetUid}/following`).get();
  for (const d of followingSnap.docs) {
    const targetId = d.id;
    await db.doc(`users/${targetId}/followers/${targetUid}`).delete().catch(() => {});
    await db.doc(`users/${targetId}`).set(
      { followersCount: admin.firestore.FieldValue.increment(-1) }, { merge: true }
    ).catch(() => {});
    summary.followingEdges++;
  }

  // 2b. Others followed this user → remove their following mirror + decrement followingCount.
  const followersSnap = await db.collection(`users/${targetUid}/followers`).get();
  for (const d of followersSnap.docs) {
    const followerId = d.id;
    await db.doc(`users/${followerId}/following/${targetUid}`).delete().catch(() => {});
    await db.doc(`users/${followerId}`).set(
      { followingCount: admin.firestore.FieldValue.increment(-1) }, { merge: true }
    ).catch(() => {});
    summary.followerEdges++;
  }

  // 3. The user doc + every subcollection in one recursive sweep.
  await db.recursiveDelete(db.doc(`users/${targetUid}`));

  return summary;
}
