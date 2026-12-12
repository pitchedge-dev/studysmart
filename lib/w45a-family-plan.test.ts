/** Wave 45 Worker A — family plan foundation pure logic:
 *  prefix routing, default-to-free, Monday reset, seats, and
 *  genuine-Free header pill / Upgrade & Pricing nav / modal
 *  gating (visible for Free, hidden for scholar/family/school).
 *  Run: npx tsx lib/w45a-family-plan.test.ts */
import assert from "node:assert";
import {
  COMPARISON_ROWS, checkFamilySeat, decideSignupPlan, detectCodePrefix,
  familySeatsUsed, freePlanPillLabel, nextMondayReset, remainingAllowances,
  showFreePlanChrome, upgradeModalEligible, type FamilyGroupSlots,
} from "./familyPlan";
import { checkLimit, freshUsage, recordUsage, rollUsage } from "./pricing";
import { limitForKind, resolvePlanFromRows, usageAllowed } from "./planServer";
import { shouldShowUpgradeModal } from "./scholarUpgrade";

let n = 0; const ok = (c: unknown, m: string) => { assert.ok(c, m); n++; };
const eq = (a: unknown, b: unknown, m: string) => { assert.strictEqual(a, b, m); n++; };

// --- Prefix routing ---------------------------------------------------------
eq(detectCodePrefix("FAM-PAR-AB12").kind, "family-parent", "FAM-PAR kind");
eq(detectCodePrefix("fam-par-ab12").redirect, "/parent-portal", "FAM-PAR redirect");
eq(detectCodePrefix("FAM-KID-XY99").kind, "family-child", "FAM-KID kind");
eq(detectCodePrefix("FAM-KID-XY99").redirect, "/", "FAM-KID → student hub / (no /study-hub route)");
eq(detectCodePrefix("SCH-ABCD-1234").kind, "scholar", "SCH- short form");
eq(detectCodePrefix("SCH-ABCD-1234").code, "SCHOLAR-ABCD-1234", "SCH- normalised");
eq(detectCodePrefix("SCHOLAR-ABCD-1234").kind, "scholar", "SCHOLAR- form");
eq(detectCodePrefix("STU-ABCD1234").redirect, "/", "STU → student hub");
eq(detectCodePrefix("TCH-ABCD1234").redirect, "/teacher", "TCH → /teacher");
eq(detectCodePrefix("ADM-ABCD1234").redirect, "/school-admin", "ADM → /school-admin");
eq(detectCodePrefix("TECH-ABCD1234").redirect, "/tech", "TECH → /tech");
eq(detectCodePrefix("MENLO-TEACHER-4821").kind, "school-teacher", "word role code");
eq(detectCodePrefix("TEST-STUDENT-1001").kind, "school-student", "seeded student code shape");
eq(detectCodePrefix("hello").kind, "unknown", "junk unknown");
eq(detectCodePrefix("").kind, "unknown", "empty unknown");
eq(detectCodePrefix("FAM-XXX-AB12").kind, "unknown", "bad family prefix unknown");

// --- Default-to-free --------------------------------------------------------
eq(decideSignupPlan({}).plan, "free", "no code = free");
eq(decideSignupPlan({}).role, "student", "no code = student");
eq(decideSignupPlan({ emailDomainLooksLikeSchool: true }).plan, "free",
  "school domain alone NEVER grants premium");
eq(decideSignupPlan({ codeKind: "scholar", codeVerified: false }).plan, "free",
  "unverified code = free");
eq(decideSignupPlan({ codeKind: "family-parent", codeVerified: true }).plan, "family", "verified FAM-PAR");
eq(decideSignupPlan({ codeKind: "family-parent", codeVerified: true }).role, "parent", "parent role");
eq(decideSignupPlan({ codeKind: "family-child", codeVerified: true }).role, "child", "child role");
eq(decideSignupPlan({ codeKind: "scholar", codeVerified: true }).plan, "scholar", "verified SCH");
eq(decideSignupPlan({ verifiedSchoolRecord: true }).plan, "school", "verified school record");

// --- Monday reset + remaining ----------------------------------------------
// Sat 2026-12-12 → next Monday 2026-12-14 00:00 UTC.
eq(nextMondayReset(new Date("2026-12-12T16:00:00Z")).toISOString(),
  "2026-12-14T00:00:00.000Z", "Saturday → Monday reset");
// Monday itself → the FOLLOWING Monday (strictly after).
eq(nextMondayReset(new Date("2026-12-14T09:00:00Z")).toISOString(),
  "2026-12-21T00:00:00.000Z", "Monday → next Monday");
