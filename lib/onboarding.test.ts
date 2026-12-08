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
  clearTrialRoleLocally,
  onboardingRouteFor,
  readTrialRoleLocally,
  resolveLinkedRole,
  saveTrialRoleLocally,
  shouldShowOnboarding,
  type OnboardingChoiceStorage,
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

// ---------------------------------------------------------------------------
// Trial-role handoff (Wave 18 Job B) — /?role=teacher across the
// email-confirmation reload.
//
// The regression (Dec 8 re-test): Wave 16 consumed the stored
// copy the first time a wizard mount applied it, but the wizard
// remounts during the confirmation-reload sign-in burst (each
// refreshAuth lands a fresh onboardingState object and every
// school-detection re-run unmounts the wizard). The first mount
// applied the role and deleted the only surviving copy; the
// remount then found nothing — prop dead, param stripped,
// storage empty — and the roles step showed all four cards
// plain. The fix: applying never consumes. These tests simulate
// the exact live sequence with the real storage helpers and a
// tiny in-memory Storage fake.
// ---------------------------------------------------------------------------

function memoryStorage(): OnboardingChoiceStorage & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map),
  };
}

// resolveLinkedRole precedence: prop > stored > URL > none.
assert.equal(
  resolveLinkedRole("student", "teacher", "administration"),
  "student",
  "prop wins over stored and URL"
);
assert.equal(
  resolveLinkedRole(undefined, "teacher", "administration"),
  "teacher",
  "stored wins over URL when no prop"
);
assert.equal(
  resolveLinkedRole(null, null, "administration"),
  "administration",
  "URL applies when neither prop nor stored exists"
);
assert.equal(
  resolveLinkedRole(undefined, null, null),
  null,
  "nothing linked → no preselection"
);
assert.equal(
  resolveLinkedRole("tech_department", null, null),
  "tech_department",
  "every role resolves, not just teacher"
);

// The confirmation-reload sequence, step by step:
// 1. /?role=teacher opens the modal: the role is saved locally
//    and the param is stripped from the URL.
// 2. Confirmation reload: the wizard mounts with no prop and no
//    URL param, reads the stored copy, applies teacher — and the
//    copy MUST still be there afterwards.
// 3. A detection re-run remounts the wizard mid-sign-in: the
//    fresh mount re-reads the stored copy and applies teacher
//    AGAIN (this is the step Wave 16 lost).
// 4. Only when the handoff resolves (here: the user picks a role
//    on the roles step) is the copy cleared — a mount after that
//    resolves nothing.
const storage = memoryStorage();
saveTrialRoleLocally(storage, "teacher");
assert.equal(
  readTrialRoleLocally(storage),
  "teacher",
  "modal open saves the trial role"
);
const mount1 = resolveLinkedRole(
  undefined,
  readTrialRoleLocally(storage),
  null
);
assert.equal(mount1, "teacher", "first wizard mount applies teacher");
assert.equal(
  readTrialRoleLocally(storage),
  "teacher",
  "REGRESSION: applying must NOT consume the stored copy"
);
const mount2 = resolveLinkedRole(
  undefined,
  readTrialRoleLocally(storage),
  null
);
assert.equal(
  mount2,
  "teacher",
  "remounted wizard re-applies teacher from the surviving copy"
);
clearTrialRoleLocally(storage);
assert.equal(
  readTrialRoleLocally(storage),
  null,
  "resolving the handoff clears the copy"
);
assert.equal(
  resolveLinkedRole(undefined, readTrialRoleLocally(storage), null),
  null,
  "a mount after resolution preselects nothing"
);

// A stale copy (older than 24h) reads as absent, and a copy with
// an unknown role never preselects anything.
const stale = memoryStorage();
stale.setItem(
  "studysmart:trial-role",
  JSON.stringify({ role: "teacher", at: Date.now() - 25 * 60 * 60 * 1000 })
);
assert.equal(
  readTrialRoleLocally(stale),
  null,
  "a copy older than a day is stale"
);
const bogus = memoryStorage();
bogus.setItem(
  "studysmart:trial-role",
  JSON.stringify({ role: "superintendent", at: Date.now() })
);
assert.equal(
  readTrialRoleLocally(bogus),
  null,
  "an unknown stored role never preselects"
);

console.log("onboarding: all assertions passed");
