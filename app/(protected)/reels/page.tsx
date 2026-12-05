"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { collection, query, orderBy, limit, getDocs, doc, getDoc, updateDoc, setDoc, increment, arrayUnion, arrayRemove, addDoc, serverTimestamp, deleteDoc, startAfter, QueryDocumentSnapshot } from "@/lib/db";
import { db } from "@/lib/firebase";
import { useAuth } from "@/lib/auth";
import { sendNotification } from "@/lib/notify";
import { recordView } from "@/lib/recordView";
import { useRouter } from "next/navigation";
import Link from "next/link";

interface Reel {
  id: string; authorId: string; authorName?: string; authorPhoto?: string;
  mediaUrl?: string; caption?: string; likes?: number; likedBy?: string[];
  comments?: number; repostCount?: number; viewCount?: number; shareCount?: number; mimeType?: string; contentType?: string;
}

function fmtCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function isVideoReel(reel: Reel): boolean {
  const mil = (reel.mimeType || "").toLowerCase();
  if (mil) return mil.startsWith("video/");
  const ctl = (reel.contentType || "").toLowerCase();
  if (ctl && ctl !== "reel") return ctl === "video" || ctl.startsWith("video/");
  const url = reel.mediaUrl || "";
  // No type metadata (old reels / empty file.type) — respect explicit image signals,
  // otherwise a reel is a video by nature. Defaulting to image would render it in an
  // <img> → broken thumbnail.
  if (/\/image\/upload\//i.test(url) || /\.(jpg|jpeg|png|gif|webp|heic|avif)(\?|$)/i.test(url)) return false;
  return true;
}

// Session-wide caches (module scope survives navigating away and back).
const reelAuthorCache = new Map<string, { name: string; photo: string }>();
const bookmarkStateCache = new Map<string, boolean>(); // key: `${uid}/${reelId}`

export default function ReelsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const [reels, setReels] = useState<Reel[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorIds, setErrorIds] = useState<Set<string>>(new Set());
  const [bufferingIds, setBufferingIds] = useState<Set<string>>(new Set());
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [bookmarkedIds, setBookmarkedIds] = useState<Set<string>>(new Set());
  const [repostedIds, setRepostedIds] = useState<Set<string>>(new Set());
  const [repostingId, setRepostingId] = useState<string | null>(null);
  const [globalMuted, setGlobalMuted] = useState(true);
  const [commentTexts, setCommentTexts] = useState<Record<string, string>>({});
  const [sendingComment, setSendingComment] = useState<string | null>(null);
  const videoRefs = useRef<(HTMLVideoElement | null)[]>([]);
  const currentRef = useRef(0);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const loadingMoreRef = useRef(false);
  const loadMoreRef = useRef<() => void>(() => {});

  const REEL_PAGE = 20;

  // Reels carry denormalized authorName/authorPhoto; only legacy reels missing the name
  // need a profile lookup, and each author is fetched at most once per session.
  const enrichReels = useCallback(async (raw: Reel[]): Promise<Reel[]> => {
    const missing = [...new Set(raw.filter((r) => r.authorId && !r.authorName).map((r) => r.authorId))]
      .filter((uid) => !reelAuthorCache.has(uid));
    await Promise.all(missing.map(async (uid) => {
      try {
        const pub = await getDoc(doc(db, "users", uid, "public", "profile"));
        if (pub.exists()) { const d = pub.data(); reelAuthorCache.set(uid, { name: d.displayName || "User", photo: d.photoURL || "" }); return; }
        const root = await getDoc(doc(db, "users", uid));
        if (root.exists()) { const d = root.data(); reelAuthorCache.set(uid, { name: d.displayName || "User", photo: d.photoURL || "" }); }
      } catch {}
    }));
    return raw.map((r) => {
      if (r.authorName) return r;
      const c = reelAuthorCache.get(r.authorId);
      return c ? { ...r, authorName: c.name, authorPhoto: r.authorPhoto || c.photo } : r;
    });
  }, []);

  // Merge (never replace) like/bookmark state so pagination doesn't wipe earlier reels.
  // Bookmark state is checked per loaded reel (one tiny getDoc each, cached per
  // session) instead of downloading the user's entire bookmarks collection every load.
  const seedEngagement = useCallback(async (list: Reel[], uid: string) => {
    setLikedIds((prev) => {
      const n = new Set(prev);
      list.forEach((r) => { if (Array.isArray(r.likedBy) && r.likedBy.includes(uid)) n.add(r.id); });
      return n;
    });
    const results = await Promise.all(list.map(async (r) => {
      const key = `${uid}/${r.id}`;
      if (bookmarkStateCache.has(key)) return [r.id, bookmarkStateCache.get(key)!] as const;
      try {
        const s = await getDoc(doc(db, "users", uid, "bookmarks", r.id));
        bookmarkStateCache.set(key, s.exists());
        return [r.id, s.exists()] as const;
      } catch { return [r.id, false] as const; }
    }));
    setBookmarkedIds((prev) => { const n = new Set(prev); results.forEach(([id, on]) => { if (on) n.add(id); }); return n; });
  }, []);

  useEffect(() => {
    getDocs(query(collection(db, "reels"), orderBy("createdAt", "desc"), limit(REEL_PAGE))).then(async (snap) => {
      const raw: Reel[] = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Reel, "id">) })).filter((r) => r.mediaUrl && (r as { status?: string }).status !== "scheduled");
      const enriched = await enrichReels(raw);
      setReels(enriched);
      setLastDoc(snap.docs[snap.docs.length - 1] ?? null);
      setHasMore(snap.docs.length === REEL_PAGE);
      if (user) await seedEngagement(enriched, user.uid);
      setLoading(false);
    }).catch(() => setLoading(false));
  // Keyed on user?.uid (not the user object) so a Capacitor auth-token refresh doesn't
  // re-run this and wipe optimistic like/comment/repost state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || !lastDoc) return;
    loadingMoreRef.current = true;
    try {
      const snap = await getDocs(query(collection(db, "reels"), orderBy("createdAt", "desc"), startAfter(lastDoc), limit(REEL_PAGE)));
      const raw: Reel[] = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Reel, "id">) })).filter((r) => r.mediaUrl && (r as { status?: string }).status !== "scheduled");
      const enriched = await enrichReels(raw);
      setReels((prev) => { const ids = new Set(prev.map((r) => r.id)); return [...prev, ...enriched.filter((r) => !ids.has(r.id))]; });
      setLastDoc(snap.docs[snap.docs.length - 1] ?? null);
      setHasMore(snap.docs.length === REEL_PAGE);
      if (user) await seedEngagement(enriched, user.uid);
    } catch {}
    loadingMoreRef.current = false;
  }, [hasMore, lastDoc, user, enrichReels, seedEngagement]);

  useEffect(() => { loadMoreRef.current = loadMore; }, [loadMore]);

  // Intersection observer — autoplay current reel
  useEffect(() => {
    const obs = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const v = entry.target as HTMLVideoElement;
        if (entry.isIntersecting) {
          const idx = videoRefs.current.indexOf(v);
          currentRef.current = idx;
          // Prefetch the next page as the viewer nears the end of the loaded reels.
          if (idx >= 0 && idx >= reels.length - 3) loadMoreRef.current();
          const tryPlay = () => v.play().catch(() => {});
          if (v.readyState >= 2) { tryPlay(); }
          else { v.load(); v.addEventListener("loadeddata", tryPlay, { once: true }); }
          // View tracking — recorded server-side (client writes to the author's
          // totalViews/monthlyViews are denied by rules → views were under-counting).
          const reel = reels[idx];
          if (reel && user && reel.authorId !== user.uid) {
            const key = `viewed_${reel.id}`;
            if (!sessionStorage.getItem(key)) {
              sessionStorage.setItem(key, "1");
              recordView("reel", reel.id);
            }
          }
        } else {
          v.pause(); v.currentTime = 0;
        }
      });
    }, { threshold: 0.6 });
    videoRefs.current.forEach((v) => { if (v) obs.observe(v); });
    return () => obs.disconnect();
  }, [reels, user]);

  // Notify a reel's author (in-app doc + push), mirroring how posts notify. No-op for
  // self-actions. Previously reel likes/comments notified the creator of nothing.
  function notifyReelAuthor(reel: Reel, type: "like" | "comment" | "repost") {
    if (!user || reel.authorId === user.uid) return;
    addDoc(collection(db, "notifications"), {
      recipientId: reel.authorId,
      senderId: user.uid,
      senderName: user.displayName || "Someone",
      senderPhoto: user.photoURL || "",
      type,
      postId: reel.id,
      isReel: true,
      read: false,
      createdAt: serverTimestamp(),
    }).catch(() => {});
    sendNotification({ recipientUid: reel.authorId, type, senderName: user.displayName || "Someone", senderId: user.uid, postId: reel.id, isReel: true });
  }

  async function handleLike(reel: Reel) {
    if (!user) { router.push("/login"); return; }
    const liked = likedIds.has(reel.id);
    const apply = (nowLiked: boolean) => {
      setLikedIds((prev) => { const n = new Set(prev); if (nowLiked) n.add(reel.id); else n.delete(reel.id); return n; });
      setReels((prev) => prev.map((r) => r.id !== reel.id ? r : { ...r, likes: Math.max(0, (r.likes ?? 0) + (nowLiked ? 1 : -1)) }));
    };
    apply(!liked);
    try {
      await updateDoc(doc(db, "reels", reel.id), {
        likes: increment(liked ? -1 : 1),
        likedBy: liked ? arrayRemove(user.uid) : arrayUnion(user.uid),
      });
    } catch {
      apply(liked); // roll back the optimistic toggle
      return;
    }
    if (!liked) notifyReelAuthor(reel, "like"); // notify only on like, not unlike
  }

  async function handleBookmark(reel: Reel) {
    if (!user) { router.push("/login"); return; }
    const bm = bookmarkedIds.has(reel.id);
    const set = (on: boolean) => {
      setBookmarkedIds((prev) => { const n = new Set(prev); if (on) n.add(reel.id); else n.delete(reel.id); return n; });
      bookmarkStateCache.set(`${user.uid}/${reel.id}`, on);
    };
    set(!bm);
    const ref = doc(db, "users", user.uid, "bookmarks", reel.id);
    try {
      if (bm) await deleteDoc(ref);
      else await setDoc(ref, { reelId: reel.id, savedAt: serverTimestamp() });
    } catch {
      set(bm);
    }
  }

  async function handleRepost(reel: Reel) {
    if (!user || repostingId || repostedIds.has(reel.id)) return;
    setRepostingId(reel.id);
    try {
      await addDoc(collection(db, "reels"), {
        authorId: user.uid,
        authorName: user.displayName || "User",
        authorPhoto: user.photoURL || null,
        isRepost: true,
        repostOf: reel.id,
        repostOriginalAuthorId: reel.authorId,
        repostOriginalAuthorName: reel.authorName || "User",
        mediaUrl: reel.mediaUrl || null,
        caption: reel.caption || null,
        createdAt: serverTimestamp(),
        likes: 0, comments: 0,
      });
      await updateDoc(doc(db, "reels", reel.id), { repostCount: increment(1) }).catch(() => {});
      setRepostedIds((prev) => new Set([...prev, reel.id]));
      setReels((prev) => prev.map((r) => r.id !== reel.id ? r : { ...r, repostCount: (r.repostCount ?? 0) + 1 }));
      notifyReelAuthor(reel, "repost");
    } catch {}
    setRepostingId(null);
  }

  function handleShareReel(reel: Reel) {
    setReels((prev) => prev.map((r) => r.id !== reel.id ? r : { ...r, shareCount: (r.shareCount ?? 0) + 1 }));
    updateDoc(doc(db, "reels", reel.id), { shareCount: increment(1) })
      .catch(() => setReels((prev) => prev.map((r) => r.id !== reel.id ? r : { ...r, shareCount: Math.max(0, (r.shareCount ?? 1) - 1) })));
    const url = `${window.location.origin}/reels/${reel.id}`;
    if (navigator.share) navigator.share({ url }).catch(() => {});
    else navigator.clipboard?.writeText(url).catch(() => {});
  }

  async function handleDeleteReel(reel: Reel) {
    if (!user || user.uid !== reel.authorId) return;
    if (!confirm("Delete this reel? This cannot be undone.")) return;
    try {
      await deleteDoc(doc(db, "reels", reel.id));
    } catch {
      alert("Couldn't delete this reel. Please try again.");
      return;
    }
    setReels((prev) => prev.filter((r) => r.id !== reel.id));
  }

  async function sendComment(reel: Reel) {
    const text = (commentTexts[reel.id] || "").trim();
    if (!text || !user || sendingComment) return;
    setSendingComment(reel.id);
    try {
      await addDoc(collection(db, "reels", reel.id, "comments"), {
        authorId: user.uid, authorName: user.displayName || "User",
        authorPhoto: user.photoURL || null, text, createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db, "reels", reel.id), { comments: increment(1) }).catch(() => {});
      setCommentTexts((p) => ({ ...p, [reel.id]: "" }));
      setReels((prev) => prev.map((r) => r.id !== reel.id ? r : { ...r, comments: (r.comments ?? 0) + 1 }));
      notifyReelAuthor(reel, "comment");
    } catch {}
    setSendingComment(null);
  }

  if (loading) return <div className="flex justify-center py-20"><div className="spinner" /></div>;

  if (reels.length === 0) return (
    <div className="ghost-bg text-center py-24 rounded-3xl mx-4">
      <div className="w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4" style={{ background: "rgba(255,255,255,0.04)" }}>
        <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 30, color: "#333" }}>play_circle</span>
      </div>
      <p className="font-semibold mb-1" style={{ color: "#f2f2f2" }}>No reels yet</p>
      <p className="text-sm" style={{ color: "#555" }}>Be the first to post a reel!</p>
    </div>
  );

  return (
    <div style={{ height: "calc(100dvh - env(safe-area-inset-top, 0px) - 64px)", overflow: "hidden", width: "100%" }}>
      <div className="snap-y snap-mandatory overflow-y-scroll h-full" style={{ scrollbarWidth: "none" }}>
        {reels.map((reel, i) => {
          const init = (reel.authorName || "U").charAt(0).toUpperCase();
          const liked = likedIds.has(reel.id);
          const bookmarked = bookmarkedIds.has(reel.id);

          return (
            <div key={reel.id} className="snap-start relative flex-shrink-0" style={{ height: "100%", background: "#000" }}>

              {errorIds.has(reel.id) ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-3 px-6 text-center">
                  <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 40, color: "#333" }}>videocam_off</span>
                  <p className="text-sm font-semibold" style={{ color: "#555" }}>Media unavailable</p>
                  <p className="text-xs" style={{ color: "#333" }}>This format may not be supported. Try uploading as MP4.</p>
                  <button
                    onClick={() => {
                      setErrorIds((prev) => { const n = new Set(prev); n.delete(reel.id); return n; });
                    }}
                    style={{ marginTop: 4, fontSize: 12, color: "#555", background: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 50, padding: "6px 16px", cursor: "pointer" }}>
                    Retry
                  </button>
                </div>
              ) : isVideoReel(reel) ? (
                <>
                  <video
                    ref={(el) => { videoRefs.current[i] = el; if (el) { el.muted = globalMuted; } }}
                    src={reel.mediaUrl}
                    loop playsInline muted preload="metadata"
                    style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
                    onError={(e) => {
                      const v = e.currentTarget;
                      if (!v.dataset.retried) {
                        v.dataset.retried = "1";
                        setTimeout(() => { v.load(); v.play().catch(() => {}); }, 1500);
                      } else {
                        setErrorIds((prev) => new Set([...prev, reel.id]));
                      }
                    }}
                    onWaiting={() => setBufferingIds((prev) => new Set([...prev, reel.id]))}
                    onPlaying={() => setBufferingIds((prev) => { const n = new Set(prev); n.delete(reel.id); return n; })}
                    onCanPlay={() => setBufferingIds((prev) => { const n = new Set(prev); n.delete(reel.id); return n; })}
                  />
                  {bufferingIds.has(reel.id) && (
                    <div className="absolute inset-0 flex items-center justify-center" style={{ zIndex: 1 }}>
                      <div className="spinner" style={{ width: 36, height: 36, borderWidth: 3 }} />
                    </div>
                  )}
                </>
              ) : reel.mediaUrl ? (
                <img
                  src={reel.mediaUrl}
                  alt={reel.caption || ""}
                  style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
                  onError={() => setErrorIds((prev) => new Set([...prev, reel.id]))}
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 40, color: "#333" }}>image_not_supported</span>
                </div>
              )}

              {/* Back button — top left */}
              <button type="button" aria-label="Back" onClick={() => router.back()}
                className="absolute flex items-center justify-center border-none cursor-pointer"
                style={{ top: "calc(env(safe-area-inset-top, 16px) + 8px)", left: 16, width: 40, height: 40, background: "rgba(0,0,0,0.45)", backdropFilter: "blur(8px)", borderRadius: "50%", zIndex: 2 }}>
                <span className="material-symbols-outlined text-white" aria-hidden="true" style={{ fontSize: 22 }}>arrow_back</span>
              </button>

              {/* Sound toggle — top right */}
              {isVideoReel(reel) && (
                <button type="button" aria-label={globalMuted ? "Unmute" : "Mute"}
                  onClick={() => {
                    const next = !globalMuted;
                    setGlobalMuted(next);
                    videoRefs.current.forEach((v) => { if (v) v.muted = next; });
                  }}
                  className="absolute flex items-center justify-center border-none cursor-pointer"
                  style={{ top: "calc(env(safe-area-inset-top, 16px) + 8px)", right: 16, width: 40, height: 40, background: "rgba(0,0,0,0.45)", backdropFilter: "blur(8px)", borderRadius: "50%", zIndex: 2 }}>
                  <span className="material-symbols-outlined text-white" aria-hidden="true" style={{ fontSize: 22 }}>
                    {globalMuted ? "volume_off" : "volume_up"}
                  </span>
                </button>
              )}

              {/* Right side action buttons */}
              <div className="absolute right-4 flex flex-col items-center gap-6" style={{ bottom: "calc(env(safe-area-inset-bottom, 24px) + 80px)", zIndex: 2 }}>
                {/* Like */}
                <button type="button" aria-label={liked ? "Unlike" : "Like"} aria-pressed={liked} onClick={() => handleLike(reel)} className="flex flex-col items-center gap-1 border-none bg-transparent cursor-pointer">
                  <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 30, color: liked ? "#ef4444" : "#fff", fontVariationSettings: liked ? "'FILL' 1" : "'FILL' 0", filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.7))" }}>favorite</span>
                  <span className="text-xs font-bold text-white" style={{ textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>{(typeof reel.likes === "number" && reel.likes > 0) ? reel.likes.toLocaleString() : ""}</span>
                </button>
                {/* Comment */}
                <button type="button" aria-label="Comment" className="flex flex-col items-center gap-1 border-none bg-transparent cursor-pointer"
                  onClick={() => document.getElementById(`reel-comment-${reel.id}`)?.focus()}>
                  <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 30, color: "#fff", filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.7))" }}>chat_bubble</span>
                  <span className="text-xs font-bold text-white" style={{ textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>{(typeof reel.comments === "number" && reel.comments > 0) ? reel.comments.toLocaleString() : ""}</span>
                </button>
                {/* Repost */}
                <button type="button" aria-label={repostedIds.has(reel.id) ? "Reposted" : "Repost"} onClick={() => handleRepost(reel)} disabled={!!repostingId || repostedIds.has(reel.id)}
                  className="flex flex-col items-center gap-1 border-none bg-transparent cursor-pointer">
                  <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 30, color: repostedIds.has(reel.id) ? "var(--fx-accent-2)" : "#fff", fontVariationSettings: repostedIds.has(reel.id) ? "'FILL' 1" : "'FILL' 0", filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.7))" }}>repeat</span>
                  {(reel.repostCount ?? 0) > 0 && <span className="text-xs font-bold text-white" style={{ textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>{(reel.repostCount ?? 0).toLocaleString()}</span>}
                </button>
                {/* Share */}
                <button type="button" aria-label="Share" onClick={() => handleShareReel(reel)}
                  className="flex flex-col items-center gap-1 border-none bg-transparent cursor-pointer">
                  <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 30, color: "#fff", filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.7))" }}>ios_share</span>
                  {(reel.shareCount ?? 0) > 0 && <span className="text-xs font-bold text-white" style={{ textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>{(reel.shareCount ?? 0).toLocaleString()}</span>}
                </button>
                {/* Bookmark */}
                <button type="button" aria-label={bookmarked ? "Remove bookmark" : "Bookmark"} aria-pressed={bookmarked} onClick={() => handleBookmark(reel)} className="flex flex-col items-center gap-1 border-none bg-transparent cursor-pointer">
                  <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 30, color: "#fff", fontVariationSettings: bookmarked ? "'FILL' 1" : "'FILL' 0", filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.7))" }}>bookmark</span>
                </button>
                {/* Views (display only) */}
                {(reel.viewCount ?? 0) > 0 && (
                  <div className="flex flex-col items-center gap-1">
                    <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 28, color: "#fff", filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.7))" }}>visibility</span>
                    <span className="text-xs font-bold text-white" style={{ textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>{fmtCount(reel.viewCount!)}</span>
                  </div>
                )}
                {/* Delete — only shown to the reel author */}
                {user?.uid === reel.authorId && (
                  <button type="button" aria-label="Delete reel" onClick={() => handleDeleteReel(reel)}
                    className="flex flex-col items-center gap-1 border-none bg-transparent cursor-pointer">
                    <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 28, color: "#ef4444", filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.7))" }}>delete</span>
                  </button>
                )}
                {/* Author avatar */}
                <Link href={`/user-profile?uid=${reel.authorId}`} aria-label={`${reel.authorName || "User"} profile`}>
                  {reel.authorPhoto
                    ? <img src={reel.authorPhoto} alt="" className="rounded-full object-cover" style={{ width: 36, height: 36, border: "2px solid #fff" }} />
                    : <div className="rounded-full flex items-center justify-center text-xs font-bold" style={{ width: 36, height: 36, background: "#333", color: "#fff", border: "2px solid #fff" }}>{init}</div>}
                </Link>
              </div>

              {/* Bottom gradient */}
              <div className="absolute bottom-0 left-0 right-0 pointer-events-none" style={{ height: "55%", background: "linear-gradient(to top, rgba(0,0,0,0.85) 0%, transparent 100%)", zIndex: 1 }} />

              {/* Bottom left — author + caption */}
              <div className="absolute left-4 flex items-end gap-3" style={{ bottom: "calc(env(safe-area-inset-bottom, 24px) + 72px)", right: 72, zIndex: 2 }}>
                <div className="flex-1">
                  <Link href={`/user-profile?uid=${reel.authorId}`}>
                    <p className="text-sm font-bold text-white mb-1" style={{ textShadow: "0 1px 4px rgba(0,0,0,0.8)" }}>{reel.authorName || "User"}</p>
                  </Link>
                  {reel.caption && <p className="text-sm text-white leading-snug" style={{ textShadow: "0 1px 4px rgba(0,0,0,0.8)" }}>{reel.caption.length > 80 ? reel.caption.slice(0, 80) + "…" : reel.caption}</p>}
                </div>
              </div>

              {/* Comment input bar — pinned to bottom */}
              <div className="absolute left-0 right-0 flex items-center gap-2 px-4 py-2"
                style={{ bottom: 0, paddingBottom: "calc(env(safe-area-inset-bottom, 8px) + 8px)", background: "rgba(0,0,0,0.55)", backdropFilter: "blur(12px)", zIndex: 2 }}>
                <input
                  id={`reel-comment-${reel.id}`}
                  value={commentTexts[reel.id] || ""}
                  onChange={(e) => setCommentTexts((p) => ({ ...p, [reel.id]: e.target.value }))}
                  onKeyDown={(e) => e.key === "Enter" && sendComment(reel)}
                  placeholder="Add a comment…"
                  aria-label="Add a comment"
                  className="flex-1 px-4 py-2.5 rounded-full outline-none text-sm"
                  style={{ background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.15)", color: "#fff" }}
                />
                {(commentTexts[reel.id] || "").trim() && (
                  <button onClick={() => sendComment(reel)} disabled={sendingComment === reel.id}
                    className="font-bold text-sm border-none bg-transparent cursor-pointer text-white">
                    Post
                  </button>
                )}
              </div>

            </div>
          );
        })}
      </div>
    </div>
  );
}
