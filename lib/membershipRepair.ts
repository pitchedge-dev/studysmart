/**
 * Membership self-heal (Wave 12 Fix 1, Dec 7 2026) — pure and testable.
 *
 * Root cause (preview re-test Dec 7 ~01:08–01:25 EST): fresh
 * individual accounts (grouptest31129 chose "No, I'm learning on
 * my own", grouptest41129, grouptest1129, grouptest21129) all sat
 * in the /school-admin Students roster as "approved" Test School
 * members. Wave 11 Job 1 only hid the display; the membership row
 * was created at sign-up by domain detection (@mailinator.com →
 * Test School) and nothing ever removed it.
 *
 * The rule now: a school membership exists ONLY when the user
 * completed the school path (verified role code — the wizard
 * creates it, see schoolJoinForVerifiedRole in lib/onboarding.ts)
 * or explicitly joined a school. Domain detection never creates
 * one, and the home page never auto-joins (needsStudentAutoJoin
 * is deleted). This module is the other half: on sign-in, an
 * account whose onboarding is complete-as-individual but which
 * still holds school_memberships rows gets those rows deleted
 * with the user's own token (RLS "School admins remove
 * memberships" permits delete where auth.uid() = user_id — no
 * service key, no migration).
 *
 * Only individual-complete accounts are healed. School accounts
 * (onboarding_school_id set) are never touched, incomplete
 * onboarding is never touched (the user has not chosen yet — the
 * wizard may still put them on the school path), and accounts
 * themselves are never deleted — only their stray membership rows.
 *
 * Caveat: the four throwaway accounts become true individuals
 * only if their onboarding says individual. grouptest31129 chose
 * "No", so it qualifies. grouptest1129 / grouptest21129 may never
 * have completed onboarding — the heal does not cover them, and
 * they need the wizard choice (or a fresh sign-up) first.
 */
export type MembershipRepairOnboarding = {
  /** profiles.onboarding_completed. */
  completed: boolean | null;
  /** profiles.onboarding_school_id. Null = individual choice. */
  schoolId: string | null;
};

/** A school_memberships row, as far as the heal needs to see it. */
export type MembershipRepairRow = {
  id: string;
  school_id: string;
};

/**
 * The membership row ids to delete for this user — every row they
 * hold, but ONLY when onboarding is complete-as-individual
 * (completed === true, no onboarding_school_id). Anything else —
 * school accounts, incomplete onboarding, no rows — returns [].
 * Never returns an id twice.
 */
export function strayMembershipIdsForIndividual(
  onboarding: MembershipRepairOnboarding | null | undefined,
  memberships: MembershipRepairRow[] | null | undefined
): string[] {
  if (!onboarding) return [];
  if (onboarding.completed !== true) return [];
  if (onboarding.schoolId !== null && onboarding.schoolId !== undefined) {
    return [];
  }
  if (!memberships || memberships.length === 0) return [];
  return [...new Set(memberships.map((m) => m.id))];
}
