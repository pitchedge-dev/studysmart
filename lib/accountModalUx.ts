/**
 * Account modal / teacher-join UX predicates.
 *
 * Pure logic only (unit-tested in lib/w35-job-b.test.ts and
 * lib/w36-job-b.test.ts).
 *
 * Wave 36 Job B — the Dec 11 re-test failed the Wave 35 fix a
 * second time: fresh signup78/79 Account/onboarding modals closed
 * by themselves within seconds of sign-up with no interaction
 * (signup77 stayed open — flaky), and closing the AUTO-OPENED
 * post-sign-in modal for A/B still redirected to /school-admin
 * (a manual open/close did not). Wave 35 had scoped the
 * auto-close and the held redirect to the sign-in-flow session —
 * but that session is exactly the one the re-test exercised, so
 * scoping was not enough. The required behaviour now, no
 * exceptions:
 *
 * (1) A modal that is open after sign-up/sign-in stays open
 *     until the USER closes it. No timer, no level-triggered
 *     auto-close, no closing when detection / version resolution
 *     completes, and the onboarding wizard mounting never hides
 *     it — the wizard (and the Free welcome popup) wait behind
 *     the modal and appear only after the user closes it
 *     (shouldMountOnboardingWizard below; the page gates the
 *     welcome popup the same way). The ONLY setAuthOpen(false)
 *     left in app/page.tsx is the modal's own onClose handler
 *     (X / backdrop / sign-out inside the modal).
 *
 * (2) Closing any modal NEVER navigates. The held-redirect-on-
 *     close mechanism is removed entirely: there is no held
 *     route, no close-transition effect, and the onClose handler
 *     only closes. An approved teacher/admin landing is kept
 *     only where it can happen immediately with no modal open:
 *     a genuine sign-in that completes while the Account modal
 *     is open does not even arm the once-per-sign-in flag
 *     (shouldMarkAdminRoutePending below), so no later detection
 *     result can navigate after the user closes the modal; and a
 *     route decided while any modal / the wizard is up is
 *     DROPPED (flag consumed), never held
 *     (shouldFireAdminRedirect in lib/onboarding.ts gates the
 *     immediate landing, the page consumes the flag either way).
 *     From inside the modal, the portal is reached only by
 *     clicking its portal link.
 *
 * (3) A pending teacher got no waiting message and flipped to the
 *     Teacher version/badge immediately (Wave 35, preserved).
 *     Root cause: the version resolvers read the ONBOARDING role
 *     (teacher, written by the wizard before approval) and
 *     nothing recorded the pending membership status on the home
 *     page, so pending == approved for display. Fix: pending
 *     status is recorded from detection, the version is held
 *     (loading) until the membership check lands for school-role
 *     accounts, and a pending teacher reads as the standard
 *     version with a waiting message until a School Admin
 *     approves them.
 *
 * (4) The saturated teacher-seat-cap message was not red
 *     (Wave 35, preserved). Root cause: the Account modal
 *     rendered every role-code message — success and failure
 *     alike — with the neutral class. Fix: one shared class
 *     helper; failures are visibly red.
 *
 * (5) /school-admin "Approve teacher accounts" first painted
 *     "No teacher requests waiting" before the roster loaded
 *     (Wave 35, preserved). Root cause: members started as []
 *     with no loaded flag, so "not loaded yet" and "loaded, none
 *     waiting" rendered the same. Fix: an explicit loaded flag +
 *     list-state predicate.
 */

/**
 * (2) Whether a genuine sign-in may arm the once-per-sign-in
 * admin-landing flag. Only when NO Account modal is open at the
 * moment sign-in completes: that is the one case where the
 * landing can fire immediately, before any modal opens. A
 * sign-in completed through the open modal (the normal
 * sign-in/sign-up form, and the auto-opened post-sign-in account
 * view) never arms it — so detection finishing seconds later,
 * or the user closing the modal, can never navigate. The portal
 * stays one explicit click away inside the modal.
 */
export function shouldMarkAdminRoutePending(input: {
  genuineSignIn: boolean;
  authModalOpen: boolean;
}): boolean {
  return input.genuineSignIn && !input.authModalOpen;
}

