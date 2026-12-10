/**
 * Logic tests for Wave 32 Job F — wizard/modal timing + small stuff
 * (fix for a clean merge), from the Dec 10 follow-up re-test
 * (fresh accounts signup59 onward).
 *
 * Run: npx tsx lib/w32-job-f.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered, one section per item:
 *
 * (1) lib/onboarding.ts isJustCreatedAccount — the just-created
 *     scope behind the wizard gate's bypass: a just-created account
 *     mounts the wizard without waiting for school detection (or
 *     for the admin-route flag to be consumed), on every role path.
 * (2) lib/accessCodes.ts shouldShowTeacherPortalLink — the link
 *     comes from per-account sources ONLY: the stored per-account
 *     choice, never the resolved display version, which can fall
 *     back to the shared device mirror (a "teacher" mirror left by
 *     an earlier teacher on this device must never offer the link
 *     to a student, even for one frame).
 * (3) lib/friends.ts friendsListState — the empty state renders
 *     only after a load completed with zero friends (mirrors the
 *     Wave 31 group-chats fix).
 * (4) lib/onboarding.ts earlyPanelSchoolId — the school panel's
 *     school loads early (without the /api/school/detect round
 *     trip) for a student whose onboarding already recorded a
 *     school; never for other roles, incomplete onboarding, or an
 *     individual choice.
 * (5) Modal self-close policy — for a RETURNING member, neither
 *     close rule fires while the membership is still unknown (the
 *     Wave 27 wizardPending effect, which closed the modal in
 *     exactly that window, is removed); the just-created rules
 *     still close for a just-created account.
 * (6) lib/staffLounge.ts staffRoleLabel / buildStaffRoster — the
 *     roster label reads the real membership role: a profile named
 *     "Test Teacher 12" whose membership row says school_admin
 *     renders "School admin" (the reported case — the label is
 *     correct, the row is an admin row); a teacher row renders
 *     "Teacher"; students never appear.
 */

import assert from "node:assert";
import {
  earlyPanelSchoolId,
  isJustCreatedAccount,
  shouldCloseAuthModalForJustCreatedAccount,
  shouldCloseAuthModalForNewAccount,
} from "./onboarding";
import { shouldShowTeacherPortalLink } from "./accessCodes";
import { friendsListState } from "./friends";
import {
  buildStaffRoster,
  staffRoleLabel,
  type StaffRosterEntry,
} from "./staffLounge";
import type { SchoolMembership } from "./schoolSupabase";
import type { Profile } from "./supabase";

// ---------------------------------------------------------------------------
// (1) The just-created scope (wizard bypass)
// ---------------------------------------------------------------------------

assert.equal(
  isJustCreatedAccount("new-id", "new-id"),
  true,
  "(1) session user matches the just-created id: the wizard bypass applies",
);
assert.equal(
  isJustCreatedAccount("new-id", null),
  false,
  "(1) no session user yet: no bypass",
);
assert.equal(
  isJustCreatedAccount("new-id", "other-id"),
  false,
  "(1) a different signed-in user: never the bypass",
);
assert.equal(
  isJustCreatedAccount(null, "new-id"),
  false,
  "(1) returning user (never set the id): no bypass — the wizard waits for detection as before",
);
assert.equal(
  isJustCreatedAccount(null, null),
  false,
  "(1) signed out: no bypass",
);

// ---------------------------------------------------------------------------
// (2) Teacher Portal link: per-account sources only, never the mirror
// ---------------------------------------------------------------------------

