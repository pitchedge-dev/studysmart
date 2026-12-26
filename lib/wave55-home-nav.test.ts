/** Wave 55 — homepage/nav/account overhaul invariants.
 * Run: npx tsx lib/wave55-home-nav.test.ts */
import assert from "node:assert/strict";
import { NAV_GROUPS } from "./navGroups";
import { HUB_GROUPS } from "./hubDirectory";
import { decideSignupPlan, detectCodePrefix } from "./familyPlan";
import { resolvePlanFromRows } from "./planServer";

const items = NAV_GROUPS.flatMap((g) => g.items);
const labels = items.map((i) => i.label);
for (const want of ["My Pet", "Calculator", "Talk to the Founder (Fans)", "My Classroom"]) {
  assert.ok(labels.includes(want), `nav missing ${want}`);
}
const hub = HUB_GROUPS.flatMap((g) => g.items).map((i) => i.label);
for (const want of ["My Pet", "Calculator", "Talk to the Founder", "My Classroom"]) {
  assert.ok(hub.includes(want), `directory missing ${want}`);
}
// Every account defaults to Free unless a code is server-verified.
assert.equal(decideSignupPlan({}).plan, "free");
assert.equal(decideSignupPlan({ emailDomainLooksLikeSchool: true }).plan, "free");
assert.equal(decideSignupPlan({ codeKind: "scholar", codeVerified: false }).plan, "free");
assert.equal(decideSignupPlan({ codeKind: "scholar", codeVerified: true }).plan, "scholar");
assert.equal(resolvePlanFromRows(null, []), "free");
assert.equal(resolvePlanFromRows({ plan: "scholar", status: "cancelled" }, []), "free");
// Seeded test codes still parse/route (server verification is live DB).
assert.equal(detectCodePrefix("TEST-STUDENT-1001").kind, "school-student");
assert.equal(detectCodePrefix("TEST-TEACHER-1002").kind, "school-teacher");
assert.equal(detectCodePrefix("TEST-ADMIN-1003").kind, "school-admin");
assert.equal(detectCodePrefix("TEST-TECH-1004").kind, "school-tech");
assert.equal(detectCodePrefix("FREETRIAL-TEST-001").kind, "school-teacher");
console.log("wave55-home-nav: all checks passed");
