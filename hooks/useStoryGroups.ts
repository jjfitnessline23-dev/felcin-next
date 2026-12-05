"use client";

import { useEffect, useState } from "react";
import { collection, query, where, orderBy, limit, onSnapshot, doc, getDoc } from "@/lib/db";
import { db } from "@/lib/firebase";

export interface Story {
  id: string;
  authorId: string;
  authorName?: string;
  authorPhoto?: string;
  mediaUrl?: string;
  contentType?: string;
  mimeType?: string;
  expiresAt?: { seconds: number };
  createdAt?: { seconds: number };
  likes?: number;
  likedBy?: string[];
  comments?: number;
  status?: string;
}

export interface UserStories {
  authorId: string;
  authorName: string;
  authorPhoto: string;
  stories: Story[];
}

const STORY_LIMIT = 50;

// Module-level so every StoriesStrip / stories page mount shares one profile cache.
const profileCache = new Map<string, { name: string; photo: string }>();

async function fetchProfile(uid: string): Promise<{ name: string; photo: string }> {
  const cached = profileCache.get(uid);
  if (cached) return cached;
  let profile = { name: "User", photo: "" };
  try {
    const pub = await getDoc(doc(db, "users", uid, "public", "profile"));
    if (pub.exists()) {
      const d = pub.data();
      profile = { name: d.displayName || d.username || "User", photo: d.photoURL || "" };
    } else {
      const root = await getDoc(doc(db, "users", uid));
      if (root.exists()) {
        const d = root.data();
        profile = { name: d.displayName || d.username || "User", photo: d.photoURL || "" };
      }
    }
  } catch {
    return profile; // don't cache failures — retry next snapshot
  }
  profileCache.set(uid, profile);
  return profile;
}

/**
 * Live, grouped-by-author list of active stories.
 *
 * Queries only story docs (isStory == true, newest 50 — uses the isStory+createdAt
 * index) instead of scanning the 200 newest posts. Expired stories (expiresAt in the
 * past) and scheduled ones are dropped client-side. Author name/photo come from the
 * denormalized fields on the doc; a profile is fetched only when those are missing.
 */
export function useStoryGroups(): { groups: UserStories[]; loading: boolean } {
  const [groups, setGroups] = useState<UserStories[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let seq = 0;
    let cancelled = false;
    const q = query(collection(db, "posts"), where("isStory", "==", true), orderBy("createdAt", "desc"), limit(STORY_LIMIT));
    const unsub = onSnapshot(q, async (snap) => {
      const mySeq = ++seq;
      try {
        const now = Date.now();
        const raw: Story[] = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Story, "id">) }))
          .filter((s) => s.status !== "scheduled" && (!s.expiresAt || s.expiresAt.seconds * 1000 > now));

        const missing = [...new Set(raw.filter((s) => s.authorId && !s.authorName).map((s) => s.authorId))];
        await Promise.all(missing.map(fetchProfile));
        // A newer snapshot arrived while profiles were loading — let it win.
        if (cancelled || mySeq !== seq) return;

        const groupMap = new Map<string, UserStories>();
        for (const s of raw) {
          const p = s.authorName ? null : profileCache.get(s.authorId);
          const enriched: Story = {
            ...s,
            authorName: s.authorName || p?.name || "User",
            authorPhoto: s.authorPhoto || p?.photo || "",
          };
          let g = groupMap.get(s.authorId);
          if (!g) {
            g = { authorId: s.authorId, authorName: enriched.authorName!, authorPhoto: enriched.authorPhoto!, stories: [] };
            groupMap.set(s.authorId, g);
          }
          g.stories.push(enriched);
        }
        setGroups([...groupMap.values()]);
      } catch {
        // keep last good groups
      }
      if (!cancelled && mySeq === seq) setLoading(false);
    }, () => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; unsub(); };
  }, []);

  return { groups, loading };
}
