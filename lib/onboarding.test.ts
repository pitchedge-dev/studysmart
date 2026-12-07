/**
 * Logic tests for the onboarding gate + role routes (lib/onboarding.ts).
 *
 * Run: npx tsx lib/onboarding.test.ts
 * (Plain node:assert, no test runner, no network — same convention
 * as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered: shouldShowOnboarding over the null / missing / false /
 * true profile matrix, and the per-role portal route mapping (via
 * roleRoute in lib/roleCodes.ts — the mapping lives in exactly one
 * place, so these tests pin the contract, not a copy of it).
 */
import assert from "node:assert";
import {
  onboardingRouteFor,
  shouldShowOnboarding,
} from "./onboarding";

// ---------------------------------------------------------------------------
// shouldShowOnboarding
// ---------------------------------------------------------------------------

// No profile — signed out, or the profile has not loaded yet: the
// wizard needs a signed-in account, so it never shows.
assert.equal(shouldShowOnboarding(null), false, "null profile → no wizard");
assert.equal(
  shouldShowOnboarding(undefined),
  false,
  "undefined profile → no wizard"
);

// A profile that lacks the column entirely (migration 0037 not
// applied yet) reads as not completed — onboarding still shows.
assert.equal(
  shouldShowOnboarding({}),
  true,
  "profile without the column → wizard shows"
);
assert.equal(
  shouldShowOnboarding({ onboarding_completed: null }),
  true,
  "null onboarding_completed → wizard shows"
);
assert.equal(
  shouldShowOnboarding({ onboarding_completed: false }),
  true,
  "false onboarding_completed → wizard shows"
);

// Completed onboarding never shows the wizard again.
assert.equal(
  shouldShowOnboarding({ onboarding_completed: true }),
  false,
  "true onboarding_completed → no wizard"
);

// ---------------------------------------------------------------------------
// shouldShowOnboarding with an approved school membership (Wave 12
// Fix 7): a member is already set up, even when
// onboarding_completed was never written (legacy / pre-wizard
// accounts). The prompt must stay quiet — this only suppresses
// the prompt, it never completes onboarding for them.
// ---------------------------------------------------------------------------

// A member with onboarding_completed=false: no wizard.
assert.equal(
  shouldShowOnboarding(
    { onboarding_completed: false },
    { hasSchoolMembership: true },
  ),
  false,
  "approved member + incomplete onboarding → no wizard",
);

// A member whose column is missing entirely: still no wizard.
assert.equal(
  shouldShowOnboarding({}, { hasSchoolMembership: true }),
  false,
  "approved member + missing column → no wizard",
);

// No membership: the old rule stands — incomplete onboarding
// still shows the wizard.
assert.equal(
  shouldShowOnboarding(
    { onboarding_completed: false },
    { hasSchoolMembership: false },
  ),
  true,
  "non-member + incomplete onboarding → wizard shows",
);
assert.equal(
  shouldShowOnboarding({ onboarding_completed: false }),
  true,
  "no membership signal + incomplete onboarding → wizard shows",
);

// Completed onboarding never shows, member or not.
assert.equal(
  shouldShowOnboarding(
    { onboarding_completed: true },
    { hasSchoolMembership: true },
  ),
  false,
  "completed onboarding + member → no wizard",
);

// ---------------------------------------------------------------------------
// onboardingRouteFor — one portal route per role
// ---------------------------------------------------------------------------

assert.equal(
  onboardingRouteFor("student"),
  "/",
  "student → the main app"
);
assert.equal(
  onboardingRouteFor("teacher"),
  "/school-admin",
  "teacher → the Educator Portal"
);
assert.equal(
  onboardingRouteFor("administration"),
  "/school-admin/executive",
  "administration → the executive portal"
);
assert.equal(
  onboardingRouteFor("tech_department"),
  "/school-admin/tech",
  "tech_department → the tech portal"
);

console.log("onboarding: all assertions passed");
