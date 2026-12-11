/**
 * Logic tests for Wave 35 Job B — Account modal + teacher-join UX
 * (lib/accountModalUx.ts).
 *
 * Run: npx tsx lib/w35-job-b.test.ts
 * (Plain node:assert, no test runner, no network — same convention
 * as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered, one block per Dec 10–11 re-test finding:
 * (1) Fresh-account modal self-close: only the sign-up flow
 *     session auto-closes, once, while setup is pending; a manual
 *     Account open never auto-closes, and the wizard mounting
 *     never hides a manual open.
 * (2) Modal close redirecting to /school-admin: a held route
 *     fires only on the close of the sign-in-flow session that
 *     held it; manual opens drop it and manual closes never fire.
 * (3) Pending teacher: pending status (not the onboarding role)
 *     decides; the version is held until the membership check
 *     lands, then reads standard — never Teacher — with waiting
 *     copy that names the school when known.
 * (4) Saturated-cap message not red: the shared join-message
 *     class is visibly rose/red on failure, green on success,
 *     never neutral.
 * (5) Approve-teachers false empty: not-loaded reads "loading",
 *     only a loaded roster with zero pending reads "empty".
 */

import assert from "node:assert";
import {
  authModalOriginForOpen,
  isPendingTeacherMembership,
  joinMessageClassName,
  pendingTeacherDisplayVersion,
  pendingTeacherWaitingMessage,
  shouldAutoCloseFreshAccountModal,
  shouldDropAdminRouteForManualModal,
  shouldFireHeldRedirect,
  shouldHoldVersionForMembershipCheck,
  teacherRequestsListState,
  wizardMayHideAuthModal,
  type HeldAdminRoute,
} from "./accountModalUx";

// ---------------------------------------------------------------------------
// (1) Modal origin + fresh-account auto-close
// ---------------------------------------------------------------------------

assert.equal(
  authModalOriginForOpen({ signedIn: false }),
  "sign-in-flow",
  "signed-out Sign in / Make an account starts the auth flow",
);
assert.equal(
  authModalOriginForOpen({ signedIn: true }),
  "manual-account",
  "the same button while signed in is a manual Account open",
);
assert.equal(
  authModalOriginForOpen({ signedIn: true, viaAccountNav: true }),
  "manual-account",
  "nav You items are manual opens",
);
assert.equal(
  authModalOriginForOpen({ signedIn: false, viaAccountNav: true }),
  "manual-account",
  "account-nav opens are manual regardless",
);

const freshBase = {
  signedUpUserId: "user-73",
  userId: "user-73",
  adminRouteTaken: false,
  alreadyAutoClosed: false,
  onboardingCompleted: null,
  hasApprovedMembership: false,
  onboardingDismissed: false,
  forceShowOnboarding: false,
  onboardingSkippedLocally: false,
} as const;

assert.equal(
  shouldAutoCloseFreshAccountModal({ ...freshBase, origin: "sign-in-flow" }),
  true,
  "the sign-up session itself closes once to reveal the wizard",
);
assert.equal(
  shouldAutoCloseFreshAccountModal({ ...freshBase, origin: "manual-account" }),
  false,
  "a fresh account's manual re-open NEVER auto-closes (signup73/74/76)",
);
assert.equal(
  shouldAutoCloseFreshAccountModal({
    ...freshBase,
    origin: "sign-in-flow",
    alreadyAutoClosed: true,
  }),
  false,
  "one-shot: the close never re-fires while signedUpUserId survives",
);
assert.equal(
  shouldAutoCloseFreshAccountModal({
    ...freshBase,
    origin: "sign-in-flow",
    onboardingCompleted: true,
  }),
  false,
  "setup known-complete: the modal is the account view, it stays",
);
assert.equal(
  shouldAutoCloseFreshAccountModal({
    ...freshBase,
    origin: "sign-in-flow",
    hasApprovedMembership: true,
  }),
  false,
  "an approved member's modal never auto-closes",
);
assert.equal(
  shouldAutoCloseFreshAccountModal({
    ...freshBase,
    origin: "sign-in-flow",
    signedUpUserId: null,
  }),
  false,
  "a returning user (no sign-up this tab) is untouched",
);
assert.equal(
  shouldAutoCloseFreshAccountModal({
    ...freshBase,
    origin: "sign-in-flow",
    userId: "someone-else",
  }),
  false,
  "a different signed-in account is untouched",
);
assert.equal(
  shouldAutoCloseFreshAccountModal({
    ...freshBase,
    origin: "sign-in-flow",
    onboardingSkippedLocally: true,
  }),
  false,
  "a skipped setup never auto-closes the modal",
);
assert.equal(
  shouldAutoCloseFreshAccountModal({
    ...freshBase,
    origin: "sign-in-flow",
    onboardingSkippedLocally: true,
    forceShowOnboarding: true,
  }),
  true,
  "the Finish-setup re-open still yields to the wizard",
);

