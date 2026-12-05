"use client";

// Single source of truth for getting the signed-in user's Firebase ID token and for
// building API URLs on the client.
//
// Why this exists: on Capacitor builds `auth` (web SDK) is deliberately null — sign-in
// lives in the native @capacitor-firebase/authentication plugin — so every
// `auth.currentUser?.getIdToken()` call threw on iOS/Android. And the user object exposed
// by useAuth() is a normalized plain object, not a firebase User. Always use
// getAuthToken() (or user.getIdToken(), which delegates here) instead.

import { auth } from "./firebase";

const IS_CAP = process.env.NEXT_PUBLIC_CAPACITOR_BUILD === "true";

/**
 * Returns the current user's Firebase ID token, or undefined when signed out / unavailable.
 * On web this waits for Firebase to finish restoring the persisted session first, so it is
 * safe to call right after a Stripe redirect-back.
 */
export async function getAuthToken(forceRefresh = false): Promise<string | undefined> {
  try {
    if (IS_CAP) {
      const { FirebaseAuthentication } = await import("@capacitor-firebase/authentication");
      const { token } = await FirebaseAuthentication.getIdToken({ forceRefresh });
      return token || undefined;
    }
    if (!auth) return undefined;
    await auth.authStateReady();
    return (await auth.currentUser?.getIdToken(forceRefresh)) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Like getAuthToken but throws when there is no token (for flows that require sign-in). */
export async function requireAuthToken(forceRefresh = false): Promise<string> {
  const token = await getAuthToken(forceRefresh);
  if (!token) throw new Error("Not signed in");
  return token;
}

/**
 * Absolute URL for an app API route. The Capacitor app is a static export served from the
 * device (capacitor://localhost / https://localhost), so a relative "/api/..." would hit the
 * local bundle, not the server. build-capacitor.ps1 bakes NEXT_PUBLIC_API_URL=https://felcin.com.
 * On web NEXT_PUBLIC_API_URL is normally unset → same-origin relative path.
 */
export function apiUrl(path: string): string {
  const base = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/+$/, "");
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

/** Authorization header object (empty when signed out). */
export async function authHeaders(forceRefresh = false): Promise<Record<string, string>> {
  const token = await getAuthToken(forceRefresh);
  return token ? { Authorization: `Bearer ${token}` } : {};
}
