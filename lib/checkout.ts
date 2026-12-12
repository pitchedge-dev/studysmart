/**
 * Scholar + School checkout — full Stripe integration (Dec 5, plans
 * job; user Dec 5 10:35 "just connect stripe actually", Dec 5 10:50
 * full spec).
 *
 * Stripe is CONNECTED (test-mode sandbox account "Study-Smart
 * sandbox", livemode false — no real charges possible). The parent
 * created the products/prices in Stripe (test mode); their IDs are
 * the source of truth, as constants below. Stripe price IDs are
 * public identifiers, not secrets — but NO secret key, publishable
 * key, or webhook secret appears anywhere in code. Keys come from
 * env (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET), set by the parent
 * in Vercel. While the secret key is absent, every checkout path
 * answers honestly that checkout isn't connected yet, and NO charge
 * is possible. The client flow is a plain redirect to the Checkout
 * session URL, which needs NO client-side Stripe key — the code
 * never reads a publishable key.
 *
 * Stripe is lazy-imported (getStripe) so a route loads fine without
 * the key; nothing imports it at module top-level in a way that
 * crashes without the key. The StripeClientLike structural type lets
 * tests pass a mock client — tests never hit live Stripe.
 */

import type Stripe from "stripe";

/** Scholar — $5.99/month (parent-created in Stripe, test mode). */
export const SCHOLAR_PRODUCT_ID = "prod_VkqwmjgaNyZDO9";
export const SCHOLAR_PRICE_ID = "price_1UjLEwPeQ3qt5sThpGqXeBps";
/** School License (parent-created in Stripe, test mode). Monthly
 *  $299/mo; yearly $2,999/yr (2 months free). A duplicate $299/mo
 *  price was created by mistake and DEACTIVATED — only the monthly
 *  ID below is ever used. */
export const SCHOOL_PRODUCT_ID = "prod_VkqwGXL3cXyxN4";
export const SCHOOL_MONTHLY_PRICE_ID = "price_1UjLF9PeQ3qt5sTh8KdDmukU";
export const SCHOOL_YEARLY_PRICE_ID = "price_1UjLF3PeQ3qt5sThyUcC427f";

export const SCHOLAR_PRICE_MONTHLY_USD = 5.99;
export const SCHOOL_PRICE_MONTHLY_USD = 299;
export const SCHOOL_PRICE_YEARLY_USD = 2999;

/** Honest message shown everywhere checkout is unavailable. */
export const CHECKOUT_NOT_CONNECTED_MESSAGE =
  "Checkout isn't connected yet — Scholar checkout opens once Stripe is connected. Nothing has been charged, and no payment details were collected.";

/** True only when a Stripe secret key is configured. */
export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

/** True only when the Stripe webhook secret is configured. */
export function isStripeWebhookConfigured(): boolean {
  return Boolean(process.env.STRIPE_WEBHOOK_SECRET);
}

/** True only when checkout can actually run (secret key present —
 *  the price IDs are constants, so they are never the missing piece). */
export function isCheckoutConfigured(): boolean {
  return isStripeConfigured();
}

/**
 * The Stripe client, or null when no key is configured. The `stripe`
 * package is imported lazily inside this function — never at module
 * top-level — so routes load fine without a key.
 */
export async function getStripe(): Promise<Stripe | null> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  const { default: StripeCtor } = await import("stripe");
  return new StripeCtor(key);
}

/**
 * Minimal Stripe surface the checkout code needs — the real SDK
 * client satisfies it, and tests pass a mock. Nothing here ever
 * touches the network except through the injected client.
 */
export type StripeClientLike = {
  checkout: {
    sessions: {
      create(
        params: Stripe.Checkout.SessionCreateParams
      ): Promise<{ url?: string | null }>;
      retrieve(sessionId: string): Promise<Stripe.Checkout.Session>;
    };
  };
  billingPortal: {
    sessions: {
      create(params: {
        customer: string;
        return_url: string;
      }): Promise<{ url?: string | null }>;
    };
  };
};

/**
 * Params for the Scholar Checkout session: subscription mode, the
 * Scholar Price ID constant. Success/cancel land back on the pricing
 * view with ?checkout=success&session_id=… / ?checkout=cancelled —
 * the success page verifies the session server-side before showing
 * any "welcome to Scholar" state.
 */
export type ScholarBillingInterval = "monthly" | "annual";
/** Annual Scholar price ($49.99/yr) — created in Stripe by parent,
 *  id supplied via env; unset = annual honestly unavailable. */
export function scholarAnnualPriceId(): string | null {
  return process.env.STRIPE_SCHOLAR_ANNUAL_PRICE_ID || null;
}
export function scholarPriceIdForInterval(
  interval: ScholarBillingInterval
): string | null {
  return interval === "annual" ? scholarAnnualPriceId() : SCHOLAR_PRICE_ID;
}

