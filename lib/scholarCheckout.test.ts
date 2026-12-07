/**
 * Tests for the Scholar-code issue hook in the Stripe webhook
 * (Wave 14 Job 1, Dec 7 2026):
 *  - lib/checkout.ts handleStripeWebhookEvent — a paid Scholar
 *    checkout issues the buyer's spare Scholar access code AFTER
 *    the plan grant (never before, never for a school checkout);
 *    a failed issue never fails the webhook (the success-page
 *    backstop GET /api/scholar-code still issues the code); with
 *    no dep wired, behaviour is exactly as before.
 * Run: npx tsx lib/scholarCheckout.test.ts
 * (Plain node:assert, no network — the Stripe event objects are
 * fakes, the deps record their calls.)
 */
import assert from "node:assert";
import {
  handleStripeWebhookEvent,
  type WebhookDeps,
} from "./checkout";

function paidSessionEvent(plan: "scholar" | "school") {
  return {
    type: "checkout.session.completed",
    data: {
      object: {
        mode: "subscription",
        payment_status: "paid",
        metadata: {
          user_id: "user-123",
          plan,
          ...(plan === "school"
            ? { school_name: "Test School", domains: "test.edu" }
            : {}),
        },
        customer: "cus_123",
        subscription: "sub_123",
      },
    },
  } as unknown as Parameters<typeof handleStripeWebhookEvent>[0];
}

function makeDeps(): WebhookDeps & {
  calls: { grant: unknown[]; issue: unknown[]; register: unknown[] };
} {
  const calls: { grant: unknown[]; issue: unknown[]; register: unknown[] } = {
    grant: [],
    issue: [],
    register: [],
  };
  return {
    calls,
    grantPlan: async (args) => {
      calls.grant.push(args);
      return { ok: true };
    },
    syncSubscription: async () => ({ ok: true }),
    registerSchoolFromCheckout: async (args) => {
      calls.register.push(args);
      return { ok: true };
    },
    issueScholarCode: async (args) => {
      calls.issue.push(args);
      return { ok: true };
    },
  };
}

async function main() {
  // Scholar checkout: grant first, then the code issue, with the
  // subscription id — and the code VALUE never appears in detail.
  {
    const deps = makeDeps();
    const handled = await handleStripeWebhookEvent(
      paidSessionEvent("scholar"),
      deps,
    );
    assert.strictEqual(handled.handled, true);
    assert.strictEqual(deps.calls.grant.length, 1);
    assert.strictEqual(deps.calls.issue.length, 1);
    assert.deepStrictEqual(deps.calls.issue[0], {
      userId: "user-123",
      subscriptionId: "sub_123",
    });
    assert.ok(handled.detail.includes("scholar granted for user-123"));
    assert.ok(!handled.detail.includes("SCHOLAR-"));
  }

  // School checkout: the school is registered, the plan granted,
  // and NO Scholar code is ever issued.
  {
    const deps = makeDeps();
    const handled = await handleStripeWebhookEvent(
      paidSessionEvent("school"),
      deps,
    );
    assert.strictEqual(handled.handled, true);
    assert.strictEqual(deps.calls.grant.length, 1);
    assert.strictEqual(deps.calls.register.length, 1);
    assert.strictEqual(deps.calls.issue.length, 0);
    assert.ok(handled.detail.includes("school granted for user-123"));
  }

  // A failed code issue never fails the webhook: the grant stands,
  // the event is handled, and the detail says the issue failed —
  // the success-page backstop (GET /api/scholar-code) still issues
  // the code from the Stripe-verified subscription row.
  {
    const deps = makeDeps();
    deps.issueScholarCode = async (args) => {
      deps.calls.issue.push(args);
      return { ok: false, error: "db down" };
    };
    const handled = await handleStripeWebhookEvent(
      paidSessionEvent("scholar"),
      deps,
    );
    assert.strictEqual(handled.handled, true);
    assert.strictEqual(deps.calls.grant.length, 1);
    assert.ok(handled.detail.includes("scholar granted for user-123"));
    assert.ok(handled.detail.includes("scholar code issue failed"));
  }

  // No dep wired (the route has not added it yet): behaviour is
  // exactly as before — grant, handled, no issue attempted.
  {
    const deps = makeDeps();
    delete deps.issueScholarCode;
    const handled = await handleStripeWebhookEvent(
      paidSessionEvent("scholar"),
      deps,
    );
    assert.strictEqual(handled.handled, true);
    assert.strictEqual(deps.calls.grant.length, 1);
    assert.strictEqual(deps.calls.issue.length, 0);
    assert.strictEqual(handled.detail, "scholar granted for user-123");
  }

  // An unpaid Scholar session issues nothing and grants nothing.
  {
    const deps = makeDeps();
    const unpaid = paidSessionEvent("scholar");
    (
      unpaid.data.object as { payment_status: string }
    ).payment_status = "unpaid";
    const handled = await handleStripeWebhookEvent(unpaid, deps);
    assert.strictEqual(handled.handled, false);
    assert.strictEqual(deps.calls.grant.length, 0);
    assert.strictEqual(deps.calls.issue.length, 0);
  }

  console.log("scholarCheckout.test.ts: all assertions passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
