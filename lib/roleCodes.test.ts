/**
 * Logic tests for the school role codes (lib/roleCodes.ts).
 *
 * Run: npx tsx lib/roleCodes.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered: all 4 shared formats + distinctness, permanent /
 * freetrial parsing, teacherCodeMatches accepting all three teacher
 * formats and rejecting a student code, roleCodeMatchesRole per
 * role, the owner master-code bypass, roleRoute mapping, and the
 * onboarding → membership role mapping.
 */
import assert from "node:assert";
import {
  generateRoleCodesForSchool,
  isFreetrialCode,
  isOwnerMasterCode,
  isPermanentTeacherCode,
  onboardingRoleToMembershipRole,
  parseRoleCode,
  roleCodeForSchool,
  roleCodeLabel,
  roleCodeMatchesRole,
  roleRoute,
  teacherCodeMatches,
  type OnboardingRole,
} from "./roleCodes";

let checks = 0;
function check(ok: unknown, message: string): void {
  checks++;
  assert.ok(ok, message);
}

// ---------------------------------------------------------------------------
// Shared codes: all 4 formats + distinctness
// ---------------------------------------------------------------------------

const shared = generateRoleCodesForSchool("MENLO");
check(
  /^MENLO-STUDENT-\d{4}$/.test(shared.student),
  `student code looks like MENLO-STUDENT-7392, got ${shared.student}`,
);
check(
  /^MENLO-TEACHER-\d{4}$/.test(shared.teacher),
  `teacher code looks like MENLO-TEACHER-7392, got ${shared.teacher}`,
);
check(
  /^MENLO-ADMIN-\d{4}$/.test(shared.administration),
  `administration code uses ADMIN, got ${shared.administration}`,
);
check(
  /^MENLO-TECH-\d{4}$/.test(shared.tech_department),
  `tech code uses TECH, got ${shared.tech_department}`,
);
check(
  new Set(Object.values(shared)).size === 4,
  "the 4 shared codes are distinct",
);

// A second batch for the same school is also 4 distinct codes.
const shared2 = generateRoleCodesForSchool("MENLO");
check(
  new Set(Object.values(shared2)).size === 4,
  "a second batch is also 4 distinct codes",
);

// roleCodeForSchool is deterministic in shape, random in digits.
const a = roleCodeForSchool("menlo", "student");
const b = roleCodeForSchool("MENLO", "student");
check(/^MENLO-STUDENT-\d{4}$/.test(a), "lower-case prefix is upper-cased");
check(/^MENLO-STUDENT-\d{4}$/.test(b), "upper-case prefix passes through");
// A prefix longer than 12 chars is truncated, never rejected.
check(
  /^VERYLONGSCHO-STUDENT-\d{4}$/.test(
    roleCodeForSchool("VeryLongSchoolName", "student"),
  ),
  "over-long prefix truncates to 12 chars",
);
assert.throws(
  () => roleCodeForSchool("X", "student"),
  /2–12 alphanumerics/,
  "a 1-char prefix throws instead of emitting an invalid code",
);
assert.throws(
  () => roleCodeForSchool("", "student"),
  /2–12 alphanumerics/,
  "an empty prefix throws",
);

// ---------------------------------------------------------------------------
// parseRoleCode: shared / permanent / freetrial, case + whitespace
// ---------------------------------------------------------------------------

assert.deepEqual(parseRoleCode("MENLO-STUDENT-7392"), {
  kind: "shared",
  role: "student",
  prefix: "MENLO",
  number: "7392",
});
assert.deepEqual(parseRoleCode("MENLO-TEACHER-4821"), {
  kind: "shared",
  role: "teacher",
  prefix: "MENLO",
  number: "4821",
});
assert.deepEqual(parseRoleCode("MENLO-ADMIN-1003"), {
  kind: "shared",
  role: "administration",
  prefix: "MENLO",
  number: "1003",
});
assert.deepEqual(parseRoleCode("MENLO-TECH-1004"), {
  kind: "shared",
  role: "tech_department",
  prefix: "MENLO",
  number: "1004",
});
assert.deepEqual(parseRoleCode("MENLO-TEACHER-014"), {
  kind: "permanent",
  role: "teacher",
  prefix: "MENLO",
  number: "014",
});
assert.deepEqual(parseRoleCode("FREETRIAL-MENLO-001"), {
  kind: "freetrial",
  role: "teacher",
  prefix: "MENLO",
  number: "001",
});
// Case-insensitive + trims whitespace.
assert.deepEqual(parseRoleCode("  menlo-student-7392 "), {
  kind: "shared",
  role: "student",
  prefix: "MENLO",
  number: "7392",
});
assert.deepEqual(parseRoleCode("freetrial-menlo-001"), {
  kind: "freetrial",
  role: "teacher",
  prefix: "MENLO",
  number: "001",
});