export function scholarSessionParams(
  origin: string,
  userId: string,
  userEmail?: string | null,
  returnTo: string = "/",
  opts: { interval?: ScholarBillingInterval; parentLink?: boolean } = {}
): Stripe.Checkout.SessionCreateParams {
  const base = origin.replace(/\/$/, "");
  const path = returnTo.startsWith("/") ? returnTo : "/";
  const interval = opts.interval ?? "monthly";
  const price = scholarPriceIdForInterval(interval);
  if (!price) throw new Error("annual_price_not_configured");
  return {
    mode: "subscription",
    line_items: [{ price, quantity: 1 }],
    success_url: `${base}${path}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}${path}?checkout=cancelled`,
    metadata: {
      user_id: userId,
      plan: "scholar",
      billing_interval: interval,
      ...(opts.parentLink ? { parent_link: "1" } : {}),
    },
    subscription_data: {
      metadata: { user_id: userId, plan: "scholar", billing_interval: interval },
    },
    ...(userEmail ? { customer_email: userEmail } : {}),
  };
}

export type SchoolBillingInterval = "monthly" | "yearly";

/**
 * Params for the School License Checkout session: subscription mode,
 * the monthly ($299) or yearly ($2,999) Price ID constant. The
 * school name + domains ride as session metadata so the webhook can
 * auto-register the school on payment — no school is ever registered
 * from an unverified claim. Success/cancel land back on the
 * /schools-partner page (or `returnTo`) with the session id for
 * server-side verification.
 */
export function schoolSessionParams(
  origin: string,
  userId: string,
  opts: {
    interval: SchoolBillingInterval;
    schoolName: string;
    domains: string[];
    email?: string | null;
    returnTo?: string;
  }
): Stripe.Checkout.SessionCreateParams {
  const base = origin.replace(/\/$/, "");
  const path = opts.returnTo?.startsWith("/") ? opts.returnTo : "/schools-partner";
  return {
    mode: "subscription",
    line_items: [
      {
        price:
          opts.interval === "yearly"
            ? SCHOOL_YEARLY_PRICE_ID
            : SCHOOL_MONTHLY_PRICE_ID,
        quantity: 1,
      },
    ],
    success_url: `${base}${path}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}${path}?checkout=cancelled`,
    metadata: {
      user_id: userId,
      plan: "school",
      school_name: opts.schoolName,
      domains: opts.domains.join(","),
      billing_interval: opts.interval,
    },
    ...(opts.email ? { customer_email: opts.email } : {}),
  };
}

/**
 * Create a Checkout session through the injected client and return
 * its URL. Throws when Stripe returns no URL — the caller turns
 * that into an honest 502, never a fake success.
 */
export async function createCheckoutSession(
  client: StripeClientLike,
  params: Stripe.Checkout.SessionCreateParams
): Promise<{ url: string }> {
  const session = await client.checkout.sessions.create(params);
  if (!session.url) {
    throw new Error("Stripe did not return a checkout link.");
  }
  return { url: session.url };
}

/**
 * Create a Stripe Customer Billing Portal session ("Manage
 * Subscription") through the injected client. Throws when Stripe
 * returns no URL — the caller reports honestly that the portal
 * isn't available (e.g. not configured in the Stripe dashboard).
 */
export async function createBillingPortalSession(
  client: StripeClientLike,
  customerId: string,
  returnUrl: string
): Promise<{ url: string }> {
  const session = await client.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl,
  });
  if (!session.url) {
    throw new Error("Stripe did not return a billing portal link.");
  }
  return { url: session.url };
}

export type VerifiedCheckoutSession = {
  paid: true;
  /** "scholar" or "school" — from the session's metadata. */
  plan: "scholar" | "school";
  userId: string;
  customerId: string | null;
  subscriptionId: string | null;
  sessionId: string;
  /** School checkout only: name + domains from metadata. */
  schoolName: string | null;
  domains: string[];
  billingInterval: SchoolBillingInterval | null;
};

/**
 * Verify a Checkout session server-side (the success page calls this
 * before showing any "welcome" state). Returns the paid session's
 * details, or null when the key is absent, the session does not
 * exist, or it was not paid. Nothing is ever granted from the URL
 * params alone — only from Stripe's own record.
 */
