import { NextRequest, NextResponse } from "next/server";
import {
  ensureReferralPromo,
  getStripe,
  handleStripeWebhookEvent,
  isStripeWebhookConfigured,
  verifyWebhookEvent,
  type SubscriptionStatus,
  type WebhookDeps,
} from "@/lib/checkout";
import {
  issueScholarCodeForSubscription,
  type ScholarCodeIssueClient,
} from "@/lib/scholarCodes";
import { getSupabase, getSupabaseServiceRole } from "@/lib/supabase";
import { ensureFamilyGroup, type FamilyGroupClient } from "@/lib/familyGroupServer";
import { markSchoolPaid } from "@/lib/masterAccessCodesServer";

export const maxDuration = 30;

/**
 * Stripe webhook (Dec 5, plans job; full spec Dec 5 10:50).
 *
 * WEBHOOK URL TO REGISTER in the Stripe dashboard (the user/parent
 * does this, not this job):
 *   https://studysmart-tau.vercel.app/api/checkout/webhook
 * Events to subscribe to: checkout.session.completed,
 * customer.subscription.created, customer.subscription.updated,
 * customer.subscription.deleted. (Production URL, not a preview URL:
 * the webhook must point at the live site or subscription events
 * from real payments will never arrive.)
 *
 * With no STRIPE_WEBHOOK_SECRET (no Stripe connection), this answers
 * 503 and writes NOTHING. With the secret set, the signature is
 * verified first and only verified events touch the subscriptions
 * table (see lib/checkout.ts handleStripeWebhookEvent):
 *   - checkout.session.completed (subscription, paid) → grant the
 *     plan at once; for a school checkout, auto-register the school
 *     (name + domains from session metadata) so every teacher and
 *     student at that school gets unlimited access on sign-in. A
 *     domain already registered to another school is never hijacked.
 *   - customer.subscription.created/updated/deleted → sync status,
 *     so a cancellation, failed payment, or deletion reverts the
 *     account cleanly to Free limits (status cancelled, plan
 *     resolution falls back to free).
 * Writes prefer the service-role client (SUPABASE_SERVICE_ROLE_KEY,
 * set in Vercel Production + Preview) — the legitimate RLS bypass
 * for server-side billing writes — and fall back to the
 * SECURITY DEFINER rpc functions (migration 0027) where the key is
 * absent. Never grant a plan without a verified Stripe record: an
 * unverified or unrecognised event is acknowledged and ignored.
 */
