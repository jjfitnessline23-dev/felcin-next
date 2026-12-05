export const dynamic = "force-dynamic";
export const maxDuration = 120;
import { NextRequest, NextResponse } from "next/server";
import type { firestore } from "firebase-admin";
import { verifyToken, getAdminApp } from "@/lib/firebaseAdmin";
import { deleteUserCascade } from "@/lib/deleteUserCascade";
import { getStripe } from "@/lib/stripeServer";

async function deleteDocs(docs: firestore.QueryDocumentSnapshot[]) {
  if (!docs.length) return;
  const db = docs[0].ref.firestore;
  const CHUNK = 400;
  for (let i = 0; i < docs.length; i += CHUNK) {
    const batch = db.batch();
    docs.slice(i, i + CHUNK).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteStoragePrefix(bucket: any, prefix: string) {
  try {
    const [files] = await bucket.getFiles({ prefix });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await Promise.all(files.map((f: any) => f.delete().catch(() => {})));
  } catch {}
}

/**
 * Cancel every recurring Stripe charge the user has (monthly badge, Premium) BEFORE
 * their data — and with it the stored subscription ids — is deleted; otherwise a
 * deleted account keeps getting billed. Creator "subscriptions" are one-off 30-day
 * payments (no Stripe subscription), so there is nothing to cancel for those.
 */
async function cancelStripeSubscriptions(db: firestore.Firestore, uid: string): Promise<void> {
  const [userSnap, premiumSnap] = await Promise.all([
    db.doc(`users/${uid}`).get(),
    db.doc(`users/${uid}/settings/premium`).get(),
  ]);
  const ids = new Set<string>(
    [userSnap.data()?.badgeSubscriptionId, userSnap.data()?.premiumSubscriptionId, premiumSnap.data()?.subscriptionId]
      .filter((x): x is string => typeof x === "string" && x.startsWith("sub_")),
  );
  if (!ids.size) return;
  const stripe = getStripe();
  for (const id of ids) {
    try {
      await stripe.subscriptions.cancel(id);
    } catch (e: unknown) {
      const err = e as { code?: string; statusCode?: number; message?: string };
      // Already canceled / doesn't exist → fine. Anything else must abort the deletion
      // so we don't delete the only record of a subscription that's still billing.
      const gone = err?.code === "resource_missing" || err?.statusCode === 404 || /canceled/i.test(err?.message ?? "");
      if (!gone) throw e;
    }
  }
}

export async function DELETE(req: NextRequest) {
  const uid = await verifyToken(req.headers.get("authorization"));
  if (!uid) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const app = getAdminApp();
  if (!app) return NextResponse.json({ error: "Server error" }, { status: 500 });

  const db = app.firestore();
  const bucket = app.storage().bucket("felcin.firebasestorage.app");

  try {
    // 1. Stop billing first.
    if (process.env.STRIPE_SECRET_KEY) await cancelStripeSubscriptions(db, uid);
  } catch (e) {
    console.error("[delete-account] stripe cancel failed", uid, e);
    return NextResponse.json({ error: "Couldn't cancel your subscriptions — please try again or contact support." }, { status: 502 });
  }

  try {
    // 2. Authored content, follow edges (+ counter decrements on the other side), and
    //    the users/{uid} doc with ALL its subcollections.
    await deleteUserCascade(db, uid);

    // 3. Other top-level data owned by / addressed to the user.
    const [wills, capsules, chats, notifs] = await Promise.all([
      db.collection("wills").where("authorId", "==", uid).get(),
      db.collection("capsules").where("authorId", "==", uid).get(),
      db.collection("chats").where("participants", "array-contains", uid).get(),
      db.collection("notifications").where("toUid", "==", uid).get(),
    ]);
    await deleteDocs([...wills.docs, ...capsules.docs, ...notifs.docs]);
    for (const d of chats.docs) await db.recursiveDelete(d.ref);

    // 4. Storage files.
    await Promise.all([
      deleteStoragePrefix(bucket, `uploads/media/${uid}/`),
      deleteStoragePrefix(bucket, `uploads/avatars/${uid}/`),
      deleteStoragePrefix(bucket, `uploads/progress/${uid}/`),
      deleteStoragePrefix(bucket, `watermarked/${uid}/`),
      deleteStoragePrefix(bucket, `thumbnails/${uid}/`),
      deleteStoragePrefix(bucket, `ads/${uid}/`),
    ]);

    // 5. Finally the Firebase Auth account itself (the client can't: requires-recent-login).
    await app.auth().deleteUser(uid).catch((e: { code?: string }) => {
      if (e?.code !== "auth/user-not-found") throw e;
    });

    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[delete-account]", uid, e);
    return NextResponse.json({ error: "Account deletion failed — please try again." }, { status: 500 });
  }
}