// The Dec 10 flash, replayed: a student in a tab whose shared device
// mirror says "teacher" (an earlier teacher switched versions on
// this device). The resolved display version would read "teacher"
// from that mirror — but the link must never see it: no per-account
// source says teacher, so no link, even once settled.
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: "student",
    onboardingRole: "student",
    storedSiteVersion: null,
    versionSettled: true,
  }),
  false,
  "(2) link: student member, no stored Teacher choice — hidden even with a teacher mirror on the device",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: null,
    onboardingRole: null,
    storedSiteVersion: null,
    versionSettled: true,
  }),
  false,
  "(2) link: settled individual learner, no stored choice — hidden (the old gate showed it permanently)",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: null,
    onboardingRole: null,
    storedSiteVersion: "student",
    versionSettled: true,
  }),
  false,
  "(2) link: stored Student choice — hidden",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: null,
    onboardingRole: null,
    storedSiteVersion: "teacher",
    versionSettled: true,
  }),
  true,
  "(2) link: stored Teacher choice on THIS account — shown (a teacher previewing the student version keeps it)",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: "student",
    onboardingRole: null,
    storedSiteVersion: "teacher",
    versionSettled: true,
  }),
  false,
  "(2) link: a student membership still wins over a stored Teacher choice — a student never gets the link",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: null,
    onboardingRole: "teacher",
    storedSiteVersion: null,
    versionSettled: true,
  }),
  true,
  "(2) link: teacher onboarding role (membership still pending) — shown",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: "school_admin",
    onboardingRole: null,
    storedSiteVersion: null,
    versionSettled: true,
  }),
  true,
  "(2) link: school_admin membership — shown",
);
assert.equal(
  shouldShowTeacherPortalLink({
    membershipRole: "teacher",
    onboardingRole: null,
    storedSiteVersion: null,
    versionSettled: false,
  }),
  false,
  "(2) link: unsettled (role still loading) — never shown, even for a teacher",
);

// ---------------------------------------------------------------------------
// (3) The friends-list empty state is earned, never assumed
// ---------------------------------------------------------------------------

assert.equal(
  friendsListState(true, 0),
  "loading",
  "(3) first load (loading, zero friends so far): loading, never the empty state",
);
assert.equal(
  friendsListState(true, 3),
  "loading",
  "(3) reloading with friends already listed: still loading, not the list",
);
assert.equal(
  friendsListState(false, 0),
  "empty",
  "(3) load completed with zero friends: the empty state is honest now",
);
assert.equal(
  friendsListState(false, 2),
  "list",
  "(3) load completed with friends: the list",
);

// ---------------------------------------------------------------------------
// (4) The school panel's school loads early — for students only
// ---------------------------------------------------------------------------

const SCHOOL_ID = "school-test-1";

assert.equal(
  earlyPanelSchoolId({
    completed: true,
    schoolId: SCHOOL_ID,
    role: "student",
  }),
  SCHOOL_ID,
  "(4) completed school onboarding as a student: the panel school loads early",
);
assert.equal(
  earlyPanelSchoolId({
    completed: true,
    schoolId: SCHOOL_ID,
    role: null,
  }),
  SCHOOL_ID,
  "(4) completed school onboarding with no role recorded: loads (the settled path loads the student home too)",
);
assert.equal(
  earlyPanelSchoolId({
    completed: true,
    schoolId: SCHOOL_ID,
    role: "teacher",
  }),
  null,
  "(4) teacher role: never the student panel early — the portal route is theirs",
);
assert.equal(
  earlyPanelSchoolId({
    completed: true,
    schoolId: SCHOOL_ID,
    role: "administration",
  }),
  null,
  "(4) administration role: never the student panel early",
);
assert.equal(
  earlyPanelSchoolId({
    completed: true,
    schoolId: SCHOOL_ID,
    role: "tech_department",
  }),
  null,
  "(4) tech role: never the student panel early",
);
assert.equal(
  earlyPanelSchoolId({
    completed: false,
    schoolId: SCHOOL_ID,
    role: "student",
  }),
  null,
  "(4) incomplete onboarding: never loads a school before the wizard's choice",
);
assert.equal(
  earlyPanelSchoolId({ completed: true, schoolId: null, role: "student" }),
  null,
  "(4) completed individual choice (no school): nothing to load early",
);
assert.equal(
  earlyPanelSchoolId(null),
  null,
  "(4) no onboarding data: nothing to load early",
);
assert.equal(
  earlyPanelSchoolId(undefined),
  null,
  "(4) onboarding not loaded yet: nothing to load early",
);

// ---------------------------------------------------------------------------
// (5) The Account modal never self-closes for a returning member
//     while the membership is still unknown
// ---------------------------------------------------------------------------

