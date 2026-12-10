/**
 * Logic tests for Wave 33 Job D — modal / wizard / version-flash /
 * /?role= timing (lib/onboarding.ts + lib/accessCodes.ts).
 *
 * Run: npx tsx lib/w33-job-d.test.ts
 * (Plain node:assert, no test runner, no network — same convention
 * as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered:
 * (1) F5/F2 — shouldFireAdminRedirect: a decided admin route is
 *     HELD while the Account modal is open (the redirect used to
 *     navigate away underneath a modal still showing "Loading your
 *     version…", so the modal looked self-closing — or never
 *     appeared at all when the push won the race), and fires only
 *     once the modal is closed, the wizard is not showing, the
 *     account is not just-created, and the flag is still pending.
 * (2) Version flash — the AuthModal sync effect's derivation
 *     (resolveDisplaySiteVersion with roleSourcesSettled=false)
 *     returns a per-account version or null, NEVER the shared
 *     device mirror / "student" default: a mirror-derived
 *     "student" stored as this user's state is what the render
 *     then trusted for a paint. The settled fallback (mirror /
 *     student for a decided account with no per-account source)
 *     still works — it just never fires while a source is still
 *     in flight.
 * (3) F1 wizard delay — isRecentlyCreatedProfile: the
 *     confirmation-reload path has no signedUpUserId (sign-up
 *     returned no session), so the wizard gate's bypass keys on
 *     the profile's created_at instead — minutes old counts,
 *     days old does not, garbage does not.
 * (4) /?role= code pre-fill — verifiedCodeForRole +
 *     readVerifiedTrialCodeLocally: the code pre-fills only for
 *     its own role, and a stale (>30min) stored code reads as
 *     absent; resolvePostAuthLinkedRole keeps its precedence
 *     (prop > stored role > verified role > URL).
 */

import assert from "node:assert";
import {
  isRecentlyCreatedProfile,
  JUST_CREATED_PROFILE_WINDOW_MS,
  readTrialRoleLocally,
  readVerifiedTrialCodeLocally,
  resolvePostAuthLinkedRole,
  saveTrialRoleLocally,
  saveVerifiedTrialCodeLocally,
  shouldFireAdminRedirect,
  verifiedCodeForRole,
  type OnboardingChoiceStorage,
  type VerifiedTrialCode,
} from "./onboarding";
import {
  resolveDisplaySiteVersion,
  resolveKnownSiteVersion,
  resolveModalDisplayVersion,
  type ModalVersionState,
} from "./accessCodes";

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

const NOW = Date.parse("2026-12-10T19:10:57-05:00");
const minutesAgo = (n: number) =>
  new Date(NOW - n * 60 * 1000).toISOString();

// ---------------------------------------------------------------------------
// (3) isRecentlyCreatedProfile — the confirmation-reload bypass
// ---------------------------------------------------------------------------

assert.equal(
  isRecentlyCreatedProfile(minutesAgo(1), NOW),
  true,
  "a profile created 1 minute ago is just-created",
);
assert.equal(
  isRecentlyCreatedProfile(minutesAgo(14), NOW),
  true,
  "a profile created 14 minutes ago is still just-created",
);
assert.equal(
  isRecentlyCreatedProfile(minutesAgo(16), NOW),
  false,
  "a profile created 16 minutes ago is past the window",
);
assert.equal(
  isRecentlyCreatedProfile(minutesAgo(60 * 24), NOW),
  false,
  "a profile created a day ago is a returning account",
);
assert.equal(
  isRecentlyCreatedProfile(null, NOW),
  false,
  "a missing created_at never bypasses",
);
assert.equal(
  isRecentlyCreatedProfile(undefined, NOW),
  false,
  "an undefined created_at never bypasses",
);
assert.equal(
  isRecentlyCreatedProfile("not-a-date", NOW),
  false,
  "a garbage created_at never bypasses",
);
assert.equal(
  isRecentlyCreatedProfile(new Date(NOW + 30 * 1000).toISOString(), NOW),
  true,
  "a date 30s in the future is clock skew, still just-created",
);
assert.equal(
  isRecentlyCreatedProfile(new Date(NOW + 60 * 60 * 1000).toISOString(), NOW),
  false,
  "a date an hour in the future is not just-created",
);
assert.equal(
  JUST_CREATED_PROFILE_WINDOW_MS,
  15 * 60 * 1000,
  "the just-created window is 15 minutes",
);

