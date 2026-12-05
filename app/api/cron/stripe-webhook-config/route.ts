export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";

// Keeps Felcin's Stripe webhook endpoint subscribed to every event that
// /api/stripe-webhook fulfils. Purchases (ads, boosts, gifts, tips, PPV, creator
// subscriptions) are completed from the webhook, so a missing event means a paying
// customer gets nothing. Additive only: never removes events, never touches other
// endpoints on the (shared) Stripe account.

const REQUIRED = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "payment_intent.succeeded",
  "customer.subscription.updated",
  "customer.subscription.deleted",
] as const;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
}

function isFelcinEndpoint(url: string): boolean {
  try {
    const u = new URL(url);
    return /(^|\.)felcin\.com$/.test(u.hostname) && u.pathname.replace(/\/$/, "") === "/api/stripe-webhook";
  } catch { return false; }
}

async function ensure() {
  const key = (process.env.STRIPE_SECRET_KEY ?? "").replace(/^﻿/, "").trim();
  if (!key) return { status: 500, body: { error: "Stripe not configured" } };
  const stripe = new Stripe(key, { httpClient: Stripe.createFetchHttpClient() });

  const endpoints = await stripe.webhookEndpoints.list({ limit: 100 });
  const ours = endpoints.data.filter((e) => isFelcinEndpoint(e.url));
  if (!ours.length) return { status: 200, body: { ok: false, reason: "no felcin webhook endpoint found" } };

  const results = [];
  for (const ep of ours) {
    const current = ep.enabled_events as string[];
    if (current.includes("*")) { results.push({ id: ep.id, status: ep.status, changed: false, all: true }); continue; }
    const missing = REQUIRED.filter((e) => !current.includes(e));
    if (missing.length) {
      await stripe.webhookEndpoints.update(ep.id, {
        enabled_events: [...current, ...missing] as Stripe.WebhookEndpointUpdateParams.EnabledEvent[],
      });
    }
    results.push({ id: ep.id, status: ep.status, changed: missing.length > 0, added: missing });
  }
  return { status: 200, body: { ok: true, endpoints: results } };
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const r = await ensure();
    console.log("stripe-webhook-config", JSON.stringify(r.body));
    return NextResponse.json(r.body, { status: r.status });
  } catch (err) {
    console.error("stripe-webhook-config", err);
    return NextResponse.json({ error: "Failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