// Rejects: wrong digit counts, wrong words, VIP codes, garbage.
assert.equal(parseRoleCode("MENLO-STUDENT-739"), null, "3 digits is not shared");
assert.equal(parseRoleCode("MENLO-STUDENT-73921"), null, "5 digits is not shared");
assert.deepEqual(
  parseRoleCode("MENLO-TEACHER-0014"),
  { kind: "shared", role: "teacher", prefix: "MENLO", number: "0014" },
  "4 digits after TEACHER is a shared teacher code, not a permanent one",
);
assert.equal(parseRoleCode("MENLO-TEACHER-01"), null, "2 digits is not permanent");
assert.equal(parseRoleCode("FREETRIAL-MENLO-0001"), null, "4 digits is not freetrial");
assert.equal(parseRoleCode("MENLO-VIP30"), null, "a VIP code is not a role code");
assert.equal(parseRoleCode("MENLO-PRINCIPAL-1234"), null, "unknown role word rejected");
assert.equal(parseRoleCode("TEACH-ROCKET-4821"), null, "owner code is not a role code");
assert.equal(parseRoleCode(""), null, "empty string rejected");
assert.equal(parseRoleCode("   "), null, "whitespace-only rejected");
assert.equal(parseRoleCode("NOT-A-CODE"), null, "garbage rejected");

// The digit count is what tells permanent and shared apart.
check(
  parseRoleCode("TEST-TEACHER-001")?.kind === "permanent",
  "TEST-TEACHER-001 (seed) parses as permanent",
);
check(
  parseRoleCode("TEST-TEACHER-1002")?.kind === "shared",
  "TEST-TEACHER-1002 (seed) parses as shared",
);

// ---------------------------------------------------------------------------
// isPermanentTeacherCode / isFreetrialCode
// ---------------------------------------------------------------------------

check(isPermanentTeacherCode("MENLO-TEACHER-014"), "permanent recognised");
check(!isPermanentTeacherCode("MENLO-TEACHER-4821"), "shared teacher is not permanent");
check(!isPermanentTeacherCode("MENLO-STUDENT-7392"), "student code is not permanent");
check(isFreetrialCode("FREETRIAL-MENLO-001"), "freetrial recognised");
check(!isFreetrialCode("MENLO-TEACHER-014"), "permanent is not freetrial");
check(!isFreetrialCode("MENLO-STUDENT-7392"), "student code is not freetrial");

// ---------------------------------------------------------------------------
// teacherCodeMatches: all three teacher formats, nothing else
// ---------------------------------------------------------------------------

const teacherShared = "MENLO-TEACHER-4821";
check(
  teacherCodeMatches("MENLO-TEACHER-4821", teacherShared),
  "exact shared teacher code matches",
);
check(
  teacherCodeMatches("  menlo-teacher-4821 ", teacherShared),
  "shared teacher code matches case-insensitively, trimmed",
);
check(
  teacherCodeMatches("MENLO-TEACHER-014", teacherShared),
  "permanent teacher code accepted",
);
check(
  teacherCodeMatches("FREETRIAL-MENLO-001", teacherShared),
  "freetrial code accepted",
);
check(
  teacherCodeMatches("MENLO-TEACHER-014", null),
  "permanent accepted even with no shared code on file",
);
check(
  teacherCodeMatches("FREETRIAL-MENLO-001", null),
  "freetrial accepted even with no shared code on file",
);
check(
  !teacherCodeMatches("MENLO-STUDENT-7392", teacherShared),
  "a student code is NOT a teacher code",
);
check(
  !teacherCodeMatches("MENLO-ADMIN-1003", teacherShared),
  "an admin code is NOT a teacher code",
);
check(
  !teacherCodeMatches("MENLO-TECH-1004", teacherShared),
  "a tech code is NOT a teacher code",
);
check(
  !teacherCodeMatches("MENLO-TEACHER-9999", teacherShared),
  "a different shared teacher code does NOT match",
);
check(
  !teacherCodeMatches("MENLO-TEACHER-9999", null),
  "a shared-format teacher code with no stored code does NOT match",
);
check(!teacherCodeMatches("", teacherShared), "empty input rejected");
check(!teacherCodeMatches("MENLO-VIP30", teacherShared), "VIP code rejected");