assert.equal(
  wizardMayHideAuthModal("sign-in-flow"),
  true,
  "the wizard may hide the sign-up flow session",
);
assert.equal(
  wizardMayHideAuthModal("manual-account"),
  false,
  "the wizard mounting never hides a manual Account open",
);

// ---------------------------------------------------------------------------
// (2) Held redirect fires only for the initial sign-in flow
// ---------------------------------------------------------------------------

const heldSignIn: HeldAdminRoute = {
  route: "/school-admin",
  userId: "teacher-1",
  heldDuring: "sign-in-flow",
};
const heldBase = {
  wizardOpen: false,
  justCreatedAccount: false,
  routePending: true,
  userId: "teacher-1",
} as const;

assert.equal(
  shouldFireHeldRedirect({
    ...heldBase,
    held: heldSignIn,
    closingOrigin: "sign-in-flow",
  }),
  true,
  "approved teacher signs in through the modal, closes it, lands in the portal (preserved)",
);
assert.equal(
  shouldFireHeldRedirect({
    ...heldBase,
    held: heldSignIn,
    closingOrigin: "manual-account",
  }),
  false,
  "closing a manual Account modal NEVER navigates",
);
assert.equal(
  shouldFireHeldRedirect({
    ...heldBase,
    held: { ...heldSignIn, heldDuring: "manual-account" },
    closingOrigin: "sign-in-flow",
  }),
  false,
  "a route decided while a manual modal was open never fires",
);
assert.equal(
  shouldFireHeldRedirect({
    ...heldBase,
    held: { ...heldSignIn, heldDuring: "onboarding" },
    closingOrigin: "sign-in-flow",
  }),
  false,
  "a route held by the wizard never fires on a later modal close",
);
assert.equal(
  shouldFireHeldRedirect({
    ...heldBase,
    held: heldSignIn,
    closingOrigin: "sign-in-flow",
    wizardOpen: true,
  }),
  false,
  "never navigate away underneath the wizard",
);
assert.equal(
  shouldFireHeldRedirect({
    ...heldBase,
    held: heldSignIn,
    closingOrigin: "sign-in-flow",
    justCreatedAccount: true,
  }),
  false,
  "a just-created account's next step is the wizard, not the portal",
);
assert.equal(
  shouldFireHeldRedirect({
    ...heldBase,
    held: heldSignIn,
    closingOrigin: "sign-in-flow",
    routePending: false,
  }),
  false,
  "a spent once-per-sign-in flag never fires again",
);
assert.equal(
  shouldFireHeldRedirect({
    ...heldBase,
    held: heldSignIn,
    closingOrigin: "sign-in-flow",
    userId: "teacher-2",
  }),
  false,
  "another account never inherits the held route",
);
assert.equal(
  shouldFireHeldRedirect({ ...heldBase, held: null, closingOrigin: "sign-in-flow" }),
  false,
  "nothing held, nothing fires",
);

assert.equal(
  shouldDropAdminRouteForManualModal({
    authModalOpen: true,
    origin: "manual-account",
  }),
  true,
  "detection deciding while a manual modal is open drops the landing (user is home on purpose)",
);
assert.equal(
  shouldDropAdminRouteForManualModal({
    authModalOpen: true,
    origin: "sign-in-flow",
  }),
  false,
  "the sign-in flow session holds the landing instead",
);
assert.equal(
  shouldDropAdminRouteForManualModal({
    authModalOpen: false,
    origin: "manual-account",
  }),
  false,
  "no modal open: the normal immediate landing decides",
);

// ---------------------------------------------------------------------------
// (3) Pending teacher: waiting state, never the Teacher version
// ---------------------------------------------------------------------------