const used = { ...freshUsage(new Date("2026-12-12T10:00:00Z")), guides: 2, homework: 3, arenas: 10, videoPreviews: 1, musicPreviews: 0 };
const rem = remainingAllowances("free", used, new Date("2026-12-12T11:00:00Z"));
eq(rem.guides, 0, "guides exhausted"); eq(rem.homework, 1, "homework 4/day window kept");
eq(rem.arena, 0, "arena exhausted"); eq(rem.videoPreviews, 0, "video preview used");
eq(rem.musicPreviews, 1, "music preview left");
eq(remainingAllowances("family", used).guides, null, "family unlimited");
eq(remainingAllowances("scholar", used).videoPreviews, null, "scholar unlimited previews");
// Lifetime previews survive the weekly roll; weekly counters reset.
const rolled = rollUsage(used, new Date("2026-12-15T10:00:00Z"));
eq(rolled.guides, 0, "guides reset Monday"); eq(rolled.videoPreviews, 1, "video preview never resets");
ok(!checkLimit("free", "video", used).allowed, "second video preview blocked");
ok(checkLimit("free", "music", used).allowed, "first music preview allowed");
ok(checkLimit("family", "video", used).allowed, "family video unlimited");
eq(recordUsage("free", "music", used).musicPreviews, 1, "music preview recorded");

// --- Server plan resolution / limits ---------------------------------------
eq(resolvePlanFromRows(null, [], new Date(), { profilePlan: "family" }), "family", "profiles.plan=family");
eq(resolvePlanFromRows(null, [], new Date(), { familyGroupActive: true }), "family", "active family seat");
eq(resolvePlanFromRows({ plan: "family", status: "active" }, []), "family", "family subscription");
eq(resolvePlanFromRows(null, []), "free", "no rows = free");
eq(limitForKind("free", "video"), 1, "free video limit 1");
eq(limitForKind("family", "guide"), null, "family guide unlimited");
ok(!usageAllowed("free", "music", 1), "music preview cap enforced");
ok(usageAllowed("family", "music", 99), "family music unlimited");

// --- Seats (2+2, single-use) ------------------------------------------------
const group: FamilyGroupSlots = {
  parent_code_1: "FAM-PAR-AAAA", parent_user_id_1: "u-parent-1",
  parent_code_2: "FAM-PAR-BBBB", parent_user_id_2: null,
  child_code_1: "FAM-KID-CCCC", child_user_id_1: null,
  child_code_2: "FAM-KID-DDDD", child_user_id_2: "u-kid-2",
};
eq(checkFamilySeat(group, "FAM-PAR-BBBB", "u-new").ok, true, "spare parent seat binds");
eq(checkFamilySeat(group, "FAM-PAR-AAAA", "u-other").ok, false, "used code never rebinds");
eq((checkFamilySeat(group, "FAM-PAR-AAAA", "u-other") as { reason: string }).reason,
  "code-already-used", "already-used reason");
eq(checkFamilySeat(group, "FAM-PAR-AAAA", "u-parent-1").ok, true, "same user idempotent");
eq(checkFamilySeat(group, "FAM-KID-ZZZZ", "u-new").ok, false, "unknown code refused");
assert.deepStrictEqual(familySeatsUsed(group), { parents: 1, children: 1 }); n++;

// --- Genuine Free chrome: pill + nav + modal (addendum) ---------------------
ok(showFreePlanChrome("free", true), "Free signed-in: pill + Upgrade & Pricing nav visible");
ok(!showFreePlanChrome("scholar", true), "scholar: hidden");
ok(!showFreePlanChrome("family", true), "family: hidden");
ok(!showFreePlanChrome("school", true), "school: hidden");
ok(!showFreePlanChrome("free", false), "signed-out: hidden (plan unknown)");
ok(!showFreePlanChrome(null, true), "plan unresolved: hidden, never guessed");
eq(freePlanPillLabel(2), "Free Plan • 2/2 Guides Left", "pill label full");
eq(freePlanPillLabel(0), "Free Plan • 0/2 Guides Left", "pill label exhausted");
eq(freePlanPillLabel(null), "Free Plan", "pill label unknown count honest");
ok(upgradeModalEligible("free"), "modal trigger eligible for genuine Free");
ok(!upgradeModalEligible("scholar") && !upgradeModalEligible("family") && !upgradeModalEligible("school"),
  "modal never triggers for paid plans");
ok(shouldShowUpgradeModal({ pathname: "/", dismissedThisSession: false, isScholarOrSchool: !upgradeModalEligible("free") }),
  "modal shows for Free on home");
ok(!shouldShowUpgradeModal({ pathname: "/", dismissedThisSession: false, isScholarOrSchool: !upgradeModalEligible("family") }),
  "modal hidden for family");

// --- Comparison table --------------------------------------------------------
eq(COMPARISON_ROWS.length, 11, "11 comparison rows");
eq(COMPARISON_ROWS[10].family, "Included", "parent portal family-only");
eq(COMPARISON_ROWS[9].family, "4 (2 parents + 2 children)", "family accounts row");

console.log(`w45a-family-plan: ${n} assertions passed`);
