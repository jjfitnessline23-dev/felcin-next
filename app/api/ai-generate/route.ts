export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { getAdminApp } from "@/lib/firebaseAdmin";
import { rateLimit } from "@/lib/rateLimit";

const REPLICATE_API = "https://api.replicate.com/v1";

// Model paths — version resolved dynamically at runtime so it never goes stale
const IMAGE_MODEL = "stability-ai/stable-diffusion-img2img";
const VIDEO_MODEL = "anotherjesse/zeroscope-v2-xl";

const GENERIC_ERROR = "Generation failed. Please try again.";

async function verifyUser(req: NextRequest): Promise<string | null> {
  try {
    const token = req.headers.get("authorization")?.replace("Bearer ", "");
    if (!token) return null;
    const app = getAdminApp();
    if (!app) return null;
    const decoded = await app.auth().verifyIdToken(token);
    return decoded.uid;
  } catch { return null; }
}

// Only fetch source images from Felcin's own Storage buckets or our Cloudinary
// account — never an arbitrary URL (SSRF / using us as a fetch proxy).
const FELCIN_BUCKETS = ["felcin.firebasestorage.app", "felcin.appspot.com"];
function isAllowedImageUrl(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:" || u.port) return false;
  if (u.hostname === "firebasestorage.googleapis.com") {
    return FELCIN_BUCKETS.some((b) => u.pathname.startsWith(`/v0/b/${b}/o/`));
  }
  if (u.hostname === "storage.googleapis.com") {
    return FELCIN_BUCKETS.some((b) => u.pathname.startsWith(`/${b}/`));
  }
  if (u.hostname === "res.cloudinary.com") {
    const cloud = process.env.CLOUDINARY_CLOUD_NAME;
    return cloud ? u.pathname.startsWith(`/${cloud}/`) : true;
  }
  return false;
}

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

async function urlToBase64(url: string): Promise<string> {
  const res = await fetch(url, { redirect: "error" });
  if (!res.ok) throw new Error("source fetch failed");
  const mime = (res.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
  if (!mime.startsWith("image/") || mime.includes("svg")) throw new Error("source is not an image");
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_IMAGE_BYTES) throw new Error("source too large");
  const b64 = Buffer.from(buf).toString("base64");
  return `data:${mime};base64,${b64}`;
}

// Fetch the latest version hash for a model so we never use a stale hash
async function getLatestVersion(modelPath: string, key: string): Promise<string> {
  const res = await fetch(`${REPLICATE_API}/models/${modelPath}/versions`, {
    headers: { Authorization: `Token ${key}` },
  });
  if (!res.ok) throw new Error(`Could not fetch versions for ${modelPath}: ${res.status}`);
  const data = await res.json();
  const version = data.results?.[0]?.id;
  if (!version) throw new Error(`No versions found for ${modelPath}`);
  return version;
}

async function createPrediction(version: string, input: Record<string, unknown>, key: string, retries = 3): Promise<Response> {
  for (let attempt = 0; attempt < retries; attempt++) {
    const res = await fetch(`${REPLICATE_API}/predictions`, {
      method: "POST",
      headers: { Authorization: `Token ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ version, input }),
    });
    if (res.status === 429) {
      const retryAfter = Math.min(parseInt(res.headers.get("retry-after") || "10", 10) || 10, 15);
      await new Promise((r) => setTimeout(r, retryAfter * 1000));
      continue;
    }
    return res;
  }
  throw new Error("Rate limit exceeded. Please try again in a moment.");
}

export async function POST(req: NextRequest) {
  const uid = await verifyUser(req);
  if (!uid) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Each call costs real Replicate money — cap per user.
  if (!(await rateLimit(`ai-generate:${uid}`, 5, 60_000)) ||
      !(await rateLimit(`ai-generate-day:${uid}`, 50, 86_400_000))) {
    return NextResponse.json({ error: "Too many requests — try again later" }, { status: 429 });
  }

  const key = process.env.REPLICATE_API_KEY;
  if (!key) return NextResponse.json({ error: "AI not configured" }, { status: 500 });

  const body = await req.json().catch(() => ({}));
  const { type, imageUrl, style } = body ?? {};
  const prompt = typeof body?.prompt === "string" ? body.prompt.slice(0, 500) : "";
  const strength = typeof body?.strength === "number" && body.strength >= 0 && body.strength <= 1 ? body.strength : undefined;

  const stylePrompts: Record<string, string> = {
    anime:      "anime style, vibrant colors, detailed, Studio Ghibli inspired",
    cartoon:    "cartoon style, bold outlines, colorful, pixar style",
    cinematic:  "cinematic photography, dramatic lighting, film grain, 4k",
    oil:        "oil painting style, impressionist, thick brushstrokes, artistic",
    cyberpunk:  "cyberpunk style, neon lights, futuristic, dark city",
    watercolor: "watercolor painting, soft colors, artistic, flowing",
    sketch:     "pencil sketch, black and white, detailed linework",
    realistic:  "ultra realistic, 8k, photorealistic, detailed",
  };

  const fullPrompt = `${stylePrompts[style] || ""}, ${prompt || "transform this"}`.trim();

  try {
    if (type === "image") {
      if (!imageUrl) return NextResponse.json({ error: "No image provided" }, { status: 400 });
      if (typeof imageUrl !== "string" || !isAllowedImageUrl(imageUrl)) {
        return NextResponse.json({ error: "Unsupported image source" }, { status: 400 });
      }

      const [b64, version] = await Promise.all([
        urlToBase64(imageUrl),
        getLatestVersion(IMAGE_MODEL, key),
      ]);

      const res = await createPrediction(version, {
        image: b64,
        prompt: fullPrompt,
        strength: strength ?? 0.7,
        guidance_scale: 7.5,
        num_inference_steps: 25,
      }, key);

      const prediction = await res.json();
      if (!res.ok) {
        console.error("[ai-generate] image prediction error:", prediction);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 500 });
      }

      const result = await pollPrediction(prediction.id, key);
      return NextResponse.json(result);
    }

    if (type === "video") {
      const version = await getLatestVersion(VIDEO_MODEL, key);

      const res = await createPrediction(version, {
        prompt: fullPrompt,
        num_frames: 24,
        width: 576,
        height: 320,
        guidance_scale: 17.5,
        num_inference_steps: 40,
      }, key);

      const prediction = await res.json();
      if (!res.ok) {
        console.error("[ai-generate] video prediction error:", prediction);
        return NextResponse.json({ error: GENERIC_ERROR }, { status: 500 });
      }

      const result = await pollPrediction(prediction.id, key);
      return NextResponse.json(result);
    }

    return NextResponse.json({ error: "Invalid type" }, { status: 400 });
  } catch (e: unknown) {
    console.error("[ai-generate] exception:", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: GENERIC_ERROR }, { status: 500 });
  }
}

async function pollPrediction(id: string, key: string, maxAttempts = 18): Promise<{ output: string | string[] | null; status: string; error?: string }> {
  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(`${REPLICATE_API}/predictions/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Token ${key}` },
    });
    const data = await res.json();
    if (data.status === "succeeded") return { output: data.output, status: "succeeded" };
    if (data.status === "failed") {
      console.error("[ai-generate] prediction failed:", data.error);
      return { output: null, status: "failed", error: GENERIC_ERROR };
    }
  }
  return { output: null, status: "timeout", error: "Generation took too long. Try a lower strength or simpler style." };
}
