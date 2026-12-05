import { NextRequest, NextResponse } from "next/server";
import {
  createBillingPortalSession,
  getStripe,
  isStripeConfigured,
} from "@/lib/checkout";
import { getSupabaseWithToken, isSupabaseConfigured } from "@/lib/supabase";

export const maxDuration = 30;

/**
 * POST /api/checkout/portal — "Manage Subscription" (Dec 5, full
 * Stripe spec). Creates a Stripe Customer Billing Portal session for
 * the signed-in user's subscription and returns its URL. The
 * customer id comes from the user's own subscriptions row — never
 * from the client. Honest fallbacks, one line each:
 *   - no Stripe key → 503 checkout_not_connected;
 *   - no subscription (or no Stripe customer id) → 409
 *     no_subscription: "You don't have an active subscription to manage.";
 *   - Stripe rejects the portal creation (e.g. the Customer Portal
 *     isn't configured in the Stripe dashboard yet) → 502 with the
 *     honest message that the portal isn't set up yet.
 * Never invents a portal URL and never redirects anywhere without
 * one from Stripe.
 */
export async function POST(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
  if (!token || !isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "sign_in_required", message: "Sign in to manage a subscription." },
      { status: 401 }
    );
  }
  const sb = getSupabaseWithToken(token);
  if (!sb) {
    return NextResponse.json(
      { error: "sign_in_required", message: "Sign in to manage a subscription." },
      { status: 401 }
    );
  }
  const { data: userData, error: userError } = await sb.auth.getUser(token);
  const user = !userError ? userData?.user ?? null : null;
  if (!user) {
    return NextResponse.json(
      { error: "sign_in_required", message: "Sign in to manage a subscription." },
      { status: 401 }
    );
  }
  const { data: sub, error: subError } = await sb
    .from("subscriptions")
    .select("stripe_customer_id, status")
    .eq("user_id", user.id)
    .maybeSingle();
  const customerId = !subError
    ? (sub as { stripe_customer_id: string | null } | null)?.stripe_customer_id ?? null
    : null;
  if (!customerId) {
    return NextResponse.json(
      {
        error: "no_subscription",
        message: "You don't have an active subscription to manage.",
      },
      { status: 409 }
    );
  }
  if (!isStripeConfigured()) {
    return NextResponse.json(
      {
        error: "checkout_not_connected",
        message: "Checkout isn't connected yet — the billing portal opens once Stripe is connected. Nothing has been charged.",
      },
      { status: 503 }
    );
  }
  const stripe = await getStripe();
  if (!stripe) {
    return NextResponse.json(
      {
        error: "checkout_not_connected",
        message: "Checkout isn't connected yet — the billing portal opens once Stripe is connected. Nothing has been charged.",
      },
      { status: 503 }
    );
  }
  try {
    const origin =
      req.headers.get("origin") ?? req.nextUrl.origin ?? "https://studysmart-tau.vercel.app";
    const { url } = await createBillingPortalSession(stripe, customerId, origin);
    return NextResponse.json({ url });
  } catch (err) {
    console.error("[checkout portal] session create failed:", err);
    const message =
      err instanceof Error && /configuration|portal/i.test(err.message)
        ? "The billing portal isn't set up in Stripe yet — your school or account admin needs to enable it in the Stripe dashboard first."
        : "The billing portal could not be opened. Please try again.";
    return NextResponse.json({ error: "portal_failed", message }, { status: 502 });
  }
}
