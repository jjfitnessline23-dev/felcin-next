"use client";

import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  doc, updateDoc, increment, arrayUnion, arrayRemove,
  getDoc, setDoc, deleteDoc, serverTimestamp, addDoc, collection,
  getDocs, query, orderBy, limit,
} from "@/lib/db";
import { db, OWNER_UIDS } from "@/lib/firebase";
import { useAuth } from "@/lib/auth";
import { sendNotification } from "@/lib/notify";
import { getEngagement, setEngagement, repostDocId } from "@/lib/engagementCache";
import { apiUrl, authHeaders } from "@/lib/authToken";

interface Post {
  id: string;
  authorId: string;
  authorName?: string;
  authorPhoto?: string;
  caption?: string;
  text?: string;
  mediaUrl?: string;
  contentType?: string;
  mimeType?: string;
  likes?: number;
  comments?: number;
  likedBy?: string[];
  createdAt?: { seconds: number } | null;
  maxViews?: number | null;
  viewCount?: number;
  collabUid?: string | null;
  collabName?: string | null;
  collabPhoto?: string | null;
  repostCount?: number;
  shareCount?: number;
  isRepost?: boolean;
  repostOf?: string | null;
  repostOriginalAuthorName?: string | null;
  ppvPrice?: number | null;
  lockedMedia?: boolean;
  mediaUrlDownload?: string | null;
  thumbnailUrl?: string;
}

function resolveMediaType(contentType?: string, mimeType?: string, url?: string): "video" | "image" {
  // Check contentType AND mimeType independently — a reel/story stores contentType as
  // "reel"/"story" with the video-ness only in mimeType ("video/mp4"), so a `ct || mime`
  // short-circuit would miss it and render the video in an <img> (broken thumbnail).
  const ctl = (contentType || "").toLowerCase();
  const mil = (mimeType || "").toLowerCase();
  if (ctl === "video" || ctl.startsWith("video/")) return "video";
  if (mil === "video" || mil.startsWith("video/")) return "video";
  const u = url || "";
  if (/\.(mp4|webm|mov|avi|3gp|m4v|mkv)(\?|$)/i.test(u)) return "video";
  if (/\/video\/upload\//i.test(u)) return "video"; // Cloudinary video delivery URL (no extension)
  return "image";
}

function fmtCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function timeAgo(seconds: number): string {
  const diff = Math.floor(Date.now() / 1000) - seconds;
  if (diff < 60) return "just now";
  if (diff < 3600) return Math.floor(diff / 60) + "m";
  if (diff < 86400) return Math.floor(diff / 3600) + "h";
  return Math.floor(diff / 86400) + "d";
}

async function buildWatermarkCanvas(cw: number, ch: number): Promise<HTMLCanvasElement> {
  const wm   = document.createElement("canvas");
  wm.width   = cw;
  wm.height  = ch;
  const ctx  = wm.getContext("2d")!;
  const pad      = Math.round(cw * 0.028);
  const logoSz   = Math.round(cw * 0.08);
  const fontSize = Math.max(14, Math.round(cw * 0.036));
  const gap      = Math.round(cw * 0.016);

  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const label = "felcin.com";
  const textW = ctx.measureText(label).width;
  const rowH  = Math.max(logoSz, fontSize * 1.2);
  const boxW  = pad + logoSz + gap + textW + pad;
  const boxH  = pad * 0.8 + rowH + pad * 0.8;
  const boxX  = cw - boxW - pad;
  const boxY  = ch - boxH - pad;

  ctx.save();
  ctx.globalAlpha = 0.72;
  ctx.fillStyle = "#000";
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, 14);
  ctx.fill();
  ctx.restore();

  const svgStr = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${logoSz}" height="${logoSz}">
    <path d="M 12 32 A 20 20 0 0 0 52 32 L 52 50 Q 46 57 40 50 Q 32 57 24 50 Q 18 57 12 50 Z" fill="white"/>
    <circle cx="24" cy="29" r="4.5" fill="#111"/>
    <circle cx="40" cy="29" r="4.5" fill="#111"/>
    <path d="M0,36 L14,36 L16,34 L18,36 L20,36 L21,38 L24,20 L27,39 L30,34 L32,36 C34,36 35,31 37,36 L64,36"
      fill="none" stroke="#a855f7" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
  const svgBlob = new Blob([svgStr], { type: "image/svg+xml" });
  const svgUrl  = URL.createObjectURL(svgBlob);
  const logoImg = new Image(logoSz, logoSz);
  logoImg.src   = svgUrl;
  await new Promise<void>(r => { logoImg.onload = () => r(); logoImg.onerror = () => r(); });
  URL.revokeObjectURL(svgUrl);

  ctx.drawImage(logoImg, boxX + pad, boxY + (boxH - logoSz) / 2, logoSz, logoSz);
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.fillText(label, boxX + pad + logoSz + gap, boxY + boxH / 2 + fontSize * 0.36);

  return wm;
}

