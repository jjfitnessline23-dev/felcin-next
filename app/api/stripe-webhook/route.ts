/**
 * Stripe webhook endpoint — the reliable fulfilment path for every purchase.
 * Activates purchases even if the buyer closes the app before the redirect-back
 * verify flow runs. All fulfilment is idempotent (lib/fulfilment.ts), keyed on the
 * Checkout Session / PaymentIntent id, so the webhook, the verify routes and Stripe's
 * automatic retries can all run without double-crediting.
 *
 * Register this URL in Stripe Dashboard → Webhooks:
 *   https://felcin.com/api/stripe-webhook
 * Events to listen for:
 *   checkout.session.completed               (all Checkout purchases)
 *   checkout.session.async_payment_succeeded (delayed payment methods, if enabled)
 *   payment_intent.succeeded                 (embedded card-sheet purchases)
 *   customer.subscription.updated            (status change → end perks if no longer active)
 *   customer.subscription.deleted            (cancellation finalized → remove perks)
 */
export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { getStripe } from "@/lib/stripeServer";
import { fulfilPayment, grantSubscriptionFromSession, revokeIfCurrentSubscription } from "@/lib/fulfilment";

async function handleSession(stripe: Stripe, session: Stripe.Checkout.Session) {
  if (session.payment_status !== "paid") return; // async methods arrive later via async_payment_succeeded
  if (session.mode === "subscription") {
    // Monthly badge / Premium: grant only if the subscription is currently active.
    await grantSubscriptionFromSession(stripe, session);
    return;
  }
  await fulfilPayment((session.metadata ?? {}) as Record<string, string>, {
    id: session.id,
    amount: session.amount_total ?? 0,
    createdMs: session.created * 1000,
    source: "session",
  });
}

async function handlePaymentIntent(pi: Stripe.PaymentIntent) {
  // Only direct PIs (tip/subscribe/badge via the embedded card sheet) carry fulfilment
  // metadata. Checkout-originated PIs carry at most tagging metadata ({app, uid, tier})
  // that classifyPayment() doesn't match, so they're no-ops here (the session event
  // fulfils them) and nothing is processed twice.
  await fulfilPayment((pi.metadata ?? {}) as Record<string, string>, {
    id: pi.id,
    amount: pi.amount_received || pi.amount || 0,
    createdMs: pi.created * 1000,
    source: "pi",
  });
}

export async function POST(req: NextRequest) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const body         = await req.text();
  const sig          = req.headers.get("stripe-signature") ?? "";

  const stripe = getStripe();
  let event: Stripe.Event;

  if (webhookSecret) {
    try {
      event = await stripe.webhooks.constructEventAsync(body, sig, webhookSecret);
    } catch (e: unknown) {
      console.error("Webhook signature failed:", (e as Error)?.message);
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    }
  } else if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
    // In prod the secret MUST be set — never process unsigned (forgeable) events.
    console.error("STRIPE_WEBHOOK_SECRET not set in production — rejecting webhook");
    return NextResponse.json({ error: "Webhook not configured" }, { status: 500 });
  } else {
    // Local dev only — process unsigned events but log a warning.
    console.warn("STRIPE_WEBHOOK_SECRET not set — skipping signature verification (dev)");
    try { event = JSON.parse(body); }
    catch { return NextResponse.json({ error: "Invalid body" }, { status: 400 }); }
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        await handleSession(stripe, event.data.object as Stripe.Checkout.Session);
        break;
      case "payment_intent.succeeded":
        await handlePaymentIntent(event.data.object as Stripe.PaymentIntent);
        break;
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        await revokeIfCurrentSubscription(event.data.object as Stripe.Subscription);
        break;
    }
  } catch (e) {
    // Return 500 so Stripe retries — safe because fulfilment is idempotent.
    console.error(`Webhook handler error (${event.type} ${event.id}):`, e);
    return NextResponse.json({ error: "Handler failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
