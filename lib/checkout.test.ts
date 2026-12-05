/**
 * Tests for the Stripe checkout helpers (Dec 5, plans job; full
 * Stripe spec Dec 5 10:50 — price IDs are CONSTANTS in code, not env:
 * the parent created the products/prices in the test-mode Stripe
 * account and the earlier STRIPE_SCHOLAR_PRICE_ID env instruction is
 * superseded):
 *  - lib/checkout.ts — price-ID constants (exact IDs from Stripe),
 *    session params (subscription mode, success/cancel URLs), Stripe
 *    status mapping, webhook event handling (upgrade + cancel-revert
 *    + school auto-registration with domain-conflict no-hijack),
 *    portal session creation, and the honest fallbacks when the key
 *    / secret are not configured (verify returns null, never a charge).
 * Run: npx tsc lib/checkout.test.ts --outDir /tmp/checkout-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && NODE_PATH=$PWD/node_modules node /tmp/checkout-test/checkout.test.js
 * (NODE_PATH because the compiled output lives in /tmp, outside the
 * worktree's node_modules. No test runner in package.json; plain
 * node:assert, no network — the Stripe SDK is only constructed with
 * a fake key, never called.
 * The route-level 503 tests — POST /api/checkout and POST
 * /api/checkout/webhook with no keys configured — live in
 * lib/checkoutRoutes.test.ts, which needs the project's path aliases
 * and is run with the commands in that file's header.)
 */
import assert from "node:assert";
import {
  CHECKOUT_NOT_CONNECTED_MESSAGE,
  createBillingPortalSession,
  createCheckoutSession,
  handleStripeWebhookEvent,
  isCheckoutConfigured,
  isStripeConfigured,
  isStripeWebhookConfigured,
  mapStripeSubscriptionStatus,
  SCHOLAR_PRICE_ID,
  SCHOLAR_PRODUCT_ID,
  SCHOOL_MONTHLY_PRICE_ID,
  SCHOOL_PRODUCT_ID,
  SCHOOL_YEARLY_PRICE_ID,
  scholarSessionParams,
  schoolSessionParams,
  verifyCheckoutSession,
  verifyWebhookEvent,
  type StripeClientLike,
  type WebhookDeps,
} from "./checkout";

// The test process must not inherit a real key: these assertions are
// about the absent-key fallback. (A developer machine with the env
// vars set would be testing the live path, not the fallback.)
delete process.env.STRIPE_SECRET_KEY;
delete process.env.STRIPE_WEBHOOK_SECRET;
delete process.env.STRIPE_SCHOLAR_PRICE_ID; // superseded — must be ignored