export default function PostCard({ post, onBlock, boostEnabled = true, bookmarked: bookmarkedProp }: {
  post: Post; onBlock?: (uid: string) => void; boostEnabled?: boolean;
  /** Known bookmark state from the parent (e.g. a batched lookup); skips the per-card read. */
  bookmarked?: boolean;
}) {
  const { user } = useAuth();
  const [liked, setLiked] = useState(Array.isArray(post.likedBy) && post.likedBy.includes(user?.uid || ""));
  const [likeCount, setLikeCount] = useState(typeof post.likes === "number" ? post.likes : 0);
  // Tracks a just-made like/unlike so a stale in-flight refresh can't revert it, while
  // still letting fresh server data re-seed state (fixes "likes disappear after refresh").
  const pendingLikeRef = useRef<boolean | null>(null);
  const [imgBroken, setImgBroken] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [videoMuted, setVideoMuted] = useState(true);
  const [liking, setLiking] = useState(false);
  const [bookmarked, setBookmarked] = useState(bookmarkedProp ?? false);
  const [bookmarking, setBookmarking] = useState(false);
  const [dotMenu, setDotMenu] = useState(false);
  const [reportModal, setReportModal] = useState(false);
  const [reportDone, setReportDone] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [vidBlob, setVidBlob] = useState<Blob | null>(null);
  const [vidReady, setVidReady] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [errorToast, setErrorToast] = useState<string | null>(null);
  const showError = (msg: string) => setErrorToast(msg);
  useEffect(() => {
    if (!errorToast) return;
    const t = setTimeout(() => setErrorToast(null), 3000);
    return () => clearTimeout(t);
  }, [errorToast]);
  const [imgLightbox, setImgLightbox] = useState(false);
  const [videoLightbox, setVideoLightbox] = useState(false);
  const [ppvUnlocked, setPpvUnlocked] = useState(false);
  const [ppvBuying, setPpvBuying] = useState(false);

  const isLocked = !ppvUnlocked && !!post.ppvPrice && post.authorId !== user?.uid;

  // Has this viewer bought the post? {posts|reels}/{id}/ppvUnlocks/{uid} is written
  // server-side (ppv-verify / Stripe webhook). On the Checkout redirect-back
  // (?ppv_session_id=…&postId=<this post>) confirm the session first.
  useEffect(() => {
    if (!post.ppvPrice || !user?.uid || post.authorId === user.uid) return;
    let cancelled = false;
    const col = post.contentType === "reel" ? "reels" : "posts";
    const checkUnlock = () => getDoc(doc(db, col, post.id, "ppvUnlocks", user.uid))
      .then((s) => { if (!cancelled && s.exists()) setPpvUnlocked(true); })
      .catch(() => {});
    const qs = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const sessionId = qs?.get("ppv_session_id");
    if (sessionId && qs?.get("postId") === post.id) {
      authHeaders()
        .then((headers) => fetch(apiUrl(`/api/ppv-verify?session_id=${encodeURIComponent(sessionId)}`), { headers }))
        .then((r) => r.json()).then((d) => { if (!cancelled && d.ok) setPpvUnlocked(true); })
        .catch(() => {})
        .finally(checkUnlock);
    } else {
      checkUnlock();
    }
    return () => { cancelled = true; };
  }, [post.ppvPrice, post.authorId, post.id, post.contentType, user?.uid]);

  // PPV media is kept OFF the public post doc. The real URL lives in a gated subcollection
  // (users/{author}/ppvMedia/{postId}) that Firestore rules let only the author or an
  // unlocked buyer read — so a locked viewer never receives the URL anywhere in the client.
  const [ppvMediaUrl, setPpvMediaUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!post.ppvPrice || !post.authorId || (post.authorId !== user?.uid && !ppvUnlocked)) { setPpvMediaUrl(null); return; }
    getDoc(doc(db, "users", post.authorId, "ppvMedia", post.id))
      .then((s) => setPpvMediaUrl(s.exists() ? ((s.data().mediaUrl as string) || null) : null))
      .catch(() => setPpvMediaUrl(null));
  }, [post.ppvPrice, post.authorId, post.id, user?.uid, ppvUnlocked]);
  // Non-PPV posts use post.mediaUrl directly; PPV posts use the gated URL (empty while locked,
  // with a legacy fallback to post.mediaUrl for not-yet-migrated posts).
  const effectiveMediaUrl = post.ppvPrice
    ? (isLocked ? "" : (ppvMediaUrl || post.mediaUrl || ""))
    : (post.mediaUrl || "");
  const hasMedia = !!(effectiveMediaUrl || isLocked || post.lockedMedia || post.mediaUrl);

  const buyPPV = async () => {
    if (!user) { requireLogin(); return; }
    if (ppvBuying || !post.ppvPrice) return;
    setPpvBuying(true);
    try {
      const token = await user.getIdToken();
      const col = post.contentType === "reel" ? "reels" : "posts";
      const res = await fetch(apiUrl("/api/ppv-checkout"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ postId: post.id, postCol: col, authorId: post.authorId, authorName: post.authorName, priceCents: post.ppvPrice, caption: post.caption, token }) });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
      else if (data.alreadyUnlocked) setPpvUnlocked(true);
    } catch {}
    setPpvBuying(false);
  };
  interface LbComment { id: string; authorName: string; authorPhoto: string; text: string; }
  const [lbComments, setLbComments] = useState<LbComment[]>([]);
  const [lbText, setLbText] = useState("");
  const [lbSending, setLbSending] = useState(false);
  const lbVideoRef = useRef<HTMLVideoElement>(null);
  const [reposted, setReposted] = useState(false);
  const [repostCount, setRepostCount] = useState(post.repostCount ?? 0);
  const [reposting, setReposting] = useState(false);
  const [shareCount, setShareCount] = useState(post.shareCount ?? 0);
  const [showBoostModal, setShowBoostModal] = useState(false);
  const [boosting, setBoosting] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  const router = useRouter();
  // Logged-out visitors can browse, but any write action sends them to sign-in.
  const requireLogin = () => { router.push("/login"); };
  const isOwner = user && OWNER_UIDS.includes(user.uid);
  const canDelete = user && (user.uid === post.authorId || isOwner);

  const handleDownload = async () => {
    if (!effectiveMediaUrl) return;
    setDotMenu(false);

    const isVid = resolveMediaType(post.contentType, post.mimeType, effectiveMediaUrl) === "video";
    const ext = isVid ? "mp4" : "jpg";
    const filename = `felcin-${post.id}.${ext}`;
    const proxyBase = `/api/proxy-media?url=${encodeURIComponent(effectiveMediaUrl)}`;
    const proxyDl = `${proxyBase}&filename=${encodeURIComponent(filename)}&dl=1`;

    if (isVid) {
      const vidFilename = `felcin-${post.id}.mp4`;
      const videoSrc = post.mediaUrlDownload || effectiveMediaUrl;
      const isMobile = navigator.maxTouchPoints > 0;

      // ── Desktop: direct browser download — no blob buffering, native progress bar ──
      if (!isMobile) {
        const dlUrl = `/api/proxy-media?url=${encodeURIComponent(videoSrc)}&filename=${encodeURIComponent(vidFilename)}&dl=1`;
        const a = document.createElement("a");
        a.href = dlUrl;
        a.download = vidFilename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setSavedToast(true);
        setTimeout(() => setSavedToast(false), 3000);
        return;
      }

      // ── Mobile: fetch blob → Web Share API (Save to Photos / share to other apps) ──
      const videoProxy = `/api/proxy-media?url=${encodeURIComponent(videoSrc)}`;

      // Blob already cached from a previous tap — share immediately (fresh gesture)
      if (vidBlob) {
        setVidReady(false);
        const file = new File([vidBlob], vidFilename, { type: "video/mp4" });
        if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file], title: "Felcin" }); } catch {}
        }
        return;
      }

      setDownloading(true);
      setVidReady(false);
      try {
        const res = await fetch(videoProxy);
        if (!res.ok) throw new Error();
        const blob = await res.blob();
        setVidBlob(blob);
        const file = new File([blob], vidFilename, { type: "video/mp4" });
        if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({ files: [file], title: "Felcin" });
            return;
          } catch (err) {
            if (err instanceof Error && err.name === "AbortError") return;
            setVidReady(true); // gesture expired → show tap button
          }
        } else {
          setVidReady(true);
        }
      } catch { /* fetch failed */ }
      finally { setDownloading(false); }
      return;
    }

    // Images — fetch via proxy, burn watermark, share
    try {
      const res = await fetch(proxyBase);
      if (!res.ok) throw new Error("proxy");
      const blob = await res.blob();

      const img = new Image();
      const imgObjUrl = URL.createObjectURL(blob);
      img.src = imgObjUrl;
      await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = rej; });
      URL.revokeObjectURL(imgObjUrl);

      const canvas = document.createElement("canvas");
      canvas.width  = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(img, 0, 0);

      const wmCanvas = await buildWatermarkCanvas(canvas.width, canvas.height);
      ctx.drawImage(wmCanvas, 0, 0);

      canvas.toBlob(async (wmBlob) => {
        if (!wmBlob) { setTimeout(() => window.open(proxyDl, "_blank"), 100); return; }
        const file = new File([wmBlob], filename, { type: "image/jpeg" });
        if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
          try { await navigator.share({ files: [file], title: "Felcin" }); return; } catch { /* cancelled */ }
        }
        const dlUrl = URL.createObjectURL(wmBlob);
        window.open(dlUrl, "_blank");
        setTimeout(() => URL.revokeObjectURL(dlUrl), 10000);
      }, "image/jpeg", 0.93);

    } catch {
      setTimeout(() => window.open(proxyDl, "_blank"), 100);
    }
  };

  // Seed like state from server data whenever the post changes — initial load AND when a
  // fresh fetch replaces a stale cached post, so a like persists across a page refresh.
  // If the user just toggled a like the server hasn't reflected yet, keep their optimistic
  // value so a stale in-flight fetch can't revert it; once the server catches up, trust it.
  useEffect(() => {
    const serverLiked = Array.isArray(post.likedBy) && post.likedBy.includes(user?.uid || "");
    if (pendingLikeRef.current !== null && pendingLikeRef.current !== serverLiked) {
      setLiked(pendingLikeRef.current);
    } else {
      pendingLikeRef.current = null;
      setLiked(serverLiked);
      setLikeCount(typeof post.likes === "number" ? post.likes : 0);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post.id, user?.uid, post.likedBy, post.likes]);

  // Bookmark + repost state: parent-provided prop → shared cache / batched prime →
  // single getDoc fallback (see lib/engagementCache).
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    if (bookmarkedProp !== undefined) {
      // State was initialised from the prop; just share it with the cache.
      setEngagement("bookmark", user.uid, post.id, bookmarkedProp);
    } else {
      getEngagement("bookmark", user.uid, post.id).then((v) => { if (!cancelled) setBookmarked(v); }).catch(() => {});
    }
    if (!post.isRepost) {
      getEngagement("repost", user.uid, post.id).then((v) => { if (!cancelled && v) setReposted(true); }).catch(() => {});
    }
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, post.id, bookmarkedProp]);

  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !effectiveMediaUrl) return;
    v.muted = true;
    v.setAttribute("muted", "");

    // Start loading when video is 200px away from viewport, play when 50% visible
    const loadObs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          if (v.preload === "none") v.preload = "auto";
        } else {
          v.preload = "none";
        }
      },
      { rootMargin: "200px", threshold: 0 }
    );

    const playObs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          v.play().catch(() => {});
        } else {
          v.pause();
          v.currentTime = 0;
        }
      },
      { threshold: 0.5 }
    );

    loadObs.observe(v);
    playObs.observe(v);
    return () => { loadObs.disconnect(); playObs.disconnect(); v.pause(); };
  }, [effectiveMediaUrl]);

  const mediaType = resolveMediaType(post.contentType, post.mimeType, post.mediaUrl);
  const caption = post.caption || post.text || "";
  const displayName = post.authorName || "User";
  const initial = displayName.charAt(0).toUpperCase();
  const timeStr = post.createdAt?.seconds ? timeAgo(post.createdAt.seconds) : "";
  const viewsLeft = post.maxViews != null ? post.maxViews - (post.viewCount ?? 0) : null;

  // Step 2 of video download: called when user taps "Tap to save" — fires navigator.share
  // within a fresh user gesture so iOS shows the Share Sheet with "Save Video".
  const handleVidSave = async () => {
    if (!vidBlob) return;
    setVidReady(false);
    const file = new File([vidBlob], `felcin-${post.id}.mp4`, { type: "video/mp4" });
    const isMobile = navigator.maxTouchPoints > 0;
    if (isMobile && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: "Felcin", text: caption || "" }); } catch {}
    } else {
      const a = document.createElement("a");
      const blobUrl = URL.createObjectURL(vidBlob);
      a.href = blobUrl;
      a.download = `felcin-${post.id}.mp4`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 3000);
    }
  };

  const openLightbox = (isVid: boolean) => {
    if (isVid) setVideoLightbox(true); else setImgLightbox(true);
    const col = post.contentType === "reel" ? "reels" : "posts";
    getDocs(query(collection(db, col, post.id, "comments"), orderBy("createdAt", "asc"), limit(50)))
      .then((snap) => setLbComments(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LbComment, "id">) }))))
      .catch(() => {});
  };

  const sendLbComment = async () => {
    if (!user) { requireLogin(); return; }
    if (!lbText.trim() || lbSending) return;
    setLbSending(true);
    const t = lbText.trim();
    const col = post.contentType === "reel" ? "reels" : "posts";
    try {
      const ref = await addDoc(collection(db, col, post.id, "comments"), {
        authorId: user.uid, authorName: user.displayName || "User",
        authorPhoto: user.photoURL || "", text: t, createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db, col, post.id), { comments: increment(1) });
      setLbText(""); // clear only after successful save
      setLbComments((prev) => [...prev, { id: ref.id, authorName: user.displayName || "User", authorPhoto: user.photoURL || "", text: t }]);
      if (post.authorId && post.authorId !== user.uid) {
        addDoc(collection(db, "notifications"), { recipientId: post.authorId, senderId: user.uid, senderName: user.displayName || "Someone", senderPhoto: user.photoURL || "", type: "comment", postId: post.id, isReel: post.contentType === "reel", read: false, createdAt: serverTimestamp() }).catch(() => {});
        sendNotification({ recipientUid: post.authorId, type: "comment", senderName: user.displayName || "Someone", senderId: user.uid, postId: post.id, isReel: post.contentType === "reel" });
      }
    } catch {}
    setLbSending(false);
  };

  const handleLike = async () => {
    if (!user) { requireLogin(); return; }
    if (liking) return;
    setLiking(true);
    const newLiked = !liked;
    pendingLikeRef.current = newLiked;
    setLiked(newLiked);
    setLikeCount((c) => c + (newLiked ? 1 : -1));
    try {
      // Reels live in the "reels" collection, not "posts" — writing to the wrong one
      // meant reel/video likes never persisted and disappeared on the next refresh.
      const col = post.contentType === "reel" ? "reels" : "posts";
      await updateDoc(doc(db, col, post.id), {
        likes: increment(newLiked ? 1 : -1),
        likedBy: newLiked ? arrayUnion(user.uid) : arrayRemove(user.uid),
      });
      if (newLiked && post.authorId && post.authorId !== user.uid) {
        addDoc(collection(db, "notifications"), {
          recipientId: post.authorId,
          senderId: user.uid,
          senderName: user.displayName || "Someone",
          senderPhoto: user.photoURL || "",
          type: "like",
          postId: post.id,
          isReel: post.contentType === "reel",
          read: false,
          createdAt: serverTimestamp(),
        }).catch(() => {});
        sendNotification({ recipientUid: post.authorId, type: "like", senderName: user.displayName || "Someone", senderId: user.uid, postId: post.id, isReel: post.contentType === "reel" });
      }
    } catch {
      pendingLikeRef.current = null;
      setLiked(!newLiked);
      setLikeCount((c) => c + (newLiked ? -1 : 1));
    }
    setLiking(false);
  };

  const handleBookmark = async () => {
    if (!user) { requireLogin(); return; }
    if (bookmarking) return;
    setBookmarking(true);
    const ref = doc(db, "users", user.uid, "bookmarks", post.id);
    const newBookmarked = !bookmarked;
    setBookmarked(newBookmarked);
    try {
      if (newBookmarked) await setDoc(ref, { savedAt: serverTimestamp(), postId: post.id });
      else await deleteDoc(ref);
      setEngagement("bookmark", user.uid, post.id, newBookmarked);
    } catch { setBookmarked(!newBookmarked); showError("Couldn't update bookmark"); }
    setBookmarking(false);
  };

  const countShare = () => {
    setShareCount((c) => c + 1); // optimistic
    const col = post.contentType === "reel" ? "reels" : "posts";
    updateDoc(doc(db, col, post.id), { shareCount: increment(1) }).catch(() => setShareCount((c) => Math.max(0, c - 1)));
  };

  const handleShare = async () => {
    countShare();
    const postUrl = `${window.location.origin}/comments?postId=${post.id}`;
    const shareTitle = caption || "Check this out on Felcin";

    if (effectiveMediaUrl && navigator.share) {
      const isVidPost = resolveMediaType(post.contentType, post.mimeType, effectiveMediaUrl) === "video";

      if (!isVidPost) {
        // Images — watermark then share (fast, stays within iOS gesture window)
        const proxyBase = `/api/proxy-media?url=${encodeURIComponent(effectiveMediaUrl)}`;
        try {
          const res = await fetch(proxyBase);
          if (!res.ok) throw new Error();
          const blob = await res.blob();
          const img = new Image();
          const imgObjUrl = URL.createObjectURL(blob);
          img.src = imgObjUrl;
          await new Promise<void>((r, j) => { img.onload = () => r(); img.onerror = j; });
          URL.revokeObjectURL(imgObjUrl);
          const canvas = document.createElement("canvas");
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext("2d")!;
          ctx.drawImage(img, 0, 0);
          const wmCanvas = await buildWatermarkCanvas(canvas.width, canvas.height);
          ctx.drawImage(wmCanvas, 0, 0);
          canvas.toBlob(async (wmBlob) => {
            if (!wmBlob) { navigator.share({ title: shareTitle, url: postUrl }).catch(() => {}); return; }
            const file = new File([wmBlob], `felcin-${post.id}.jpg`, { type: "image/jpeg" });
            if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
              try { await navigator.share({ files: [file], title: "Felcin", text: shareTitle }); return; } catch {}
            }
            navigator.share({ title: shareTitle, url: postUrl }).catch(() => {});
          }, "image/jpeg", 0.93);
          return;
        } catch { /* fall through to URL share */ }
      } else {
        // Videos — always share the post URL. Sharing the raw video file behaves
        // like a download on some devices and blows past the iOS share-gesture
        // window; the URL opens the post (which plays the video) reliably.
        try { await navigator.share({ title: shareTitle, url: postUrl }); return; } catch (err) {
          if (err instanceof Error && err.name === "AbortError") return;
        }
      }
    }

    // Fallback: URL-only share / copy link
    try {
      if (navigator.share) { await navigator.share({ title: shareTitle, url: postUrl }); return; }
    } catch {}
    let clipOk = false;
    try { await navigator.clipboard.writeText(postUrl); clipOk = true; } catch {}
    if (!clipOk) {
      try {
        const ta = document.createElement("textarea");
        ta.value = postUrl; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.focus(); ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        clipOk = true;
      } catch {}
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const copyLink = async () => {
    const url = `${window.location.origin}/comments?postId=${post.id}`;
    await navigator.clipboard.writeText(url).catch(() => {});
    setDotMenu(false);
  };

  const handleReport = async (reason: string) => {
    if (!user) return;
    try {
      await addDoc(collection(db, "reports"), {
        type: "post",
        postId: post.id,
        authorId: post.authorId,
        reporterId: user.uid,
        reason,
        createdAt: serverTimestamp(),
        status: "pending",
      });
    } catch {
      showError("Couldn't send report. Please try again.");
      return;
    }
    setReportDone(true);
  };

  const handleDelete = async () => {
    if (!canDelete) return;
    if (!confirm("Delete this post?")) return;
    setDotMenu(false);
    const col = post.contentType === "reel" ? "reels" : "posts";
    try {
      await deleteDoc(doc(db, col, post.id));
    } catch {
      showError("Couldn't delete post. Please try again.");
      return;
    }
    setDeleted(true);
  };

  const handleRepost = async () => {
    if (!user) { requireLogin(); return; }
    if (reposting || reposted || post.isRepost) return;
    setReposting(true);
    try {
      // Deterministic id so repeated taps / devices can never create duplicate reposts.
      const repostRef = doc(db, "posts", repostDocId(user.uid, post.id));
      if ((await getDoc(repostRef)).exists()) {
        setReposted(true);
        setEngagement("repost", user.uid, post.id, true);
        setReposting(false);
        return;
      }
      await setDoc(repostRef, {
        authorId: user.uid,
        authorName: user.displayName || "User",
        authorPhoto: user.photoURL || null,
        isRepost: true,
        repostOf: post.id,
        repostOriginalAuthorId: post.authorId,
        repostOriginalAuthorName: post.authorName || "User",
        mediaUrl: post.ppvPrice ? null : (post.mediaUrl || null), // never copy paid PPV media into a repost
        caption: post.caption || post.text || null,
        contentType: post.contentType || null,
        createdAt: serverTimestamp(),
        likes: 0, comments: 0,
      });
      await updateDoc(doc(db, post.contentType === "reel" ? "reels" : "posts", post.id), { repostCount: increment(1) });
      setReposted(true);
      setEngagement("repost", user.uid, post.id, true);
      setRepostCount((c) => c + 1);
      if (post.authorId !== user.uid) {
        sendNotification({ recipientUid: post.authorId, type: "repost", senderName: user.displayName || "Someone", senderId: user.uid, postId: post.id });
      }
    } catch {
      showError("Couldn't repost. Please try again.");
    }
    setReposting(false);
  };

  const handleBoost = async (tier: string) => {
    if (!user || boosting) return;
    setBoosting(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch(apiUrl("/api/boost-checkout"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId: post.id, tier, token }),
      });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
    } catch {}
    setBoosting(false);
  };

  const handleBlock = async () => {
    if (!user || user.uid === post.authorId) return;
    setDotMenu(false);
    try {
      await Promise.all([
        setDoc(doc(db, "users", user.uid, "blocked", post.authorId), { blockedAt: serverTimestamp() }),
        setDoc(doc(db, "users", post.authorId, "blockedBy", user.uid), { blockedAt: serverTimestamp() }),
      ]);
    } catch {
      showError("Couldn't block this user. Please try again.");
      return;
    }
    await addDoc(collection(db, "reports"), {
      type: "block",
      blockedUid: post.authorId,
      blockerId: user.uid,
      postId: post.id,
      createdAt: serverTimestamp(),
      status: "pending",
    }).catch(() => {});
    onBlock?.(post.authorId);
    setDeleted(true);
  };

  if (deleted) return null;

  return (
    <>
    {/* Copied toast */}
    {copied && mounted && createPortal(
      <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[9999] px-4 py-2.5 rounded-full text-sm font-semibold pointer-events-none"
        style={{ background: "rgba(255,255,255,0.12)", backdropFilter: "blur(12px)", color: "#fff", border: "1px solid rgba(255,255,255,0.15)" }}>
        Link copied
      </div>,
      document.body
    )}
    {/* Error toast */}
    {errorToast && mounted && createPortal(
      <div role="alert" className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[9999] px-4 py-2.5 rounded-full text-sm font-semibold pointer-events-none"
        style={{ background: "rgba(239,68,68,0.9)", backdropFilter: "blur(12px)", color: "#fff", border: "1px solid rgba(255,255,255,0.15)" }}>
        {errorToast}
      </div>,
      document.body
    )}
    {/* Downloading toast */}
    {downloading && mounted && createPortal(
      <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[9999] px-4 py-2.5 rounded-full text-sm font-semibold pointer-events-none flex items-center gap-2"
        style={{ background: "rgba(255,255,255,0.12)", backdropFilter: "blur(12px)", color: "#fff", border: "1px solid rgba(255,255,255,0.15)" }}>
        <div className="spinner" style={{ width: 14, height: 14 }} />
        Downloading video…
      </div>,
      document.body
    )}
    {/* Saved to Downloads toast — desktop only */}
    {savedToast && mounted && createPortal(
      <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[9999] px-4 py-2.5 rounded-full text-sm font-semibold pointer-events-none flex items-center gap-2"
        style={{ background: "rgba(var(--fx-accent2-rgb),0.15)", backdropFilter: "blur(12px)", color: "var(--fx-accent-2)", border: "1px solid rgba(var(--fx-accent2-rgb),0.3)" }}>
        <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 16, fontVariationSettings: "'FILL' 1" }}>check_circle</span>
        Saved to Downloads
      </div>,
      document.body
    )}
    {/* "Tap to save" prompt — appears after blob is ready, user taps to trigger share sheet */}
    {vidReady && mounted && createPortal(
      <button onClick={handleVidSave}
        className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-2.5 px-5 py-3 rounded-full text-sm font-bold"
        style={{ background: "#a855f7", color: "#fff", boxShadow: "0 4px 24px rgba(168,85,247,0.45)" }}>
        <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 18, fontVariationSettings: "'FILL' 1" }}>ios_share</span>
        Tap to share / save video
      </button>,
      document.body
    )}
    <article style={{ background: "#131313", border: "1px solid rgba(255,255,255,0.07)", borderRadius: 18, overflow: "hidden" }}>
      {/* Repost header */}
      {post.isRepost && (
        <div className="flex items-center gap-1.5 px-4 pt-2.5 pb-0">
          <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 13, color: "#555" }}>repeat</span>
          <span className="text-xs" style={{ color: "#555" }}>
            {post.authorName || "Someone"} reposted
          </span>
        </div>
      )}
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          {/* Primary author */}
          <Link href={`/user-profile?uid=${post.authorId}`} className="flex items-center gap-2 min-w-0">
            {post.authorPhoto ? (
              <img src={post.authorPhoto} alt="" width={36} height={36} loading="eager" className="rounded-full object-cover shrink-0" style={{ width: 36, height: 36 }} />
            ) : (
              <div className="rounded-full flex items-center justify-center font-bold text-sm shrink-0"
                style={{ width: 36, height: 36, background: "#222", color: "#aaa" }}>
                {initial}
              </div>
            )}
          </Link>

          {/* Collab indicator */}
          {post.collabUid && (
            <>
              <span className="text-xs font-bold shrink-0" style={{ color: "#555" }}>×</span>
              <Link href={`/user-profile?uid=${post.collabUid}`} className="flex items-center shrink-0">
                {post.collabPhoto ? (
                  <img src={post.collabPhoto} alt="" className="rounded-full object-cover" style={{ width: 36, height: 36 }} />
                ) : (
                  <div className="rounded-full flex items-center justify-center font-bold text-sm"
                    style={{ width: 36, height: 36, background: "#222", color: "#aaa" }}>
                    {(post.collabName || "C").charAt(0).toUpperCase()}
                  </div>
                )}
              </Link>
            </>
          )}

          <div className="min-w-0 flex-1">
            <div className="font-semibold text-sm truncate" style={{ color: "#f2f2f2" }}>
              {post.collabUid
                ? <><Link href={`/user-profile?uid=${post.authorId}`}>{displayName}</Link><span style={{ color: "#555" }}> × </span><Link href={`/user-profile?uid=${post.collabUid}`}>{post.collabName || "Collaborator"}</Link></>
                : <Link href={`/user-profile?uid=${post.authorId}`}>{displayName}</Link>
              }
            </div>
            {timeStr && <div className="text-xs" style={{ color: "#444" }}>{timeStr}</div>}
          </div>
        </div>
        <button type="button" aria-label="More options" aria-haspopup="dialog" onClick={() => setDotMenu(true)} className="icon-btn" style={{ width: 24, height: 24 }}>
          <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 14 }}>more_horiz</span>
        </button>
      </div>

      {/* Media */}
      {hasMedia && (
        <div className="relative" style={{ background: "#111", overflow: "hidden" }}>
          {isLocked ? (
            <div className="relative w-full flex flex-col items-center justify-center gap-3" style={{ aspectRatio: "1/1", background: "#111" }}>
              {/* Locked: no media URL is sent to the client at all (true paywall). */}
              <div className="relative flex flex-col items-center gap-3 px-6 text-center">
                <div className="w-14 h-14 rounded-full flex items-center justify-center" style={{ background: "rgba(251,191,36,0.15)", border: "1px solid rgba(251,191,36,0.3)" }}>
                  <span className="material-symbols-outlined" style={{ fontSize: 28, color: "#fbbf24", fontVariationSettings: "'FILL' 1" }}>lock</span>
                </div>
                <p className="text-sm font-semibold" style={{ color: "#f2f2f2" }}>Premium content</p>
                <p className="text-xs" style={{ color: "#888" }}>Unlock for ${((post.ppvPrice ?? 0) / 100).toFixed(2)}</p>
                <button onClick={buyPPV} disabled={ppvBuying}
                  className="px-6 py-2.5 rounded-full text-sm font-bold border-none cursor-pointer"
                  style={{ background: "#fbbf24", color: "#000" }}>
                  {ppvBuying ? "Opening…" : `Unlock $${((post.ppvPrice ?? 0) / 100).toFixed(2)}`}
                </button>
              </div>
            </div>
          ) : imgBroken ? (
            <div className="w-full flex items-center justify-center" style={{ color: "#333", aspectRatio: "1/1" }}>
              <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 48 }}>hide_image</span>
            </div>
          ) : mediaType === "video" ? (
            <div className="relative w-full" style={{ aspectRatio: "1/1" }}>
              <video
                ref={videoRef}
                src={effectiveMediaUrl}
                poster={post.thumbnailUrl || undefined}
                muted loop playsInline preload="none"
                className="w-full h-full object-cover cursor-pointer"
                onClick={() => openLightbox(true)}
              />
              {/* Mute toggle — only control remaining */}
              <button type="button" aria-label={videoMuted ? "Unmute video" : "Mute video"}
                onClick={(e) => {
                  e.stopPropagation();
                  const v = videoRef.current;
                  if (!v) return;
                  v.muted = !v.muted;
                  setVideoMuted(v.muted);
                }}
                className="absolute bottom-3 right-3 w-9 h-9 rounded-full flex items-center justify-center border-none cursor-pointer"
                style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}>
                <span className="material-symbols-outlined text-white" aria-hidden="true" style={{ fontSize: 18, fontVariationSettings: "'FILL' 1" }}>
                  {videoMuted ? "volume_off" : "volume_up"}
                </span>
              </button>
            </div>
          ) : (
            <button type="button" aria-label="View full image" className="w-full cursor-pointer relative block p-0 m-0 border-none text-left" onClick={() => openLightbox(false)}
              style={{ background: imgLoaded ? "transparent" : "linear-gradient(110deg,#141414 30%,#1c1c1c 50%,#141414 70%)", backgroundSize: "200% 100%", animation: imgLoaded ? "none" : "shimmer 1.4s linear infinite", minHeight: imgLoaded ? undefined : 220 }}>
              <img src={effectiveMediaUrl} alt={post.caption || `Post by ${displayName}`}
                className="w-full h-auto block"
                loading="lazy" decoding="async"
                onLoad={() => setImgLoaded(true)}
                onError={() => setImgBroken(true)}
                style={{ opacity: imgLoaded ? 1 : 0, transition: "opacity 0.35s ease" }}
              />
            </button>
          )}
          {viewsLeft !== null && (
            <div className="absolute top-2 left-2 flex items-center gap-1 px-2 py-1 rounded-full"
              style={{ background: "rgba(0,0,0,0.65)", backdropFilter: "blur(6px)" }}>
              <span className="material-symbols-outlined text-white" aria-hidden="true" style={{ fontSize: 13 }}>visibility</span>
              <span className="text-white text-xs font-semibold">{Math.max(0, viewsLeft)} left</span>
            </div>
          )}
        </div>
      )}

      {/* Actions */}
      <div className="px-3 pt-2.5 pb-3.5">
        <div className="flex items-center gap-0.5 mb-2.5">
          <button type="button" aria-label={liked ? "Unlike" : "Like"} aria-pressed={liked} onClick={handleLike}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border-none cursor-pointer transition-all"
            style={{ background: liked ? "rgba(239,68,68,0.1)" : "transparent", color: liked ? "#ef4444" : "#555" }}>
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 20, fontVariationSettings: liked ? "'FILL' 1" : "'FILL' 0" }}>favorite</span>
            <span className="text-sm font-semibold">{likeCount}</span>
          </button>

          <Link href={`/comments?postId=${post.id}`} aria-label="Comments"
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full"
            style={{ color: "#555" }}>
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 20 }}>chat_bubble</span>
            <span className="text-sm font-semibold">{Math.max(0, typeof post.comments === "number" ? post.comments : 0)}</span>
          </Link>

          <button type="button" aria-label={reposted ? "Reposted" : "Repost"} aria-pressed={reposted} onClick={handleRepost} disabled={reposting || !!post.isRepost}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border-none cursor-pointer transition-all"
            style={{ background: reposted ? "rgba(var(--fx-accent2-rgb),0.1)" : "transparent", color: reposted ? "var(--fx-accent-2)" : "#555" }}>
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 20, fontVariationSettings: reposted ? "'FILL' 1" : "'FILL' 0" }}>repeat</span>
            {repostCount > 0 && <span className="text-sm font-semibold">{repostCount}</span>}
          </button>

          <button type="button" aria-label="Share" onClick={handleShare}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border-none cursor-pointer"
            style={{ color: "#555", background: "transparent" }}>
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 20 }}>ios_share</span>
            {shareCount > 0 && <span className="text-sm font-semibold">{shareCount}</span>}
          </button>

          {user?.uid === post.authorId && boostEnabled && (
            <button onClick={() => setShowBoostModal(true)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-full border-none cursor-pointer"
              style={{ background: "rgba(99,91,255,0.1)", color: "#635bff", border: "1px solid rgba(99,91,255,0.2)" }}>
              <span className="material-symbols-outlined" style={{ fontSize: 16, fontVariationSettings: "'FILL' 1" }}>rocket_launch</span>
              <span className="text-xs font-bold">Boost</span>
            </button>
          )}

          <button type="button" aria-label={bookmarked ? "Remove bookmark" : "Bookmark"} aria-pressed={bookmarked} onClick={handleBookmark}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border-none cursor-pointer ml-auto transition-all"
            style={{ background: bookmarked ? "rgba(255,255,255,0.1)" : "transparent", color: bookmarked ? "#fff" : "#555" }}>
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 20, fontVariationSettings: bookmarked ? "'FILL' 1" : "'FILL' 0" }}>bookmark</span>
          </button>
        </div>

        {(post.viewCount ?? 0) > 0 && (
          <div className="flex items-center gap-1 px-1 mb-1.5" style={{ color: "#555" }}>
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 15 }}>visibility</span>
            <span className="text-xs font-medium">{fmtCount(post.viewCount!)} {post.viewCount === 1 ? "view" : "views"}</span>
          </div>
        )}

        {caption && (
          <p className="text-sm leading-relaxed px-1" style={{ color: "#aaa" }}>
            <Link href={`/user-profile?uid=${post.authorId}`}
              className="font-semibold mr-1" style={{ color: "#f2f2f2" }}>
              {displayName}
            </Link>
            {caption}
          </p>
        )}
      </div>
    </article>

    {/* 3-dot bottom sheet */}
    {dotMenu && mounted && createPortal(
      <>
        <div className="fixed inset-0" aria-hidden="true" style={{ background: "rgba(0,0,0,0.5)", zIndex: 9998 }} onClick={() => setDotMenu(false)} />
        <div className="fixed bottom-0 left-0 right-0 rounded-t-2xl overflow-hidden"
          style={{ background: "#131313", border: "1px solid rgba(255,255,255,0.08)", paddingBottom: "env(safe-area-inset-bottom,0px)", zIndex: 9999 }}>
          <div className="w-10 h-1 rounded-full mx-auto mt-3 mb-4" style={{ background: "rgba(255,255,255,0.15)" }} />
          {[
            { icon: "ios_share", label: "Share post", action: () => { handleShare(); setDotMenu(false); }, danger: false },
            { icon: "link", label: "Copy link", action: copyLink, danger: false },
            ...(effectiveMediaUrl && (isOwner || user?.uid === post.authorId) ? [
              { icon: "download", label: "Download media", action: handleDownload, danger: false },
            ] : []),
            ...(!canDelete && user?.uid !== post.authorId ? [
              { icon: "flag", label: "Report", action: () => { setDotMenu(false); setReportModal(true); setReportDone(false); }, danger: true },
              { icon: "block", label: "Block user", action: handleBlock, danger: true },
            ] : []),
            ...(canDelete ? [{ icon: "delete", label: "Delete post", action: handleDelete, danger: true }] : []),
          ].map((item) => (
            <button type="button" key={item.label} onClick={item.action}
              className="flex items-center gap-4 w-full px-5 py-4 border-none cursor-pointer"
              style={{ background: "transparent", borderTop: "1px solid rgba(255,255,255,0.05)", color: item.danger ? "#f87171" : "#f2f2f2" }}>
              <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 22, color: item.danger ? "#f87171" : "#aaa" }}>{item.icon}</span>
              <span className="text-sm font-semibold">{item.label}</span>
            </button>
          ))}
          <button type="button" onClick={() => setDotMenu(false)}
            className="flex items-center justify-center w-full py-4 border-none cursor-pointer font-semibold text-sm"
            style={{ background: "transparent", borderTop: "1px solid rgba(255,255,255,0.08)", color: "#555" }}>
            Cancel
          </button>
        </div>
      </>,
      document.body
    )}

    {/* Fullscreen lightbox — media fills entire screen, UI overlaid */}
    {[
      { open: imgLightbox, close: () => { setImgLightbox(false); setLbComments([]); }, isVideo: false },
      { open: videoLightbox, close: () => { setVideoLightbox(false); setLbComments([]); }, isVideo: true },
    ].map(({ open, close, isVideo }, idx) => open && mounted && effectiveMediaUrl && createPortal(
      <div key={idx} className="fixed inset-0" style={{ background: "#000", zIndex: 99999 }}>

        {/* Full-screen media */}
        {isVideo
          ? <video ref={lbVideoRef} src={effectiveMediaUrl} autoPlay loop playsInline
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
          : <img src={effectiveMediaUrl} alt={post.caption || `Post by ${displayName}`}
              style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        }

        {/* Back button — top left */}
        <button type="button" aria-label="Close" onClick={close} className="absolute flex items-center justify-center border-none cursor-pointer"
          style={{ top: "calc(env(safe-area-inset-top, 16px) + 8px)", left: 16, width: 40, height: 40, background: "rgba(0,0,0,0.45)", backdropFilter: "blur(8px)", borderRadius: "50%", zIndex: 2 }}>
          <span className="material-symbols-outlined text-white" aria-hidden="true" style={{ fontSize: 22 }}>arrow_back</span>
        </button>

        {/* Right side action buttons */}
        <div className="absolute right-4 flex flex-col items-center gap-6" style={{ bottom: "calc(env(safe-area-inset-bottom, 24px) + 80px)", zIndex: 2 }}>
          {/* Like */}
          <button type="button" aria-label={liked ? "Unlike" : "Like"} aria-pressed={liked} onClick={handleLike} className="flex flex-col items-center gap-1 border-none bg-transparent cursor-pointer">
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 30, color: liked ? "#ef4444" : "#fff", fontVariationSettings: liked ? "'FILL' 1" : "'FILL' 0", filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.7))" }}>favorite</span>
            <span className="text-xs font-bold text-white" style={{ textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>{likeCount > 0 ? likeCount.toLocaleString() : ""}</span>
          </button>
          {/* Comment */}
          <button type="button" aria-label="Comment" className="flex flex-col items-center gap-1 border-none bg-transparent cursor-pointer" onClick={() => document.getElementById(`lb-comment-input-${post.id}`)?.focus()}>
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 30, color: "#fff", filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.7))" }}>chat_bubble</span>
            <span className="text-xs font-bold text-white" style={{ textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>{(post.comments ?? 0) > 0 ? (post.comments ?? 0).toLocaleString() : ""}</span>
          </button>
          {/* Repost */}
          <button type="button" aria-label={reposted ? "Reposted" : "Repost"} aria-pressed={reposted} onClick={handleRepost} disabled={reposting || !!post.isRepost} className="flex flex-col items-center gap-1 border-none bg-transparent cursor-pointer">
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 30, color: reposted ? "var(--fx-accent-2)" : "#fff", fontVariationSettings: reposted ? "'FILL' 1" : "'FILL' 0", filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.7))" }}>repeat</span>
            <span className="text-xs font-bold text-white" style={{ textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>{repostCount > 0 ? repostCount.toLocaleString() : ""}</span>
          </button>
          {/* Share */}
          <button type="button" aria-label="Share" onClick={handleShare} className="flex flex-col items-center gap-1 border-none bg-transparent cursor-pointer">
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 30, color: "#fff", filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.7))" }}>ios_share</span>
          </button>
          {/* Bookmark */}
          <button type="button" aria-label={bookmarked ? "Remove bookmark" : "Bookmark"} aria-pressed={bookmarked} onClick={handleBookmark} className="flex flex-col items-center gap-1 border-none bg-transparent cursor-pointer">
            <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 30, color: bookmarked ? "#fff" : "#fff", fontVariationSettings: bookmarked ? "'FILL' 1" : "'FILL' 0", filter: "drop-shadow(0 1px 4px rgba(0,0,0,0.7))" }}>bookmark</span>
          </button>
          {/* Author avatar */}
          {post.authorPhoto
            ? <img src={post.authorPhoto} alt="" className="rounded-full object-cover" style={{ width: 36, height: 36, border: "2px solid #fff" }} />
            : <div className="rounded-full flex items-center justify-center text-xs font-bold" style={{ width: 36, height: 36, background: "#333", color: "#fff", border: "2px solid #fff" }}>{(post.authorName || "U").charAt(0).toUpperCase()}</div>
          }
        </div>

        {/* Bottom left — author + caption */}
        <div className="absolute left-4 flex items-end gap-3" style={{ bottom: "calc(env(safe-area-inset-bottom, 24px) + 72px)", right: 72, zIndex: 2 }}>
          <div className="flex-1">
            <p className="text-sm font-bold text-white mb-1" style={{ textShadow: "0 1px 4px rgba(0,0,0,0.8)" }}>{post.authorName || "User"}</p>
            {post.caption && <p className="text-sm text-white leading-snug" style={{ textShadow: "0 1px 4px rgba(0,0,0,0.8)" }}>{post.caption.length > 80 ? post.caption.slice(0, 80) + "…" : post.caption}</p>}
          </div>
        </div>

        {/* Comment input bar — pinned to bottom */}
        <div className="absolute left-0 right-0 flex items-center gap-2 px-4 py-2"
          style={{ bottom: 0, paddingBottom: "calc(env(safe-area-inset-bottom, 8px) + 8px)", background: "rgba(0,0,0,0.55)", backdropFilter: "blur(12px)", zIndex: 2 }}>
          <input
            id={`lb-comment-input-${post.id}`}
            value={lbText} onChange={(e) => setLbText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && sendLbComment()}
            maxLength={1000}
            placeholder="Add a comment…"
            className="flex-1 px-4 py-2.5 rounded-full outline-none text-sm"
            style={{ background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.15)", color: "#fff" }}
          />
          {lbText.trim() && (
            <button onClick={sendLbComment} disabled={lbSending}
              className="font-bold text-sm border-none bg-transparent cursor-pointer text-white">
              Post
            </button>
          )}
        </div>
      </div>,
      document.body
    ))}

    {/* Report modal */}
    {reportModal && mounted && createPortal(
      <>
        <div className="fixed inset-0" style={{ background: "rgba(0,0,0,0.6)", zIndex: 9998 }} onClick={() => setReportModal(false)} />
        <div className="fixed bottom-0 left-0 right-0 rounded-t-2xl overflow-hidden"
          style={{ background: "#131313", border: "1px solid rgba(255,255,255,0.08)", paddingBottom: "env(safe-area-inset-bottom,0px)", zIndex: 9999 }}>
          <div className="w-10 h-1 rounded-full mx-auto mt-3 mb-1" style={{ background: "rgba(255,255,255,0.15)" }} />
          <div className="px-5 py-3">
            <h3 className="font-bold text-base" style={{ color: "#f2f2f2" }}>Report Post</h3>
            <p className="text-xs mt-0.5" style={{ color: "#555" }}>Why are you reporting this post?</p>
          </div>
          {reportDone ? (
            <div className="px-5 py-6 text-center">
              <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 36, color: "var(--fx-accent-2)", display: "block", marginBottom: 8 }}>check_circle</span>
              <p className="font-semibold text-sm" style={{ color: "#f2f2f2" }}>Report submitted</p>
              <p className="text-xs mt-1" style={{ color: "#555" }}>We'll review this within 24 hours.</p>
              <button onClick={() => setReportModal(false)}
                className="mt-4 px-6 py-2 rounded-full text-sm font-semibold border-none cursor-pointer"
                style={{ background: "rgba(255,255,255,0.08)", color: "#f2f2f2" }}>
                Close
              </button>
            </div>
          ) : (
            <>
              {["Spam", "Nudity or sexual content", "Hate speech or discrimination", "Violence or dangerous content", "Harassment or bullying", "Other"].map((reason, i, arr) => (
                <button key={reason} onClick={() => handleReport(reason)}
                  className="flex items-center w-full px-5 py-3.5 border-none cursor-pointer text-left"
                  style={{ background: "transparent", borderTop: "1px solid rgba(255,255,255,0.05)", color: "#f2f2f2" }}>
                  <span className="text-sm font-medium">{reason}</span>
                </button>
              ))}
              <button onClick={() => setReportModal(false)}
                className="flex items-center justify-center w-full py-4 border-none cursor-pointer font-semibold text-sm"
                style={{ background: "transparent", borderTop: "1px solid rgba(255,255,255,0.08)", color: "#555" }}>
                Cancel
              </button>
            </>
          )}
        </div>
      </>,
      document.body
    )}

    {/* Boost modal */}
    {showBoostModal && mounted && createPortal(
      <>
        <div className="fixed inset-0" style={{ background: "rgba(0,0,0,0.75)", zIndex: 9998, backdropFilter: "blur(4px)" }} onClick={() => setShowBoostModal(false)} />
        <div className="fixed bottom-0 left-0 right-0 overflow-hidden"
          style={{ background: "#0e0e0e", border: "1px solid rgba(124,58,237,0.2)", borderBottom: "none", borderRadius: "24px 24px 0 0", paddingBottom: "env(safe-area-inset-bottom,16px)", zIndex: 9999 }}>
          {/* Drag handle */}
          <div style={{ width: 40, height: 4, borderRadius: 4, background: "rgba(255,255,255,0.12)", margin: "12px auto 0" }} />
          {/* Purple glow */}
          <div style={{ position: "absolute", top: 0, left: "50%", transform: "translateX(-50%)", width: 200, height: 60, background: "radial-gradient(ellipse, rgba(124,58,237,0.2) 0%, transparent 70%)", pointerEvents: "none" }} />

          <div style={{ padding: "16px 16px 8px", position: "relative" }}>
            {/* Header */}
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: "rgba(124,58,237,0.15)", border: "1px solid rgba(124,58,237,0.3)", display: "flex", alignItems: "center", justifyContent: "center" }}>
                <span className="material-symbols-outlined" style={{ fontSize: 18, color: "#a78bfa", fontVariationSettings: "'FILL' 1" }}>rocket_launch</span>
              </div>
              <div>
                <p style={{ fontSize: 16, fontWeight: 800, color: "#f2f2f2", margin: 0 }}>Boost this post</p>
                <p style={{ fontSize: 12, color: "#555", margin: 0 }}>Amplify your reach beyond followers</p>
              </div>
            </div>

            {/* Stats row */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, margin: "14px 0" }}>
              {[{ icon: "visibility", label: "More Views" }, { icon: "group_add", label: "New Followers" }, { icon: "trending_up", label: "More Engagement" }].map(s => (
                <div key={s.label} style={{ padding: "10px 8px", borderRadius: 12, background: "rgba(124,58,237,0.06)", border: "1px solid rgba(124,58,237,0.12)", textAlign: "center" }}>
                  <span className="material-symbols-outlined" aria-hidden="true" style={{ fontSize: 18, color: "#7C3AED", fontVariationSettings: "'FILL' 1", display: "block", marginBottom: 4 }}>{s.icon}</span>
                  <p style={{ fontSize: 10, color: "#666", margin: 0, fontWeight: 600 }}>{s.label}</p>
                </div>
              ))}
            </div>

            {/* Tiers */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
              {[
                { id: "basic",    label: "Basic",    price: "$5",  reach: "~1K views",  duration: "1 day",  color: "#635bff", bar: 30 },
                { id: "standard", label: "Standard", price: "$10", reach: "~2.1K views", duration: "2 days", color: "#7C3AED", bar: 60, recommended: true },
                { id: "plus",     label: "Plus",     price: "$15", reach: "~3.7K views", duration: "3 days", color: "#a855f7", bar: 100 },
              ].map((t) => (
                <button key={t.id} onClick={() => handleBoost(t.id)} disabled={boosting}
                  style={{
                    width: "100%", padding: "14px", borderRadius: 14, border: "none", cursor: "pointer", position: "relative", textAlign: "left",
                    background: t.recommended ? "rgba(124,58,237,0.1)" : "rgba(255,255,255,0.03)",
                    outline: t.recommended ? "1px solid rgba(124,58,237,0.35)" : "1px solid rgba(255,255,255,0.06)",
                  }}>
                  {t.recommended && (
                    <span style={{ position: "absolute", top: 10, right: 10, fontSize: 9, fontWeight: 800, letterSpacing: "0.06em", padding: "3px 8px", borderRadius: 50, background: "#7C3AED", color: "#fff" }}>BEST VALUE</span>
                  )}
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                    <div>
                      <p style={{ fontSize: 14, fontWeight: 700, color: "#f2f2f2", margin: "0 0 2px" }}>{t.label}</p>
                      <p style={{ fontSize: 12, color: "#555", margin: 0 }}>{t.reach} · {t.duration}</p>
                    </div>
                    <p style={{ fontSize: 20, fontWeight: 800, color: t.recommended ? "#a78bfa" : "#f2f2f2", margin: 0 }}>{t.price}</p>
                  </div>
                  {/* Reach bar */}
                  <div style={{ height: 3, borderRadius: 50, background: "rgba(255,255,255,0.06)", overflow: "hidden" }}>
                    <div style={{ height: "100%", width: `${t.bar}%`, borderRadius: 50, background: `linear-gradient(90deg, ${t.color}, #a855f7)` }} />
                  </div>
                </button>
              ))}
            </div>

            {boosting && (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "8px 0" }}>
                <div className="spinner" style={{ width: 14, height: 14 }} />
                <p style={{ fontSize: 12, color: "#555", margin: 0 }}>Opening checkout…</p>
              </div>
            )}
          </div>
        </div>
      </>,
      document.body
    )}
    </>
  );
}
