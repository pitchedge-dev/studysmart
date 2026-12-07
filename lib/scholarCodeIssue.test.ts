/**
 * Tests for the webhook Scholar-code issuer (Wave 14 Job 4, Dec 7
 * 2026): issueScholarCodeForSubscription — one spare code per paid
 * Scholar subscription, issued by the Stripe webhook through the
 * service-role client. The code VALUE is never returned or logged.
 * Run: npx tsx lib/scholarCodeIssue.test.ts
 * (Plain node:assert — the table client is a fake.)
 */
import assert from "node:assert";
import {
  issueScholarCodeForSubscription,
  type ScholarCodeIssueClient,
} from "./scholarCodes";

/** In-memory scholar_access_codes table behind the client shape. */
function makeFakeClient() {
  const rows: Array<Record<string, unknown>> = [];
  let inserts = 0;
  let forceCodeCollision = false;
  const client: ScholarCodeIssueClient = {
    from() {
      return {
        select() {
          return {
            eq(_column: string, value: string) {
              return {
                async maybeSingle() {
                  const row = rows.find(
                    (r) => r.stripe_subscription_id === value
                  );
                  return {
                    data: row ? { code: row.code as string } : null,
                    error: null,
                  };
                },
              };
            },
          };
        },
        async insert(row: Record<string, unknown>) {
          inserts++;
          if (
            rows.some((r) => r.stripe_subscription_id === row.stripe_subscription_id)
          ) {
            return {
              error: { message: "duplicate subscription", code: "23505" },
            };
          }
          if (forceCodeCollision && !rows.some((r) => r.code === row.code)) {
            // First insert collides on the code itself — the retry
            // must generate a fresh code and succeed.
            forceCodeCollision = false;
            return { error: { message: "duplicate code", code: "23505" } };
          }
          if (rows.some((r) => r.code === row.code)) {
            return { error: { message: "duplicate code", code: "23505" } };
          }
          rows.push({ ...row });
          return { error: null };
        },
      };
    },
  };
  return {
    client,
    rows,
    get inserts() {
      return inserts;
    },
    collideOnce() {
      forceCodeCollision = true;
    },
  };
}

async function main() {
  // First issue for a subscription inserts one checkout code.
  {
    const fake = makeFakeClient();
    const result = await issueScholarCodeForSubscription(fake.client, {
      subscriptionId: "sub_123",
    });
    assert.deepStrictEqual(result, { ok: true, alreadyIssued: false });
    assert.strictEqual(fake.rows.length, 1);
    const row = fake.rows[0];
    assert.strictEqual(row.plan, "scholar");
    assert.strictEqual(row.status, "unused");
    assert.strictEqual(row.source, "checkout");
    assert.strictEqual(row.stripe_subscription_id, "sub_123");
    assert.match(row.code as string, /^SCHOLAR-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  }
  // Second issue for the same subscription is idempotent — no
  // second row, no second insert.
  {
    const fake = makeFakeClient();
    await issueScholarCodeForSubscription(fake.client, {
      subscriptionId: "sub_123",
    });
    const before = fake.inserts;
    const result = await issueScholarCodeForSubscription(fake.client, {
      subscriptionId: "sub_123",
    });
    assert.deepStrictEqual(result, { ok: true, alreadyIssued: true });
    assert.strictEqual(fake.rows.length, 1);
    assert.strictEqual(fake.inserts, before);
  }
  // A code collision retries with a fresh code and still issues.
  {
    const fake = makeFakeClient();
    fake.collideOnce();
    const result = await issueScholarCodeForSubscription(fake.client, {
      subscriptionId: "sub_456",
    });
    assert.deepStrictEqual(result, { ok: true, alreadyIssued: false });
    assert.strictEqual(fake.rows.length, 1);
  }
  // Different subscriptions get different codes.
  {
    const fake = makeFakeClient();
    await issueScholarCodeForSubscription(fake.client, {
      subscriptionId: "sub_a",
    });
    await issueScholarCodeForSubscription(fake.client, {
      subscriptionId: "sub_b",
    });
    assert.strictEqual(fake.rows.length, 2);
    assert.notStrictEqual(fake.rows[0].code, fake.rows[1].code);
  }
  // No subscription id / no client fails honestly (the GET
  // backstop still covers the buyer — the webhook never fails).
  {
    const fake = makeFakeClient();
    const noSub = await issueScholarCodeForSubscription(fake.client, {
      subscriptionId: "   ",
    });
    assert.strictEqual(noSub.ok, false);
    const noClient = await issueScholarCodeForSubscription(null, {
      subscriptionId: "sub_123",
    });
    assert.strictEqual(noClient.ok, false);
    assert.strictEqual(fake.rows.length, 0);
  }
  console.log("scholarCodeIssue.test.ts: all assertions passed");
}

void main();
