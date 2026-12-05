"use client";
// Shared per-user "have I bookmarked / reposted this post?" state for PostCard.
//
// Without this, every PostCard did its own getDoc for bookmark state (and repost
// state) — N reads per feed page. A feed can call primeEngagement(uid, ids) once per
// page to batch those lookups into `documentId() in [...]` queries (≤30 ids each);
// PostCard then reads from the cache, awaits an in-flight prime, or falls back to a
// single getDoc when nothing primed it.

import { collection, query, where, getDocs, getDoc, doc } from "@/lib/db";
import { documentId } from "@/lib/dbExtras";
import { db } from "@/lib/firebase";

const IS_CAP = process.env.NEXT_PUBLIC_CAPACITOR_BUILD === "true";

type Kind = "bookmark" | "repost";
const cache = new Map<string, boolean>();
const pending = new Map<string, Promise<boolean>>();
const MAX = 2000;

const key = (kind: Kind, uid: string, postId: string) => `${kind}:${uid}:${postId}`;
export const repostDocId = (uid: string, postId: string) => `${uid}_repost_${postId}`;

function put(k: string, v: boolean) {
  if (cache.size >= MAX) cache.delete(cache.keys().next().value!);
  cache.set(k, v);
}

export function setEngagement(kind: Kind, uid: string, postId: string, value: boolean) {
  put(key(kind, uid, postId), value);
}

export function peekEngagement(kind: Kind, uid: string, postId: string): boolean | undefined {
  return cache.get(key(kind, uid, postId));
}

async function fetchOne(kind: Kind, uid: string, postId: string): Promise<boolean> {
  const ref = kind === "bookmark"
    ? doc(db, "users", uid, "bookmarks", postId)
    : doc(db, "posts", repostDocId(uid, postId));
  const s = await getDoc(ref);
  return s.exists();
}

/** Cached → in-flight prime → single getDoc fallback. */
export async function getEngagement(kind: Kind, uid: string, postId: string): Promise<boolean> {
  const k = key(kind, uid, postId);
  const hit = cache.get(k);
  if (hit !== undefined) return hit;
  const inflight = pending.get(k);
  if (inflight) return inflight;
  const p = fetchOne(kind, uid, postId)
    .then((v) => { put(k, v); return v; })
    .finally(() => pending.delete(k));
  pending.set(k, p);
  return p;
}

/** Batch-load bookmark + repost state for a page of posts. Safe to call repeatedly. */
export function primeEngagement(uid: string, postIds: string[]): void {
  if (!uid || IS_CAP) return; // native: per-card getDoc fallback (documentId "in" not relied on)
  const todo = [...new Set(postIds)].filter((id) => id && !cache.has(key("bookmark", uid, id)) && !pending.has(key("bookmark", uid, id)));
  for (let i = 0; i < todo.length; i += 30) {
    const chunk = todo.slice(i, i + 30);
    const bmQ = getDocs(query(collection(db, "users", uid, "bookmarks"), where(documentId(), "in", chunk)))
      .then((s) => new Set(s.docs.map((d) => d.id)));
    const rpIds = chunk.map((id) => repostDocId(uid, id));
    const rpQ = getDocs(query(collection(db, "posts"), where(documentId(), "in", rpIds)))
      .then((s) => new Set(s.docs.map((d) => d.id)));
    for (const id of chunk) {
      const bk = key("bookmark", uid, id);
      const rk = key("repost", uid, id);
      const bp = bmQ.then((set) => { const v = set.has(id); put(bk, v); return v; })
        .catch(() => fetchOne("bookmark", uid, id).then((v) => { put(bk, v); return v; }))
        .finally(() => pending.delete(bk));
      const rp = rpQ.then((set) => { const v = set.has(repostDocId(uid, id)); put(rk, v); return v; })
        .catch(() => fetchOne("repost", uid, id).then((v) => { put(rk, v); return v; }))
        .finally(() => pending.delete(rk));
      pending.set(bk, bp);
      pending.set(rk, rp);
    }
  }
}
