"use client";
// Extra Firestore helpers layered on top of lib/db.ts (same web / Capacitor split).
// Kept in their own module so lib/db.ts stays a minimal drop-in shim.

import * as fs from "firebase/firestore";
import { getDocs } from "@/lib/db";

const IS_CAP = process.env.NEXT_PUBLIC_CAPACITOR_BUILD === "true";

// Shape of a lib/db query object on the Capacitor branch.
type CapQueryLike = { __capPath: string; __capConstraints?: unknown[]; __capIsGroup?: boolean };

/** Field path for querying by document id, e.g. where(documentId(), "in", ids). */
export function documentId(): string {
  if (!IS_CAP) return fs.documentId() as unknown as string;
  return "__name__"; // reserved field name the native SDK uses for the document id
}

/**
 * Server-side count aggregation (1 read per 1000 docs counted instead of 1 per doc).
 * Returns the same shape as Firebase: snap.data().count.
 */
export async function getCountFromServer(queryOrRef: unknown): Promise<{ data: () => { count: number } }> {
  if (!IS_CAP) {
    const r = await fs.getCountFromServer(queryOrRef as Parameters<typeof fs.getCountFromServer>[0]);
    const count = r.data().count;
    return { data: () => ({ count }) };
  }
  const q = queryOrRef as CapQueryLike;
  // The native plugin's count only accepts a plain collection path — fall back to a
  // regular read for filtered queries or collection groups.
  if ((q.__capConstraints && q.__capConstraints.length > 0) || q.__capIsGroup) {
    const s = await getDocs(queryOrRef);
    return { data: () => ({ count: s.size }) };
  }
  const { FirebaseFirestore } = await import("@capacitor-firebase/firestore");
  const r = await FirebaseFirestore.getCountFromServer({ reference: q.__capPath });
  return { data: () => ({ count: r.count }) };
}