export async function verifyCheckoutSession(
  sessionId: string,
  client?: StripeClientLike | null
): Promise<VerifiedCheckoutSession | null> {
  const stripe = client ?? (await getStripe());
  if (!stripe) return null;
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.mode !== "subscription") return null;
    if (session.payment_status !== "paid") return null;
    const userId =
      typeof session.metadata?.user_id === "string"
        ? session.metadata.user_id
        : "";
    if (!userId) return null;
    const plan =
      session.metadata?.plan === "school" ? "school" : "scholar";
    const domains =
      typeof session.metadata?.domains === "string"
        ? session.metadata.domains
            .split(",")
            .map((d) => d.trim().toLowerCase())
            .filter(Boolean)
        : [];
    return {
      paid: true,
      plan,
      userId,
      customerId:
        typeof session.customer === "string" ? session.customer : null,
      subscriptionId:
        typeof session.subscription === "string" ? session.subscription : null,
      sessionId: session.id,
      schoolName:
        typeof session.metadata?.school_name === "string"
          ? session.metadata.school_name
          : null,
      domains,
      billingInterval:
        session.metadata?.billing_interval === "yearly"
          ? "yearly"
          : session.metadata?.billing_interval === "monthly"
            ? "monthly"
            : null,
    };
  } catch (err) {
    console.error("[checkout] session verify failed:", err);
    return null;
  }
}

/**
 * Verify a Stripe webhook signature against the raw request body.
 * Returns the parsed event, or null when the secret is absent, the
 * signature is missing, or verification fails. The caller writes
 * nothing when this returns null.
 */
