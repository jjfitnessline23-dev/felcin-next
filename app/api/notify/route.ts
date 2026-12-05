export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import admin from "firebase-admin";
import { rateLimit } from "@/lib/rateLimit";

function getAdmin() {
  if (admin.apps.length) return admin;
  const sa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!sa) return null;
  try {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(sa)) });
    return admin;
  } catch { return null; }
}

async function verifyToken(req: NextRequest, app: typeof admin) {
  const token = req.headers.get("authorization")?.replace("Bearer ", "").trim();
  if (!token) return null;
  try { return await app.auth().verifyIdToken(token); } catch { return null; }
}

const TYPES = new Set(["like", "comment", "follow", "repost", "message", "tip", "subscribe"]);
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 128 && !v.includes("/");

export async function POST(req: NextRequest) {
  const app = getAdmin();
  if (!app) return NextResponse.json({ ok: false });

  const caller = await verifyToken(req, app);
  if (!caller) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });

  // Each call can push to a stranger's phone — cap per sender.
  if (!(await rateLimit(`notify:${caller.uid}`, 30, 60_000))) {
    return NextResponse.json({ ok: false, error: "rate limited" }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const { recipientUid, type, postId, isReel, message } = body ?? {};
  if (!isId(recipientUid) || typeof type !== "string" || !TYPES.has(type)) return NextResponse.json({ ok: false }, { status: 400 });
  if (recipientUid === caller.uid) return NextResponse.json({ ok: false });

  // The sender is always the caller. A different claimed senderId is rejected.
  if (body?.senderId && body.senderId !== caller.uid) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  const senderId = caller.uid;
  const safePostId = isId(postId) ? postId : "";
  const safeMessage = typeof message === "string" ? message.slice(0, 120) : "";

  try {
    const db = app.firestore();

    // Sender name comes from the caller's own profile server-side, never from the body,
    // so a push can't impersonate someone else ("Felcin Support: ...").
    let senderName = "Someone";
    try {
      const prof = await db.doc(`users/${senderId}/public/profile`).get();
      const n = prof.data()?.displayName || prof.data()?.username || caller.name;
      if (typeof n === "string" && n.trim()) senderName = n.trim().slice(0, 50);
    } catch { /* keep default */ }

    // Respect the recipient's notification preferences (Settings). Only the server can
    // read another user's private settings, so this is where the toggles take effect.
    // Important/transactional types (message, tip, subscribe) are never suppressed.
    const prefKey: Record<string, string> = {
      like: "notifLikes", comment: "notifComments", follow: "notifFollows",
      repost: "notifReposts", live: "notifLive",
    };
    const key = prefKey[type];
    if (key) {
      const prefSnap = await db.doc(`users/${recipientUid}/settings/preferences`).get();
      if (prefSnap.exists && prefSnap.data()?.[key] === false) {
        return NextResponse.json({ ok: false, reason: "muted by preference" });
      }
    }

    const tokenDoc = await db.doc(`users/${recipientUid}/pushTokens/web`).get();
    if (!tokenDoc.exists) return NextResponse.json({ ok: false, reason: "no token" });

    const { fcmToken } = tokenDoc.data() || {};
    if (!fcmToken) return NextResponse.json({ ok: false, reason: "no fcm token" });

    const titles: Record<string, string> = {
      like: "New Like",
      comment: "New Comment",
      follow: "New Follower",
      repost: "New Repost",
      message: "New Message",
      tip: "New Tip",
      subscribe: "New Subscriber",
    };
    const bodies: Record<string, string> = {
      like: `${senderName} liked your post`,
      comment: `${senderName} commented on your post`,
      follow: `${senderName} started following you`,
      repost: `${senderName} reposted your reel`,
      message: safeMessage ? `${senderName}: ${safeMessage}` : `${senderName} sent you a message`,
      tip: `${senderName} sent you a tip`,
      subscribe: `${senderName} subscribed to you`,
    };

    const link = type === "message"
      ? `https://felcin.com/private-chats?uid=${encodeURIComponent(senderId)}`
      : safePostId
        ? `https://felcin.com/comments?postId=${encodeURIComponent(safePostId)}${isReel ? "&type=reel" : ""}`
        : "https://felcin.com/";

    await app.messaging().send({
      token: fcmToken,
      data: {
        type,
        postId: safePostId,
        url: link,
        title: titles[type] || "Felcin",
        body: bodies[type] || `${senderName} interacted with you`,
        icon: "/static/logo-nav.svg",
      },
      webpush: {
        fcmOptions: { link },
      },
    });

    return NextResponse.json({ ok: true });
  } catch (e: unknown) {
    console.error("[notify]", e);
    return NextResponse.json({ ok: false, error: "failed" });
  }
}
