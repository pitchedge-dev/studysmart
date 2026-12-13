/**
 * Wave 45 Worker B — Family codes, price selection, webhook family
 * grant idempotency, role seat logic, referral promo, source pins.
 * Run with tsx (path aliases): npx tsx lib/w45b-family.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  classifyFamilyCode, decideSeatClaim, familyConnectUrl, familySeatCodes,
  generateFamilyCodeSet, isFamilyChildCode, isFamilyParentCode,
  isFamilyReferralCode, planFamilyGrant, type FamilyGroupRow,
} from "./familyCodes";
import {
  ensureReferralPromo, familyPriceIdForInterval, familySessionParams,
  handleStripeWebhookEvent, scholarPriceIdForInterval,
} from "./checkout";
import { claimFamilySeat, ensureFamilyGroup, type FamilyGroupClient } from "./familyGroupServer";
import { FAMILY_AGE_STAGES, FAMILY_ANNUAL_USD, FAMILY_MONTHLY_USD, familyPriceLabel } from "./familyUpgrade";

let n = 0; const ok = (c: unknown, m: string) => { assert.ok(c, m); n++; };

// Code format + uniqueness across many sets
const all = new Set<string>();
for (let i = 0; i < 200; i++) {
  const set = generateFamilyCodeSet();
  ok(isFamilyParentCode(set.parent_code_1) && isFamilyParentCode(set.parent_code_2), "parent format");
  ok(isFamilyChildCode(set.child_code_1) && isFamilyChildCode(set.child_code_2), "child format");
  ok(isFamilyReferralCode(set.referral_code), "referral format");
  const codes = Object.values(set);
  ok(new Set(codes).size === 5, "set internally unique");
  for (const c of codes) { ok(!/[01IO]/.test(c.split("-").pop()!), "unambiguous alphabet"); all.add(c); }
}
ok(all.size > 950, "codes distinct across sets");
ok(classifyFamilyCode(" fam-par-abcd ") === "parent", "classify parent (trim/case)");
ok(classifyFamilyCode("FAM-KID-WXYZ") === "child", "classify child");
ok(classifyFamilyCode("FRIEND10-2345") === "referral", "classify referral");
ok(classifyFamilyCode("SCHOLAR-ABCD-EFGH") === null, "scholar code not family");
ok(classifyFamilyCode("FAM-PAR-ABC") === null, "short suffix rejected");
ok(familyConnectUrl("https://x.test/", "fam-kid-abcd") === "https://x.test/connect?code=FAM-KID-ABCD", "connect deep link");

// Price selection: test defaults + env overrides
delete process.env.STRIPE_FAMILY_MONTHLY_PRICE_ID;
delete process.env.STRIPE_FAMILY_ANNUAL_PRICE_ID;
delete process.env.STRIPE_SCHOLAR_ANNUAL_PRICE_ID;
ok(familyPriceIdForInterval("monthly") === "price_1UlxgZPeQ3qt5sThzmFAaFKW", "family monthly default");
ok(familyPriceIdForInterval("annual") === "price_1UlxgaPeQ3qt5sThrgEwSolL", "family annual default");
ok(scholarPriceIdForInterval("annual") === "price_1Ulxf5PeQ3qt5sThKMEk0U4f", "scholar annual default");
process.env.STRIPE_FAMILY_MONTHLY_PRICE_ID = "price_fam_m_env";
process.env.STRIPE_FAMILY_ANNUAL_PRICE_ID = "price_fam_a_env";
ok(familyPriceIdForInterval("monthly") === "price_fam_m_env", "family monthly env override");
ok(familyPriceIdForInterval("annual") === "price_fam_a_env", "family annual env override");
delete process.env.STRIPE_FAMILY_MONTHLY_PRICE_ID;
delete process.env.STRIPE_FAMILY_ANNUAL_PRICE_ID;
ok(familyPriceLabel("monthly") === "$9.99/month" && familyPriceLabel("annual") === "$89.99/year", "family labels");
ok(FAMILY_MONTHLY_USD === 9.99 && FAMILY_ANNUAL_USD === 89.99, "family price constants 9.99/89.99");
for (const f of ["components/UpgradeFamilyClient.tsx","components/UpgradeScholarModal.tsx","components/UpgradePricingClient.tsx","lib/familyUpgrade.ts","lib/familyPlan.ts","lib/checkout.ts"]) {
  ok(!readFileSync(join(process.cwd(), f), "utf8").includes("29.99"), `no $29.99 family price in ${f}`);
}
const fp = familySessionParams("https://x.test", "user-1", "a@b.c", { interval: "annual" });
ok(fp.mode === "subscription" && fp.line_items?.[0]?.price === "price_1UlxgaPeQ3qt5sThrgEwSolL", "family session price");
ok(fp.metadata?.plan === "family" && fp.metadata?.user_id === "user-1", "family metadata");
ok(fp.success_url?.includes("/upgrade-family/success?checkout=success&session_id="), "family success url");
ok(fp.allow_promotion_codes === true, "FRIEND10 usable at checkout");

// Grant planning idempotency (pure)
const codes = generateFamilyCodeSet();
const created = planFamilyGrant(null, { subscriptionId: "sub_1", ownerUserId: "u1", codes });
ok(created.action === "create" && created.row.parent_code_1 === codes.parent_code_1, "grant creates row");
const existingRow: FamilyGroupRow = { stripe_subscription_id: "sub_1", owner_user_id: "u1", ...codes };
const again = planFamilyGrant(existingRow, { subscriptionId: "sub_1", ownerUserId: "u1", codes: generateFamilyCodeSet() });
ok(again.action === "existing" && again.group === existingRow, "grant idempotent by subscription");

// Seat logic (pure)
const group: FamilyGroupRow = { ...existingRow, parent_user_id_1: null, child_user_id_1: "kid-1" };
const claimP = decideSeatClaim(group, "parent", "mom-1");
ok(claimP.ok && !claimP.alreadyClaimed && claimP.code === group.parent_code_1, "parent consumes parent_code_1");
const claimS = decideSeatClaim(group, "student", "kid-1");
ok(claimS.ok && claimS.alreadyClaimed && claimS.code === group.child_code_1, "student re-claim idempotent");
const taken = decideSeatClaim(group, "student", "kid-2");
ok(!taken.ok && taken.reason === "seat_taken", "seat never stolen");
ok(!decideSeatClaim(group, "parent", "").ok, "no user no seat");
ok(familySeatCodes(group).length === 4, "4 seat codes");

// Fake family_groups client for server idempotency + seat claim
function fakeClient() {
  const rows: FamilyGroupRow[] = [];
  const client: FamilyGroupClient = {
    from: () => ({
      select: () => ({
        eq: (_c, v) => ({
          maybeSingle: async () => ({ data: rows.find((r) => r.stripe_subscription_id === v) ?? null, error: null }),
        }),
      }),
      insert: async (row) => {
        if (rows.some((r) => r.stripe_subscription_id === row.stripe_subscription_id))
          return { error: { message: "duplicate", code: "23505" } };
        rows.push(row as unknown as FamilyGroupRow);
        return { error: null };
      },
      update: (patch) => ({
        eq: (_c, v) => ({
          is: (col) => ({
            select: async () => {
              const row = rows.find((r) => r.stripe_subscription_id === v);
              if (!row || (row as Record<string, unknown>)[col]) return { data: [], error: null };
              Object.assign(row, patch);
              return { data: [row], error: null };
            },
          }),
        }),
      }),
    }),
  };
  return { client, rows };
}

async function server() {
  const { client, rows } = fakeClient();
  const a = await ensureFamilyGroup(client, { subscriptionId: "sub_9", ownerUserId: "u1" });
  const b = await ensureFamilyGroup(client, { subscriptionId: "sub_9", ownerUserId: "u1" });
  ok(a.ok && b.ok && rows.length === 1, "ensure idempotent — one row");
  ok(a.ok && b.ok && a.group.parent_code_1 === b.group.parent_code_1 && b.alreadyExisted, "same codes on repeat");
  const noClient = await ensureFamilyGroup(null, { subscriptionId: "sub_9", ownerUserId: "u1" });
  ok(!noClient.ok, "no service role = honest failure, no fake codes");

  const seat1 = await claimFamilySeat(client, { subscriptionId: "sub_9", role: "parent", userId: "mom" });
  ok(seat1.ok && !seat1.alreadyClaimed, "parent seat claimed");
  const seat2 = await claimFamilySeat(client, { subscriptionId: "sub_9", role: "parent", userId: "mom" });
  ok(seat2.ok && seat2.alreadyClaimed, "parent seat re-claim idempotent");
  const seat3 = await claimFamilySeat(client, { subscriptionId: "sub_9", role: "parent", userId: "dad" });
  ok(!seat3.ok && seat3.reason === "seat_taken", "second parent cannot steal seat 1");

  // Webhook family grant: duplicate delivery -> grantFamily each
  // time (dep idempotent), referral ensured, scholar deps untouched.
  let famGrants = 0, promos = 0, scholarCodes = 0;
  const deps = {
    grantPlan: async () => ({ ok: true }),
    syncSubscription: async () => ({ ok: true }),
    registerSchoolFromCheckout: async () => ({ ok: true }),
    issueScholarCode: async () => { scholarCodes++; return { ok: true }; },
    grantFamily: async () => { famGrants++; return { ok: true, alreadyExisted: famGrants > 1, referralCode: "FRIEND10-ABCD" }; },
    ensureReferralPromo: async () => { promos++; return { ok: true }; },
  };
  const event = {
    type: "checkout.session.completed",
    data: { object: { mode: "subscription", payment_status: "paid", customer: "cus_1", subscription: "sub_9",
      metadata: { user_id: "u1", plan: "family", billing_interval: "monthly" } } },
  } as never;
  const h1 = await handleStripeWebhookEvent(event, deps);
  const h2 = await handleStripeWebhookEvent(event, deps);
  ok(h1.handled && h2.handled && famGrants === 2 && promos === 2 && scholarCodes === 0, "family webhook idempotent path");
  ok(h2.detail.includes("idempotent"), "duplicate family delivery reported idempotent");

  // Pre-migration grant failure: handled, honest pending detail.
  const pending = await handleStripeWebhookEvent(event, {
    ...deps,
    grantFamily: async () => ({ ok: false, error: 'relation "family_groups" does not exist' }),
  });
  ok(pending.handled && pending.detail.includes("family grant pending"), "pre-migration degrades honestly");

  // Referral promo: not configured / created / exists
  const nc = await ensureReferralPromo(null, "FRIEND10-ABCD");
  ok(!nc.ok && nc.status === "not_configured", "promo honest when Stripe absent");
  let couponArgs: unknown = null;
  const mock = {
    coupons: { create: async (p: unknown) => { couponArgs = p; return { id: "coupon_1" }; } },
    promotionCodes: { create: async () => ({ id: "promo_1", code: "FRIEND10-ABCD" }) },
  };
  const made = await ensureReferralPromo(mock as never, "FRIEND10-ABCD");
  ok(made.ok && made.status === "created", "promo created");
  ok((couponArgs as { percent_off: number }).percent_off === 10, "10% off coupon");
  const exists = await ensureReferralPromo({
    coupons: { create: async () => ({ id: "coupon_1" }) },
    promotionCodes: { create: async () => { throw Object.assign(new Error("already exists"), { code: "resource_already_exists" }); } },
  } as never, "FRIEND10-ABCD");
  ok(exists.ok && exists.status === "exists", "promo exists = idempotent success");
}

void server().then(() => {
  // Source pins
  const root = join(__dirname, "..");
  const famPage = readFileSync(join(root, "app/upgrade-family/page.tsx"), "utf8");
  ok(famPage.includes('robots: "noindex, nofollow"'), "family noindex");
  ok(famPage.includes("family-walkthrough.mp4") && famPage.includes("existsSync"), "video fs check");
  const famClient = readFileSync(join(root, "components/UpgradeFamilyClient.tsx"), "utf8");
  ok(!/testimonial/i.test(famClient.replace(/zero testimonials[^\n]*/g, "")), "family zero testimonials");
  ok(famClient.includes("checkoutConfigured"), "family checkout claim conditional");
  ok(FAMILY_AGE_STAGES.map((s) => s.grades).join(",") === "K–2,3–5,6–8,9–12,College", "5 age stages");
  const scholarClient = readFileSync(join(root, "components/UpgradeScholarClient.tsx"), "utf8");
  ok(scholarClient.includes("forStudent") && scholarClient.includes("studentName"), "scholar parent-link aliases");
  ok(scholarClient.includes("checkoutConfigured"), "scholar checkout claim conditional");
  const modal = readFileSync(join(root, "components/UpgradeScholarModal.tsx"), "utf8");
  ok(modal.includes("/upgrade-family") && modal.includes("/upgrade-scholar"), "modal both cards");
  ok(modal.includes("Have a School, Parent, or Scholar Code?"), "modal code drawer");
  ok(modal.includes("/api/redeem-code"), "modal redeem route");
  console.log(`w45b-family: ${n} assertions passed`);
}).catch((e) => { console.error(e); process.exit(1); });
