// Server-only Stripe helpers shared by the payment API routes.
import Stripe from "stripe";
import { NextResponse } from "next/server";

export function getStripe(): Stripe {
  return new Stripe((process.env.STRIPE_SECRET_KEY ?? "").replace(/^﻿/, "").trim(), {
    httpClient: Stripe.createFetchHttpClient(),
  });
}

// past_due = Stripe is still retrying the card → keep perks until it gives up.
export const ACTIVE_SUB_STATES = new Set(["active", "trialing", "past_due"]);

/** Canonical site origin for Stripe success/cancel URLs. */
export function siteOrigin(fallback?: string): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || fallback || "https://felcin.com").replace(/\/+$/, "");
}

/**
 * Turns a client-supplied return path into an absolute same-site URL. Only relative
 * paths ("/foo", not "//evil.com" or "https://...") are accepted — anything else falls
 * back to `defaultPath`. Prevents using our Checkout as an open redirect.
 */
export function safeReturnUrl(input: unknown, defaultPath: string, origin: string): string {
  let path = defaultPath;
  if (typeof input === "string") {
    const s = input.trim();
    if (s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") && !/[\r\n]/.test(s)) path = s;
  }
  return `${origin}${path}`;
}

/** Logs the real error server-side and returns a generic 500 to the client. */
export function serverError(route: string, err: unknown, message = "Something went wrong — please try again") {
  console.error(`[${route}]`, err);
  return NextResponse.json({ error: message }, { status: 500 });
}
