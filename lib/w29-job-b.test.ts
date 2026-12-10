/**
 * Logic tests for the Wave 29 Job B Account-modal flash fix
 * (lib/accessCodes.ts: resolveModalDisplayVersion /
 * resolveAccountPlanDisplay).
 *
 * Run: npx tsx lib/w29-job-b.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered — the Dec 9 re-test's Account-modal flash: immediately
 * after sign-in as A (approved School Admin at Test School), the
 * modal briefly showed "You are on the Student version" + Free
 * copy before resolving to "You are on the Teacher version" +
 * "School Plan — Test School". Two render paths were unguarded:
 *
 *   (1) the version line rendered from `currentVersion` state,
 *       which only the open effect syncs — after paint — so the
 *       first paint after opening (or after the user changed while
 *       open) showed whatever a previous open / previous account
 *       left behind ("student" from the shared device mirror);
 *   (2) Plan & billing rendered its Free copy whenever
 *       `schoolPlanName` was merely absent — including while
 *       school detection was still in flight.
 *
 * The fix derives both at render time from the props for the
 * CURRENT user: the version is null while unsettled (loading
 * line, never a guessed version), stale state from another user
 * never wins, and the plan is a tri-state (loading / school /
 * free) instead of "name or Free".
 */

import assert from "node:assert";
import {
  SITE_VERSION_STORAGE_KEY,
  resolveAccountPlanDisplay,
  resolveModalDisplayVersion,
  type ModalVersionState,
} from "./accessCodes";

// Node has no window, so the device store is stubbed on globalThis
// for these assertions only (same pattern as lib/accessCodes.test.ts
// and lib/w27-job-c.test.ts).
function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
  };
}

const globalWithWindow = globalThis as { window?: unknown };

// The shared test browser's device mirror says "student" throughout
// (a previous account / a fresh device left it there): it must never
// leak into the modal while the version is unknown, and never beat
// a per-account role once known.
globalWithWindow.window = {
  localStorage: fakeStorage({ [SITE_VERSION_STORAGE_KEY]: "student" }),
};

const ADMIN_ID = "admin-a-id";
const OTHER_ID = "other-account-id";
const NO_STATE: ModalVersionState = { version: null, userId: null };

// ---------------------------------------------------------------------------
// The admin sign-in sequence (the reported flash), step by step
// ---------------------------------------------------------------------------
//
// t0 signed out: nothing to show. t1 signed in, detection still in
// flight: the version AND the plan are loading — never "Student" /
// Free. t2 detection lands (approved school_admin membership at
// Test School): Teacher + School Plan. t3 the modal's state still
// holds the previous account's "student" (the effect has not
// re-run yet): the display still says Teacher — stale state from
// another user never wins.

assert.equal(
  resolveModalDisplayVersion(null, false, NO_STATE, null, null, null),
  null,
  "t0 signed out: no version",
);
assert.equal(
  resolveModalDisplayVersion(ADMIN_ID, false, NO_STATE, null, null, null),
  null,
  "t1 admin signed in, detection in flight: no version, never a guessed Student from the mirror",
);
assert.equal(
  resolveAccountPlanDisplay(undefined),
  "loading",
  "t1 plan source still loading: loading, never Free",
);
assert.equal(
  resolveModalDisplayVersion(
    ADMIN_ID,
    true,
    NO_STATE,
    null,
    null,
    "school_admin",
  ),
  "teacher",
  "t2 approved school_admin membership resolves Teacher",
);
assert.equal(
  resolveAccountPlanDisplay("Test School"),
  "school",
  "t2 School Plan — Test School",
);
assert.equal(
  resolveModalDisplayVersion(
    ADMIN_ID,
    true,
    { version: "student", userId: OTHER_ID },
    null,
    null,
    "school_admin",
  ),
  "teacher",
  "t3 stale student state from another account never wins over the membership role",
);
assert.equal(
  resolveModalDisplayVersion(
    ADMIN_ID,
    true,
    { version: "student", userId: OTHER_ID },
    null,
    null,
    "school_admin",
  ),
  "teacher",
  "t3 (repeat with the same stale state): still Teacher on every render",
);