export async function verifyWebhookEvent(
  rawBody: string,
  signature: string | null
): Promise<Stripe.Event | null> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !signature) return null;
  const stripe = await getStripe();
  if (!stripe) return null;
  try {
    return stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch (err) {
    console.error("[checkout webhook] signature verification failed:", err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Webhook event handling — pure decision logic over injected deps, so
// tests can run it with mocks and never touch Stripe or Supabase.
// ---------------------------------------------------------------------------

/** Our subscriptions.status values (migration 0027). */
export type SubscriptionStatus = "active" | "past_due" | "cancelled" | "trialing";

/**
 * Map a Stripe subscription status onto our status enum. A Stripe
 * subscription that stopped being payable (unpaid, incomplete_expired,
 * canceled) is cancelled here — the user loses Scholar/School until
 * they pay again; `incomplete` (never completed checkout) is
 * past_due, never active, so an unfinished checkout can never grant
 * a plan.
 */
export function mapStripeSubscriptionStatus(
  stripeStatus: string
): SubscriptionStatus {
  switch (stripeStatus) {
    case "active":
      return "active";
    case "trialing":
      return "trialing";
    case "past_due":
      return "past_due";
    case "incomplete":
      return "past_due";
    default:
      return "cancelled";
  }
}

/** Shape of a Stripe subscription object as the webhook needs it. */
export type StripeSubscriptionLike = {
  id: string;
  customer: string | null;
  status: string;
  metadata?: { user_id?: string; plan?: string };
  cancel_at?: number | null;
  canceled_at?: number | null;
  current_period_end?: number | null;
};

export type WebhookDeps = {
  /** Grant a plan row from a verified paid checkout. */
  grantPlan: (args: {
    userId: string;
    plan: "scholar" | "school";
    customerId: string;
    subscriptionId: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  /** Sync one subscription's status (upgrade / past-due / cancel). */
  syncSubscription: (args: {
    subscriptionId: string;
    customerId: string | null;
    status: SubscriptionStatus;
    plan: "scholar" | "school" | null;
    endsAt: string | null;
    userId: string | null;
  }) => Promise<{ ok: boolean; error?: string }>;
  /** Auto-register a school bought through school checkout. */
  registerSchoolFromCheckout: (args: {
    schoolName: string;
    domains: string[];
    userId: string;
  }) => Promise<{ ok: boolean; reason?: string }>;
  /**
   * Issue the buyer's Scholar access code (Wave 14 Job 1, Dec 7
   * 2026). Called ONLY for a paid Scholar checkout, AFTER the
   * plan is granted — never before, never for a school checkout.
   * The code is the buyer's spare: their own Scholar comes from
   * the subscription; the code upgrades ONE more account. Optional
   * because the route wires it (see
   * app/api/checkout/webhook/route.ts); when it is absent, or when
   * it fails, the buyer still gets their code — GET
   * /api/scholar-code issues it on the success page against the
   * Stripe-verified subscription row. A failure here is therefore
   * logged in `detail`, never a failed webhook: the grant above
   * already happened and Stripe must not retry-storm it. The code
   * VALUE is never returned here and never logged — the buyer sees
   * it on their own success page.
   */
  issueScholarCode?: (args: {
    userId: string;
    subscriptionId: string;
  }) => Promise<{ ok: boolean; error?: string }>;
};

export type WebhookHandling = {
  /** True when the event was one this app acts on. */
  handled: boolean;
  detail: string;
};

/**
 * Handle ONE verified webhook event. The caller guarantees the
 * signature was verified — this function never trusts an event from
 * anywhere else. A failed write is reported in `detail` and logged
 * by the caller; the caller still answers 200 so Stripe does not
 * retry-storm a row the success-verify path will grant anyway.
 */
export async function handleStripeWebhookEvent(
  event: Stripe.Event,
  deps: WebhookDeps
): Promise<WebhookHandling> {
  if (event.type === "checkout.session.completed") {
    const session = event.data.object as {
      mode?: string;
      payment_status?: string;
      metadata?: {
        user_id?: string;
        plan?: string;
        school_name?: string;
        domains?: string;
      };
      customer?: string | { id?: string };
      subscription?: string | { id?: string };
    };
    const userId =
      typeof session.metadata?.user_id === "string"
        ? session.metadata.user_id
        : "";
    const customerId =
      typeof session.customer === "string"
        ? session.customer
        : (session.customer?.id ?? null);
    const subscriptionId =
      typeof session.subscription === "string"
        ? session.subscription
        : (session.subscription?.id ?? null);
    if (
      session.mode !== "subscription" ||
      session.payment_status !== "paid" ||
      !userId ||
      !customerId ||
      !subscriptionId
    ) {
      return { handled: false, detail: "checkout.session.completed was not a paid subscription" };
    }
    const plan =
      session.metadata?.plan === "school" ? "school" : "scholar";
    if (plan === "school") {
      const schoolName =
        typeof session.metadata?.school_name === "string"
          ? session.metadata.school_name
          : "";
      const domains =
        typeof session.metadata?.domains === "string"
          ? session.metadata.domains
              .split(",")
              .map((d) => d.trim().toLowerCase())
              .filter(Boolean)
          : [];
      if (schoolName && domains.length > 0) {
        const reg = await deps.registerSchoolFromCheckout({
          schoolName,
          domains,
          userId,
        });
        if (!reg.ok) {
          // The payment still happened — the subscription row below
          // is granted, and the founder follows up on the school
          // registration (a domain already belonging to another
          // school is never hijacked). Never fail the webhook over it.
          console.error(
            "[checkout webhook] school auto-registration failed:",
            reg.reason ?? "unknown"
          );
        }
      }
    }
    const granted = await deps.grantPlan({
      userId,
      plan,
      customerId,
      subscriptionId,
    });
    if (!granted.ok) {
      return {
        handled: true,
        detail: `grant failed: ${granted.error ?? "unknown"}`,
      };
    }
    // Scholar only: issue the buyer's spare Scholar access code
    // (Wave 14 Job 1). After the grant, never before — a code is
    // only ever issued for a paid Scholar subscription. A school
    // checkout gets no Scholar code. When the dep is absent (the
    // route has not wired it yet) or the issue fails, the grant
    // still stands and GET /api/scholar-code issues the code on
    // the success page — so this never fails the webhook.
    if (plan === "scholar" && deps.issueScholarCode) {
      const issued = await deps.issueScholarCode({
        userId,
        subscriptionId,
      });
      if (!issued.ok) {
        console.error(
          "[checkout webhook] scholar code issue failed:",
          issued.error ?? "unknown"
        );
        return {
          handled: true,
          detail: `scholar granted for ${userId}; scholar code issue failed: ${issued.error ?? "unknown"}`,
        };
      }
      return {
        handled: true,
        detail: `scholar granted for ${userId} with scholar code issued`,
      };
    }
    return {
      handled: true,
      detail: `${plan} granted for ${userId}`,
    };
  }

  if (
    event.type === "customer.subscription.created" ||
    event.type === "customer.subscription.updated" ||
    event.type === "customer.subscription.deleted"
  ) {
    const sub = event.data.object as unknown as StripeSubscriptionLike;
    if (!sub || typeof sub.id !== "string" || !sub.id) {
      return { handled: false, detail: "subscription event had no subscription id" };
    }
    const status = mapStripeSubscriptionStatus(
      event.type === "customer.subscription.deleted" ? "canceled" : sub.status
    );
    // ends_at: when Stripe says the subscription ends (cancellation
    // or period end), or now for a deletion with no date.
    const endsAtSeconds =
      sub.cancel_at ?? sub.canceled_at ?? sub.current_period_end ?? null;
    const endsAt =
      status === "cancelled"
        ? new Date((endsAtSeconds ?? Math.floor(Date.now() / 1000)) * 1000).toISOString()
        : null;
    const metadataUserId =
      typeof sub.metadata?.user_id === "string" ? sub.metadata.user_id : null;
    const plan =
      sub.metadata?.plan === "school"
        ? "school"
        : sub.metadata?.plan === "scholar"
          ? "scholar"
          : null;
    const synced = await deps.syncSubscription({
      subscriptionId: sub.id,
      customerId: sub.customer ?? null,
      status,
      plan,
      endsAt,
      userId: metadataUserId,
    });
    return {
      handled: true,
      detail: synced.ok
        ? `subscription ${sub.id} synced to ${status}`
        : `sync failed: ${synced.error ?? "unknown"}`,
    };
  }

  return { handled: false, detail: `ignored event ${event.type}` };
}
