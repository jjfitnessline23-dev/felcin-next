// Server-only: shared guard for the redirect-back *-verify routes.
import type Stripe from "stripe";
import { NextRequest, NextResponse } from "next/server";
import { verifyToken } from "./firebaseAdmin";
import { getStripe } from "./stripeServer";
import { payerUid, type Meta } from "./fulfilment";

export type VerifiedSession =
  | { ok: true; stripe: Stripe; session: Stripe.Checkout.Session; meta: Meta; callerUid: string }
  | { ok: false; response: NextResponse };

/**
 * Authenticates the caller, loads the Checkout Session and checks that it is actually
 * PAID (not merely "complete") and that it was bought by the caller.
 */
export async function loadPaidSession(req: NextRequest, sessionId: string | null | undefined): Promise<VerifiedSession> {
  if (!process.env.STRIPE_SECRET_KEY) {
    return { ok: false, response: NextResponse.json({ ok: false, error: "Payments not configured" }, { status: 503 }) };
  }
  if (!sessionId || typeof sessionId !== "string" || !sessionId.startsWith("cs_")) {
    return { ok: false, response: NextResponse.json({ error: "Missing session_id" }, { status: 400 }) };
  }
  const callerUid = await verifyToken(req.headers.get("authorization"));
  if (!callerUid) return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  const stripe = getStripe();
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.retrieve(sessionId);
  } catch (e) {
    console.error("[verify] session retrieve failed", e);
    return { ok: false, response: NextResponse.json({ ok: false, error: "Session not found" }, { status: 404 }) };
  }
  if (session.payment_status !== "paid") {
    return { ok: false, response: NextResponse.json({ ok: false, error: "Payment not completed" }, { status: 402 }) };
  }
  const meta = (session.metadata ?? {}) as Meta;
  if (!payerUid(meta) || payerUid(meta) !== callerUid) {
    return { ok: false, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  }
  return { ok: true, stripe, session, meta, callerUid };
}

export function sessionCtx(session: Stripe.Checkout.Session) {
  return {
    id: session.id,
    amount: session.amount_total ?? 0,
    createdMs: session.created * 1000,
    source: "verify" as const,
  };
}
