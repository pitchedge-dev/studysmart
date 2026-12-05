/**
 * Route-level tests for the Scholar checkout + webhook fallbacks
 * (Dec 5, plans job): with NO Stripe keys configured — the state of
 * the world today — POST /api/checkout MUST answer an honest 503
 * (never a charge, never a session) and POST /api/checkout/webhook
 * MUST answer 503 and write nothing.
 *
 * This file imports the real route modules (not the lib helpers), so
 * it needs the project's `@/` path alias at compile AND run time.
 * Run it in two steps:
 *   1. Compile (from the worktree root):
 *      npx tsc -p /tmp/tsconfig.checkout-route-test.json
 *      (that tsconfig lives in /tmp; recreate it if it is gone —
 *      see the parent report for its contents, or compile with the
 *      project tsconfig plus --outDir and a @/ require shim)
 *   2. Run with the alias shim:
 *      node /tmp/run-checkout-route-test.cjs
 * (No test runner in package.json; plain node:assert, no network.
 * The lib-level checkout tests in lib/checkout.test.ts run with the
 * plain one-liner in that file's header.)
 */
import assert from "node:assert";
import { NextRequest } from "next/server";
import { POST as checkoutPOST, GET as checkoutGET } from "../app/api/checkout/route";
import { POST as webhookPOST } from "../app/api/checkout/webhook/route";
import { POST as portalPOST } from "../app/api/checkout/portal/route";
import { POST as waitlistPOST } from "../app/api/scholar-waitlist/route";
import { POST as poPOST } from "../app/api/school-po-request/route";

// No keys, no Supabase config in this process: every assertion below
// is about the absent-everything fallback.
delete process.env.STRIPE_SECRET_KEY;
delete process.env.STRIPE_WEBHOOK_SECRET;
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