assert.equal(
  isPendingTeacherMembership({
    membershipRole: "teacher",
    membershipStatus: "pending",
  }),
  true,
);
assert.equal(
  isPendingTeacherMembership({
    membershipRole: "teacher",
    membershipStatus: "approved",
  }),
  false,
  "approved is not pending",
);
assert.equal(
  isPendingTeacherMembership({
    membershipRole: "student",
    membershipStatus: "pending",
  }),
  false,
);
assert.equal(
  isPendingTeacherMembership({ membershipRole: null, membershipStatus: null }),
  false,
  "an onboarding role alone never proves pending",
);

assert.equal(
  pendingTeacherDisplayVersion({
    membershipRole: "teacher",
    membershipStatus: "pending",
  }),
  "student",
  "pending teacher displays the standard version, never Teacher",
);
assert.equal(
  pendingTeacherDisplayVersion({
    membershipRole: "teacher",
    membershipStatus: "approved",
  }),
  null,
  "approved teacher: the normal resolvers decide (Teacher)",
);

assert.equal(
  shouldHoldVersionForMembershipCheck({
    onboardingRole: "teacher",
    approvedMembershipRole: null,
    membershipDetermined: false,
  }),
  true,
  "teacher onboarding role + membership unknown: version stays loading, no Teacher flash",
);
assert.equal(
  shouldHoldVersionForMembershipCheck({
    onboardingRole: "teacher",
    approvedMembershipRole: null,
    membershipDetermined: true,
  }),
  false,
  "once determined (pending recorded / no membership), the version settles",
);
assert.equal(
  shouldHoldVersionForMembershipCheck({
    onboardingRole: "teacher",
    approvedMembershipRole: "teacher",
    membershipDetermined: false,
  }),
  false,
  "a known approved membership settles the version at once",
);
assert.equal(
  shouldHoldVersionForMembershipCheck({
    onboardingRole: "student",
    approvedMembershipRole: null,
    membershipDetermined: false,
  }),
  false,
  "students never wait on the membership check",
);
assert.equal(
  shouldHoldVersionForMembershipCheck({
    onboardingRole: null,
    approvedMembershipRole: null,
    membershipDetermined: false,
  }),
  false,
  "individual learners never wait on the membership check",
);
assert.equal(
  shouldHoldVersionForMembershipCheck({
    onboardingRole: "administration",
    approvedMembershipRole: null,
    membershipDetermined: false,
  }),
  true,
  "administration onboarding role also waits for the membership truth",
);

const waiting = pendingTeacherWaitingMessage("Test School");
assert.ok(waiting.includes("waiting for a School Admin to approve"), waiting);
assert.ok(waiting.includes("at Test School"), waiting);
assert.ok(waiting.includes("standard version"), waiting);
const waitingNoSchool = pendingTeacherWaitingMessage(null);
assert.ok(
  waitingNoSchool.includes("waiting for a School Admin to approve"),
  waitingNoSchool,
);
assert.ok(!waitingNoSchool.includes("at null"), waitingNoSchool);

// ---------------------------------------------------------------------------
// (4) Cap / join failure message is visibly red
// ---------------------------------------------------------------------------

const failureClass = joinMessageClassName(false);
assert.ok(failureClass.includes("feedback-wrong"), failureClass);
assert.ok(failureClass.includes("text-rose-700"), failureClass);
assert.ok(failureClass.includes("bg-rose-100"), failureClass);
assert.ok(failureClass.includes("ring-rose-400"), failureClass);
assert.ok(failureClass.includes("font-bold"), failureClass);
assert.ok(
  !failureClass.includes("feedback-neutral"),
  "a failure (the saturated cap) is never the neutral grey/blue note",
);
const successClass = joinMessageClassName(true);
assert.ok(successClass.includes("feedback-correct"), successClass);
assert.ok(!successClass.includes("rose"), successClass);

// ---------------------------------------------------------------------------
// (5) Approve-teachers list: loading vs empty vs list
// ---------------------------------------------------------------------------

assert.equal(
  teacherRequestsListState({ membersLoaded: false, pendingCount: 0 }),
  "loading",
  "first paint before the roster lands is Loading, not 'No teacher requests waiting'",
);
assert.equal(
  teacherRequestsListState({ membersLoaded: false, pendingCount: 3 }),
  "loading",
  "not-loaded wins whatever the stale count says",
);
assert.equal(
  teacherRequestsListState({ membersLoaded: true, pendingCount: 0 }),
  "empty",
  "a loaded roster with none pending is the honest empty state",
);
assert.equal(
  teacherRequestsListState({ membersLoaded: true, pendingCount: 2 }),
  "list",
);

console.log("w35-job-b: all assertions passed");
