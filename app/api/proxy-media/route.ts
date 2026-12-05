import { NextRequest, NextResponse } from "next/server";

// Only these upstream content types are passed through. Anything else (notably
// image/svg+xml, text/html, application/xhtml+xml) is served as an opaque
// download so a user-uploaded file can never execute script on felcin.com.
const SAFE_IMAGE_TYPES = new Set([
  "image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif",
  "image/avif", "image/heic", "image/heif",
]);

function safeContentType(raw: string | null): string {
  const base = (raw || "").split(";")[0].trim().toLowerCase();
  if (SAFE_IMAGE_TYPES.has(base)) return base;
  if (/^(video|audio)\/[a-z0-9.+-]+$/.test(base)) return base;
  return "application/octet-stream";
}

// Strip anything that could break out of the quoted Content-Disposition filename
// (quotes, backslashes, CR/LF, path separators, non-ASCII) and cap the length.
function safeFilename(raw: string | null): string {
  const cleaned = (raw || "")
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .replace(/^[.\s]+/, "")
    .slice(0, 100)
    .trim();
  return cleaned || "felcin-media";
}

export async function GET(req: NextRequest) {
  const url = req.nextUrl.searchParams.get("url");
  const filename = safeFilename(req.nextUrl.searchParams.get("filename"));
  const forDownload = req.nextUrl.searchParams.get("dl") === "1";

  if (!url) return NextResponse.json({ error: "Missing url" }, { status: 400 });

  // Only proxy Felcin's own Storage buckets — not all of storage.googleapis.com
  // (which would make this an open fetch proxy for every public GCS object).
  let parsed: URL;
  try { parsed = new URL(url); } catch { return NextResponse.json({ error: "Invalid url" }, { status: 400 }); }
  const FELCIN_BUCKETS = ["felcin.firebasestorage.app", "felcin.appspot.com"];
  const allowed =
    parsed.protocol === "https:" &&
    ((parsed.hostname === "firebasestorage.googleapis.com" &&
      FELCIN_BUCKETS.some((b) => parsed.pathname.startsWith(`/v0/b/${b}/o/`))) ||
    (parsed.hostname === "storage.googleapis.com" &&
      FELCIN_BUCKETS.some((b) => parsed.pathname.startsWith(`/${b}/`))));
  if (!allowed) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  try {
    const res = await fetch(parsed.toString(), { redirect: "error" });
    if (!res.ok) return NextResponse.json({ error: "Fetch failed" }, { status: 502 });

    const contentType = safeContentType(res.headers.get("content-type"));
    const headers: Record<string, string> = {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=86400",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    };

    if (forDownload || contentType === "application/octet-stream") {
      headers["Content-Disposition"] = `attachment; filename="${filename}"`;
    }

    // Stream the response instead of buffering — avoids memory issues on large files
    return new NextResponse(res.body, { status: 200, headers });
  } catch {
    return NextResponse.json({ error: "Failed to proxy media" }, { status: 500 });
  }
}