// The same t1 window, but the modal's state already holds a student
// version for THIS user id (the open effect ran the unsettled
// branch and stored null — modelled here as a stale non-null
// value): the unsettled gate still wins and the answer is null.
assert.equal(
  resolveModalDisplayVersion(
    ADMIN_ID,
    false,
    { version: "student", userId: ADMIN_ID },
    null,
    null,
    null,
  ),
  null,
  "unsettled beats even same-user stale state",
);

// ---------------------------------------------------------------------------
// The switcher still works: an optimistic choice for THIS user wins
// ---------------------------------------------------------------------------
//
// After the admin taps "Free" in the switcher, the modal's state
// says free for this user while the profile refresh is still in
// flight (the prop derivation still says teacher). The display
// must follow the user's tap immediately, not revert to Teacher
// until the refresh lands.

assert.equal(
  resolveModalDisplayVersion(
    ADMIN_ID,
    true,
    { version: "free", userId: ADMIN_ID },
    null,
    null,
    "school_admin",
  ),
  "free",
  "optimistic switch to Free for this user wins over the prop derivation",
);
assert.equal(
  resolveModalDisplayVersion(
    ADMIN_ID,
    true,
    { version: "teacher", userId: ADMIN_ID },
    null,
    null,
    "school_admin",
  ),
  "teacher",
  "effect-synced state for this user is trusted",
);

// Same-user state that is null (the effect has not re-run since
// the version settled) falls through to the fresh derivation.
assert.equal(
  resolveModalDisplayVersion(
    ADMIN_ID,
    true,
    { version: null, userId: ADMIN_ID },
    null,
    null,
    "school_admin",
  ),
  "teacher",
  "null state for this user falls through to the prop derivation",
);

// ---------------------------------------------------------------------------
// Teacher / student / free accounts: same gating, right versions
// ---------------------------------------------------------------------------

// Teacher via the onboarding role, membership still in flight:
// the version is known (Teacher) but the plan is still loading —
// the Free copy must not flash while detection finishes.
assert.equal(
  resolveModalDisplayVersion(
    "teacher-id",
    true,
    NO_STATE,
    null,
    "teacher",
    null,
  ),
  "teacher",
  "teacher onboarding role resolves Teacher while membership is in flight",
);
assert.equal(
  resolveAccountPlanDisplay(undefined),
  "loading",
  "teacher with detection in flight: plan loading, never Free",
);

// Student member, settled: Student + School Plan.
assert.equal(
  resolveModalDisplayVersion(
    "student-id",
    true,
    NO_STATE,
    null,
    null,
    "student",
  ),
  "student",
  "student membership resolves Student",
);
assert.equal(
  resolveAccountPlanDisplay("Test School"),
  "school",
  "student member shows the School Plan line",
);

// Free individual learner, settled with no role anywhere: the
// mirror / student default is the true version now (not a guess),
// and the plan is Free — detection has settled with no plan.
assert.equal(
  resolveModalDisplayVersion("free-id", true, NO_STATE, null, null, null),
  "student",
  "settled individual learner reads Student from the mirror",
);
assert.equal(
  resolveAccountPlanDisplay(null),
  "free",
  "settled with no plan: Free copy is the honest one",
);

// A stored Free choice resolves while the role sources are still
// in flight (a stored choice is per-account, never a guess) —
// but the plan still loads until detection settles.
assert.equal(
  resolveModalDisplayVersion(
    "free-id",
    true,
    NO_STATE,
    { site_version: "free" },
    null,
    null,
  ),
  "free",
  "stored free choice resolves Free",
);
assert.equal(
  resolveAccountPlanDisplay(undefined),
  "loading",
  "stored free choice + detection in flight: plan still loading",
);

// ---------------------------------------------------------------------------
// resolveAccountPlanDisplay — the tri-state contract
// ---------------------------------------------------------------------------

assert.equal(
  resolveAccountPlanDisplay(undefined),
  "loading",
  "undefined (plan source loading) = loading",
);
assert.equal(
  resolveAccountPlanDisplay(null),
  "free",
  "null (settled, no plan) = free",
);
assert.equal(
  resolveAccountPlanDisplay(""),
  "free",
  "blank name never renders a 'School Plan — ' line with nothing after it",
);
assert.equal(
  resolveAccountPlanDisplay("Test School"),
  "school",
  "a school name = school",
);
assert.equal(
  resolveAccountPlanDisplay("Rivers School"),
  "school",
  "any school name = school",
);

delete globalWithWindow.window;

console.log("w29-job-b: all assertions passed");