// The F5 replay: B signs in (returning member, onboarding never
// completed, membership not yet known — detection still in flight).
// Neither close rule may fire: the Wave 27 wizardPending effect
// closed the modal in exactly this window (profile + onboarding
// loaded, setup incomplete, admin flag already consumed, membership
// unknown), and then no wizard followed once detection landed the
// membership. That effect is removed; the policy is pinned here.
const RETURNING_MEMBER = {
  signedUpUserId: null,
  userId: "member-b-id",
  profileLoaded: true,
  onboardingCompleted: false,
  hasSchoolMembership: false,
  adminRouteTaken: false,
  onboardingDismissed: false,
  forceShowOnboarding: false,
  onboardingSkippedLocally: false,
};
assert.equal(
  shouldCloseAuthModalForJustCreatedAccount({
    signedUpUserId: RETURNING_MEMBER.signedUpUserId,
    userId: RETURNING_MEMBER.userId,
    adminRouteTaken: RETURNING_MEMBER.adminRouteTaken,
  }),
  false,
  "(5) returning member: the just-created rule never fires (no id was ever set)",
);
assert.equal(
  shouldCloseAuthModalForNewAccount(RETURNING_MEMBER),
  false,
  "(5) returning member: the Wave 29 rule never fires either — the modal stays open until the user closes it",
);
// The same returning member AFTER detection lands the membership:
// still no close (the wizard gate goes false, so nothing mounts).
assert.equal(
  shouldCloseAuthModalForNewAccount({
    ...RETURNING_MEMBER,
    hasSchoolMembership: true,
  }),
  false,
  "(5) returning member, membership known: still no close",
);
// And the just-created side still works: a fresh account's modal
// closes the moment the session user matches.
assert.equal(
  shouldCloseAuthModalForJustCreatedAccount({
    signedUpUserId: "new-id",
    userId: "new-id",
    adminRouteTaken: false,
  }),
  true,
  "(5) just-created account: the early close still fires",
);

// ---------------------------------------------------------------------------
// (6) Staff Lounge role labels read the real membership role
// ---------------------------------------------------------------------------

assert.equal(
  staffRoleLabel("school_admin"),
  "School admin",
  "(6) school_admin labels as 'School admin'",
);
assert.equal(
  staffRoleLabel("teacher"),
  "Teacher",
  "(6) teacher labels as 'Teacher'",
);
assert.equal(
  staffRoleLabel("tech_department"),
  "Tech staff",
  "(6) tech_department labels as 'Tech staff'",
);

function membership(
  userId: string,
  role: SchoolMembership["role"],
  status: SchoolMembership["status"] = "approved",
): SchoolMembership {
  return {
    id: `m-${userId}`,
    school_id: "school-test-1",
    user_id: userId,
    role,
    status,
    created_at: "2026-12-10T00:00:00Z",
  } as SchoolMembership;
}

function profile(userId: string, username: string, displayName: string): Profile {
  return {
    user_id: userId,
    username,
    display_name: displayName,
  } as Profile;
}

// The reported case, replayed: "Test Teacher 12 (@testteacher12)"
// listed as "School admin". The label comes from the membership
// row, not the name — this account's row says school_admin (one
// row per user per school; a re-verify with a different role
// updates it in place, migration 0050), so the label is correct.
{
  const roster: StaffRosterEntry[] = buildStaffRoster(
    [membership("user-tt12", "school_admin")],
    [profile("user-tt12", "testteacher12", "Test Teacher 12")],
  );
  assert.equal(roster.length, 1, "(6) the admin row is in the roster");
  assert.equal(
    roster[0]?.role,
    "school_admin",
    "(6) the entry's role is the membership row's role",
  );
  assert.equal(
    roster[0]?.roleLabel,
    "School admin",
    "(6) Test Teacher 12 with a school_admin row renders 'School admin' — correct, not a bug",
  );
  assert.equal(
    roster[0]?.profile?.username,
    "testteacher12",
    "(6) the entry is the testteacher12 profile",
  );
}
{
  const roster = buildStaffRoster(
    [
      membership("user-t1", "teacher"),
      membership("user-a1", "school_admin"),
      membership("user-s1", "student"),
      membership("user-t2", "teacher", "pending"),
    ],
    [
      profile("user-t1", "testteacher1", "Test Teacher 1"),
      profile("user-a1", "testadmin1", "Test Admin 1"),
      profile("user-s1", "teststudent1", "Test Student 1"),
      profile("user-t2", "testteacher2", "Test Teacher 2"),
    ],
  );
  assert.deepEqual(
    roster.map((e) => [e.profile?.username, e.roleLabel]),
    [
      ["testadmin1", "School admin"],
      ["testteacher1", "Teacher"],
    ],
    "(6) a teacher row labels 'Teacher', an admin row 'School admin'; a student and a pending teacher never appear",
  );
}

console.log("w32-job-f: all assertions passed");
