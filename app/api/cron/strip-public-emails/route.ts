export const dynamic = "force-dynamic";
export const maxDuration = 300;
import { NextRequest, NextResponse } from "next/server";
import admin from "firebase-admin";

// Hourly privacy sweep. Emails belong in users/{uid}/settings/private only.
// Older client code wrote the user's own email onto
// users/{uid} and users/{uid}/public/profile (the public profile is world-readable).
// The rules now forbid that (see emailWriteOk in firestore.rules).
// This job moves any such email into settings/private and deletes the readable copies.

function getAdmin() {
  if (admin.apps.length) return admin;
  const sa = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!sa) return null;
  try {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(sa)) });
    return admin;
  } catch { return null; }
}

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
}

const PAGE = 400;

async function sweep(): Promise<{ body: Record<string, unknown>; status: number }> {
  const app = getAdmin();
  if (!app) return { body: { error: "Firebase not configured" }, status: 500 };
  const db = app.firestore();
  const del = admin.firestore.FieldValue.delete();
  let publicCleaned = 0, rootCleaned = 0, failed = 0;

  // Two passes: public profiles (collection group) and root user docs.
  const sources = [
    { name: "public", query: () => db.collectionGroup("public").where("email", ">", "").limit(PAGE) },
    { name: "root", query: () => db.collection("users").where("email", ">", "").limit(PAGE) },
  ];

  for (const src of sources) {
    // Each pass removes the field, so re-running the same query advances naturally.
    for (let round = 0; round < 25; round++) {
      const snap = await src.query().get();
      if (snap.empty) break;
      for (const d of snap.docs) {
        try {
          const email = d.get("email");
          const userRef = src.name === "public" ? d.ref.parent.parent : d.ref;
          if (!userRef) continue;
          const privRef = userRef.collection("settings").doc("private");
          await db.runTransaction(async (tx) => {
            const priv = await tx.get(privRef);
            if (typeof email === "string" && email && !priv.get("email")) {
              tx.set(privRef, { email }, { merge: true });
            }
            tx.update(d.ref, { email: del });
          });
          if (src.name === "public") publicCleaned++; else rootCleaned++;
        } catch (err) {
          failed++;
          console.error("strip-public-emails", d.ref.path, err);
        }
      }
      if (snap.size < PAGE) break;
    }
  }
  return { body: { ok: true, publicCleaned, rootCleaned, failed }, status: 200 };
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const r = await sweep();
  console.log("strip-public-emails", JSON.stringify(r.body));
  return NextResponse.json(r.body, { status: r.status });
}

export async function POST(req: NextRequest) {
  return GET(req);
}
