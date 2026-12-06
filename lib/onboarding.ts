/**
 * Onboarding helpers (Wave 8, Dec 6 2026) — pure and testable.
 *
 * The wizard itself lives in components/OnboardingWizard.tsx; the
 * server side lives in app/api/onboarding/*. The profile columns
 * onboarding_completed / onboarding_school_id /
 * onboarding_school_role come from migration 0037 (Worker A) — new
 * profiles default onboarding_completed=false, so a fresh account
 * lands on the wizard the first time it signs in.
 */

import { roleRoute, type OnboardingRole } from "./roleCodes";

export type { OnboardingRole } from "./roleCodes";

/**
 * True when the wizard should be shown for this profile: the
 * profile exists and onboarding is not yet completed. False when
 * there is no profile (the wizard needs a signed-in account — a
 * signed-out visitor never sees it) or when onboarding is already
 * done. A profile that lacks the column entirely (migration 0037
 * not applied yet) reads as not completed, so the wizard still
 * shows rather than silently skipping onboarding.
 */
export function shouldShowOnboarding(
  profile: { onboarding_completed?: boolean | null } | null | undefined
): boolean {
  if (!profile) return false;
  return profile.onboarding_completed !== true;
}

/** Where a role's portal lives — a thin wrapper over roleRoute
 *  (lib/roleCodes.ts). The mapping lives in exactly one place. */
export function onboardingRouteFor(role: OnboardingRole): string {
  return roleRoute(role);
}
