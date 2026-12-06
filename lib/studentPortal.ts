/**
 * Student portal gating (Wave 8, Dec 6 2026 — Worker C).
 *
 * The sign-up/onboarding rewrite splits accounts into two kinds:
 *
 *   - Individual learners (Path A: answered "No" to "Are you part of
 *     a school?") — Free with caps, or Scholar ($5.99/mo) for
 *     unlimited tools. NEVER see Tasks: there is no school, no
 *     teacher, no class to assign anything.
 *   - School students (Path B: onboarded with a school, or matched
 *     by their school email domain) — unlimited, school-branded,
 *     Tasks section with Join Class.
 *
 * The rule lives in this ONE module so the Hub (app/page.tsx) and
 * the standalone view (app/tasks/page.tsx) can never disagree:
 * Tasks shows ONLY for school users.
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
 * Legacy accounts (no onboarding data, no school match): Tasks is
 * HIDDEN — individuals by default. The old "Tasks" section was
 * school-only anyway (it rendered an empty "no school tasks yet"
 * state for everyone else), so hiding it changes nothing a
 * legacy individual could actually use, and it keeps the rule
 * "Tasks exists only when a school exists" exact.
 *
 * Signed-out users: no Tasks, and not individual learners either
 * (there is no account to upgrade) — the Upgrade button requires a
 * signed-in Free individual.
 */

/** Everything the Tasks gate needs, from any caller. All optional:
 *  a missing signal is treated as "no" (never as a school). */
export type StudentPortalInput = {
  onboardingCompleted?: boolean | null;
  onboardingSchoolId?: string | null;
  hasSchoolMembership?: boolean;
  schoolMatched?: boolean;
};

/** True only for school users: an onboarding school id, an approved
 *  school membership, or a legacy school-domain match. False for
 *  individuals (onboarding completed with no school), for legacy
 *  accounts with no school signal, and for signed-out users. */
export function shouldShowTasksForUser(input: StudentPortalInput): boolean {
  if (!input) return false;
  if (input.onboardingSchoolId) return true;
  if (input.hasSchoolMembership) return true;
  if (input.schoolMatched) return true;
  return false;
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