function postJson(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function main(): Promise<void> {
  // POST /api/checkout { plan: "scholar" } with no key → honest 503,
  // never a session URL, never a charge.
  const noKey = await checkoutPOST(postJson("http://localhost/api/checkout", { plan: "scholar" }));
  assert.strictEqual(noKey.status, 503);
  const noKeyBody = (await noKey.json()) as { error?: string; message?: string; url?: string };
  assert.strictEqual(noKeyBody.error, "checkout_not_connected");
  assert.match(noKeyBody.message ?? "", /isn't connected yet/);
  assert.strictEqual("url" in noKeyBody, false);

  // Wrong plan → 400, still no charge path.
  const badPlan = await checkoutPOST(postJson("http://localhost/api/checkout", { plan: "pro" }));
  assert.strictEqual(badPlan.status, 400);

  // School plan validation runs before any Stripe call: missing
  // school name / domains → 400, never a session.
  const schoolNoName = await checkoutPOST(
    postJson("http://localhost/api/checkout", { plan: "school", interval: "monthly", domains: ["rivers.org"] })
  );
  assert.strictEqual(schoolNoName.status, 400);
  const schoolNoDomains = await checkoutPOST(
    postJson("http://localhost/api/checkout", { plan: "school", interval: "monthly", schoolName: "The Rivers School", domains: [] })
  );
  assert.strictEqual(schoolNoDomains.status, 400);
  const schoolBadInterval = await checkoutPOST(
    postJson("http://localhost/api/checkout", { plan: "school", interval: "weekly", schoolName: "The Rivers School", domains: ["rivers.org"] })
  );
  assert.strictEqual(schoolBadInterval.status, 400);
  // Valid school checkout with no key → honest 503 (validation
  // passed, the key gate is what stops it).
  const schoolNoKey = await checkoutPOST(
    postJson("http://localhost/api/checkout", { plan: "school", interval: "yearly", schoolName: "The Rivers School", domains: ["rivers.org"] })
  );
  assert.strictEqual(schoolNoKey.status, 503);
  const schoolNoKeyBody = (await schoolNoKey.json()) as { error?: string; url?: string };
  assert.strictEqual(schoolNoKeyBody.error, "checkout_not_connected");
  assert.strictEqual("url" in schoolNoKeyBody, false);

  // Key present but no sign-in → 401 sign_in_required (the price IDs
  // are constants now, so there is no "key but no Price ID" 503 any
  // more — that case was superseded by the Dec 5 10:50 full spec).
  process.env.STRIPE_SECRET_KEY = "sk_test_fake";
  const keyNoSignIn = await checkoutPOST(
    postJson("http://localhost/api/checkout", { plan: "scholar" })
  );
  assert.strictEqual(keyNoSignIn.status, 401);
  const keyNoSignInBody = (await keyNoSignIn.json()) as { error?: string };
  assert.strictEqual(keyNoSignInBody.error, "sign_in_required");
  delete process.env.STRIPE_SECRET_KEY;

  // GET verify without a session id → 400.
  const noSession = await checkoutGET(
    new NextRequest("http://localhost/api/checkout")
  );
  assert.strictEqual(noSession.status, 400);

  // GET verify with a session id but no key → 503, not verified.
  const verifyNoKey = await checkoutGET(
    new NextRequest("http://localhost/api/checkout?session_id=cs_test_x")
  );
  assert.strictEqual(verifyNoKey.status, 503);
  const verifyBody = (await verifyNoKey.json()) as {
    verified?: boolean;
    error?: string;
  };
  assert.strictEqual(verifyBody.verified, false);
  assert.strictEqual(verifyBody.error, "checkout_not_connected");

  // POST /api/checkout/webhook with no secret → 503, writes nothing.
  const webhookNoSecret = await webhookPOST(
    new NextRequest("http://localhost/api/checkout/webhook", {
      method: "POST",
      headers: { "stripe-signature": "t=1,v1=fake" },
      body: JSON.stringify({ type: "checkout.session.completed", data: { object: {} } }),
    })
  );
  assert.strictEqual(webhookNoSecret.status, 503);
  const webhookBody = (await webhookNoSecret.json()) as { error?: string };
  assert.strictEqual(webhookBody.error, "webhook_not_connected");

  // POST /api/checkout/portal with no sign-in → 401 (the portal
  // route checks the account first; the no-key 503 only surfaces
  // after sign-in, when the subscriptions row is read). Never a
  // portal URL either way.
  const portalNoSignIn = await portalPOST(
    postJson("http://localhost/api/checkout/portal", {})
  );
  assert.strictEqual(portalNoSignIn.status, 401);
  const portalBody = (await portalNoSignIn.json()) as { error?: string; url?: string };
  assert.strictEqual(portalBody.error, "sign_in_required");
  assert.strictEqual("url" in portalBody, false);

  // POST /api/school-po-request with no Supabase configured → 503
  // po_unavailable (the request is not stored anywhere, and the UI
  // must never claim it was).
  const poNoDb = await poPOST(
    postJson("http://localhost/api/school-po-request", {
      schoolName: "The Rivers School",
      domain: "rivers.org",
      contactEmail: "business@rivers.org",
      plan: "yearly",
    })
  );
  assert.strictEqual(poNoDb.status, 503);
  const poBody = (await poNoDb.json()) as { error?: string };
  assert.strictEqual(poBody.error, "po_unavailable");

  // PO validation runs before the DB check: a bad domain / email →
  // 400, never stored.
  const poBadDomain = await poPOST(
    postJson("http://localhost/api/school-po-request", {
      schoolName: "The Rivers School",
      domain: "not a domain",
      contactEmail: "business@rivers.org",
      plan: "yearly",
    })
  );
  assert.strictEqual(poBadDomain.status, 400);

  // POST /api/scholar-waitlist with no Supabase configured → 503
  // (the caller falls back to the on-device reminder).
  const waitlistNoDb = await waitlistPOST(
    postJson("http://localhost/api/scholar-waitlist", { email: "a@b.test" })
  );
  assert.strictEqual(waitlistNoDb.status, 503);

  console.log("checkoutRoutes.test.ts: all assertions passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
