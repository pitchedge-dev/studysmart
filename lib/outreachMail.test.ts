/**
 * Logic tests for the outreach mail sender (lib/outreachMail.ts).
 *
 * Run: npx tsc lib/outreachMail.test.ts --outDir /tmp/outreach-mail-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/outreach-mail-test/outreachMail.test.js
 * (No test runner in package.json; plain node:assert, no network.
 *  These tests only exercise the dry-run path — with no provider
 *  configured the sender must return { queued: true } WITHOUT making
 *  any network call. Live-provider behaviour is verified by hand
 *  against Resend once the founder sets the keys.)
 */
import assert from "node:assert";
import {
  mailConfigured,
  missingMailConfig,
  sendOutreachEmail,
} from "./outreachMail";

async function main(): Promise<void> {
  const savedResendKey = process.env.RESEND_API_KEY;
  const savedFrom = process.env.OUTREACH_FROM_EMAIL;
  delete process.env.RESEND_API_KEY;
  delete process.env.OUTREACH_FROM_EMAIL;

  // Nothing configured → both vars reported missing, sender is off.
  assert.deepEqual(missingMailConfig(), ["RESEND_API_KEY", "OUTREACH_FROM_EMAIL"]);
  assert.equal(mailConfigured(), false);

  // Dry-run: the email is QUEUED, never sent, with a reason that names
  // the missing config — and no network call is attempted.
  const dry = await sendOutreachEmail({
    to: "jane@menloschool.org",
    subject: "Test",
    body: "Hello",
  });
  assert.equal(dry.sent, false);
  if (dry.queued !== true) throw new Error("expected a queued result");
  assert.equal(dry.provider, null);
  assert.ok(dry.reason.includes("RESEND_API_KEY"));
  assert.ok(dry.reason.includes("OUTREACH_FROM_EMAIL"));

  // Half-configured (key set, no from address) → still queued.
  process.env.RESEND_API_KEY = "re_test_key";
  assert.deepEqual(missingMailConfig(), ["OUTREACH_FROM_EMAIL"]);
  assert.equal(mailConfigured(), false);
  const half = await sendOutreachEmail({
    to: "jane@menloschool.org",
    subject: "Test",
    body: "Hello",
  });
  assert.equal(half.sent, false);
  if (half.queued !== true) throw new Error("expected a queued result");
  assert.ok(half.reason.includes("OUTREACH_FROM_EMAIL"));

  // Restore the environment exactly as it was.
  if (savedResendKey !== undefined) process.env.RESEND_API_KEY = savedResendKey;
  else delete process.env.RESEND_API_KEY;
  if (savedFrom !== undefined) process.env.OUTREACH_FROM_EMAIL = savedFrom;
  else delete process.env.OUTREACH_FROM_EMAIL;

  console.log("lib/outreachMail.test.ts: all assertions passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
