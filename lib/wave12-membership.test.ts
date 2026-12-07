/**
 * Logic tests for the Wave 12 membership fix (Dec 7 2026):
 * no more auto-joining individuals by email domain.
 *
 * The preview re-test of ec4ef13 (Dec 7 ~01:08–01:25 EST) found
 * fresh individual accounts (grouptest31129 chose "No, I'm
 * learning on my own", plus grouptest41129 / grouptest1129 /
 * grouptest21129) sitting in the /school-admin Students roster as
 * "approved" Test School members — the membership row was created
 * at sign-up by domain detection (@mailinator.com → Test School)
 * and Wave 11 only hid the display. These tests pin the new rule:
 * a membership exists ONLY after a verified role code (the
 * wizard creates exactly one, with the user's own token) or an
 * explicit join — never by domain detection at sign-up — and
 * stray rows on individual-complete accounts are healed on
 * sign-in.
 *
 * Run: npx tsx lib/wave12-membership.test.ts
 * (No test runner in package.json; plain node:assert, no network,
 * no DB — the helpers are pure; the effect / wizard wiring is
 * verified by tsc + build + the live preview re-test.)
 */
import assert from "node:assert";
import {
  resolveSchoolDetectionSource,
  schoolJoinForVerifiedRole,
  shouldWaitForWizardChoice,
} from "./onboarding";
import { strayMembershipIdsForIndividual } from "./membershipRepair";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`FAIL - ${name}\n  ${(e as Error).message}`);
    process.exitCode = 1;
  }
}

const TEST_SCHOOL_ID = "ce19065e-d189-4ede-aa4c-997b86663eb6"; // Test School

// --- Fix 1a: fresh sign-up waits — no membership is created -----
//
// A fresh account has incomplete onboarding. Detection must resolve
// to "waiting-for-choice" and the effect must wait when there is
// no membership yet — it never calls joinSchool, never loads a
// school, never shows the school banner. (The effect itself no
// longer contains any joinSchool call; these tests pin the
// decision it branches on.)

check("fresh individual sign-up: incomplete onboarding waits for the wizard choice", () => {
  for (const incomplete of [
    { completed: false, schoolId: null, role: null },
    { completed: null, schoolId: null, role: null },
    null,
  ]) {
    assert.deepEqual(
      resolveSchoolDetectionSource({
        onboardingState: incomplete as never,
        userEmail: "grouptest31129@mailinator.com",
      }),
      { kind: "waiting-for-choice" }
    );
  }
});

check("waiting-for-choice + no membership → wait (no join, no school load)", () => {
  assert.strictEqual(
    shouldWaitForWizardChoice({ kind: "waiting-for-choice" }, false),
    true
  );
});

check("waiting-for-choice + existing membership → do not wait (legacy A/B/C keep working)", () => {
  assert.strictEqual(
    shouldWaitForWizardChoice({ kind: "waiting-for-choice" }, true),
    false
  );
});

check("completed choices never wait, with or without a membership", () => {
  assert.strictEqual(
    shouldWaitForWizardChoice({ kind: "individual" }, false),
    false
  );
  assert.strictEqual(
    shouldWaitForWizardChoice(
      { kind: "onboarded-school", schoolId: TEST_SCHOOL_ID, role: "student" },
      false
    ),
    false
  );
  assert.strictEqual(shouldWaitForWizardChoice({ kind: "not-loaded" }, false), false);
});

check("completed individual choice still beats the domain match", () => {
  assert.deepEqual(
    resolveSchoolDetectionSource({
      onboardingState: { completed: true, schoolId: null, role: null },
      userEmail: "grouptest31129@mailinator.com",
    }),
    { kind: "individual" }
  );
});

check("completed school choice still loads the stored school", () => {
  assert.deepEqual(
    resolveSchoolDetectionSource({
      onboardingState: {
        completed: true,
        schoolId: TEST_SCHOOL_ID,
        role: "student",
      },
      userEmail: "someone@nomatch-school.org",
    }),
    {
      kind: "onboarded-school",
      schoolId: TEST_SCHOOL_ID,
      role: "student",
    }
  );
});

