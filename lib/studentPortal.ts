/**
 * Student portal gating (Wave 8, Dec 6 2026 — Worker C).
 *
 * The sign-up/onboarding rewrite splits accounts into two kinds:
 *
 *   - Individual learners (Path A: answered "No" to "Are you part of
 *     a school?") — Free with caps, or Scholar ($5.99/mo) for
 *     unlimited tools. No school, no teacher, no class.
 *   - School students (Path B: onboarded with a school, or matched
 *     by their school email domain) — unlimited, school-branded,
 *     Join Class.
 *
 * Wave 75 (Dec 26 night) reworked Tasks: the section now exists
 * for EVERY signed-in account as the Your Path improvement plan
 * (lib/pathTasks.ts — what to do next to improve your path), and
 * the "From Your Teachers" block inside it shows ONLY for
 * school-linked accounts. Individual/family/free accounts never
 * see teacher-task UI, not even an empty state.
 *
 * The rule lives in this ONE module so the Hub (app/page.tsx) and
 * the standalone view (app/tasks/page.tsx) can never disagree.
 *
 * Inputs (each caller feeds whichever signals it has — all four are
 * OR'd, so a caller that only knows one signal still decides
 * correctly):
 *   - onboardingSchoolId — the school the user joined with at
 *     onboarding (profiles.onboarding_school_id, migration 0037).
 *   - hasSchoolMembership — an approved school_memberships row for
 *     this user (the Hub feeds matchedSchool !== null: the school
 *     detection effect auto-joins students, so a matched school
 *     implies membership).
 *   - schoolMatched — the school detection matched this user's
 *     email domain to a registered school (legacy accounts that
 *     predate onboarding and never ran the wizard).
 *   - onboardingCompleted — whether the user finished onboarding.
 *     Only used for the individual-learner check: an individual is
 *     someone who completed onboarding with NO school. An account
 *     that never finished onboarding is NOT treated as an individual
 *     (it still owes the wizard an answer), so isIndividualLearner
 *     is false for it — the Upgrade button stays hidden until the
 *     user has actually chosen Path A.
 *
 * Legacy accounts (no onboarding data, no school match): treated
 * as individuals — personal Path tasks only, no teacher block.
 *
 * Signed-out users: no personal plan (it is built from the
 * account's real progress) and no teacher block; not individual
 * learners either — the Upgrade button requires a signed-in Free
 * individual.
 */

/** Everything the Tasks gate needs, from any caller. All optional:
 *  a missing signal is treated as "no" (never as a school). */
export type StudentPortalInput = {
  onboardingCompleted?: boolean | null;
  onboardingSchoolId?: string | null;
  hasSchoolMembership?: boolean;
  schoolMatched?: boolean;
};

/** True only for school-linked users: an onboarding school id, an
 *  approved school membership, or a legacy school-domain match.
 *  False for individuals (onboarding completed with no school),
 *  family/free accounts, legacy accounts with no school signal,
 *  and signed-out users. This gates the "From Your Teachers"
 *  block — never the Tasks section itself (Wave 75). */
export function shouldShowTeacherTasksForUser(
  input: StudentPortalInput
): boolean {
  if (!input) return false;
  if (input.onboardingSchoolId) return true;
  if (input.hasSchoolMembership) return true;
  if (input.schoolMatched) return true;
  return false;
}

/** @deprecated Wave 75 name for the teacher-tasks gate above. The
 *  Tasks section itself is for every signed-in account now; this
 *  only ever decided the school/teacher part. */
export function shouldShowTasksForUser(input: StudentPortalInput): boolean {
  return shouldShowTeacherTasksForUser(input);
}

/** What the Tasks section shows for this account (Wave 75):
 *  - personal: the Your Path improvement plan — every signed-in
 *    account (individual, family, free, school alike).
 *  - teacher: "From Your Teachers" — school-linked accounts only.
 *  Signed-out: neither (the section shows a sign-in prompt). */
export function tasksViewForUser(
  input: StudentPortalInput & { signedIn: boolean }
): { personal: boolean; teacher: boolean } {
  if (!input?.signedIn) return { personal: false, teacher: false };
  return {
    personal: true,
    teacher: shouldShowTeacherTasksForUser(input),
  };
}

/** The inverse for Upgrade-button gating: true only when the user
 *  is a signed-in individual learner — onboarding completed with no
 *  school attached. School users are never individuals, and neither
 *  are signed-out visitors or accounts that never finished
 *  onboarding (they still owe the wizard an answer). */
export function isIndividualLearner(input: StudentPortalInput): boolean {
  if (!input) return false;
  if (input.onboardingCompleted !== true) return false;
  if (input.onboardingSchoolId) return false;
  if (input.hasSchoolMembership) return false;
  if (input.schoolMatched) return false;
  return true;
}
