export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { verifyToken } from "@/lib/firebaseAdmin";

const OWNER_UIDS = ["GnpVhd5SRMQGxm0lExe5Ycd6btf2", "FoQAHsSnbdeHayMSl85wR5EliYm1"];

function ts(daysAgo = 0): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return Math.floor((d.getTime() - daysAgo * 86400000) / 1000);
}

// Felcin shares one Stripe account with Drivoagent (same keys), so this account's charges
// include Drivoagent's $19 deal-package sales. We INCLUDE every charge by default and only
// drop the ones we can identify as Drivoagent — because many Felcin charges carry no app tag
// on the charge object (subscription invoice charges don't inherit the subscription metadata),
// so requiring a positive Felcin signal wrongly hid Felcin's own $2.99 sale.
//
// A charge is Drivoagent when ANY of:
//   • metadata.app === "drivoagent" (current Drivoagent checkout tags the PaymentIntent)
//   • its description mentions Drivoagent (e.g. "Drivoagent Deal Package — …")
//   • it's a plain $19.00 payment with no Felcin markers — Drivoagent's deal-package price,
//     and Felcin has no $19.00 product. Guarded by "no transfer_data / no invoice" so a real
//     Felcin $19 tip (Connect transfer) or $19 subscription (invoice) is never mistaken for it.
// metadata.app === "felcin" is always treated as Felcin, short-circuiting the rules above.
function isDrivoagentCharge(c: Stripe.Charge): boolean {
  const app = c.metadata?.app;
  if (app === "felcin") return false;
  if (app === "drivoagent") return true;
  if ((c.description || "").toLowerCase().includes("drivoagent")) return true;
  const invoice = (c as unknown as { invoice?: unknown }).invoice; // not on the pinned type, present at runtime
  if (c.amount === 1900 && !c.transfer_data?.destination && !invoice) return true;
  return false;
}

function isFelcinCharge(c: Stripe.Charge): boolean {
  return !isDrivoagentCharge(c);
}

function sumRevenue(charges: Stripe.Charge[]): number {
  return charges.filter((c) => c.status === "succeeded" && isFelcinCharge(c)).reduce((s, c) => s + c.amount, 0);
}

export async function GET(req: NextRequest) {
  const uid = await verifyToken(req.headers.get("authorization"));
  if (!uid || !OWNER_UIDS.includes(uid)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return NextResponse.json({ error: "Stripe not configured" }, { status: 500 });

  const stripe = new Stripe(key.trim(), { httpClient: Stripe.createFetchHttpClient() });

  const [todayCharges, weekCharges, monthCharges, balance, recentCharges, subsList] = await Promise.all([
    stripe.charges.list({ limit: 100, created: { gte: ts(0) } }),
    stripe.charges.list({ limit: 100, created: { gte: ts(7) } }),
    stripe.charges.list({ limit: 100, created: { gte: ts(30) } }),
    stripe.balance.retrieve(),
    stripe.charges.list({ limit: 20 }),
    // Active recurring subscriptions = Felcin's Premium + creator badges. Drivoagent is
    // one-time only, so it has no subscriptions, but we still filter by app/kind to be safe.
    stripe.subscriptions.list({ status: "active", limit: 100 }),
  ]);

  const todaySucceeded = todayCharges.data.filter((c) => c.status === "succeeded" && isFelcinCharge(c));
  const weekSucceeded = weekCharges.data.filter((c) => c.status === "succeeded" && isFelcinCharge(c));
  const monthSucceeded = monthCharges.data.filter((c) => c.status === "succeeded" && isFelcinCharge(c));

  // Monthly value of a subscription (yearly plans normalised to a monthly figure for MRR).
  const monthlyValue = (s: Stripe.Subscription): number =>
    s.items.data.reduce((sum, it) => {
      const amt = it.price?.unit_amount ?? 0;
      const qty = it.quantity ?? 1;
      return sum + (it.price?.recurring?.interval === "year" ? Math.round(amt / 12) : amt) * qty;
    }, 0);

  const felcinSubs = subsList.data.filter((s) => {
    const app = s.metadata?.app;
    return app === "felcin" || (!app && (s.metadata?.kind === "premium" || s.metadata?.kind === "badge"));
  });
  const premiumSubs = felcinSubs.filter((s) => s.metadata?.kind === "premium");
  const badgeSubs = felcinSubs.filter((s) => s.metadata?.kind === "badge");
  const sumMrr = (arr: Stripe.Subscription[]) => arr.reduce((s, sub) => s + monthlyValue(sub), 0);

  // Badge count by tier label (from subscription_data.metadata.badgeLabel), most popular first.
  const badgeByTier: Record<string, number> = {};
  for (const s of badgeSubs) {
    const label = (s.metadata?.badgeLabel as string) || "Badge";
    badgeByTier[label] = (badgeByTier[label] || 0) + 1;
  }

  return NextResponse.json({
    subscriptions: {
      premium: { count: premiumSubs.length, mrr: sumMrr(premiumSubs) },
      badge: { count: badgeSubs.length, mrr: sumMrr(badgeSubs), byTier: badgeByTier },
      totalMrr: sumMrr(felcinSubs),
      hasMore: subsList.has_more, // >100 active subs — counts would be undercounted, so flag it
    },
    today: { revenue: sumRevenue(todayCharges.data), count: todaySucceeded.length },
    week: { revenue: sumRevenue(weekCharges.data), count: weekSucceeded.length },
    month: { revenue: sumRevenue(monthCharges.data), count: monthSucceeded.length },
    balance: {
      available: balance.available.reduce((s, b) => s + b.amount, 0),
      pending: balance.pending.reduce((s, b) => s + b.amount, 0),
    },
    recent: recentCharges.data.filter(isFelcinCharge).slice(0, 5).map((c) => ({
      id: c.id,
      amount: c.amount,
      status: c.status,
      description: c.description,
      created: c.created,
    })),
  });
}