/**
 * (1) Whether the onboarding wizard may MOUNT. The wizard gate
 * (setup still owed) is necessary but not sufficient: while the
 * Account modal is open the wizard waits, however the modal was
 * opened and however fresh the account is. Mounting setup must
 * never hide or replace a modal the user has not closed; the
 * wizard appears as soon as they close it, so the fresh-sign-up
 * flow is preserved, just sequenced after the user's close.
 */
export function shouldMountOnboardingWizard(input: {
  wizardGateOpen: boolean;
  authModalOpen: boolean;
}): boolean {
  return input.wizardGateOpen && !input.authModalOpen;
}

// ---------------------------------------------------------------------------
// (3) Pending teacher
// ---------------------------------------------------------------------------

/** True only for a membership that is actually waiting on a
 *  School Admin: role teacher, status pending. An onboarding role
 *  of "teacher" alone proves nothing — that column is written
 *  before approval. */
export function isPendingTeacherMembership(input: {
  membershipRole: string | null | undefined;
  membershipStatus: string | null | undefined;
}): boolean {
  return (
    input.membershipRole === "teacher" && input.membershipStatus === "pending"
  );
}

/**
 * Whether the displayed site version must stay "loading" until the
 * membership check lands: a school-role onboarding account
 * (teacher / administration / tech) reads as the Teacher version
 * from the onboarding column alone, but a pending teacher must
 * not — and pending vs approved is only known once detection has
 * determined the membership. An already-known approved membership
 * role settles it immediately. Students and individual learners
 * never wait on this.
 */
export function shouldHoldVersionForMembershipCheck(input: {
  onboardingRole: string | null | undefined;
  approvedMembershipRole: string | null | undefined;
  membershipDetermined: boolean;
}): boolean {
  if (input.membershipDetermined) return false;
  if (input.approvedMembershipRole) return false;
  return (
    input.onboardingRole === "teacher" ||
    input.onboardingRole === "administration" ||
    input.onboardingRole === "tech_department" ||
    input.onboardingRole === "admin" ||
    input.onboardingRole === "tech" ||
    input.onboardingRole === "school_admin"
  );
}

/**
 * The version a pending teacher may be shown: the standard
 * (student) version, never Teacher, until approval lands. Returns
 * null when the account is not a pending teacher and the normal
 * resolvers decide.
 */
export function pendingTeacherDisplayVersion(input: {
  membershipRole: string | null | undefined;
  membershipStatus: string | null | undefined;
}): "student" | null {
  return isPendingTeacherMembership(input) ? "student" : null;
}

/** The waiting-for-approval copy shown wherever a teacher join
 *  lands pending (wizard success, Account modal, welcome popup,
 *  home/modal banner). Names the school only when it is known. */
export function pendingTeacherWaitingMessage(
  schoolName: string | null | undefined,
): string {
  const at = schoolName ? ` at ${schoolName}` : "";
  return (
    `Your teacher request${at} is waiting for a School Admin to ` +
    `approve it. Until then you're on the standard version — the ` +
    `Teacher Portal opens once you're approved.`
  );
}

// ---------------------------------------------------------------------------
// (4) Join message styling
// ---------------------------------------------------------------------------

/**
 * Class for a school-code join result message. Failures — the
 * saturated teacher-seat cap above all — are visibly red (rose
 * background, ring and text, bold), never the neutral grey/blue
 * note. Successes are green. One helper so the wizard, the
 * Account modal and the welcome popup cannot drift apart again.
 */
export function joinMessageClassName(ok: boolean): string {
  return ok
    ? "feedback-correct mt-2 font-semibold"
    : "feedback-wrong mt-2 bg-rose-100 font-bold text-rose-700 ring-rose-400 dark:bg-rose-950 dark:text-rose-200 dark:ring-rose-500";
}

// ---------------------------------------------------------------------------
// (5) Approve-teachers list state
// ---------------------------------------------------------------------------

export type TeacherRequestsListState = "loading" | "empty" | "list";

/** "Not loaded yet" is not "none waiting": the approve list shows
 *  a loading line until the roster read lands, the empty line
 *  only once a loaded roster really has no pending teachers. */
export function teacherRequestsListState(input: {
  membersLoaded: boolean;
  pendingCount: number;
}): TeacherRequestsListState {
  if (!input.membersLoaded) return "loading";
  return input.pendingCount === 0 ? "empty" : "list";
}
