export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { getAdminApp } from "@/lib/firebaseAdmin";
import { rateLimit } from "@/lib/rateLimit";
import { resolveWatchUid } from "@/lib/watchAuth";

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 });
    const { distance, duration, avgPace, coordinates, name, activityType, calories, heartRate } = body;

    // uid comes from the per-pairing Bearer token (or, while allowed, the legacy secret).
    const uid = await resolveWatchUid(req, body);
    if (!uid) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    if (typeof distance !== "number" || !Number.isFinite(distance) || distance < 0 ||
        typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }
    // Keep the doc well under Firestore's 1 MiB limit.
    if (coordinates != null && (!Array.isArray(coordinates) || coordinates.length > 20_000)) {
      return NextResponse.json({ error: "Invalid coordinates" }, { status: 400 });
    }

    if (!(await rateLimit(`save-watch-run:${uid}`, 20, 60_000))) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const app = getAdminApp();
    if (!app) return NextResponse.json({ error: "Server error" }, { status: 500 });

    const db = app.firestore();

    // Load existing runs to calculate PRs
    const col = activityType === "cycle" ? "cyclingRoutes" : "runningRoutes";
    const existing = await db.collection("users").doc(uid).collection(col).limit(500).get();
    const routes = existing.docs.map(d => d.data());

    const maxDist  = routes.reduce((m, r) => Math.max(m, r.distance || 0), 0);
    const bestPace = routes.filter(r => r.avgPace > 0 && r.distance >= 500)
                           .reduce((m, r) => Math.min(m, r.avgPace), Infinity);

    const pace = num(avgPace);
    const isDistancePR = distance > 100 && distance > maxDist;
    const isPacePR     = distance >= 500 && pace > 0 && pace < bestPace;

    const docData = {
      distance,
      duration,
      avgPace:      pace,
      name:         typeof name === "string" && name.trim() ? name.slice(0, 100) : "Watch Run",
      coordinates:  coordinates || [],
      date:         new Date(),
      isDistancePR,
      isPacePR,
      source:       "apple_watch",
      calories:     num(calories),
      heartRate:    num(heartRate),
      activityType: activityType === "cycle" ? "cycle" : (typeof activityType === "string" ? activityType.slice(0, 20) : "run"),
    };

    const ref = await db.collection("users").doc(uid).collection(col).add(docData);

    return NextResponse.json({ ok: true, id: ref.id, isDistancePR, isPacePR });
  } catch (e) {
    console.error("[save-watch-run]", e);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