// ---------------------------------------------------------------------------
// roleCodeMatchesRole: per role
// ---------------------------------------------------------------------------

const codes: Record<OnboardingRole, string> = {
  student: "MENLO-STUDENT-7392",
  teacher: "MENLO-TEACHER-4821",
  administration: "MENLO-ADMIN-1003",
  tech_department: "MENLO-TECH-1004",
};
const roles: OnboardingRole[] = [
  "student",
  "teacher",
  "administration",
  "tech_department",
];
for (const role of roles) {
  check(
    roleCodeMatchesRole(codes[role], role, codes),
    `own shared code matches for ${role}`,
  );
  for (const other of roles) {
    if (other === role) continue;
    // Teacher also accepts permanent/freetrial formats — every other
    // cross-role check must fail, including teacher-vs-other codes.
    check(
      !roleCodeMatchesRole(codes[other], role, codes),
      `${other}'s code does not match role ${role}`,
    );
  }
}
// Teacher extras through roleCodeMatchesRole too.
check(
  roleCodeMatchesRole("MENLO-TEACHER-014", "teacher", codes),
  "permanent code matches the teacher role",
);
check(
  roleCodeMatchesRole("FREETRIAL-MENLO-001", "teacher", codes),
  "freetrial code matches the teacher role",
);
check(
  !roleCodeMatchesRole("MENLO-TEACHER-014", "student", codes),
  "permanent teacher code does NOT match the student role",
);
// Missing shared code for a role never matches (fail-closed).
check(
  !roleCodeMatchesRole("MENLO-STUDENT-7392", "student", {}),
  "no stored student code → no match",
);
check(
  !roleCodeMatchesRole("MENLO-TEACHER-4821", "teacher", {}),
  "no stored teacher code → shared teacher code does NOT match",
);

// ---------------------------------------------------------------------------
// Owner master code bypass
// ---------------------------------------------------------------------------

check(isOwnerMasterCode("TEACH-ROCKET-4821"), "owner code recognised");
check(isOwnerMasterCode("  teach-rocket-4821 "), "owner code, any case, trimmed");
check(!isOwnerMasterCode("TEACH-ROCKET-4822"), "one digit off is not the owner code");
check(!isOwnerMasterCode("MENLO-TEACHER-4821"), "a teacher code is not the owner code");
check(!isOwnerMasterCode(""), "empty is not the owner code");

// ---------------------------------------------------------------------------
// roleRoute mapping
// ---------------------------------------------------------------------------

assert.equal(roleRoute("student"), "/");
assert.equal(roleRoute("teacher"), "/school-admin");
assert.equal(roleRoute("administration"), "/school-admin/executive");
assert.equal(roleRoute("tech_department"), "/school-admin/tech");

// ---------------------------------------------------------------------------
// onboarding → membership role mapping
// ---------------------------------------------------------------------------

assert.equal(onboardingRoleToMembershipRole("student"), "student");
assert.equal(onboardingRoleToMembershipRole("teacher"), "teacher");
assert.equal(
  onboardingRoleToMembershipRole("administration"),
  "school_admin",
  "administration stays school_admin at membership level",
);
assert.equal(
  onboardingRoleToMembershipRole("tech_department"),
  "tech_department",
);

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

assert.equal(roleCodeLabel("student"), "School Student Code");
assert.equal(roleCodeLabel("teacher"), "School Teacher Code");
assert.equal(roleCodeLabel("administration"), "School Administration Code");
assert.equal(roleCodeLabel("tech_department"), "School Tech Department Code");

console.log(`roleCodes.test.ts: ${checks} checks passed.`);
