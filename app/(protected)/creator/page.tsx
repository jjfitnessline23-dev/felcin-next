"use client";

import { useState, useRef, useCallback, useEffect, useLayoutEffect } from "react";
import { uploadToCloudinary } from "@/lib/cloudinary";
import { Capacitor } from "@capacitor/core";
import { useRouter, useSearchParams } from "next/navigation";
import { collection, addDoc, setDoc, deleteDoc, serverTimestamp, Timestamp, getDocs, getDoc, doc, limit, query, where } from "@/lib/db";
import { ref, uploadBytesResumable, getDownloadURL } from "firebase/storage";
import { db, storage } from "@/lib/firebase";
import { useAuth } from "@/lib/auth";
import { assertMediaClean, NudityBlockedError } from "@/lib/moderateMedia";

interface CollabUser { uid: string; displayName: string; photoURL: string; }

const FILTERS = [
  { name: "Normal", css: "" },
  { name: "Warm",   css: "sepia(0.35) saturate(1.5) brightness(1.05)" },
  { name: "Cool",   css: "hue-rotate(20deg) saturate(1.25) brightness(1.03)" },
  { name: "Vivid",  css: "saturate(1.9) contrast(1.1)" },
  { name: "Fade",   css: "brightness(1.12) contrast(0.82) saturate(0.85)" },
  { name: "B&W",    css: "grayscale(1) contrast(1.15)" },
  { name: "Drama",  css: "contrast(1.45) brightness(0.88) saturate(0.75)" },
  { name: "Sunset", css: "sepia(0.55) hue-rotate(-18deg) saturate(1.6) brightness(1.06)" },
];

type Mode = "post" | "reel" | "story";


async function uploadFile(file: File, uid: string, onProgress: (pct: number) => void): Promise<string> {
  const ext = file.name.split(".").pop() || "bin";
  const random = Math.random().toString(36).slice(2, 8);
  const storageRef = ref(storage, `uploads/media/${uid}/${Date.now()}_${random}.${ext}`);
  return new Promise((resolve, reject) => {
    const task = uploadBytesResumable(storageRef, file, { contentType: file.type });
    task.on(
      "state_changed",
      (snap) => onProgress(Math.round((snap.bytesTransferred / snap.totalBytes) * 100)),
      reject,
      () => getDownloadURL(task.snapshot.ref).then(resolve).catch(reject),
    );
  });
}

// Time-box an upload so a stalled request can never hang the composer forever.
function withUploadTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("upload timeout")), ms))]);
}

// True ONLY when the native media-picker plugin is actually compiled into the app
// binary. On web, or on an older native build that predates the plugin, this is
// false and we use the normal file input — calling a missing native plugin can
// hang the app, so we must never attempt it unless it's really there.
function nativePickerAvailable() {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("FilePicker");
}

