/**
 * Logic tests for Wave 35 Job B — Account modal + teacher-join UX
 * (lib/accountModalUx.ts), as superseded in part by Wave 36 Job B.
 *
 * Run: npx tsx lib/w35-job-b.test.ts
 * (Plain node:assert, no test runner, no network — same convention
 * as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered, one block per Dec 10–11 re-test finding:
 * (1)+(2) UPDATED by Wave 36 Job B: the Dec 11 re-test failed
 *     Wave 35's scoping a second time — fresh signup78/79 modals
 *     still closed by themselves within seconds of sign-up, and
 *     closing the AUTO-OPENED post-sign-in modal still
 *     redirected A/B to /school-admin (manual open/close did
 *     not). Wave 35 had scoped the auto-close and the held
 *     redirect to the sign-in-flow session, which is exactly the
 *     session that failed. So the predicates those tests pinned
 *     (shouldAutoCloseFreshAccountModal, wizardMayHideAuthModal,
 *     shouldFireHeldRedirect, shouldDropAdminRouteForManualModal,
 *     HeldAdminRoute, modal origin) are REMOVED, not re-scoped:
 *     no session auto-closes, closing never navigates, there is
 *     no held route. The replacement predicates are pinned here
 *     and in lib/w36-job-b.test.ts (which also source-pins
 *     app/page.tsx: the only setAuthOpen(false) is onClose, and
 *     onClose contains no navigation).
 * (3) Pending teacher: pending status (not the onboarding role)
 *     decides; the version is held until the membership check
 *     lands, then reads standard — never Teacher — with waiting
 *     copy that names the school when known. (Preserved.)
 * (4) Saturated-cap message not red: the shared join-message
 *     class is visibly rose/red on failure, green on success,
 *     never neutral. (Preserved.)
 * (5) Approve-teachers false empty: not-loaded reads "loading",
 *     only a loaded roster with zero pending reads "empty".
 *     (Preserved.)
 */

import assert from "node:assert";
import {
  isPendingTeacherMembership,
  joinMessageClassName,
  pendingTeacherDisplayVersion,
  pendingTeacherWaitingMessage,
  shouldHoldVersionForMembershipCheck,
  shouldMarkAdminRoutePending,
  shouldMountOnboardingWizard,
  teacherRequestsListState,
} from "./accountModalUx";

// ---------------------------------------------------------------------------
// (1)+(2) Wave 36: no auto-close, closing never navigates
// ---------------------------------------------------------------------------

// A fresh sign-up: the wizard gate is open, but while the Account
// modal is open the wizard must NOT mount over/instead of it —
// the modal stays until the user closes it, then the wizard
// appears. (signup78/79 self-closed under the old rule.)
assert.equal(
  shouldMountOnboardingWizard({ wizardGateOpen: true, authModalOpen: true }),
  false,
  "fresh sign-up: wizard waits behind the open Account modal",
);
assert.equal(
  shouldMountOnboardingWizard({ wizardGateOpen: true, authModalOpen: false }),
  true,
  "after the user closes the modal, the wizard mounts (flow preserved)",
);
assert.equal(
  shouldMountOnboardingWizard({ wizardGateOpen: false, authModalOpen: false }),
  false,
  "no setup owed, no wizard",
);

// A sign-in completed through the open modal never arms the
// once-per-sign-in landing, so neither detection finishing nor
// closing the auto-opened modal can navigate (A/B re-test). The
// landing is armed only when sign-in completes with no modal
// open, where it fires immediately.
assert.equal(
  shouldMarkAdminRoutePending({ genuineSignIn: true, authModalOpen: true }),
  false,
  "sign-in through the open modal: landing never armed, close never navigates",
);
assert.equal(
  shouldMarkAdminRoutePending({ genuineSignIn: true, authModalOpen: false }),
  true,
  "sign-in with no modal open: immediate landing may be armed",
);
assert.equal(
  shouldMarkAdminRoutePending({ genuineSignIn: false, authModalOpen: false }),
  false,
  "session recovery echo never arms the landing",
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