async function main(): Promise<void> {
  // The exact price/product IDs the parent created in Stripe (test
  // mode). These are public identifiers, not secrets — but a wrong
  // ID here would charge the wrong product, so assert them exactly.
  assert.strictEqual(SCHOLAR_PRODUCT_ID, "prod_VkqwmjgaNyZDO9");
  assert.strictEqual(SCHOLAR_PRICE_ID, "price_1UjLEwPeQ3qt5sThpGqXeBps");
  assert.strictEqual(SCHOOL_PRODUCT_ID, "prod_VkqwGXL3cXyxN4");
  assert.strictEqual(SCHOOL_MONTHLY_PRICE_ID, "price_1UjLF9PeQ3qt5sTh8KdDmukU");
  assert.strictEqual(SCHOOL_YEARLY_PRICE_ID, "price_1UjLF3PeQ3qt5sThyUcC427f");
  // The deactivated duplicate $299/mo price must never be used.
  assert.notStrictEqual(
    SCHOOL_MONTHLY_PRICE_ID,
    "price_1UjLF3PeQ3qt5sThW5zOCP9V"
  );

  assert.strictEqual(isStripeConfigured(), false);
  assert.strictEqual(isStripeWebhookConfigured(), false);
  // Configured = secret key present only; the price IDs are constants.
  assert.strictEqual(isCheckoutConfigured(), false);

  // No key → verification returns null, never a session, never a charge.
  assert.strictEqual(await verifyCheckoutSession("cs_test_anything"), null);
  assert.strictEqual(await verifyWebhookEvent("{}", "sig_test"), null);

  // The honest message says plainly that nothing was charged.
  assert.match(CHECKOUT_NOT_CONNECTED_MESSAGE, /isn't connected yet/);
  assert.match(CHECKOUT_NOT_CONNECTED_MESSAGE, /Nothing has been charged/);

  // Scholar session params: subscription mode, the exact Scholar
  // Price ID constant (no inline price_data — the $5.99/mo price
  // lives in Stripe, not in code), success/cancel URLs with the
  // right query params, user in metadata.
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  assert.strictEqual(isCheckoutConfigured(), true);
  delete process.env.STRIPE_SECRET_KEY;
  const params = scholarSessionParams("https://example.test", "user-123", "a@b.test");
  assert.strictEqual(params.mode, "subscription");
  assert.strictEqual(params.line_items?.length, 1);
  const item = params.line_items?.[0];
  assert.ok(item && "price" in item);
  assert.strictEqual(item.price, SCHOLAR_PRICE_ID);
  assert.strictEqual("price_data" in item, false);
  assert.strictEqual(item.quantity, 1);
  assert.ok(
    (params.success_url ?? "").includes("?checkout=success&session_id={CHECKOUT_SESSION_ID}"),
    `success_url was ${params.success_url}`
  );
  assert.ok(
    (params.cancel_url ?? "").includes("?checkout=cancelled"),
    `cancel_url was ${params.cancel_url}`
  );
  assert.strictEqual(params.metadata?.user_id, "user-123");
  assert.strictEqual(params.metadata?.plan, "scholar");
  assert.strictEqual(params.customer_email, "a@b.test");
  // No email → no customer_email field (never an empty string).
  const noEmail = scholarSessionParams("https://example.test/", "user-456");
  assert.strictEqual("customer_email" in noEmail, false);
  assert.ok(
    (noEmail.success_url ?? "").startsWith("https://example.test/?checkout=success"),
    `trailing slash must not double up: ${noEmail.success_url}`
  );
  // Scholar checkout from the partner page lands back there.
  const partnerReturn = scholarSessionParams(
    "https://example.test",
    "user-789",
    null,
    "/schools-partner"
  );
  assert.ok(
    (partnerReturn.success_url ?? "").startsWith(
      "https://example.test/schools-partner?checkout=success"
    )
  );

  // School session params: monthly vs yearly Price ID constants,
  // school name + domains in metadata, success lands on
  // /schools-partner.
  const schoolMonthly = schoolSessionParams("https://example.test", "user-1", {
    interval: "monthly",
    schoolName: "The Rivers School",
    domains: ["rivers.org"],
    email: "admin@rivers.org",
  });
  assert.strictEqual(schoolMonthly.mode, "subscription");
  const monthlyItem = schoolMonthly.line_items?.[0];
  assert.ok(monthlyItem && "price" in monthlyItem);
  assert.strictEqual(monthlyItem.price, SCHOOL_MONTHLY_PRICE_ID);
  assert.strictEqual(schoolMonthly.metadata?.school_name, "The Rivers School");
  assert.strictEqual(schoolMonthly.metadata?.domains, "rivers.org");
  assert.strictEqual(schoolMonthly.metadata?.plan, "school");
  assert.ok(
    (schoolMonthly.success_url ?? "").startsWith(
      "https://example.test/schools-partner?checkout=success"
    )
  );
  const schoolYearly = schoolSessionParams("https://example.test", "user-1", {
    interval: "yearly",
    schoolName: "Menlo School",
    domains: ["menloschool.org", "menlo.org"],
  });
  const yearlyItem = schoolYearly.line_items?.[0];
  assert.ok(yearlyItem && "price" in yearlyItem);
  assert.strictEqual(yearlyItem.price, SCHOOL_YEARLY_PRICE_ID);
  assert.strictEqual(schoolYearly.metadata?.domains, "menloschool.org,menlo.org");

  // Session creation through a MOCK Stripe client — never hits live
  // Stripe. The mock records the params it was given.
  let createdParams: unknown = null;
  const mockClient: StripeClientLike = {
    checkout: {
      sessions: {
        create: async (p) => {
          createdParams = p;
          return { id: "cs_test_123", url: "https://checkout.stripe.com/pay/cs_test_123" };
        },
        retrieve: async () => {
          throw new Error("not used in this test");
        },
      },
    },
    billingPortal: {
      sessions: {
        create: async (p) => {
          createdParams = p;
          return { url: "https://billing.stripe.com/session/test" };
        },
      },
    },
  };
  const created = await createCheckoutSession(mockClient, params);
  assert.strictEqual(created.url, "https://checkout.stripe.com/pay/cs_test_123");
  assert.deepStrictEqual(createdParams, params);
  // A Stripe session with no URL is an honest throw, never a fake success.
  const noUrlClient: StripeClientLike = {
    ...mockClient,
    checkout: {
      sessions: {
        create: async () => ({ id: "cs_test_no_url", url: null }),
        retrieve: async () => { throw new Error("not used"); },
      },
    },
  };
  await assert.rejects(
    () => createCheckoutSession(noUrlClient, params),
    /did not return a checkout link/
  );

  // Billing Portal session creation (Manage Subscription) + the
  // honest fallback when Stripe returns no URL.
  const portal = await createBillingPortalSession(
    mockClient,
    "cus_test_123",
    "https://example.test/"
  );
  assert.strictEqual(portal.url, "https://billing.stripe.com/session/test");
  assert.deepStrictEqual(createdParams, {
    customer: "cus_test_123",
    return_url: "https://example.test/",
  });
  const noPortalClient: StripeClientLike = {
    ...mockClient,
    billingPortal: {
      sessions: { create: async () => ({ url: null }) },
    },
  };
  await assert.rejects(
    () => createBillingPortalSession(noPortalClient, "cus_test_123", "https://example.test/"),
    /did not return a billing portal link/
  );

  // verifyCheckoutSession through the mock client: paid subscription
  // session verifies; unpaid / wrong mode / no user do not.
  const paidSessionClient: StripeClientLike = {
    ...mockClient,
    checkout: {
      sessions: {
        create: async () => ({ id: "cs_x", url: "https://x" }),
        retrieve: async (id: string) => ({
          id,
          mode: "subscription",
          payment_status: "paid",
          metadata: {
            user_id: "user-123",
            plan: "school",
            school_name: "The Rivers School",
            domains: "rivers.org",
            billing_interval: "yearly",
          },
          customer: "cus_test_1",
          subscription: "sub_test_1",
        }) as unknown as Awaited<ReturnType<StripeClientLike["checkout"]["sessions"]["retrieve"]>>,
      },
    },
  };
  const verified = await verifyCheckoutSession("cs_test_school", paidSessionClient);
  assert.deepStrictEqual(verified, {
    paid: true,
    plan: "school",
    userId: "user-123",
    customerId: "cus_test_1",
    subscriptionId: "sub_test_1",
    sessionId: "cs_test_school",
    schoolName: "The Rivers School",
    domains: ["rivers.org"],
    billingInterval: "yearly",
  });
  const unpaidClient: StripeClientLike = {
    ...paidSessionClient,
    checkout: {
      sessions: {
        create: async () => ({ id: "cs_x", url: "https://x" }),
        retrieve: async (id: string) => ({
          id,
          mode: "subscription",
          payment_status: "unpaid",
          metadata: { user_id: "user-123" },
          customer: "cus_test_1",
          subscription: "sub_test_1",
        }) as unknown as Awaited<ReturnType<StripeClientLike["checkout"]["sessions"]["retrieve"]>>,
      },
    },
  };
  assert.strictEqual(await verifyCheckoutSession("cs_unpaid", unpaidClient), null);

  // Stripe subscription status mapping: only real paying states stay
  // Scholar; anything that stopped paying ends it.
  assert.strictEqual(mapStripeSubscriptionStatus("active"), "active");
  assert.strictEqual(mapStripeSubscriptionStatus("trialing"), "trialing");
  assert.strictEqual(mapStripeSubscriptionStatus("past_due"), "past_due");
  assert.strictEqual(mapStripeSubscriptionStatus("incomplete"), "past_due");
  assert.strictEqual(mapStripeSubscriptionStatus("canceled"), "cancelled");
  assert.strictEqual(mapStripeSubscriptionStatus("unpaid"), "cancelled");
  assert.strictEqual(mapStripeSubscriptionStatus("incomplete_expired"), "cancelled");
  assert.strictEqual(mapStripeSubscriptionStatus("paused"), "cancelled");
  assert.strictEqual(mapStripeSubscriptionStatus("something-new"), "cancelled");

  // Webhook handling with mock deps — upgrade, cancel-revert, school
  // auto-registration, and the domain-conflict no-hijack rule.
  const calls: Record<string, unknown[]> = {
    grant: [],
    sync: [],
    register: [],
  };
  const deps: WebhookDeps = {
    grantPlan: async (args) => {
      calls.grant.push(args);
      return { ok: true };
    },
    syncSubscription: async (args) => {
      calls.sync.push(args);
      return { ok: true };
    },
    registerSchoolFromCheckout: async (args) => {
      calls.register.push(args);
      return { ok: true };
    },
  };
  const scholarCompleted = {
    type: "checkout.session.completed",
    data: {
      object: {
        mode: "subscription",
        payment_status: "paid",
        metadata: { user_id: "user-123", plan: "scholar" },
        customer: "cus_test_1",
        subscription: "sub_test_1",
      },
    },
  } as unknown as Parameters<typeof handleStripeWebhookEvent>[0];
  const handledScholar = await handleStripeWebhookEvent(scholarCompleted, deps);
  assert.strictEqual(handledScholar.handled, true);
  assert.deepStrictEqual(calls.grant[0], {
    userId: "user-123",
    plan: "scholar",
    customerId: "cus_test_1",
    subscriptionId: "sub_test_1",
  });
  assert.strictEqual(calls.register.length, 0, "scholar checkout registers no school");

  const schoolCompleted = {
    type: "checkout.session.completed",
    data: {
      object: {
        mode: "subscription",
        payment_status: "paid",
        metadata: {
          user_id: "user-9",
          plan: "school",
          school_name: "Menlo School",
          domains: "menloschool.org, menlo.org",
        },
        customer: "cus_test_9",
        subscription: "sub_test_9",
      },
    },
  } as unknown as Parameters<typeof handleStripeWebhookEvent>[0];
  const handledSchool = await handleStripeWebhookEvent(schoolCompleted, deps);
  assert.strictEqual(handledSchool.handled, true);
  assert.deepStrictEqual(calls.register[0], {
    schoolName: "Menlo School",
    domains: ["menloschool.org", "menlo.org"],
    userId: "user-9",
  });
  assert.deepStrictEqual(calls.grant[1], {
    userId: "user-9",
    plan: "school",
    customerId: "cus_test_9",
    subscriptionId: "sub_test_9",
  });

  // A domain already registered to a different school: the
  // registration fails honestly, the webhook does NOT hijack it —
  // and the subscription grant still happens (the payment happened).
  const conflictDeps: WebhookDeps = {
    ...deps,
    registerSchoolFromCheckout: async (args) => {
      calls.register.push(args);
      return { ok: false, reason: "domain already registered to another school" };
    },
  };
  const beforeGrant = calls.grant.length;
  const handledConflict = await handleStripeWebhookEvent(schoolCompleted, conflictDeps);
  assert.strictEqual(handledConflict.handled, true);
  assert.strictEqual(calls.grant.length, beforeGrant + 1, "grant still happens on a registration conflict");

  // Unpaid checkout completion: nothing granted, nothing registered.
  const unpaidCompleted = {
    type: "checkout.session.completed",
    data: {
      object: {
        mode: "subscription",
        payment_status: "unpaid",
        metadata: { user_id: "user-123", plan: "scholar" },
        customer: "cus_test_1",
        subscription: "sub_test_1",
      },
    },
  } as unknown as Parameters<typeof handleStripeWebhookEvent>[0];
  const grantBefore = calls.grant.length;
  const handledUnpaid = await handleStripeWebhookEvent(unpaidCompleted, deps);
  assert.strictEqual(handledUnpaid.handled, false);
  assert.strictEqual(calls.grant.length, grantBefore, "unpaid checkout grants nothing");

  // Cancel-revert: customer.subscription.deleted syncs the row to
  // cancelled, so plan resolution falls back to free.
  const deleted = {
    type: "customer.subscription.deleted",
    data: {
      object: {
        id: "sub_test_1",
        customer: "cus_test_1",
        status: "active",
        metadata: { user_id: "user-123", plan: "scholar" },
        canceled_at: 1765000000,
      },
    },
  } as unknown as Parameters<typeof handleStripeWebhookEvent>[0];
  const handledDeleted = await handleStripeWebhookEvent(deleted, deps);
  assert.strictEqual(handledDeleted.handled, true);
  const syncCall = calls.sync[0] as {
    subscriptionId: string;
    customerId: string | null;
    status: string;
    plan: string | null;
    endsAt: string | null;
    userId: string | null;
  };
  assert.strictEqual(syncCall.subscriptionId, "sub_test_1");
  assert.strictEqual(syncCall.status, "cancelled");
  assert.strictEqual(syncCall.plan, "scholar");
  assert.strictEqual(syncCall.userId, "user-123");
  assert.ok(syncCall.endsAt !== null, "cancelled subscription records an end date");

  // Subscription updated to past_due: synced, plan kept, no end date.
  const updated = {
    type: "customer.subscription.updated",
    data: {
      object: {
        id: "sub_test_9",
        customer: "cus_test_9",
        status: "past_due",
        metadata: { user_id: "user-9", plan: "school" },
        current_period_end: 1768000000,
      },
    },
  } as unknown as Parameters<typeof handleStripeWebhookEvent>[0];
  const handledUpdated = await handleStripeWebhookEvent(updated, deps);
  assert.strictEqual(handledUpdated.handled, true);
  const syncCall2 = calls.sync[1] as { status: string; endsAt: string | null; plan: string | null };
  assert.strictEqual(syncCall2.status, "past_due");
  assert.strictEqual(syncCall2.endsAt, null);
  assert.strictEqual(syncCall2.plan, "school");

  // An unrelated event type is ignored, never written.
  const ignored = await handleStripeWebhookEvent(
    { type: "payment_intent.succeeded", data: { object: {} } } as unknown as Parameters<typeof handleStripeWebhookEvent>[0],
    deps
  );
  assert.strictEqual(ignored.handled, false);

  console.log("checkout.test.ts: all assertions passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