// ---------------------------------------------------------------------------
// (1) shouldFireAdminRedirect — hold while the modal is open
// ---------------------------------------------------------------------------

const fireBase = {
  authModalOpen: false,
  wizardOpen: false,
  justCreatedAccount: false,
  routePending: true,
};
assert.equal(
  shouldFireAdminRedirect(fireBase),
  true,
  "a pending route fires when nothing is in the way",
);
assert.equal(
  shouldFireAdminRedirect({ ...fireBase, authModalOpen: true }),
  false,
  "F5: the route is HELD while the Account modal is open — the push used to navigate away underneath a modal still showing 'Loading your version…'",
);
assert.equal(
  shouldFireAdminRedirect({ ...fireBase, wizardOpen: true }),
  false,
  "the route is held while the wizard is showing",
);
assert.equal(
  shouldFireAdminRedirect({ ...fireBase, justCreatedAccount: true }),
  false,
  "the route is held for a just-created account — the wizard, not the portal, is its next step",
);
assert.equal(
  shouldFireAdminRedirect({ ...fireBase, routePending: false }),
  false,
  "no pending flag, no push — a reload or a return to the Hub never bounces the admin",
);
assert.equal(
  shouldFireAdminRedirect({
    authModalOpen: true,
    wizardOpen: true,
    justCreatedAccount: true,
    routePending: true,
  }),
  false,
  "every hold condition at once still holds",
);

// ---------------------------------------------------------------------------
// (2) The version never settles to the mirror while a source is
//     still in flight — and the modal sync's derivation never
//     stores the mirror at all
// ---------------------------------------------------------------------------

// No per-account source anywhere, detection still in flight:
// null (loading), never the mirror's "student".
assert.equal(
  resolveDisplaySiteVersion(null, null, null, false, false),
  null,
  "unsettled + no per-account source → null, never a guessed version",
);
assert.equal(
  resolveKnownSiteVersion(null, null, null, false),
  null,
  "resolveKnownSiteVersion agrees: unsettled + no source → null",
);
// Same, with setup still open (a fresh teacher-to-be): still null.
assert.equal(
  resolveDisplaySiteVersion(null, null, null, false, true),
  null,
  "unsettled + setup open → null",
);
// The AuthModal sync effect's exact derivation (roleSourcesSettled
// = false): a per-account source resolves at once, no waiting.
assert.equal(
  resolveDisplaySiteVersion(null, "teacher", null, false, false),
  "teacher",
  "the sync derivation resolves a teacher onboarding role immediately",
);
assert.equal(
  resolveDisplaySiteVersion(null, null, "school_admin", false, false),
  "teacher",
  "the sync derivation resolves an approved membership role immediately",
);
assert.equal(
  resolveDisplaySiteVersion({ site_version: "free" }, null, null, false, false),
  "free",
  "the sync derivation resolves a stored per-account choice immediately",
);
// …and with NO per-account source it stores null — never the
// mirror. The render-time fallthrough (settled=true) is what
// resolves a genuinely decided account to the mirror/default;
// the state must never hold a mirror value, or the render
// trusts it for this user on a later paint (the Dec 10 flash).
assert.equal(
  resolveDisplaySiteVersion(null, null, null, false, false),
  null,
  "the sync derivation with no per-account source stores null, never the mirror",
);
assert.equal(
  resolveDisplaySiteVersion(null, null, null, false, true),
  null,
  "the sync derivation with setup open stores null, never the mirror",
);
// The settled fallback still works for a genuine individual
// learner: every source reported nothing and setup is decided.
assert.equal(
  resolveDisplaySiteVersion(null, null, null, true, false),
  "student",
  "settled + decided + no source → the student default (a genuine individual learner)",
);
// A per-account source always beats the mirror, settled or not.
assert.equal(
  resolveDisplaySiteVersion(null, "student", "teacher", true, false),
  "student",
  "the onboarding role wins over the membership role (existing precedence, unchanged)",
);

