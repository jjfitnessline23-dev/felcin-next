/**
 * One-time (re-runnable) cleanup of existing workoutLogs data quality (admin item 8).
 *
 * Defaults to DRY_RUN — it only reports what it WOULD change and mutates nothing. Pass
 * { apply: true } in the body to actually write. Safe, deterministic operations only:
 *   • Fix common exercise-name typos (Soulder→Shoulder, Dumbell→Dumbbell, Bicep→Biceps,
 *     Tricep→Triceps), trim whitespace, cap length at 120 chars.
 *   • Clamp impossible numbers: weight > 1000 kg or reps > 1000 (matches the entry-time
 *     limits added to the workout logger). Negatives/NaN → 0.
 * It does NOT guess-correct implausible-but-possible weights (e.g. a 370 kg chest press) —
 * the intended value is unknown, so those are only FLAGGED in the report for a human.
 *
 * Auth: PAYOUT_SECRET bearer OR a signed-in owner's Firebase ID token (admin-panel button).
 */
export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { getAdminApp, verifyToken } from "@/lib/firebaseAdmin";

const OWNER_UIDS = ["GnpVhd5SRMQGxm0lExe5Ycd6btf2", "FoQAHsSnbdeHayMSl85wR5EliYm1"];

const MAX_WEIGHT_KG = 1000;
const MAX_REPS = 1000;
const FLAG_WEIGHT_KG = 300; // plausible human lifts rarely exceed this — flag for review, don't change

// Deterministic, word-boundary typo fixes (case-insensitive). \bbicep\b never matches
// "biceps" (the trailing "s" removes the boundary), so correct spellings are left alone.
const NAME_FIXES: [RegExp, string][] = [
  [/\bsoulder\b/gi, "Shoulder"],
  [/\bdumbell\b/gi, "Dumbbell"],
  [/\bbicep\b/gi, "Biceps"],
  [/\btricep\b/gi, "Triceps"],
];

function fixName(raw: unknown): string {
  let n = String(raw ?? "").trim().slice(0, 120);
  for (const [re, to] of NAME_FIXES) n = n.replace(re, to);
  return n;
}

const clampInt = (v: unknown, max: number) => {
  const n = Number(v);
  return Math.min(max, Math.max(0, Number.isFinite(n) ? Math.round(n) : 0));
};
const clampNum = (v: unknown, max: number) => {
  const n = Number(v);
  return Math.min(max, Math.max(0, Number.isFinite(n) ? n : 0));
};

export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  const secret = process.env.PAYOUT_SECRET;
  const secretOk = !!secret
    && auth.length === `Bearer ${secret}`.length
    && timingSafeEqual(Buffer.from(auth), Buffer.from(`Bearer ${secret}`));
  const callerUid = secretOk ? null : await verifyToken(auth);
  const ownerOk = !!callerUid && OWNER_UIDS.includes(callerUid);
  if (!secretOk && !ownerOk) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const app = getAdminApp();
  if (!app) return NextResponse.json({ error: "Firebase Admin not configured" }, { status: 500 });
  const db = app.firestore();

  const body = await req.json().catch(() => ({}));
  const apply = body?.apply === true;

  const snap = await db.collectionGroup("workoutLogs").limit(5000).get();

  let logsChanged = 0, nameFixes = 0, weightClamps = 0, repClamps = 0;
  const nameSamples: string[] = [];
  const flagged: { path: string; name: string; weightKg: number }[] = [];
  const errors: string[] = [];

  for (const docSnap of snap.docs) {
    try {
      const data = docSnap.data();
      const exercises = Array.isArray(data.exercises) ? data.exercises : [];
      let changed = false;

      const cleaned = exercises.map((ex: Record<string, unknown>) => {
        const out: Record<string, unknown> = { ...ex };

        const newName = fixName(ex.name);
        if (newName !== ex.name) {
          if (nameSamples.length < 20) nameSamples.push(`"${ex.name}" → "${newName}"`);
          nameFixes++; changed = true;
          out.name = newName;
        }

        const sets = Array.isArray(ex.sets) ? ex.sets : [];
        out.sets = sets.map((s: Record<string, unknown>) => {
          const reps = clampInt(s.reps, MAX_REPS);
          const weight = clampNum(s.weight, MAX_WEIGHT_KG);
          if (reps !== s.reps) { repClamps++; changed = true; }
          if (weight !== s.weight) { weightClamps++; changed = true; }
          if (weight > FLAG_WEIGHT_KG && flagged.length < 50) {
            flagged.push({ path: docSnap.ref.path, name: String(out.name ?? ex.name ?? ""), weightKg: weight });
          }
          return { ...s, reps, weight };
        });

        return out;
      });

      if (changed) {
        logsChanged++;
        if (apply) await docSnap.ref.set({ exercises: cleaned }, { merge: true });
      }
    } catch (e: unknown) {
      errors.push(`${docSnap.ref.path}: ${(e as Error).message}`);
    }
  }

  return NextResponse.json({
    ok: true,
    mode: apply ? "APPLIED" : "DRY_RUN",
    logsScanned: snap.size,
    logsChanged,
    nameFixes,
    weightClamps,
    repClamps,
    nameSamples,
    flaggedImplausible: flagged, // weight > 300 kg: left unchanged, review manually
    errors,
  });
}
