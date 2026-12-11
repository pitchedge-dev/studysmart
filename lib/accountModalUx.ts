/**
 * Wave 35 Job B — Account modal / teacher-join UX predicates.
 *
 * Pure logic only (unit-tested in lib/w35-job-b.test.ts). The
 * Dec 10–11 re-test findings these encode:
 *
 * (1) The Account modal closed BY ITSELF for fresh accounts.
 *     Root cause: the just-created auto-close rules were
 *     level-triggered — `signedUpUserId` survives until the wizard
 *     resolves (Wave 32 lifecycle), so EVERY modal open while it
 *     was set, including a deliberate manual re-open, satisfied
 *     "close the modal" seconds later. The wizard-mount effect had
 *     the same shape. Fix: track HOW the modal was opened. Only
 *     the sign-in/sign-up flow session may auto-close (once, to
 *     reveal the wizard); a manual Account open never auto-closes.
 *
 * (2) Teacher/Admin closing the modal redirected to /school-admin.
 *     Root cause: the Wave 33 held redirect fired on ANY modal
 *     close (and on later state changes while the modal happened
 *     to be closed), so a teacher who was already on the home page
 *     intentionally, opened Account by hand and closed it, was
 *     navigated away. Fix: a held route remembers the origin of
 *     the modal session that held it, and fires ONLY on the close
 *     transition of that same sign-in-flow session. A manual open
 *     cancels the held route (the user chose to be home).
 *
 * (3) A pending teacher got no waiting message and flipped to the
 *     Teacher version/badge immediately. Root cause: the version
 *     resolvers read the ONBOARDING role (teacher, written by the
 *     wizard before approval) and nothing recorded the pending
 *     membership status on the home page, so pending == approved
 *     for display. Fix: pending status is recorded from detection,
 *     the version is held (loading) until the membership check
 *     lands for school-role accounts, and a pending teacher reads
 *     as the standard version with a waiting message until a
 *     School Admin approves them.
 *
 * (4) The saturated teacher-seat-cap message was not red. Root
 *     cause: the Account modal rendered every role-code message —
 *     success and failure alike — with the neutral class. Fix: one
 *     shared class helper; failures are visibly red.
 *
 * (5) /school-admin "Approve teacher accounts" first painted
 *     "No teacher requests waiting" before the roster loaded.
 *     Root cause: members started as [] with no loaded flag, so
 *     "not loaded yet" and "loaded, none waiting" rendered the
 *     same. Fix: an explicit loaded flag + list-state predicate.
 */

/** How the current Account-modal session was opened. */
export type AuthModalOpenOrigin =
  /** Opened signed-out to sign in / sign up (or by the pre-auth
   *  code verification handing into sign-up). This session is the
   *  initial post-sign-in flow: it may auto-close once for a
   *  just-created account's wizard, and a held admin landing may
   *  fire when it closes. */
  | "sign-in-flow"
  /** Opened by hand while already signed in (header Account
   *  button, nav "You" items). Closing it must never navigate,
   *  and nothing may auto-close it. */
  | "manual-account";

/** Origin for an open triggered from a sign-in/sign-up button:
 *  signed-out opens start the auth flow; the same button tapped
 *  while already signed in is a manual Account open. */
export function authModalOriginForOpen(input: {
  signedIn: boolean;
  viaAccountNav?: boolean;
}): AuthModalOpenOrigin {
  if (input.viaAccountNav) return "manual-account";
  return input.signedIn ? "manual-account" : "sign-in-flow";
}

/**
 * (1) Whether the modal may auto-close itself for a just-created
 * account (to reveal the onboarding wizard). Only the sign-up
 * flow session itself, only once, and only while setup is still
 * genuinely pending: a completed onboarding or an approved
 * membership means the modal is the account view, not a blocker.
 * A manual open NEVER auto-closes, however fresh the account is.
 */
export function shouldAutoCloseFreshAccountModal(input: {
  origin: AuthModalOpenOrigin;
  signedUpUserId: string | null;
  userId: string | null;
  adminRouteTaken: boolean;
  /** True once this rule already fired for this sign-up. */
  alreadyAutoClosed: boolean;
  /** Known onboarding completion; null = not loaded yet (the
   *  early close fires before the profile read lands). */
  onboardingCompleted: boolean | null;
  hasApprovedMembership: boolean;
  onboardingDismissed: boolean;
  forceShowOnboarding: boolean;
  onboardingSkippedLocally: boolean;
}): boolean {
  if (input.origin !== "sign-in-flow") return false;
  if (input.alreadyAutoClosed) return false;
  if (
    input.signedUpUserId === null ||
    input.userId === null ||
    input.signedUpUserId !== input.userId
  ) {
    return false;
  }
  if (input.adminRouteTaken) return false;
  if (input.onboardingCompleted === true) return false;
  if (input.hasApprovedMembership) return false;
  if (input.onboardingDismissed && !input.forceShowOnboarding) return false;
  if (input.onboardingSkippedLocally && !input.forceShowOnboarding) {
    return false;
  }
  return true;
}

/**
 * Whether the onboarding wizard mounting may hide/close the modal.
 * The sign-up flow session yields to the wizard; a modal the user
 * opened by hand stays until they close it (the wizard waits
 * behind it) — mounting setup must never make a manual Account
 * open vanish.
 */
export function wizardMayHideAuthModal(origin: AuthModalOpenOrigin): boolean {
  return origin !== "manual-account";
}

/** Where a decided admin route is being held, and for whom. */
export type HeldAdminRoute = {
  route: "/school-admin" | "/school-admin/executive" | "/school-admin/tech";
  userId: string;
  /** Origin of the modal session that was open when the route was
   *  decided, or "onboarding" when the wizard / just-created guard
   *  (not the modal) held it. Only "sign-in-flow" may ever fire. */
  heldDuring: AuthModalOpenOrigin | "onboarding";
};

/**
 * (2) Whether a HELD admin route may fire at a modal-close
 * transition. Fires only for the initial sign-in flow: the route
 * was held during that flow's modal session and that same session
 * is the one closing. A manual Account open/close never fires it,
 * a route held by the wizard never fires on a later close, and
 * any guard (wizard up, just-created, flag spent, different user)
 * keeps the user where they are.
 */
export function shouldFireHeldRedirect(input: {
  held: HeldAdminRoute | null;
  /** Origin of the modal session that just closed. */
  closingOrigin: AuthModalOpenOrigin;
  wizardOpen: boolean;
  justCreatedAccount: boolean;
  routePending: boolean;
  userId: string | null;
}): boolean {
  if (!input.held) return false;
  if (input.held.heldDuring !== "sign-in-flow") return false;
  if (input.closingOrigin !== "sign-in-flow") return false;
  if (input.wizardOpen) return false;
  if (input.justCreatedAccount) return false;
  if (!input.routePending) return false;
  if (input.userId === null || input.held.userId !== input.userId) {
    return false;
  }
  return true;
}

/**
 * Whether a decided admin route should be dropped (flag consumed,
 * no navigation) instead of held/fired: the user opened Account
 * by hand while already signed in, i.e. they are on the home page
 * intentionally. The portal stays one tap away in the modal.
 */
export function shouldDropAdminRouteForManualModal(input: {
  authModalOpen: boolean;
  origin: AuthModalOpenOrigin;
}): boolean {
  return input.authModalOpen && input.origin === "manual-account";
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