// resolveModalDisplayVersion contract: unsettled → null; state
// for another user is ignored; settled + no state falls through
// to the fresh prop derivation.
const stateForB: ModalVersionState = { version: "teacher", userId: "user-b" };
assert.equal(
  resolveModalDisplayVersion("user-b", false, stateForB, null, null, null),
  null,
  "unsettled → null even when state holds a version",
);
assert.equal(
  resolveModalDisplayVersion(
    "user-b",
    true,
    { version: "student", userId: "user-a" },
    null,
    "teacher",
    null,
  ),
  "teacher",
  "state for another user is ignored — the fresh prop derivation wins",
);
assert.equal(
  resolveModalDisplayVersion(
    "user-b",
    true,
    { version: null, userId: "user-b" },
    null,
    "teacher",
    null,
  ),
  "teacher",
  "settled + no state → the fresh prop derivation",
);

// ---------------------------------------------------------------------------
// (4) /?role= code pre-fill — role-matched, fresh, and only then
// ---------------------------------------------------------------------------

const verifiedTeacher: VerifiedTrialCode = {
  code: "TEST-TEACHER-1002",
  role: "teacher",
  schoolId: "school-1",
  schoolName: "Test School",
};
assert.equal(
  verifiedCodeForRole(verifiedTeacher, "teacher"),
  "TEST-TEACHER-1002",
  "the verified code pre-fills for its own role",
);
assert.equal(
  verifiedCodeForRole(verifiedTeacher, "student"),
  null,
  "a code verified for another role is never pre-filled",
);
assert.equal(verifiedCodeForRole(null, "teacher"), null, "no handoff → no pre-fill");
assert.equal(
  verifiedCodeForRole(verifiedTeacher, null),
  null,
  "no role on screen → no pre-fill",
);

// The stored copy: fresh reads back, stale (>30min) reads as absent.
const storage = memoryStorage();
saveVerifiedTrialCodeLocally(storage, verifiedTeacher);
assert.deepEqual(
  readVerifiedTrialCodeLocally(storage),
  verifiedTeacher,
  "a freshly verified code survives the sign-up gap in storage",
);
// Write a stale copy directly (31 minutes old) — the reader must drop it.
storage.setItem(
  "studysmart:verified-trial-code",
  JSON.stringify({ ...verifiedTeacher, at: Date.now() - 31 * 60 * 1000 }),
);
assert.equal(
  readVerifiedTrialCodeLocally(storage),
  null,
  "a code verified 31 minutes ago is stale and never pre-fills",
);
// A malformed copy reads as absent, never a crash.
storage.setItem("studysmart:verified-trial-code", "{not json");
assert.equal(
  readVerifiedTrialCodeLocally(storage),
  null,
  "a malformed stored code reads as absent",
);

// Role precedence for the post-sign-up wizard (unchanged, pinned):
// prop > stored role > verified role > URL.
const storage2 = memoryStorage();
saveTrialRoleLocally(storage2, "student");
assert.equal(
  resolvePostAuthLinkedRole(
    "teacher",
    readTrialRoleLocally(storage2),
    "administration",
    "tech_department",
  ),
  "teacher",
  "the initialRole prop wins",
);
assert.equal(
  resolvePostAuthLinkedRole(
    null,
    readTrialRoleLocally(storage2),
    "administration",
    "tech_department",
  ),
  "student",
  "the stored /?role= copy wins over the verified role and the URL",
);
assert.equal(
  resolvePostAuthLinkedRole(null, null, "administration", "tech_department"),
  "administration",
  "the verified role is the fallback above the URL",
);
assert.equal(
  resolvePostAuthLinkedRole(null, null, null, "tech_department"),
  "tech_department",
  "the live URL is the last resort",
);
assert.equal(
  resolvePostAuthLinkedRole(null, null, null, null),
  null,
  "nothing anywhere → ask step",
);
// The Dec 10 signup72 replay: the role was preselected from the
// stored copy, but no code was ever verified pre-auth (the
// pre-auth wizard never opened), so the code box stays empty —
// honestly, not a stale-code pre-fill.
assert.equal(
  verifiedCodeForRole(readVerifiedTrialCodeLocally(memoryStorage()), "teacher"),
  null,
  "signup72: role preselected, no verified code anywhere → empty code box",
);

console.log("w33-job-d: all assertions passed");