export async function POST(req: NextRequest) {
  if (!isStripeWebhookConfigured()) {
    return NextResponse.json(
      {
        error: "webhook_not_connected",
        message: "The Stripe webhook isn't connected yet — nothing was recorded.",
      },
      { status: 503 }
    );
  }
  const signature = req.headers.get("stripe-signature");
  const rawBody = await req.text();
  const event = await verifyWebhookEvent(rawBody, signature);
  if (!event) {
    return NextResponse.json(
      { error: "invalid_signature", message: "The webhook signature could not be verified." },
      { status: 400 }
    );
  }

  const serviceRole = getSupabaseServiceRole();
  const anon = getSupabase();

  // --- Write helpers: service-role first, rpc fallback -------------
  async function upsertSubscriptionRow(args: {
    userId: string;
    plan: "scholar" | "school" | "family";
    status: SubscriptionStatus;
    customerId: string | null;
    subscriptionId: string | null;
    endsAt: string | null;
  }): Promise<{ ok: boolean; error?: string }> {
    if (serviceRole) {
      const { error } = await serviceRole.from("subscriptions").upsert(
        {
          user_id: args.userId,
          plan: args.plan,
          status: args.status,
          stripe_customer_id: args.customerId,
          stripe_subscription_id: args.subscriptionId,
          ends_at: args.endsAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );
      if (!error) return { ok: true };
      console.error("[checkout webhook] service-role upsert failed:", error.message);
      return { ok: false, error: error.message };
    }
    if (!anon) return { ok: false, error: "accounts not configured" };
    if (args.plan === "family")
      return { ok: false, error: "family subscription row needs service role" };
    const { error } = await anon.rpc("grant_subscription", {
      p_user_id: args.userId,
      p_plan: args.plan,
      p_stripe_customer_id: args.customerId ?? "",
      p_stripe_subscription_id: args.subscriptionId ?? "",
    });
    if (!error) return { ok: true };
    console.error("[checkout webhook] grant rpc failed:", error.message);
    return { ok: false, error: error.message };
  }

  const deps: WebhookDeps = {
    grantPlan: async ({ userId, plan, customerId, subscriptionId }) =>
      upsertSubscriptionRow({
        userId,
        plan,
        status: "active",
        customerId,
        subscriptionId,
        endsAt: null,
      }),
    syncSubscription: async ({ subscriptionId, customerId, status, plan, endsAt, userId }) => {
      // Find the row this Stripe subscription belongs to.
      const reader = serviceRole ?? anon;
      if (serviceRole) {
        const { data } = await serviceRole
          .from("subscriptions")
          .select("user_id, plan")
          .eq("stripe_subscription_id", subscriptionId)
          .maybeSingle();
        const row = data as { user_id: string; plan: string } | null;
        if (row) {
          return upsertSubscriptionRow({
            userId: row.user_id,
            plan: (plan ?? row.plan) as "scholar" | "school" | "family",
            status,
            customerId,
            subscriptionId,
            endsAt,
          });
        }
        if (customerId) {
          const { data: byCustomer } = await serviceRole
            .from("subscriptions")
            .select("user_id, plan")
            .eq("stripe_customer_id", customerId)
            .maybeSingle();
          const crow = byCustomer as { user_id: string; plan: string } | null;
          if (crow) {
            return upsertSubscriptionRow({
              userId: crow.user_id,
              plan: (plan ?? crow.plan) as "scholar" | "school" | "family",
              status,
              customerId,
              subscriptionId,
              endsAt,
            });
          }
        }
        if (!userId) return { ok: true }; // nothing to sync — no row, no user
        return upsertSubscriptionRow({
          userId,
          plan: plan ?? "scholar",
          status,
          customerId,
          subscriptionId,
          endsAt,
        });
      }
      if (!anon) return { ok: false, error: "accounts not configured" };
      const { error } = await anon.rpc("sync_subscription", {
        p_stripe_subscription_id: subscriptionId,
        p_stripe_customer_id: customerId,
        p_status: status,
        p_plan: plan,
        p_user_id: userId,
        p_ends_at: endsAt,
      });
      if (!error) return { ok: true };
      console.error("[checkout webhook] sync rpc failed:", error.message);
      return { ok: false, error: error.message };
    },
    registerSchoolFromCheckout: async ({ schoolName, domains, userId }) => {
      if (!anon) return { ok: false, reason: "accounts not configured" };
      const { data, error } = await anon.rpc("register_school_from_checkout", {
        p_name: schoolName,
        p_domain: domains[0],
        p_user_id: userId,
        p_extra_domains: domains.slice(1),
      });
      if (!error) {
        // Wave 47: paid school — ensure its 4-code set and lift
        // the 30-day pilot limit permanently (best-effort).
        if (serviceRole) await markSchoolPaid(serviceRole, schoolName,
          null, domains[0]).catch(() => null);
        return { ok: true };
      }
      console.error("[checkout webhook] school registration rpc failed:", error.message);
      return { ok: false, reason: error.message };
    },
    // Scholar only, after the plan grant (Wave 14 Job 4 — this dep
    // was unwired until now, so the success-page backstop GET
    // /api/scholar-code was the only issuer). One spare code per
    // paid Scholar subscription, via the service-role client: the
    // webhook has no user token, so it cannot use the
    // issue_scholar_code_for_subscription RPC (that function
    // requires auth.uid() = p_user_id). Idempotent — a duplicate
    // delivery, or a backstop that ran first, issues nothing new.
    // A failure here never fails the webhook: the grant already
    // happened and the GET backstop still issues the code. The
    // code VALUE is never returned or logged.
    // Wave 45 Family: family_groups row + codes, idempotent by
    // subscription id; pre-0076 fails honestly (success-page
    // backstop retries the same grant).
    grantFamily: async ({ userId, subscriptionId }) => {
      const ensured = await ensureFamilyGroup(
        (serviceRole as unknown as FamilyGroupClient | null) ?? null,
        { subscriptionId, ownerUserId: userId }
      );
      return ensured.ok
        ? { ok: true, alreadyExisted: ensured.alreadyExisted, referralCode: ensured.group.referral_code }
        : { ok: false, error: ensured.error };
    },
    ensureReferralPromo: async (referralCode) => {
      const stripe = await getStripe();
      const promo = await ensureReferralPromo(stripe as never, referralCode);
      return promo.ok ? { ok: true } : { ok: false, error: promo.error };
    },
    issueScholarCode: async ({ subscriptionId }) => {
      const issued = await issueScholarCodeForSubscription(
        (serviceRole as unknown as ScholarCodeIssueClient | null) ?? null,
        { subscriptionId }
      );
      return issued.ok ? { ok: true } : { ok: false, error: issued.error };
    },
  };

  const handling = await handleStripeWebhookEvent(event, deps);
  if (!handling.handled) {
    console.log("[checkout webhook] ignored:", handling.detail);
  } else if (handling.detail.includes("failed")) {
    // Log and still answer 200: Stripe retries a non-2xx, and the
    // success-verify path (GET /api/checkout) is the authoritative
    // grant — a retry storm helps nobody.
    console.error("[checkout webhook]", handling.detail);
    return NextResponse.json({ error: "retry" }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
