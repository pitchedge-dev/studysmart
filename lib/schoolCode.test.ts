/**
 * Wave 73 one school code — pure logic tests.
 * Run: npx tsx lib/schoolCode.test.ts
 */
import assert from "node:assert";
import {
  generateSchoolCode,
  isSchoolCode,
  looksLikeVipCode,
  normalizeSchoolCode,
  revealRateLimit,
  REVEAL_MAX_ATTEMPTS,
  REVEAL_ROLE_INFO,
  REVEAL_WINDOW_MS,
} from "./schoolCode";
import { renderDripTemplate, DRIP_TEMPLATES } from "./outreach";
import { validateOutreachEmail, buildSampleOutreachEmail } from "./outreachValidator";
import { generatePilotSet } from "./masterAccessCodes";

// Deterministic rng for format checks.
let seed = 42;
const rng = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};

const code = generateSchoolCode("Menlo School", rng);
assert.match(code, /^SCHOOL-MENLO-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
assert.equal(isSchoolCode(code), true);
assert.equal(normalizeSchoolCode(`  ${code.toLowerCase()} `), code);
assert.equal(normalizeSchoolCode(code.replace(/-/g, " ")), code);
assert.equal(normalizeSchoolCode("MENLO-VIP30"), null, "VIP code is not a school code");
assert.equal(normalizeSchoolCode("SCH-ABCD-1234"), null, "Scholar code is not a school code");
assert.equal(normalizeSchoolCode("ADM-MENLO-AB12"), null, "role code is not a school code");
assert.equal(normalizeSchoolCode("SCHOOL-MENLO-SHORT"), null);
assert.equal(normalizeSchoolCode(""), null);
assert.equal(looksLikeVipCode("menlo-vip30"), true);
assert.equal(looksLikeVipCode(code), false);

// Crypto path (no rng) also produces valid, distinct codes.
const a = generateSchoolCode("Menlo School");
const b = generateSchoolCode("Menlo School");
assert.equal(isSchoolCode(a), true);
assert.notEqual(a, b);

// Rate limit: 10 per window, then blocked with retry-after; window slides.
let attempts: number[] = [];
const t0 = 1_000_000;
for (let i = 0; i < REVEAL_MAX_ATTEMPTS; i++) {
  const gate = revealRateLimit(attempts, t0 + i);
  assert.equal(gate.allowed, true, `attempt ${i + 1} allowed`);
  attempts = gate.attempts;
}
const blocked = revealRateLimit(attempts, t0 + REVEAL_MAX_ATTEMPTS);
assert.equal(blocked.allowed, false);
assert.ok(blocked.retryAfterMs > 0);
const afterWindow = revealRateLimit(attempts, t0 + REVEAL_WINDOW_MS + 1);
assert.equal(afterWindow.allowed, true, "window slides open again");

// Reveal cards cover exactly the 4 roles in email order.
assert.deepEqual(
  REVEAL_ROLE_INFO.map((r) => r.key),
  ["admin", "tech", "teacher", "musicTeacher", "student"],
);

// Drip emails: ONE school code, no role codes, no VIP code, no tags left.
const pilot = generatePilotSet("Menlo School", rng);
const roleCodes = {
  student: pilot.stu, teacher: pilot.tch, musicTeacher: pilot.mus, admin: pilot.adm, tech: pilot.tech,
};
for (const template of DRIP_TEMPLATES) {
  const rendered = renderDripTemplate(template, {
    name: "Menlo School",
    contact_email: "jane@menloschool.org",
    first_name: "Jane",
    vip_code: "MENLO-VIP30",
    schoolCode: code,
    roleCodes,
  });
  assert.ok(!/\{\{[A-Za-z]+\}\}/.test(rendered.subject + rendered.body),
    `step ${template.step}: zero unreplaced tags`);
  assert.ok(rendered.body.includes(code), `step ${template.step}: school code present`);
  for (const rc of Object.values(roleCodes)) {
    assert.ok(!rendered.body.includes(rc), `step ${template.step}: no role code leak`);
  }
  assert.ok(!rendered.body.includes("MENLO-VIP30"), `step ${template.step}: no VIP code`);
  const validation = validateOutreachEmail({
    subject: rendered.subject, body: rendered.body,
    codes: roleCodes, schoolCode: code,
  });
  assert.deepEqual(validation.problems, [], `step ${template.step} validates`);
}

// Validator blocks: missing school code, leaked role code, wrong school code.
const step1 = DRIP_TEMPLATES[0];
const rendered1 = renderDripTemplate(step1, {
  name: "Menlo School", contact_email: "jane@menloschool.org",
  first_name: "Jane", schoolCode: code, roleCodes,
});
assert.equal(validateOutreachEmail({
  subject: rendered1.subject, body: rendered1.body, codes: roleCodes,
}).ok, false, "missing school code blocked");
assert.equal(validateOutreachEmail({
  subject: rendered1.subject,
  body: rendered1.body + `\n${pilot.adm}`,
  codes: roleCodes, schoolCode: code,
}).ok, false, "leaked role code blocked");
assert.equal(validateOutreachEmail({
  subject: rendered1.subject, body: rendered1.body,
  codes: roleCodes, schoolCode: generateSchoolCode("Menlo School", rng),
}).ok, false, "other school's code blocked");

// Sample email (health panel) validates under the new rule.
const sample = buildSampleOutreachEmail(rng);
assert.equal(sample.validation.ok, true, sample.validation.problems.join("; "));
assert.ok(sample.body.includes(sample.schoolCode));

console.log("schoolCode.test.ts: all assertions passed");

// Migration 0099 carries the exact v3 template literals (the
// outreachLaunch verbatim section sits after a pre-existing
// adminCodeQrPayload failure on main, so pin it here too).
import { readFileSync } from "fs";
const mig = readFileSync("supabase/migrations/0099_one_school_code.sql", "utf8");
for (const t of DRIP_TEMPLATES) {
  assert.ok(mig.includes(t.subject.replace(/'/g, "''")), `step ${t.step} subject in 0099`);
  assert.ok(mig.includes(t.body.replace(/'/g, "''")), `step ${t.step} body in 0099`);
}
assert.ok(mig.includes("'school'"), "0099 widens access_codes type");
assert.ok(mig.includes("school_code_reveals"), "0099 audit table");
assert.ok(mig.includes("'school-code'"), "0099 redeem rejects school code");
console.log("schoolCode migration checks passed");