// --- Fix 1b: school path creates exactly one membership, only ---
// --- after code verification ------------------------------------
//
// The wizard calls schoolJoinForVerifiedRole only after
// /api/onboarding/verify-role-code returns ok — the helper pins
// what it may join: student (approved at once) and teacher
// (pending approval) are the two rows RLS lets a user insert for
// themselves (migration 0016, auth.uid() = user_id). Exactly one
// join spec is ever returned — joinSchool upserts on
// (school_id, user_id), so re-runs cannot duplicate the row.

check("school path: verified student code → exactly one student join", () => {
  assert.deepEqual(schoolJoinForVerifiedRole("student", TEST_SCHOOL_ID), {
    schoolId: TEST_SCHOOL_ID,
    role: "student",
  });
});

check("school path: verified teacher code → exactly one teacher join (pending)", () => {
  assert.deepEqual(schoolJoinForVerifiedRole("teacher", TEST_SCHOOL_ID), {
    schoolId: TEST_SCHOOL_ID,
    role: "teacher",
  });
});

check("school path: administration / tech cannot self-insert — no client-side join", () => {
  // RLS 0016 only permits student/approved, teacher/pending and
  // school_admin-by-creator inserts; migration 0037's note says
  // administration / tech_department rows are written by the
  // onboarding server route with the service role.
  assert.strictEqual(
    schoolJoinForVerifiedRole("administration", TEST_SCHOOL_ID),
    null
  );
  assert.strictEqual(
    schoolJoinForVerifiedRole("tech_department", TEST_SCHOOL_ID),
    null
  );
});

check("school path: owner bypass (no school) joins nothing", () => {
  for (const role of ["student", "teacher", "administration", "tech_department"] as const) {
    assert.strictEqual(schoolJoinForVerifiedRole(role, null), null);
  }
});

// --- Fix 1d: self-heal removes stray rows, only for -----------
// --- individual-complete accounts -------------------------------

const ROWS = [
  { id: "m1", school_id: TEST_SCHOOL_ID },
  { id: "m2", school_id: TEST_SCHOOL_ID },
];

check("heal: individual-complete account → every stray row id", () => {
  assert.deepEqual(
    strayMembershipIdsForIndividual({ completed: true, schoolId: null }, ROWS),
    ["m1", "m2"]
  );
});

check("heal: duplicate row ids are returned once", () => {
  assert.deepEqual(
    strayMembershipIdsForIndividual({ completed: true, schoolId: null }, [
      ...ROWS,
      { id: "m1", school_id: TEST_SCHOOL_ID },
    ]),
    ["m1", "m2"]
  );
});

check("heal: school accounts are never touched", () => {
  assert.deepEqual(
    strayMembershipIdsForIndividual(
      { completed: true, schoolId: TEST_SCHOOL_ID },
      ROWS
    ),
    []
  );
});

check("heal: incomplete onboarding is never touched (choice not made yet)", () => {
  assert.deepEqual(
    strayMembershipIdsForIndividual({ completed: false, schoolId: null }, ROWS),
    []
  );
  assert.deepEqual(
    strayMembershipIdsForIndividual({ completed: null, schoolId: null }, ROWS),
    []
  );
  assert.deepEqual(strayMembershipIdsForIndividual(null, ROWS), []);
  assert.deepEqual(strayMembershipIdsForIndividual(undefined, ROWS), []);
});

check("heal: no rows → nothing to remove", () => {
  assert.deepEqual(
    strayMembershipIdsForIndividual({ completed: true, schoolId: null }, []),
    []
  );
  assert.deepEqual(
    strayMembershipIdsForIndividual({ completed: true, schoolId: null }, null),
    []
  );
});

console.log(`wave12-membership: ${passed} checks passed`);
