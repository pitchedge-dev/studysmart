/** Wave 44 — Scholar upgrade: triggers, parent token, interval
 *  price selection, webhook binding idempotency, noindex pins. */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  SCHOLAR_BENTO, UPGRADE_MODAL_UNLOCKS, isTestSurface,
  scholarPriceLabel, shouldShowUpgradeModal, triggerHeadline,
} from "./scholarUpgrade";
import { createParentLinkToken, verifyParentLinkToken } from "./parentLink";
import { scholarPriceIdForInterval, scholarSessionParams, handleStripeWebhookEvent } from "./checkout";

let n = 0; const ok = (c: unknown, m: string) => { assert.ok(c, m); n++; };

// Modal content + triggers
ok(UPGRADE_MODAL_UNLOCKS.length === 4, "4 unlocks");
ok(SCHOLAR_BENTO.length === 5, "5 bento benefits");
ok(triggerHeadline("guide-limit").includes("2 free"), "guide headline");
ok(triggerHeadline("arena-limit").includes("10 free"), "arena headline");
ok(isTestSurface("/final-test/abc") && !isTestSurface("/"), "test surface");
ok(!shouldShowUpgradeModal({ pathname: "/final-test/x", dismissedThisSession: false, isScholarOrSchool: false }), "never during tests");
ok(!shouldShowUpgradeModal({ pathname: "/", dismissedThisSession: true, isScholarOrSchool: false }), "dismissal respected");
ok(!shouldShowUpgradeModal({ pathname: "/", dismissedThisSession: false, isScholarOrSchool: true }), "not for scholar/school");
ok(shouldShowUpgradeModal({ pathname: "/", dismissedThisSession: false, isScholarOrSchool: false }), "shows for free");

// Parent token: round-trip, tamper, expiry
process.env.PARENT_LINK_SECRET = "test-secret-w44";
const tok = createParentLinkToken("student-123", "Aarav")!;
ok(tok, "token created");
const payload = verifyParentLinkToken(tok);
ok(payload?.studentId === "student-123" && payload.name === "Aarav", "round trip");
const [body, sig] = tok.split(".");
const forged = Buffer.from(JSON.stringify({ studentId: "victim", name: "X", exp: Date.now() + 99999 })).toString("base64url");
ok(verifyParentLinkToken(`${forged}.${sig}`) === null, "tampered student rejected");
ok(verifyParentLinkToken(tok, Date.now() + 15 * 24 * 3600 * 1000) === null, "expired rejected");
ok(verifyParentLinkToken("garbage") === null, "garbage rejected");
delete process.env.PARENT_LINK_SECRET;

// Interval price selection
delete process.env.STRIPE_SCHOLAR_ANNUAL_PRICE_ID;
ok(scholarPriceIdForInterval("monthly") === "price_1UjLEwPeQ3qt5sThpGqXeBps", "monthly price");
ok(scholarPriceIdForInterval("annual") === null, "annual unset honest null");
assert.throws(() => scholarSessionParams("https://x.test", "u1", null, "/upgrade-scholar", { interval: "annual" }), /annual_price_not_configured/); n++;
process.env.STRIPE_SCHOLAR_ANNUAL_PRICE_ID = "price_annual_test";
ok(scholarPriceIdForInterval("annual") === "price_annual_test", "annual env price");
const params = scholarSessionParams("https://x.test", "student-123", null, "/upgrade-scholar", { interval: "annual", parentLink: true });
ok(params.line_items?.[0]?.price === "price_annual_test", "annual session price");
ok(params.metadata?.user_id === "student-123" && params.metadata?.parent_link === "1", "parent metadata binds student");
ok(scholarPriceLabel("annual") === "$49.99/year" && scholarPriceLabel("monthly") === "$5.99/month", "labels");
delete process.env.STRIPE_SCHOLAR_ANNUAL_PRICE_ID;

// Webhook binding idempotency: same event twice -> grant+code each
// time at dep level, code issue itself idempotent per subscription
// (issueScholarCodeForSubscription covered in scholarCodeIssue.test).
async function webhook() {
  let grants = 0, codes = 0;
  const deps = {
    grantPlan: async () => { grants++; return { ok: true }; },
    syncSubscription: async () => ({ ok: true }),
    registerSchoolFromCheckout: async () => ({ ok: true }),
    issueScholarCode: async () => { codes++; return { ok: true }; },
  };
  const event = {
    type: "checkout.session.completed",
    data: { object: { mode: "subscription", payment_status: "paid", customer: "cus_1", subscription: "sub_1",
      metadata: { user_id: "student-123", plan: "scholar", parent_link: "1", billing_interval: "annual" } } },
  } as never;
  const a = await handleStripeWebhookEvent(event, deps);
  const b = await handleStripeWebhookEvent(event, deps);
  ok(a.handled && b.handled && grants === 2 && codes === 2, "duplicate delivery handled (deps idempotent)");
}
void webhook().then(() => {
  // Source pins: noindex, modal wiring, no testimonials
  const root = join(__dirname, "..");
  const page = readFileSync(join(root, "app/upgrade-scholar/page.tsx"), "utf8");
  ok(page.includes('robots: "noindex, nofollow"'), "noindex/nofollow");
  const client = readFileSync(join(root, "components/UpgradeScholarClient.tsx"), "utf8");
  ok(!/testimonial|⭐|5\.0\/ ?5|review/i.test(client.replace(/No testimonials[^\n]*/g, "")), "no testimonials/reviews");
  ok(client.includes("Ask a Parent to Pay"), "parent button");
  ok(client.includes("You are unlocking StudySMART Scholar Pass for"), "parent banner");
  const home = readFileSync(join(root, "app/page.tsx"), "utf8");
  ok(home.includes("UpgradeScholarModal") && home.includes('dispatchUpgradeModal("guide-limit")') && home.includes('dispatchUpgradeModal("homework-limit")'), "modal wired guide/homework");
  const arena = readFileSync(join(root, "components/BattleArena.tsx"), "utf8");
  ok(arena.includes('dispatchUpgradeModal("arena-limit")'), "arena trigger wired");
  console.log(`w44-scholar-upgrade: ${n} checks passed`);
});
