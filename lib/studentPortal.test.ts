/**
 * Tests for the student-portal gate (Wave 8, Dec 6 2026 — Worker C):
 *  - lib/studentPortal.ts — shouldShowTasksForUser matrix +
 *    isIndividualLearner inverse.
 *  - lib/classCodes.ts (Worker A) — normalizeClassCode cases, the
 *    same function Join Class and POST /api/classes/join run.
 * Run: npx tsx lib/studentPortal.test.ts
 * (No test runner in package.json; plain node:assert, no network,
 *  no DB. The API routes themselves need the live Supabase tables
 *  from migration 0038, so they are covered by the live re-test,
 *  not by this file.)
 */
import assert from "node:assert";
import {
  isIndividualLearner,
  shouldShowTasksForUser,
} from "./studentPortal";
import { normalizeClassCode } from "./classCodes";

// --- shouldShowTasksForUser: the matrix -------------------------------
// Individual: onboarding completed, no school anywhere → no Tasks.
assert.strictEqual(
  shouldShowTasksForUser({ onboardingCompleted: true }),
  false,
);
assert.strictEqual(
  shouldShowTasksForUser({
    onboardingCompleted: true,
    onboardingSchoolId: null,
    hasSchoolMembership: false,
    schoolMatched: false,
  }),
  false,
);
// School via onboarding: the school id alone is enough.
assert.strictEqual(
  shouldShowTasksForUser({
    onboardingCompleted: true,
    onboardingSchoolId: "00000000-0000-0000-0000-000000000001",
  }),
  true,
);
// Legacy school member (predates onboarding): membership alone is enough.
assert.strictEqual(
  shouldShowTasksForUser({ hasSchoolMembership: true }),
  true,
);
// Legacy domain match (predates onboarding): the match alone is enough.
assert.strictEqual(
  shouldShowTasksForUser({ schoolMatched: true }),
  true,
);
// Legacy account, no school signal at all → individual by default: no Tasks.
assert.strictEqual(shouldShowTasksForUser({}), false);
assert.strictEqual(
  shouldShowTasksForUser({
    onboardingCompleted: false,
    hasSchoolMembership: false,
    schoolMatched: false,
  }),
  false,
);
// Signed-out: no input at all → no Tasks.
assert.strictEqual(shouldShowTasksForUser(undefined as never), false);
// An onboarding school id beats a completed-individual-looking record.
assert.strictEqual(
  shouldShowTasksForUser({
    onboardingCompleted: true,
    onboardingSchoolId: "school-1",
    hasSchoolMembership: false,
    schoolMatched: false,
  }),
  true,
);

// --- isIndividualLearner: the exact inverse for the Upgrade gate -----
assert.strictEqual(
  isIndividualLearner({ onboardingCompleted: true }),
  true,
);
assert.strictEqual(
  isIndividualLearner({
    onboardingCompleted: true,
    onboardingSchoolId: null,
    hasSchoolMembership: false,
    schoolMatched: false,
  }),
  true,
);
// School by any signal → not an individual.
assert.strictEqual(
  isIndividualLearner({
    onboardingCompleted: true,
    onboardingSchoolId: "school-1",
  }),
  false,
);
assert.strictEqual(
  isIndividualLearner({ onboardingCompleted: true, hasSchoolMembership: true }),
  false,
);
assert.strictEqual(
  isIndividualLearner({ onboardingCompleted: true, schoolMatched: true }),
  false,
);
// Never finished onboarding → not an individual yet (owes the wizard
// an answer); the Upgrade button stays hidden until Path A is chosen.
assert.strictEqual(isIndividualLearner({ onboardingCompleted: false }), false);
assert.strictEqual(isIndividualLearner({}), false);
assert.strictEqual(isIndividualLearner(undefined as never), false);

// --- normalizeClassCode (Worker A contract, Join Class input) ---------
assert.strictEqual(normalizeClassCode("ALGEBRA-P2"), "ALGEBRA-P2");
assert.strictEqual(normalizeClassCode("algebra-p2"), "ALGEBRA-P2");
assert.strictEqual(normalizeClassCode("  algebra-p2  "), "ALGEBRA-P2");
assert.strictEqual(normalizeClassCode("BIO101"), "BIO101");
assert.strictEqual(normalizeClassCode("A-1"), "A-1");
assert.strictEqual(normalizeClassCode(""), null);
assert.strictEqual(normalizeClassCode("   "), null);
assert.strictEqual(normalizeClassCode("AB"), null); // too short (< 3)
assert.strictEqual(normalizeClassCode("A".repeat(25)), null); // too long (> 24)
assert.strictEqual(normalizeClassCode("ALGEBRA P2"), null); // space is illegal
assert.strictEqual(normalizeClassCode("ALGEBRA_P2"), null); // underscore is illegal
assert.strictEqual(normalizeClassCode("ALGEBRA/P2"), null); // slash is illegal

console.log("studentPortal.test.ts: all assertions passed");