export default function CreatorPage() {
  const { user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  // Reel-first: short video is the highest-reach format, so default to it.
  const initialMode = (searchParams.get("mode") as Mode) || "reel";
  const [mode, setMode] = useState<Mode>(initialMode);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isVideo, setIsVideo] = useState(false);
  const [caption, setCaption] = useState("");
  const [activeFilter, setActiveFilter] = useState(FILTERS[0]);
  const [status, setStatus] = useState<{ msg: string; type: "error" | "success" | "info" } | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [bgUploading, setBgUploading] = useState(false);
  const [bgPct, setBgPct] = useState(0);
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const uploadPromiseRef = useRef<Promise<string> | null>(null);
  const [scheduled, setScheduled] = useState(false);
  const [schedTime, setSchedTime] = useState("");
  const [maxViews, setMaxViews] = useState<number | "">("");
  const [ppvPrice, setPpvPrice] = useState<number | "">("");
  const [collabUser, setCollabUser] = useState<CollabUser | null>(null);
  const [collabSearch, setCollabSearch] = useState("");
  const [collabResults, setCollabResults] = useState<CollabUser[]>([]);
  const [showCollabSearch, setShowCollabSearch] = useState(false);
  const publishingRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const openMediaPickerRef = useRef<(() => void) | undefined>(undefined);
  const [ready, setReady] = useState(false);

  // useLayoutEffect fires before the browser paints — picker opens with zero visible flash
  useLayoutEffect(() => {
    if (nativePickerAvailable()) openMediaPickerRef.current?.();
    else fileRef.current?.click();
    setReady(true);
  }, []);

  // Collab search: server-side prefix queries (same `users` collection the Explore
  // people search uses) — on the lowercase-enforced `username`, plus displayName in a
  // few case variants — instead of downloading the first 200 users and filtering.
  useEffect(() => {
    const term = collabSearch.trim().replace(/^@/, "");
    if (!term) { setCollabResults([]); return; }
    let cancelled = false;
    const load = async () => {
      const END = "";
      const lower = term.toLowerCase();
      const cap = term.charAt(0).toUpperCase() + term.slice(1).toLowerCase();
      const nameVariants = Array.from(new Set([term, lower, cap]));
      try {
        const snaps = await Promise.all([
          getDocs(query(collection(db, "users"), where("username", ">=", lower), where("username", "<=", lower + END), limit(20))),
          ...nameVariants.map((v) => getDocs(query(collection(db, "users"), where("displayName", ">=", v), where("displayName", "<=", v + END), limit(20)))),
        ]);
        if (cancelled) return;
        const seen = new Set<string>();
        const out: CollabUser[] = [];
        snaps.forEach((s) => s.docs.forEach((d) => {
          if (d.id === user?.uid || seen.has(d.id)) return;
          seen.add(d.id);
          const data = d.data();
          out.push({ uid: d.id, displayName: data.displayName || data.username || "", photoURL: data.photoURL || "" });
        }));
        setCollabResults(out.slice(0, 6));
      } catch {
        if (!cancelled) setCollabResults([]);
      }
    };
    const t = setTimeout(load, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [collabSearch, user?.uid]);

  const handleFile = useCallback(async (f: File) => {
    if (f.size > 500 * 1024 * 1024) { setStatus({ msg: "File too large — max 500MB", type: "error" }); return; }
    const mime = f.type || "";
    const fname = f.name.toLowerCase();
    const video = mime.startsWith("video/") || /\.(mp4|mov|avi|webm|mkv|m4v|3gp|hevc|ts|mts|wmv|flv)$/.test(fname);
    setStatus(null);
    setFile(f); setIsVideo(video); setActiveFilter(FILTERS[0]);
    setUploadedUrl(null); setBgUploading(false); setBgPct(0);
    uploadPromiseRef.current = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(URL.createObjectURL(f));

    if (!user) return;

    // Upload straight to Cloudinary the moment a file is picked — it stores the file
    // once and delivers a compatible, optimized format to EVERY device (f_auto,q_auto),
    // so there's no client-side transcoding at all. Falls back to Firebase Storage if
    // Cloudinary is unreachable, so posting never breaks.
    setBgUploading(true); setBgPct(0);
    const promise = (async () => {
      let cloudErr = "";
      try {
        const { url } = await withUploadTimeout(uploadToCloudinary(f, () => user.getIdToken(), (pct) => setBgPct(pct)), 65000);
        return url;
      } catch (e) {
        cloudErr = e instanceof Error ? e.message : String(e);
      }
      // Cloudinary failed or stalled — fall back to Firebase Storage (also time-boxed).
      try {
        return await withUploadTimeout(uploadFile(f, user.uid, (pct) => setBgPct(pct)), 90000);
      } catch (fe) {
        const fbErr = fe instanceof Error ? fe.message : String(fe);
        // Surface BOTH failure reasons so we can pinpoint the root cause.
        throw new Error(`cloud: ${cloudErr || "ok"} | storage: ${fbErr}`);
      }
    })();
    uploadPromiseRef.current = promise;
    promise.then((url) => { setUploadedUrl(url); setBgUploading(false); })
           .catch((err: unknown) => {
             setBgUploading(false);
             uploadPromiseRef.current = null;
             const detail = err instanceof Error ? err.message : "";
             setStatus({ msg: `Couldn't upload that file. (${detail || "unknown error"})`, type: "error" });
           });
  }, [previewUrl, user]);

  // Opens the media picker. On the native app, jumps STRAIGHT to the photo+video
  // gallery via the native picker (no iOS "Photo Library / Take Photo / Choose File"
  // menu). On web — or if the native plugin isn't in the installed binary yet — it
  // falls back to the normal file input, so this is safe to ship before the app rebuild.
  const openMediaPicker = useCallback(async () => {
    if (!nativePickerAvailable()) { fileRef.current?.click(); return; }

    // The native app loads the REMOTE site (server.url = felcin.com), so the WebView
    // origin is https. That makes Capacitor.convertFileSrc() file URLs cross-origin,
    // so fetch()ing the picked file fails — and the old catch below reopened the
    // picker, which looked like the photo library reopening by itself after you hit
    // the checkmark. Read the bytes INLINE via readData instead (a data: URL is
    // same-origin-safe), and only fall back to the OS file input when the PICKER
    // itself can't open — never after a successful pick.
    let picked: { data?: string; blob?: Blob; name: string; mimeType: string } | undefined;
    try {
      const { FilePicker } = await import("@capawesome/capacitor-file-picker");
      const res = await FilePicker.pickMedia({ readData: true });
      picked = res.files?.[0];
    } catch {
      fileRef.current?.click(); // plugin missing (old binary) or picker failed to open
      return;
    }
    if (!picked) return; // user cancelled — do NOT reopen

    let f: File | null = null;
    try {
      if (picked.data) {
        const resp = await fetch(`data:${picked.mimeType};base64,${picked.data}`);
        f = new File([await resp.blob()], picked.name, { type: picked.mimeType });
      } else if (picked.blob) {
        f = new File([picked.blob], picked.name, { type: picked.mimeType });
      }
    } catch {
      f = null;
    }

    if (f) handleFile(f);
    else setStatus({ msg: "Couldn't read that photo. Please try another.", type: "error" });
  }, [handleFile]);
  // Keep a ref in sync (assigned during render) so the mount effect can call the
  // latest picker without adding it as a dependency.
  openMediaPickerRef.current = openMediaPicker;

  const clearFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null); setPreviewUrl(null); setIsVideo(false); setActiveFilter(FILTERS[0]); setStatus(null);
    setUploadedUrl(null); setBgUploading(false); setBgPct(0); uploadPromiseRef.current = null;
    if (fileRef.current) fileRef.current.value = "";
  };

  const publish = async () => {
    // Ref guard: state updates are async, so a fast double-tap could otherwise slip
    // past `publishing` and create the post twice.
    if (!user || publishingRef.current) return;
    publishingRef.current = true;
    setPublishing(true); setStatus(null);
    try {
      // Nudity gate — block disallowed media before it ever becomes a post/reel/story.
      if (file) {
        setStatus({ msg: "Checking media…", type: "info" });
        try {
          await assertMediaClean(file, () => user.getIdToken());
        } catch (e) {
          if (e instanceof NudityBlockedError) {
            setStatus({ msg: e.message, type: "error" });
            publishingRef.current = false;
            setPublishing(false);
            return;
          }
          // Non-block errors fall through — cron backstop will catch anything missed.
        }
      }
      let mediaUrl = ""; let contentType = "text"; let mimeType = "";
      if (file) {
        mimeType = file.type || "";
        const fname = file.name.toLowerCase();
        contentType = (mimeType.startsWith("video/") || /\.(mp4|mov|avi|webm|mkv|m4v|3gp)$/.test(fname)) ? "video" : "image";
        if (uploadedUrl) {
          mediaUrl = uploadedUrl;
        } else if (uploadPromiseRef.current) {
          setStatus({ msg: "Finishing upload…", type: "info" });
          mediaUrl = await uploadPromiseRef.current;
        } else {
          setStatus({ msg: "Uploading…", type: "info" });
          mediaUrl = await withUploadTimeout(uploadFile(file, user.uid, (pct) => { setUploadPct(pct); setStatus({ msg: `Uploading ${pct}%…`, type: "info" }); }), 90000);
        }
      }
      setStatus({ msg: "Saving…", type: "info" });
      const col = mode === "reel" ? "reels" : "posts";
      const scheduledAt = scheduled && schedTime && mode !== "story" ? new Date(schedTime) : null;
      const tags = [...new Set((caption.match(/#([a-zA-Z0-9_]+)/g) || []).map((t) => t.slice(1).toLowerCase()))];
      // Denormalize author name+photo onto the post so the feed never has to do
      // a second lookup per author (kills the N+1 read). Prefer the public profile
      // (source of truth for the feed), fall back to the auth user object.
      let authorName = user.displayName || "";
      let authorPhoto = user.photoURL || "";
      try {
        const prof = await getDoc(doc(db, "users", user.uid, "public", "profile"));
        if (prof.exists()) {
          const d = prof.data();
          authorName = d.displayName || d.username || authorName;
          authorPhoto = d.photoURL || authorPhoto;
        }
      } catch {}
      const ppvCents = ppvPrice !== "" && Number(ppvPrice) > 0 ? Math.round(Number(ppvPrice) * 100) : null;
      // PPV media must NOT sit on the publicly-readable post doc, or anyone could read the
      // doc and bypass the paywall. Blank it here and write the real URL into a gated
      // subcollection (users/{uid}/ppvMedia/{postId}) that only the author or an unlocked
      // buyer can read (see firestore.rules).
      const gatePpvMedia = !!ppvCents && !!mediaUrl;
      const postRef = await addDoc(collection(db, col), {
        authorId: user.uid, authorName, authorPhoto, caption, text: caption,
        mediaUrl: gatePpvMedia ? "" : mediaUrl,
        lockedMedia: gatePpvMedia,
        contentType: mode === "story" ? "story" : mode === "reel" ? "reel" : contentType,
        mimeType, likes: 0, comments: 0,
        status: scheduledAt ? "scheduled" : "published",
        isStory: mode === "story", isReel: mode === "reel",
        filter: activeFilter.name !== "Normal" ? activeFilter.name : "",
        filterCss: activeFilter.css || "",
        scheduledAt: scheduledAt ? Timestamp.fromDate(scheduledAt) : null,
        expiresAt: mode === "story" ? Timestamp.fromDate(new Date(Date.now() + 24 * 3600 * 1000)) : null,
        maxViews: mode === "post" && maxViews !== "" ? Number(maxViews) : null,
        ppvPrice: ppvCents,
        viewCount: 0, tags,
        collabUid: mode === "post" && collabUser ? collabUser.uid : null,
        collabName: mode === "post" && collabUser ? collabUser.displayName : null,
        collabPhoto: mode === "post" && collabUser ? collabUser.photoURL : null,
        createdAt: serverTimestamp(),
      });
      if (gatePpvMedia) {
        // The gated media URL MUST be stored — otherwise the post is a paywall with
        // nothing behind it. On failure, remove the just-created post and surface it.
        try {
          await setDoc(doc(db, "users", user.uid, "ppvMedia", postRef.id), {
            mediaUrl, contentType, mimeType, createdAt: serverTimestamp(),
          });
        } catch (e) {
          await deleteDoc(doc(db, col, postRef.id)).catch(() => {});
          throw new Error("Couldn't save your pay-per-view media. Please try again.", { cause: e });
        }
      }
      setStatus({ msg: scheduledAt ? "Scheduled!" : mode === "story" ? "Story shared!" : mode === "reel" ? "Reel shared!" : "Posted!", type: "success" });
      // Stay in the "publishing" state until we navigate away so the button can't
      // be tapped again and create a duplicate.
      setTimeout(() => router.push(mode === "story" ? "/stories" : "/"), 900);
      return;
    } catch (err: unknown) {
      setStatus({ msg: (err as Error).message || "Failed. Try again.", type: "error" });
    }
    publishingRef.current = false;
    setPublishing(false);
  };

  const canPublish = !publishing && (!!file || !!caption.trim());

  // Don't flash the creator UI — show dark screen until file picker has opened
  if (!ready) return (
    <div className="fixed inset-0" style={{ background: "#090909" }}>
      <input ref={fileRef} type="file" accept="image/*,video/*" className="hidden"
        onChange={(e) => { if (e.target.files?.[0]) handleFile(e.target.files[0]); e.target.value = ""; }} />
    </div>
  );

  return (
    <div className="max-w-lg mx-auto min-h-screen" style={{ background: "#090909" }}>
      {/* Top bar */}
      <div className="flex items-center justify-between px-4 py-3 sticky z-10"
        style={{ top: "env(safe-area-inset-top,0px)", background: "rgba(9,9,9,0.95)", backdropFilter: "blur(20px)", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
        <button onClick={() => router.back()} className="icon-btn" style={{ width: 38, height: 38, color: "#f2f2f2" }}>
          <span className="material-symbols-outlined">arrow_back</span>
        </button>

        {/* Mode tabs — reel first (highest-reach format) */}
        <div className="flex p-0.5 rounded-full" style={{ background: "rgba(255,255,255,0.06)" }}>
          {(["reel", "post", "story"] as Mode[]).map((m) => (
            <button key={m} onClick={() => setMode(m)}
              className="px-4 py-1.5 text-xs font-semibold border-none cursor-pointer capitalize rounded-full transition-all"
              style={{ background: mode === m ? "#fff" : "transparent", color: mode === m ? "#000" : "#666" }}>
              {m === "reel" ? "🎬 Reel" : m}
            </button>
          ))}
        </div>

        <button onClick={publish} disabled={!canPublish}
          className="px-5 py-2 rounded-full text-sm font-bold text-white border-none cursor-pointer"
          style={{ background: canPublish ? "#fff" : "rgba(255,255,255,0.06)", color: canPublish ? "#000" : "#444" }}>
          Share
        </button>
      </div>

      {/* Reel-first nudge */}
      {mode === "reel" && (
        <div className="mx-4 mt-3 px-4 py-2.5 rounded-xl text-xs" style={{ background: "rgba(34,197,94,0.08)", border: "1px solid rgba(34,197,94,0.25)", color: "#a7f3d0" }}>
          🎬 Reels get the most reach. A quick 15–30s clip — a set, a form tip, your progress — goes way further than a photo.
        </div>
      )}

      {/* Status banner */}
      {status && (
        <div className="mx-4 mt-3 px-4 py-3 rounded-xl text-sm font-medium" style={{
          background: status.type === "error" ? "rgba(239,68,68,0.1)" : "rgba(255,255,255,0.06)",
          color: status.type === "error" ? "#f87171" : "#f2f2f2",
          border: `1px solid ${status.type === "error" ? "rgba(239,68,68,0.2)" : "rgba(255,255,255,0.12)"}`,
        }}>
          {status.msg}
        </div>
      )}

      {/* Media area */}
      <div className="relative" style={{ background: "#000", aspectRatio: "1/1", maxHeight: 480 }}>
        {!file ? (
          <label className="flex flex-col items-center justify-center gap-5 w-full h-full cursor-pointer" style={{ minHeight: 300 }}
            onClick={(e) => { if (nativePickerAvailable()) { e.preventDefault(); openMediaPicker(); } }}>
            <input ref={fileRef} type="file" accept="image/*,video/*" className="hidden"
              onChange={(e) => { if (e.target.files?.[0]) handleFile(e.target.files[0]); e.target.value = ""; }} />
            <div className="w-20 h-20 rounded-2xl flex items-center justify-center"
              style={{ background: "#1c1c1c", border: "1px solid rgba(255,255,255,0.1)" }}>
              <span className="material-symbols-outlined" style={{ fontSize: 32, color: "#fff" }}>add_a_photo</span>
            </div>
            <div className="text-center px-8">
              <p className="font-semibold text-base mb-1" style={{ color: "#f2f2f2" }}>Tap to add photo or video</p>
              <p className="text-sm" style={{ color: "#555" }}>Up to 500MB</p>
            </div>
          </label>
        ) : (
          <>
            {isVideo
              ? <video key={previewUrl!} src={previewUrl!} controls muted playsInline className="w-full h-full object-contain" style={{ maxHeight: 480, filter: activeFilter.css || "none" }} />
              : <img src={previewUrl!} alt="" className="w-full h-full object-contain" style={{ maxHeight: 480, filter: activeFilter.css || "none" }} />
            }
            <button onClick={clearFile} className="absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center border-none cursor-pointer"
              style={{ background: "rgba(0,0,0,0.7)", color: "#fff" }}>
              <span className="material-symbols-outlined" style={{ fontSize: 18 }}>close</span>
            </button>
            {bgUploading && (
              <div className="absolute bottom-0 left-0 right-0 px-3 pb-3">
                <div className="rounded-full overflow-hidden" style={{ background: "rgba(0,0,0,0.5)", height: 4 }}>
                  <div className="h-full rounded-full transition-all duration-300" style={{ width: `${bgPct}%`, background: "#a78bfa" }} />
                </div>
                <p className="text-xs text-center mt-1" style={{ color: "rgba(255,255,255,0.7)" }}>Uploading {bgPct}%…</p>
              </div>
            )}
            {!bgUploading && uploadedUrl && (
              <div className="absolute bottom-3 left-3 flex items-center gap-1 px-2 py-1 rounded-full"
                style={{ background: "rgba(0,0,0,0.6)" }}>
                <span className="material-symbols-outlined" style={{ fontSize: 14, color: "var(--fx-accent-2)" }}>check_circle</span>
                <span className="text-xs" style={{ color: "var(--fx-accent-2)" }}>Ready to post</span>
              </div>
            )}
            <label className="absolute bottom-3 right-3 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
              style={{ background: "rgba(0,0,0,0.7)", color: "#fff" }}
              onClick={(e) => { if (nativePickerAvailable()) { e.preventDefault(); openMediaPicker(); } }}>
              <input ref={fileRef} type="file" accept="image/*,video/*" className="hidden"
                onChange={(e) => { if (e.target.files?.[0]) handleFile(e.target.files[0]); e.target.value = ""; }} />
              Change
            </label>
          </>
        )}
      </div>

      {/* Filters */}
      {file && (
        <div className="overflow-x-auto py-3 px-4" style={{ borderTop: "1px solid rgba(255,255,255,0.06)", background: "#0a0a0a", scrollbarWidth: "none" }}>
          <div className="flex gap-3" style={{ width: "max-content" }}>
            {FILTERS.map((f) => (
              <button key={f.name} onClick={() => setActiveFilter(f)} className="flex flex-col items-center gap-1.5 cursor-pointer bg-transparent border-none">
                <div className="rounded-xl overflow-hidden" style={{
                  width: 56, height: 56,
                  border: `2px solid ${activeFilter.name === f.name ? "#fff" : "transparent"}`,
                }}>
                  {previewUrl && (
                    isVideo
                      ? <video src={previewUrl} muted playsInline className="w-full h-full object-cover" style={{ filter: f.css || "none" }} />
                      : <img src={previewUrl} alt={f.name} className="w-full h-full object-cover" style={{ filter: f.css || "none" }} />
                  )}
                </div>
                <span className="text-xs font-medium" style={{ color: activeFilter.name === f.name ? "#fff" : "#555" }}>{f.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Caption + schedule */}
      {file && (
        <div style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}>
          <textarea value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={2200}
            placeholder="Write a caption… #hashtags"
            rows={3}
            className="w-full resize-none outline-none px-4 py-4 leading-relaxed"
            style={{ background: "transparent", border: "none", color: "#f2f2f2", fontSize: 16 }} />
          <div className="text-right px-4 pb-2 text-xs" style={{ color: "#333" }}>{caption.length}/2,200</div>

          {/* Scheduling is not offered for stories — they're ephemeral (expire 24h
              after creation), so a scheduled story would expire before it published. */}
          {mode !== "story" && (
          <div className="flex items-center gap-3 px-4 py-3" style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}>
            <span className="material-symbols-outlined" style={{ fontSize: 18, color: "#444" }}>schedule</span>
            <label className="text-sm font-medium flex-1 cursor-pointer" style={{ color: "#888" }}>Schedule post</label>
            <label className="relative inline-block w-9 h-5 cursor-pointer">
              <input type="checkbox" checked={scheduled} onChange={(e) => setScheduled(e.target.checked)} className="sr-only" />
              <span className="absolute inset-0 rounded-full transition-colors" style={{ background: scheduled ? "#fff" : "#222" }} />
              <span className="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform" style={{ transform: scheduled ? "translateX(16px)" : "none" }} />
            </label>
            {scheduled && (
              <input type="datetime-local" value={schedTime} onChange={(e) => setSchedTime(e.target.value)}
                className="text-sm rounded-lg px-2 py-1 outline-none"
                style={{ background: "#1a1a1a", border: "1px solid rgba(255,255,255,0.1)", color: "#f2f2f2", colorScheme: "dark" }} />
            )}
          </div>
          )}

          {mode === "post" && (
            <div className="flex items-center gap-3 px-4 py-3" style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}>
              <span className="material-symbols-outlined" style={{ fontSize: 18, color: "#444" }}>visibility_off</span>
              <div className="flex-1">
                <p className="text-sm font-medium" style={{ color: "#888" }}>Disappear after views</p>
                <p className="text-xs" style={{ color: "#444" }}>Post auto-deletes after this many views</p>
              </div>
              <input
                type="number"
                min={1}
                max={9999}
                placeholder="∞"
                value={maxViews}
                onChange={(e) => setMaxViews(e.target.value === "" ? "" : Math.max(1, parseInt(e.target.value) || 1))}
                className="text-sm rounded-lg px-3 py-1.5 outline-none text-center"
                style={{ background: "#1a1a1a", border: "1px solid rgba(255,255,255,0.1)", color: "#f2f2f2", width: 72 }}
              />
            </div>
          )}

          <div className="flex items-center gap-3 px-4 py-3" style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}>
            <span className="material-symbols-outlined" style={{ fontSize: 18, color: "#fbbf24" }}>lock</span>
            <div className="flex-1">
              <p className="text-sm font-medium" style={{ color: "#888" }}>Pay-per-view price</p>
              <p className="text-xs" style={{ color: "#444" }}>Charge viewers to unlock this post</p>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-sm" style={{ color: "#555" }}>$</span>
              <input
                type="number" min={0.99} max={999} step={0.01} placeholder="Free"
                value={ppvPrice}
                onChange={(e) => setPpvPrice(e.target.value === "" ? "" : parseFloat(e.target.value))}
                className="text-sm rounded-lg px-3 py-1.5 outline-none text-center"
                style={{ background: "#1a1a1a", border: "1px solid rgba(255,255,255,0.1)", color: "#f2f2f2", width: 72 }}
              />
            </div>
          </div>

          {mode === "post" && (
            <div style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}>
              <div className="flex items-center gap-3 px-4 py-3">
                <span className="material-symbols-outlined" style={{ fontSize: 18, color: "#444" }}>group_add</span>
                <div className="flex-1">
                  <p className="text-sm font-medium" style={{ color: "#888" }}>Collab</p>
                  <p className="text-xs" style={{ color: "#444" }}>Tag another creator as co-author</p>
                </div>
                {collabUser ? (
                  <div className="flex items-center gap-2">
                    {collabUser.photoURL
                      ? <img src={collabUser.photoURL} alt="" className="rounded-full object-cover" style={{ width: 28, height: 28 }} />
                      : <div className="rounded-full flex items-center justify-center text-xs font-bold" style={{ width: 28, height: 28, background: "#222", color: "#aaa" }}>{collabUser.displayName.charAt(0).toUpperCase()}</div>
                    }
                    <span className="text-sm font-semibold" style={{ color: "#f2f2f2" }}>{collabUser.displayName}</span>
                    <button onClick={() => { setCollabUser(null); setCollabSearch(""); }} className="icon-btn" style={{ width: 24, height: 24 }}>
                      <span className="material-symbols-outlined" style={{ fontSize: 15, color: "#555" }}>close</span>
                    </button>
                  </div>
                ) : (
                  <button onClick={() => setShowCollabSearch((v) => !v)}
                    className="text-sm font-semibold px-3 py-1.5 rounded-full border-none cursor-pointer"
                    style={{ background: "rgba(255,255,255,0.08)", color: "#f2f2f2" }}>
                    + Add
                  </button>
                )}
              </div>

              {showCollabSearch && !collabUser && (
                <div className="px-4 pb-3">
                  <input
                    type="text"
                    placeholder="Search by name…"
                    value={collabSearch}
                    onChange={(e) => setCollabSearch(e.target.value)}
                    autoFocus
                    className="w-full px-3 py-2 rounded-xl outline-none text-sm"
                    style={{ background: "#1a1a1a", border: "1px solid rgba(255,255,255,0.1)", color: "#f2f2f2" }}
                  />
                  {collabResults.length > 0 && (
                    <div className="mt-2 rounded-xl overflow-hidden" style={{ border: "1px solid rgba(255,255,255,0.08)" }}>
                      {collabResults.map((u, i) => (
                        <button key={u.uid} onClick={() => { setCollabUser(u); setCollabSearch(""); setShowCollabSearch(false); }}
                          className="flex items-center gap-3 w-full px-3 py-2.5 text-left border-none cursor-pointer"
                          style={{ background: "#131313", borderTop: i > 0 ? "1px solid rgba(255,255,255,0.05)" : "none" }}>
                          {u.photoURL
                            ? <img src={u.photoURL} alt="" className="rounded-full object-cover shrink-0" style={{ width: 32, height: 32 }} />
                            : <div className="rounded-full flex items-center justify-center text-xs font-bold shrink-0" style={{ width: 32, height: 32, background: "#222", color: "#aaa" }}>{u.displayName.charAt(0).toUpperCase()}</div>
                          }
                          <span className="text-sm font-semibold" style={{ color: "#f2f2f2" }}>{u.displayName}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Publishing overlay */}
      {publishing && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-5" style={{ background: "rgba(0,0,0,0.9)" }}>
          <div className="spinner" />
          <p className="text-sm font-semibold" style={{ color: "#f2f2f2" }}>{status?.msg || "Publishing…"}</p>
          {uploadPct > 0 && uploadPct < 100 && (
            <div className="w-48 h-1 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.08)" }}>
              <div className="h-full rounded-full transition-all" style={{ width: uploadPct + "%", background: "#fff" }} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
