/**
 * Logic tests for lib/teacherInviteCodes.ts (pure teacher invite
 * code generation + validation — no network, no DB).
 * Run: npx tsc lib/teacherInviteCodes.test.ts --outDir /tmp/teacher-invite-codes-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/teacher-invite-codes-test/teacherInviteCodes.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  generateTeacherInviteCode,
  normalizeTeacherInviteCode,
  parseTeacherInviteCode,
  validateTeacherInviteRow,
  type TeacherInviteRowInput,
} from "./teacherInviteCodes";

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`ok - ${name}`); }
  catch (e) { console.error(`FAIL - ${name}\n  ${(e as Error).message}`); process.exitCode = 1; }
}

check("generateTeacherInviteCode: format PREFIX-TCHR-XXXX", () => {
  const code = generateTeacherInviteCode("MENLO");
  assert.match(code, /^MENLO-TCHR-[A-Z0-9]{4}$/);
  assert.strictEqual(parseTeacherInviteCode(code)?.prefix, "MENLO");
  assert.strictEqual(normalizeTeacherInviteCode(code.toLowerCase()), code);
});

check("generateTeacherInviteCode: 100 codes are all unique, never sequential", () => {
  const codes = new Set<string>();
  for (let i = 0; i < 100; i++) codes.add(generateTeacherInviteCode("DALTON"));
  assert.strictEqual(codes.size, 100);
  for (const c of codes) assert.ok(parseTeacherInviteCode(c));
});

check("parseTeacherInviteCode rejects wrong formats", () => {
  assert.strictEqual(parseTeacherInviteCode("MENLO-VIP30"), null);
  assert.strictEqual(parseTeacherInviteCode("MENLO-TCHR-ABC"), null);
  assert.strictEqual(parseTeacherInviteCode("MENLO-TCHR-ABCDE"), null);
  assert.strictEqual(parseTeacherInviteCode("not-a-code"), null);
  assert.strictEqual(parseTeacherInviteCode(null), null);
  assert.strictEqual(normalizeTeacherInviteCode("  menlo-tchr-a3f9 "), "MENLO-TCHR-A3F9");
});

const validRow = (over: Partial<TeacherInviteRowInput> = {}): TeacherInviteRowInput => ({
  school_id: "school-1",
  code: "MENLO-TCHR-A3F9",
  role: "teacher",
  expires_at: null,
  uses: 0,
  max_uses: 1,
  ...over,
});

check("validateTeacherInviteRow: valid code passes", () => {
  assert.strictEqual(validateTeacherInviteRow(validRow(), "school-1").ok, true);
  assert.strictEqual(
    validateTeacherInviteRow(validRow({ max_uses: 3, uses: 2 }), "school-1").ok,
    true
  );
});

check("validateTeacherInviteRow: expired code fails", () => {
  const r = validateTeacherInviteRow(
    validRow({ expires_at: "2026-01-01T00:00:00.000Z" }),
    "school-1",
    new Date("2026-12-05T00:00:00.000Z")
  );
  assert.strictEqual(r.ok, false);
  if (!r.ok) assert.match(r.reason, /expired/i);
});

check("validateTeacherInviteRow: already-used code fails", () => {
  const r = validateTeacherInviteRow(validRow({ uses: 1, max_uses: 1 }), "school-1");
  assert.strictEqual(r.ok, false);
  if (!r.ok) assert.match(r.reason, /already been used/i);
});

check("validateTeacherInviteRow: wrong-school code fails", () => {
  const r = validateTeacherInviteRow(validRow(), "school-2");
  assert.strictEqual(r.ok, false);
  if (!r.ok) assert.match(r.reason, /different school/i);
});

check("validateTeacherInviteRow: non-teacher role + unknown code fail", () => {
  const wrongRole = validateTeacherInviteRow(validRow({ role: "school_admin" }), "school-1");
  assert.strictEqual(wrongRole.ok, false);
  const unknown = validateTeacherInviteRow(null, "school-1");
  assert.strictEqual(unknown.ok, false);
  if (!unknown.ok) assert.match(unknown.reason, /isn't recognised/i);
});

console.log(`\n${passed} checks passed`);
