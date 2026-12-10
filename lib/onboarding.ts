/**
 * Onboarding helpers (Wave 8, Dec 6 2026) — pure and testable.
 *
 * The wizard itself lives in components/OnboardingWizard.tsx; the
 * server side lives in app/api/onboarding/*. The profile columns
 * onboarding_completed / onboarding_school_id /
 * onboarding_school_role come from migration 0037 (Worker A) — new
 * profiles default onboarding_completed=false, so a fresh account
 * lands on the wizard the first time it signs in.
 *
 * Wave 11 (Dec 6 2026): the school-detection decision lives here
 * too, as the pure resolveSchoolDetectionSource — the home page
 * feeds it the stored onboarding choice and the user's email, and
 * the answer decides whether detection domain-matches at all. A
 * completed individual choice must win over any domain match (the
 * Dec 6 bug: @mailinator.com auto-joined every fresh individual
 * learner to Test School). The save + repair helpers below are the
 * other half: the wizard never traps a user when the server cannot
 * save, and /complete repairs a missing profile instead of failing.
 *
 * Wave 12 (Dec 7 2026): the domain fall-through is gone — an
 * incomplete choice now resolves to "waiting-for-choice" (the
 * effect checks read-only for an existing membership and otherwise
 * waits for the wizard), and the wizard's school path creates the
 * membership explicitly after code verification (see
 * schoolJoinForVerifiedRole). Domain detection never creates a
 * membership row.
 */

import {
  isOnboardingRole,
  onboardingRoleToMembershipRole,
  roleRoute,
  type OnboardingRole,
} from "./roleCodes";
import type { SchoolRole } from "./school";
import { deriveProfileIdentity, usernameCandidates } from "./profileRepair";

export type { OnboardingRole } from "./roleCodes";

/**
 * True when the wizard should be shown for this profile: the
 * profile exists and onboarding is not yet completed. False when
 * there is no profile (the wizard needs a signed-in account — a
 * signed-out visitor never sees it) or when onboarding is already
 * done. A profile that lacks the column entirely (migration 0037
 * not applied yet) reads as not completed, so the wizard still
 * shows rather than silently skipping onboarding.
 *
 * Wave 12 Fix 7: `opts.hasSchoolMembership` — an account with an
 * approved school membership is already set up, even when the
 * onboarding_completed column was never written (legacy and
 * pre-wizard accounts, e.g. the test accounts). Such an account
 * must not be nagged with "Finish setting up your account" on
 * every home visit. The home page passes matchedSchool !== null
 * (a matched school implies an approved membership — see
 * shouldShowTasksForUser) plus the approved-membership flag the
 * detection effect reads from the /school-admin route. This only
 * suppresses the prompt: it never writes onboarding_completed and
 * never creates a membership.
 */
export function shouldShowOnboarding(
  profile: { onboarding_completed?: boolean | null } | null | undefined,
  opts?: { hasSchoolMembership?: boolean },
): boolean {
  if (!profile) return false;
  if (opts?.hasSchoolMembership === true) return false;
  return profile.onboarding_completed !== true;
}

/**
 * Wave 33 Job F — whether a membership status counts as APPROVED
 * for the home page's hasApprovedMembership flag (the input to
 * shouldShowOnboarding, the "setup isn't finished" banner, the
 * unregistered-school banner, and onboardingSetupOpen). Approved
 * only: a pending or rejected membership grants no school access
 * yet, and an unknown status (null / undefined — no row read, or
 * the detect fetch never ran) fails closed. The flag must be
 * recorded the moment ANY detection path learns of an approved
 * membership, for EVERY role — the Dec 10 re-test's approved
 * student (signup68) kept seeing the setup banner because the flag
 * was only ever set in the /school-admin route branch, which a
 * student never takes, so the banner's only suppression for
 * students was matchedSchool — null whenever detection settled
 * without loading the school.
 */
export function isApprovedMembershipStatus(
  status: string | null | undefined,
): boolean {
  return status === "approved";
}

/**
 * Wave 29 Job A — the one-shot early close of the Account modal
 * for a JUST-CREATED account whose onboarding wizard is pending.
 *
 * ROOT CAUSE it fixes (Dec 9 re-test: signup48 teacher and
 * signup50 individual had the modal on top of the wizard;
 * signup49 student did not): the Wave 27 `wizardPending` effect
 * gates the close on the admin-route flag
 * (`!peekAdminRoutePending`), but that flag is set at EVERY
 * genuine sign-in and is consumed only by the school-detection
 * round trip — after the /api/school/detect fetch resolves. On
 * the normal success path the consume and the settle land in the
 * same React batch, so `wizardPending` becomes true in the exact
 * same render as `showOnboardingWizard`: the Wave 27 effect never
 * fires earlier than the Wave 26 effect, and the modal stays open
 * for the whole detection round trip (seconds warm, up to ~60s on
 * a cold preview deployment). The student run happened to have a
 * fast detection (or a fetch-failure fallback, whose awaits DO let
 * a render through between consume and settle); the teacher and
 * individual runs did not, so the tester closed the modal by hand.
 *
 * This helper deliberately does NOT wait for detection at all:
 * it closes the modal as soon as the account is known to need the
 * wizard (profile + onboarding loaded, setup incomplete, not
 * skipped/dismissed, no admin redirect taken). It is scoped to an
 * account THIS modal session just created (`signedUpUserId`, set
 * only by AuthModal's onSignUpSuccess callback) — that scope is
 * what keeps it from breaking the Wave 19 behaviour: a RETURNING
 * user who signs in to look at their account never sets
 * `signedUpUserId`, so their modal is untouched by this rule and
 * stays open until they close it (the detection-gated Wave 26/27
 * effects still cover the wizard-mount moment for them). The
 * caller clears `signedUpUserId` when this fires, so the rule is
 * one-shot: a modal the user deliberately re-opens later is never
 * auto-closed by it. An admin pending redirect is harmless here
 * either way — the redirect navigates away and unmounts the page
 * — but the `adminRouteTaken` guard keeps the rule conservative.
 */
export type NewAccountModalCloseInput = {
  /** The user id the modal just created, or null when this tab did not just sign up. */
  signedUpUserId: string | null;
  /** The currently signed-in user id, or null when signed out. */
  userId: string | null;
  /** Whether this user's profile row has loaded. */
  profileLoaded: boolean;
  /** onboarding_completed for this user (null = no data / not completed). */
  onboardingCompleted: boolean | null;
  /** Whether an approved school membership is already known. */
  hasSchoolMembership: boolean;
  /** Whether the admin redirect has fired for this sign-in. */
  adminRouteTaken: boolean;
  /** Session dismissal (wizard Skip / Done). */
  onboardingDismissed: boolean;
  /** The "Finish setup" nudge re-open (overrides dismissal / skip). */
  forceShowOnboarding: boolean;
  /** Per-account persisted "Skip for now". */
  onboardingSkippedLocally: boolean;
};

export function shouldCloseAuthModalForNewAccount(
  input: NewAccountModalCloseInput,
): boolean {
  if (input.signedUpUserId === null) return false;
  if (input.userId === null || input.userId !== input.signedUpUserId)
    return false;
  if (!input.profileLoaded) return false;
  if (
    !shouldShowOnboarding(
      { onboarding_completed: input.onboardingCompleted },
      { hasSchoolMembership: input.hasSchoolMembership },
    )
  )
    return false;
  if (input.adminRouteTaken) return false;
  // The wizard gate's own dismissal / skip checks, verbatim: a
  // dismissed or skipped setup never auto-closes the modal, unless
  // the "Finish setup" nudge is re-opening it.
  if (input.onboardingDismissed && !input.forceShowOnboarding)
    return false;
  if (input.onboardingSkippedLocally && !input.forceShowOnboarding)
    return false;
  return true;
}

/**
 * Wave 31 Job F — the EARLIER close for a JUST-CREATED account:
 * close the modal the moment the session user is known to be the
 * account this modal session just created, WITHOUT waiting for the
 * profile / onboarding reads.
 *
 * ROOT CAUSE it fixes (Dec 10 combined re-test, deployment
 * 935c6a0: signup52's wizard appeared at once, signup53/54/57
 * needed a reload): shouldCloseAuthModalForNewAccount above waits
 * for `profileLoaded` and the onboarding read, and both land only
 * at the END of a refreshAuth call — while refreshAuth itself runs
 * two or three times per sign-up (the SIGNED_IN echo plus
 * AuthModal's onAuthChanged), each run re-clearing profile +
 * onboardingState (undefined) until its own reads land, and each
 * fresh onboardingState object restarting the school-detection
 * effect. On a cold preview deployment those reads + restarts
 * stretch for a minute, and the modal sits on top of the page the
 * whole time — the tester reloads before the close ever fires.
 * The profile/onboarding wait buys nothing for a JUST-CREATED
 * account: a new profile defaults onboarding_completed=false
 * (migration 0037), no membership row and no per-account "Skip for
 * now" key can exist yet for a brand-new user id, so the wizard is
 * pending for this account BY CONSTRUCTION the moment the session
 * user matches the id onSignUpSuccess reported. The session user
 * lands in refreshAuth BEFORE any profile/onboarding await, so
 * this fires on the first render after sign-up, on every role
 * path. The scope is the same one-shot id as the Wave 29 rule —
 * a returning user never sets signedUpUserId, so Wave 19 behaviour
 * is untouched for them — and the caller still clears the id when
 * it fires. An admin redirect taken already is the only guard:
 * the page is navigating away anyway, and the modal unmounts.
 */
/**
 * Wave 32 Job F — the one-shot just-created scope, shared by the
 * modal close (below) and the wizard gate (app/page.tsx): true
 * only when this tab's modal session just created the account
 * that is currently signed in. A returning user never sets
 * signedUpUserId, so every rule scoped on this is inert for them.
 */
export function isJustCreatedAccount(
  signedUpUserId: string | null,
  userId: string | null,
): boolean {
  return signedUpUserId !== null && userId !== null && signedUpUserId === userId;
}

export function shouldCloseAuthModalForJustCreatedAccount(input: {
  /** The user id the modal just created, or null when this tab did not just sign up. */
  signedUpUserId: string | null;
  /** The currently signed-in user id, or null when signed out. */
  userId: string | null;
  /** Whether the admin redirect has fired for this sign-in. */
  adminRouteTaken: boolean;
}): boolean {
  if (!isJustCreatedAccount(input.signedUpUserId, input.userId)) return false;
  if (input.adminRouteTaken) return false;
  return true;
}

/**
 * Wave 33 Job D — how long a profile counts as "just created"
 * for the wizard gate's bypass (below): long enough to cover a
 * slow email-confirmation click (the confirmation link can take
 * minutes to arrive and be clicked), short enough that no
 * returning account ever matches (test accounts are days old).
 * Pure and unit-tested (lib/w33-job-d.test.ts).
 */
export const JUST_CREATED_PROFILE_WINDOW_MS = 15 * 60 * 1000;

/**
 * Wave 33 Job D — whether this profile row was created recently
 * enough to count as a just-created account, WITHOUT the
 * in-memory signedUpUserId.
 *
 * ROOT CAUSE it fixes (Dec 10 re-test, deployment 6e27faf:
 * signup69 ~40s, signup71 ~10s+, signup72 ~2min for the wizard,
 * while signup68/70 were immediate): the Wave 32 Job F bypass
 * keys on `signedUpUserId`, which AuthModal's onSignUpSuccess
 * sets ONLY for a sign-up that returns a session right away.
 * When email confirmation is on, sign-up returns no session —
 * onSignUpSuccess never fires — and the account only exists
 * after the user clicks the confirmation link, in a FRESH page
 * load where signedUpUserId is null. The wizard gate then waits
 * for school detection to settle, i.e. the /api/school/detect
 * round trip, which cold-starts for up to ~2min on the preview
 * deployment. The profile row's created_at survives the reload
 * (it is the account's own creation time, read by refreshAuth),
 * so a profile created minutes ago with onboarding still
 * incomplete is a just-created account by construction — no
 * membership row can exist yet for it (memberships are created
 * only by the wizard's own /complete, which completes
 * onboarding), and no admin redirect can fire before the wizard
 * completes (detection has no membership and no onboarding role
 * to route on for a fresh account). An invalid / missing /
 * far-future timestamp reads as not-recently-created, never as
 * a bypass. A date a minute in the future is clock skew, not a
 * different account.
 */
export function isRecentlyCreatedProfile(
  createdAt: string | null | undefined,
  nowMs: number,
  windowMs: number = JUST_CREATED_PROFILE_WINDOW_MS,
): boolean {
  if (!createdAt) return false;
  const createdMs = Date.parse(createdAt);
  if (Number.isNaN(createdMs)) return false;
  const ageMs = nowMs - createdMs;
  return ageMs >= -60 * 1000 && ageMs <= windowMs;
}

/**
 * Wave 33 Job D — whether a decided once-per-sign-in admin
 * route may fire RIGHT NOW, or must be held for a later moment.
 *
 * ROOT CAUSE it fixes (Dec 10 re-test F5/F2, deployment
 * 6e27faf): the admin redirect (router.push to /school-admin)
 * fires the moment school detection decides it — including
 * while the Account modal is still open showing "Loading your
 * version…" for a teacher/admin who just signed in through
 * that modal. The navigation unmounts the home page, so the
 * tester sees the modal close BY ITSELF (F5, 5 times) — or,
 * when the push wins the race before the modal's post-sign-in
 * account view ever paints, no modal at all (F2). The modal
 * never closes itself: the redirect closes it by navigating
 * away. The redirect is therefore HELD while the modal is open
 * (and while the wizard is showing, or the account is
 * just-created — the wizard, not the portal, is that account's
 * next step), and fires when the modal closes. The once-per-
 * sign-in flag is NOT consumed while held, so the decision
 * survives until the modal closes — the redirect is deferred,
 * never dropped. Pure and unit-tested (lib/w33-job-d.test.ts).
 */
export function shouldFireAdminRedirect(input: {
  /** The Account modal is open right now. */
  authModalOpen: boolean;
  /** The onboarding wizard is mounted right now. */
  wizardOpen: boolean;
  /** This tab just created this account (in-memory id, or a
   *  profile created minutes ago — see isRecentlyCreatedProfile). */
  justCreatedAccount: boolean;
  /** The once-per-sign-in admin-route flag is still pending. */
  routePending: boolean;
}): boolean {
  if (!input.routePending) return false;
  if (input.authModalOpen) return false;
  if (input.wizardOpen) return false;
  if (input.justCreatedAccount) return false;
  return true;
}

/**
 * Wave 32 Job F — the school whose panel may load EARLY, without
 * waiting for the /api/school/detect round trip: the school from a
 * COMPLETED school onboarding, when the onboarded role is a
 * student (or absent — a completed school onboarding with no role
 * recorded loads the school-student home, same as
 * routeForOnboardedSchool(null, null)). Returns null for an
 * individual choice (no school), an incomplete onboarding (the
 * wizard has not chosen yet — the panel must wait for the choice,
 * never guess from the email domain), and every non-student role
 * (teachers / admins / tech never get the student panel — the
 * portal route is theirs). The caller still runs detection for
 * routing / flags / tasks; this only moves the panel's school
 * earlier, and it loads the same school the normal path would
 * (loadStudentSchool for an onboarded-school student), so an
 * early load can never show a school the settled path would not.
 * Uses the onboarding columns only — never the membership role
 * state, which the detection effect's own closure may hold stale
 * from a previous account.
 */
export function earlyPanelSchoolId(
  onboardingState:
    | {
        completed: boolean | null;
        schoolId: string | null;
        role: OnboardingRole | null;
      }
    | null
    | undefined,
): string | null {
  if (!onboardingState) return null;
  if (onboardingState.completed !== true) return null;
  if (!onboardingState.schoolId) return null;
  if (
    onboardingState.role !== null &&
    onboardingState.role !== "student"
  ) {
    return null;
  }
  return onboardingState.schoolId;
}

/** Where a role's portal lives — a thin wrapper over roleRoute
 *  (lib/roleCodes.ts). The mapping lives in exactly one place. */
export function onboardingRouteFor(role: OnboardingRole): string {
  return roleRoute(role);
}

// ---------------------------------------------------------------------------
// School-detection source (Wave 11) — the Dec 6 fix.
// ---------------------------------------------------------------------------

/** Everything school detection needs to decide where a user lands.
 *  `onboardingState` is the tri-state the home page holds:
 *  undefined = not loaded yet (refreshAuth has not returned),
 *  null = loaded but no onboarding data (a legacy account, or the
 *  columns missing), object = the stored choice. */
export type SchoolDetectionInput = {
  onboardingState:
    | {
        completed: boolean | null;
        schoolId: string | null;
        role: OnboardingRole | null;
      }
    | null
    | undefined;
  userEmail: string | null;
};

export type SchoolDetectionSource =
  /** Not loaded yet — detection must wait, and must NOT settle. */
  | { kind: "not-loaded" }
  /** Completed onboarding with no school: the individual home.
   *  Never domain-match, never auto-join, never load a school. */
  | { kind: "individual" }
  /** Completed onboarding with a school: load THAT school, not
   *  the domain match (also fixes users whose email domain does
   *  not match their school's domain). */
  | {
      kind: "onboarded-school";
      schoolId: string;
      role: OnboardingRole | null;
    }
  /** Not completed (legacy accounts, users who skipped) or no
   *  data at all: Wave 12 — detection WAITS for the wizard
   *  choice. The home page must not domain-match, auto-join or
   *  load a school for these users; it checks read-only whether
   *  they already hold an approved membership (legacy A/B/C keep
   *  working) and otherwise waits — the wizard is shown next, and
   *  the choice comes from the user, never from their email
   *  domain. The old "domain" outcome is gone: domain matching
   *  is a read-only lookup now, never a join. */
  | { kind: "waiting-for-choice" };

/** Pure decision: which source does school detection use for this
 *  user? A completed individual choice beats any domain match;
 *  a completed school choice beats the domain match too; anything
 *  else waits for the wizard choice — a membership is created
 *  only by the verified-code school path (see
 *  schoolJoinForVerifiedRole below) or an explicit join, never by
 *  domain detection at sign-up. */
export function resolveSchoolDetectionSource(
  input: SchoolDetectionInput
): SchoolDetectionSource {
  const state = input.onboardingState;
  if (state === undefined) return { kind: "not-loaded" };
  if (state !== null && state.completed === true && !state.schoolId) {
    return { kind: "individual" };
  }
  if (state !== null && state.completed === true && state.schoolId) {
    return {
      kind: "onboarded-school",
      schoolId: state.schoolId,
      role: state.role ?? null,
    };
  }
  return { kind: "waiting-for-choice" };
}

/**
 * Wave 12 Fix 1: should detection wait for the wizard choice?
 * True only when onboarding is incomplete (the source is
 * "waiting-for-choice") AND the user holds no membership yet —
 * the detection effect must then clear the school and settle so
 * the wizard can mount, without joining or loading anything. A
 * user WITH an existing membership never waits: legacy A/B/C
 * keep loading their school as before.
 */
export function shouldWaitForWizardChoice(
  source: SchoolDetectionSource,
  hasMembership: boolean
): boolean {
  return source.kind === "waiting-for-choice" && !hasMembership;
}

/**
 * Wave 12 Fix 1: the membership the wizard creates after a role
 * code verifies. Returns the single joinSchool call to make —
 * the school from the verify response, the membership role for
 * the verified onboarding role — or null when no client-side
 * join is possible. Only student (approved at once) and teacher
 * (pending approval) can self-insert under the RLS "Users can
 * request school membership" policy in migration 0016
 * (auth.uid() = user_id, student/approved or teacher/pending).
 * Administration maps to school_admin and tech_department maps
 * to tech_department, and neither may self-insert under that
 * policy — migration 0037's note says those memberships are
 * written by the onboarding server route with the service role,
 * but /api/onboarding/complete does NOT write them today, so an
 * administration / tech_department user currently gets NO
 * membership row from the wizard (portal routing still works
 * from the onboarding role; the roster gap is a known follow-up
 * for the server route). A null schoolId (owner bypass) also
 * joins nothing — there is no school to join.
 */
export function schoolJoinForVerifiedRole(
  role: OnboardingRole,
  schoolId: string | null
): { schoolId: string; role: "student" | "teacher" } | null {
  if (!schoolId) return null;
  if (role === "student" || role === "teacher") {
    return { schoolId, role };
  }
  return null;
}

/** Where an onboarded-school user lands. The onboarding role wins
 *  when present (it is what the user just verified with a code);
 *  the membership role fills in for a member with no onboarding
 *  role. A student loads the school-student home; teacher /
 *  administration / tech_department go to their portal. */
export function routeForOnboardedSchool(
  membershipRole: SchoolRole | null,
  onboardingRole: OnboardingRole | null
):
  | "/school-admin"
  | "/school-admin/executive"
  | "/school-admin/tech"
  | "school-student" {
  if (onboardingRole) {
    const route = roleRoute(onboardingRole);
    // roleRoute("student") is "/" — the Hub — but a school student
    // lands on the school-student home, not the standard Hub.
    return route === "/" ? "school-student" : route;
  }
  if (membershipRole === "student" || membershipRole === null) {
    return "school-student";
  }
  if (membershipRole === "tech_department") return "/school-admin/tech";
  return "/school-admin";
}

/**
 * Wave 13 Fix 6 — the once-per-sign-in admin route, decided
 * WITHOUT waiting for /api/school/detect. The Dec 7 follow-up
 * re-test saw the redirect fire about a minute late (and not at
 * all before the tester navigated away on three earlier sign-ins):
 * the redirect waited on the full detection chain — refreshAuth's
 * sequential reads, then the /api/school/detect server round trip,
 * which cold-starts on the preview deployment. For a user whose
 * onboarding already recorded a school + non-student role, the
 * route is already determined by that role (the detect route
 * itself falls back to the onboarding role when no membership
 * exists), so the home page may push as soon as the flag is known
 * to be pending — no server round trip. Students never route
 * (they load the school home, not a portal), and a route that is
 * not pending (a reload, or a return to the Hub) never fires.
 * The caller still runs detection afterwards for the membership
 * flags; this only moves the push earlier. Returns null when no
 * early push should fire.
 */
export function earlyAdminRouteForPendingSignIn(
  onboardingRole: OnboardingRole | null,
  routePending: boolean
): "/school-admin" | "/school-admin/executive" | "/school-admin/tech" | null {
  if (!routePending || !onboardingRole) return null;
  const route = routeForOnboardedSchool(null, onboardingRole);
  return route === "school-student" ? null : route;
}

/**
 * Wave 13 Fix 6 — the one case the early push must NOT fire for:
 * an existing membership the school already REJECTED (non-student
 * role). /api/school/detect returns "standard" for those users,
 * and the portal page itself tells them the request was declined —
 * bouncing them there on sign-in would strand them on the decline
 * screen instead of the Hub. A missing membership, a pending one,
 * or a student row never blocks the early push (the portal page
 * explains pending/declined states itself when the user gets
 * there). A lookup that errored reads as no membership — the push
 * fails open, and the portal gates access.
 */
export function isRejectedNonStudentMembership(
  membership: { role: SchoolRole | null; status: string | null } | null
): boolean {
  if (!membership) return false;
  return (
    membership.role !== null &&
    membership.role !== "student" &&
    membership.status === "rejected"
  );
}

/** The membership-level role for an onboarded-school user: the
 *  approved membership wins when one exists, else the onboarding
 *  role mapped to membership level (administration →
 *  school_admin), else "student" for a first-time join. */
export function effectiveSchoolRole(
  membershipRole: SchoolRole | null,
  onboardingRole: OnboardingRole | null
): SchoolRole {
  if (membershipRole) return membershipRole;
  if (onboardingRole) return onboardingRoleToMembershipRole(onboardingRole);
  return "student";
}

// ---------------------------------------------------------------------------
// Non-trapping save (Wave 11) — the wizard never traps a user when
// the server cannot save, and the home page retries on the next
// refreshAuth. The per-device mirror follows the site-version
// pattern in lib/accessCodes.ts: the profile always wins once the
// server has the choice; the mirror is only a fallback.
// ---------------------------------------------------------------------------

export const ONBOARDING_CHOICE_STORAGE_KEY = "studysmart:onboarding-choice";

/** A choice the wizard saved when the server could not be
 *  reached: the same body POST /api/onboarding/complete takes, so
 *  the next refreshAuth can retry it verbatim. */
export type OnboardingLocalChoice =
  | { individual: true }
  | {
      schoolId: string | null;
      role: OnboardingRole;
      ownerBypass?: boolean;
      /** Carried so a later retry of the server save (home page
       *  refreshAuth) can still create the membership row — the
       *  code is what proves the user belongs to the school. */
      code?: string;
    };

/** The storage surface the mirror helpers need — Storage in the
 *  app, a tiny in-memory fake in tests. */
export type OnboardingChoiceStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

/** window.localStorage, or null on the server / in private mode.
 *  A missing store never breaks the save — the choice just does
 *  not survive a reload. */
export function onboardingLocalStorage(): OnboardingChoiceStorage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Save a choice on this device only (fallback for a failed
 *  server save). Never throws. */
export function saveOnboardingChoiceLocally(
  storage: OnboardingChoiceStorage | null,
  choice: OnboardingLocalChoice
): void {
  if (!storage) return;
  try {
    storage.setItem(
      ONBOARDING_CHOICE_STORAGE_KEY,
      JSON.stringify(choice)
    );
  } catch {
    // Private mode / full storage: the choice still holds for
    // this session; it just does not survive a reload.
  }
}

/** Read the device-saved choice, or null. A stored value that is
 *  not a shape /complete accepts (tampered storage, an old shape)
 *  reads as null — the server re-validates on retry anyway. */
export function readOnboardingChoiceLocally(
  storage: OnboardingChoiceStorage | null
): OnboardingLocalChoice | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ONBOARDING_CHOICE_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      (parsed as { individual?: unknown }).individual === true
    ) {
      return { individual: true };
    }
    const school = parsed as {
      schoolId?: unknown;
      role?: unknown;
      ownerBypass?: unknown;
      code?: unknown;
    };
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      (school.schoolId === null || typeof school.schoolId === "string") &&
      isOnboardingRole(school.role)
    ) {
      return {
        schoolId: school.schoolId as string | null,
        role: school.role,
        ...(school.ownerBypass === true
          ? { ownerBypass: true as const }
          : {}),
        // The verified code rides along so a later retry of the
        // server save can still create the membership row — a
        // non-string code is dropped, never trusted.
        ...(typeof school.code === "string" && school.code.trim() !== ""
          ? { code: school.code }
          : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** Clear the device-saved choice (the server has it now, or the
 *  user finished onboarding another way). Never throws. */
export function clearOnboardingChoiceLocally(
  storage: OnboardingChoiceStorage | null
): void {
  if (!storage) return;
  try {
    storage.removeItem(ONBOARDING_CHOICE_STORAGE_KEY);
  } catch {
    // Already gone or unwritable — nothing to do.
  }
}

// ---------------------------------------------------------------------------
// Trial-role handoff (Wave 16 Job D(b), fixed Wave 18 Job B) —
// /?role=teacher …
// ---------------------------------------------------------------------------

/** The /?role= trial role, kept across the sign-up gap. The page
 *  strips ?role= when the make-an-account modal opens, and the
 *  sign-up then reloads the page (email confirmation link, or a
 *  Google redirect) — the in-memory trialRole dies in both cases,
 *  so this device copy is what the wizard's role step reads after
 *  the reload.
 *
 *  Wave 18 Job B — ROOT CAUSE (Dec 8 re-test): Wave 16 consumed
 *  this copy the first time any wizard mount applied it
 *  (clearTrialRoleLocally inside the mount effect). But the
 *  wizard does NOT mount once: on the confirmation reload the
 *  page runs refreshAuth() three times (once directly on mount,
 *  once per INITIAL_SESSION, once per the SIGNED_IN recovery
 *  echo), each landing a FRESH onboardingState object, and the
 *  school-detection effect ([user, onboardingState]) starts
 *  every run with setSchoolDetectionSettled(false) — which
 *  unmounts the wizard and destroys its role/step state. A run
 *  that settled (wizard applied the role and consumed the copy)
 *  followed by a later refreshAuth landing re-ran detection, the
 *  wizard remounted fresh, and the stored copy was already gone
 *  — with the in-memory prop dead and the URL param stripped,
 *  nothing was left to apply, so the roles step showed all four
 *  cards plain. The copy is therefore NOT consumed on apply: it
 *  survives wizard remounts and is cleared only when the handoff
 *  actually resolves — the user picks a role, chooses individual,
 *  verifies a code, redeems a Scholar code, or the wizard is
 *  done / skipped (components/OnboardingWizard.tsx, plus the
 *  page's onDone/onSkip as a backstop). A copy older than a day
 *  is stale and reads as absent.
 *
 *  Wave 19 Job B — ROOT CAUSE, the real one (Dec 8 re-test):
 *  Wave 18 was necessary but NOT sufficient — the copy never
 *  reaches the wizard at all. It is deleted on the FIRST visit,
 *  before sign-up, by the page's sign-out cleanup:
 *  clearSignedInClientState() (app/page.tsx) unconditionally
 *  deletes this key, and it runs inside refreshAuth()'s
 *  no-session branch — which the auth-state listener calls on
 *  EVERY event, including the INITIAL_SESSION event auth-js
 *  2.119.2 delivers to every new subscriber after init
 *  (onAuthStateChange's IIFE awaits initializePromise, then
 *  _emitInitialSession fires the callback). On a signed-out
 *  visit to /?role=teacher the order is deterministic:
 *  mount refreshAuth() clears (harmless — nothing saved yet) →
 *  the /?role= effect saves the role → the INITIAL_SESSION
 *  callback fires refreshAuth() again → no session → the cleanup
 *  deletes the just-saved copy. The INITIAL_SESSION clear can
 *  only run after initializePromise resolves, while the /?role=
 *  save was queued on that same promise — so the save always
 *  lands first and the clear always lands second. The modal
 *  banner still shows (in-memory trialRole survives), so
 *  everything looks fine — but the only copy that survives the
 *  confirmation reload is already gone, and the wizard mounts
 *  with resolveLinkedRole(undefined, null, null) = null: the
 *  "ask" step, then all four role cards plain. The fix:
 *  the handoff is NOT signed-in state — it belongs to an account
 *  that does not exist yet — so the session-loss cleanup may
 *  delete it only when a signed-in user is actually being signed
 *  out (clearTrialRoleOnSessionLoss below). A fresh signed-out
 *  load, where no user was ever signed in, keeps it. */
export const TRIAL_ROLE_STORAGE_KEY = "studysmart:trial-role";

/** A stored trial role is a fresh handoff, not a standing
 *  preference: older than a day it is stale (an abandoned
 *  sign-up) and reads as absent. */
export const TRIAL_ROLE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function saveTrialRoleLocally(
  storage: OnboardingChoiceStorage | null,
  role: OnboardingRole
): void {
  if (!storage) return;
  try {
    storage.setItem(
      TRIAL_ROLE_STORAGE_KEY,
      JSON.stringify({ role, at: Date.now() })
    );
  } catch {
    // Private mode / full storage: the in-memory trialRole still
    // works for a sign-up that does not reload the page.
  }
}

export function readTrialRoleLocally(
  storage: OnboardingChoiceStorage | null
): OnboardingRole | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(TRIAL_ROLE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      role?: unknown;
      at?: unknown;
    };
    if (!isOnboardingRole(parsed.role)) return null;
    if (
      typeof parsed.at === "number" &&
      Date.now() - parsed.at > TRIAL_ROLE_MAX_AGE_MS
    ) {
      return null;
    }
    return parsed.role;
  } catch {
    return null;
  }
}

export function clearTrialRoleLocally(
  storage: OnboardingChoiceStorage | null
): void {
  if (!storage) return;
  try {
    storage.removeItem(TRIAL_ROLE_STORAGE_KEY);
  } catch {
    // Already gone or unwritable — nothing to do.
  }
}

/**
 * Wave 19 Job B — the session-loss cleanup may delete the
 * pending /?role= handoff ONLY when a signed-in user is actually
 * being signed out. The handoff is not signed-in state: it was
 * saved for an account that does not exist yet, and the
 * confirmation reload is the moment it is needed. "No session"
 * is not a sign-out — a fresh signed-out load runs the same
 * cleanup twice (mount refreshAuth + the INITIAL_SESSION echo)
 * with no user ever signed in, and the echo runs AFTER the
 * /?role= effect saved the role, so an unconditional clear here
 * deletes the only surviving copy before sign-up (Dec 8
 * re-test: wizard showed "ask", then all four role cards plain).
 * `hadSignedInUser` is the page's record of whether a session
 * user was ever seen in this tab (app/page.tsx
 * hadSignedInUserRef): true for a genuine sign-out (the stale
 * handoff must not leak into the next account on this device),
 * false for a load that was never signed in (the handoff
 * survives to the wizard). Never throws.
 */
export function clearTrialRoleOnSessionLoss(
  storage: OnboardingChoiceStorage | null,
  hadSignedInUser: boolean
): void {
  if (!hadSignedInUser) return;
  clearTrialRoleLocally(storage);
}

/**
 * Wave 25 Job C — the same guard for the verified-code handoff:
 * only a genuine sign-out deletes it. A fresh signed-out load
 * (the /?role= code-first visitor verifying a code, then the
 * INITIAL_SESSION echo running refreshAuth with no session)
 * must keep it — the code was verified for an account that does
 * not exist yet, exactly like the trial role above.
 */
export function clearVerifiedTrialCodeOnSessionLoss(
  storage: OnboardingChoiceStorage | null,
  hadSignedInUser: boolean
): void {
  if (!hadSignedInUser) return;
  clearVerifiedTrialCodeLocally(storage);
}

/** Which role the wizard preselects on mount: the initialRole
 *  prop wins (a sign-up that did not reload), then the stored
 *  /?role= copy (a sign-up that did — the confirmation reload),
 *  then the live URL (a signed-in visitor landing on the deep
 *  link directly). Pure precedence — it never reads or writes
 *  storage itself, so calling it on a remount re-resolves the
 *  same role instead of losing it (Wave 18 Job B: the old
 *  mount effect cleared the stored copy while applying, so a
 *  wizard remount after the first mount found nothing left). */
export function resolveLinkedRole(
  initialRole: OnboardingRole | null | undefined,
  storedRole: OnboardingRole | null,
  urlRole: OnboardingRole | null
): OnboardingRole | null {
  return initialRole ?? storedRole ?? urlRole;
}

/**
 * Wave 26 Job C — the post-sign-up wizard's role resolution,
 * with the verified-code handoff as a fourth role source. The
 * page keeps the verified code in React state (set by the
 * pre-auth wizard's onCodeVerified) — the one copy the sign-out
 * cleanup never touches: clearSignedInClientState deletes the
 * localStorage keys and the SIGNED_OUT handler resets the
 * trialRole state, but neither touches that state. The Dec 9
 * re-test's teacher failure is exactly a handoff lost between
 * verify and mount — the wizard showed "ask" with an empty code
 * box while the signup modal had shown "already checked", so
 * the handoff existed and was lost client-side, not never
 * written. The old sources keep their precedence; the verified
 * role is a fallback above the URL, never an override. Pure, so
 * the precedence is unit-tested (lib/w26-job-c.test.ts).
 */
export function resolvePostAuthLinkedRole(
  initialRole: OnboardingRole | null | undefined,
  storedRole: OnboardingRole | null,
  verifiedRole: OnboardingRole | null | undefined,
  urlRole: OnboardingRole | null
): OnboardingRole | null {
  return initialRole ?? storedRole ?? verifiedRole ?? urlRole;
}

// ---------------------------------------------------------------------------
// Verified trial-code handoff (Wave 25 Job C) —
// /?role=teacher …
// ---------------------------------------------------------------------------

/** A school code verified BEFORE the account existed, kept
 *  across the sign-up gap so the post-sign-up wizard can
 *  pre-fill it instead of making the student retype it.
 *
 *  The Dec 9 re-test's /?role= complaint was the order of the
 *  flow: a signed-out visitor saw the generic make-an-account
 *  form first and only reached the code step after creating the
 *  account. The /?role= link now opens the wizard DIRECTLY on
 *  the code step, before any account exists — the code check
 *  itself needs no session (/api/onboarding/verify-role-code
 *  runs through the anon client + SECURITY DEFINER RPC), so the
 *  code verifies first and the account is created second. This
 *  handoff is the bridge between the two halves: the pre-auth
 *  wizard saves the verified code here, and the post-auth
 *  wizard reads it back and pre-fills the code field (the role
 *  must match — a code verified for another role is never
 *  pre-filled). It clears when the handoff resolves (the code
 *  verifies post-auth, the user picks a different role, chooses
 *  individual, or the wizard is done / skipped).
 *
 *  A school role code is a shared code the school was emailed —
 *  not a password — and it is verified again server-side on
 *  /complete before anything is written, so keeping it on this
 *  device for the signup gap is the same trust level as the
 *  trial-role copy above. The 30-minute life is the signup gap
 *  only: long enough to create an account, short enough that an
 *  abandoned code-first visit never pre-fills a code hours
 *  later. */
export const VERIFIED_TRIAL_CODE_STORAGE_KEY =
  "studysmart:verified-trial-code";

/** A verified code is a fresh handoff, not a standing
 *  preference: older than 30 minutes it is stale (an abandoned
 *  sign-up) and reads as absent. */
export const VERIFIED_TRIAL_CODE_MAX_AGE_MS = 30 * 60 * 1000;

export type VerifiedTrialCode = {
  code: string;
  role: OnboardingRole;
  schoolId: string | null;
  schoolName: string | null;
};

export function saveVerifiedTrialCodeLocally(
  storage: OnboardingChoiceStorage | null,
  verified: VerifiedTrialCode
): void {
  if (!storage) return;
  try {
    storage.setItem(
      VERIFIED_TRIAL_CODE_STORAGE_KEY,
      JSON.stringify({ ...verified, at: Date.now() })
    );
  } catch {
    // Private mode / full storage: the post-auth wizard just
    // shows an empty code field, as before.
  }
}

export function readVerifiedTrialCodeLocally(
  storage: OnboardingChoiceStorage | null
): VerifiedTrialCode | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(VERIFIED_TRIAL_CODE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      code?: unknown;
      role?: unknown;
      schoolId?: unknown;
      schoolName?: unknown;
      at?: unknown;
    };
    if (typeof parsed.code !== "string" || !parsed.code.trim())
      return null;
    if (!isOnboardingRole(parsed.role)) return null;
    if (
      parsed.schoolId !== null &&
      typeof parsed.schoolId !== "string"
    )
      return null;
    if (
      parsed.schoolName !== null &&
      typeof parsed.schoolName !== "string"
    )
      return null;
    if (
      typeof parsed.at === "number" &&
      Date.now() - parsed.at > VERIFIED_TRIAL_CODE_MAX_AGE_MS
    ) {
      return null;
    }
    return {
      code: parsed.code,
      role: parsed.role,
      schoolId: parsed.schoolId ?? null,
      schoolName: parsed.schoolName ?? null,
    };
  } catch {
    return null;
  }
}

export function clearVerifiedTrialCodeLocally(
  storage: OnboardingChoiceStorage | null
): void {
  if (!storage) return;
  try {
    storage.removeItem(VERIFIED_TRIAL_CODE_STORAGE_KEY);
  } catch {
    // Already gone or unwritable — nothing to do.
  }
}

/**
 * Wave 26 Job C — the verified code for one role, or null. The
 * wizard pre-fills only when the handoff's role matches the role
 * on screen — a code verified for another role is never
 * pre-filled. The caller reads the page-state copy first and the
 * stored copy second; this answers the role question for either
 * copy. Pure.
 */
export function verifiedCodeForRole(
  verified: VerifiedTrialCode | null | undefined,
  role: OnboardingRole | null
): string | null {
  if (!verified || !role) return null;
  return verified.role === role ? verified.code : null;
}

/**
 * Wave 26 Job C — clear the stored verified code UNLESS it
 * belongs to `keepRole`. Re-picking the role already selected
 * (Back from the code step, same card) must not destroy the code
 * verified for that role; picking a different role drops the old
 * role's code. A missing or malformed copy clears — it could
 * never pre-fill anyway. Never throws.
 */
export function clearVerifiedTrialCodeUnlessRole(
  storage: OnboardingChoiceStorage | null,
  keepRole: OnboardingRole
): void {
  if (!storage) return;
  try {
    const stored = readVerifiedTrialCodeLocally(storage);
    if (stored && stored.role === keepRole) return;
    storage.removeItem(VERIFIED_TRIAL_CODE_STORAGE_KEY);
  } catch {
    // Already gone or unwritable — nothing to do.
  }
}

// ---------------------------------------------------------------------------
// "Skip for now" persistence (Wave 16 Job D(d))
// ---------------------------------------------------------------------------

/** "Skip for now" used to write nothing anywhere — the dismissal
 *  was useState only, so the wizard reappeared on every fresh tab
 *  for accounts that skipped it (Dec 8 re-test). A skip is now
 *  persisted per account on this device, separately from
 *  completion: it must NOT set onboarding_completed=true, which
 *  would falsely mark setup done and flip school detection to
 *  "individual". A skipped user can still finish setup later via
 *  the "Finish setup" nudge on the home page. */
export const ONBOARDING_SKIPPED_KEY_PREFIX =
  "studysmart:onboarding-skipped:";

export function onboardingSkippedKey(userId: string): string {
  return `${ONBOARDING_SKIPPED_KEY_PREFIX}${userId}`;
}

export function markOnboardingSkippedLocally(
  storage: OnboardingChoiceStorage | null,
  userId: string | null | undefined
): void {
  if (!storage || !userId) return;
  try {
    storage.setItem(onboardingSkippedKey(userId), "1");
  } catch {
    // Private mode / full storage: the skip holds for this
    // session only, as before.
  }
}

/** True when this account skipped the wizard on this device. A
 *  missing user id reads as not-skipped — the gate only hides the
 *  wizard for a known account's own skip, never for a stranger. */
export function wasOnboardingSkippedLocally(
  storage: OnboardingChoiceStorage | null,
  userId: string | null | undefined
): boolean {
  if (!storage || !userId) return false;
  try {
    return storage.getItem(onboardingSkippedKey(userId)) === "1";
  } catch {
    return false;
  }
}

export function clearOnboardingSkippedLocally(
  storage: OnboardingChoiceStorage | null,
  userId: string | null | undefined
): void {
  if (!storage || !userId) return;
  try {
    storage.removeItem(onboardingSkippedKey(userId));
  } catch {
    // Already gone or unwritable — nothing to do.
  }
}

/** What the wizard POSTs to /api/onboarding/complete. */
export type OnboardingCompleteBody =
  | { individual: true }
  | {
      schoolId: string | null;
      role: OnboardingRole;
      ownerBypass?: boolean;
      /** The school code just verified (Wave 12): /complete
       *  re-verifies it in-request and creates the membership row
       *  for roles that cannot self-insert (admin/tech). Never
       *  required — a body without it simply creates no row. */
      code?: string;
    };

/** A device-saved choice, converted back into a /complete body
 *  for the retry. */
export function localChoiceToCompleteBody(
  choice: OnboardingLocalChoice
): OnboardingCompleteBody {
  if ("individual" in choice) return { individual: true };
  return {
    schoolId: choice.schoolId,
    role: choice.role,
    ...(choice.ownerBypass === true
      ? { ownerBypass: true as const }
      : {}),
    ...(typeof choice.code === "string" && choice.code !== ""
      ? { code: choice.code }
      : {}),
  };
}

export type OnboardingSaveResult =
  | {
      saved: "server";
      membershipCreated?: boolean;
      /** The exact reason the membership row was not created
       *  (Wave 13 Fix 1) — the wizard shows it verbatim instead
       *  of the generic roster note. */
      membershipError?: string;
      /** Wave 33 Job B — the machine-readable membership failure
       *  reason (/complete sends it whenever a membership was
       *  attempted): "teacher-seat-cap" when the pilot cap
       *  refused the seat. The wizard needs it to tell a cap
       *  refusal (stay on the code step, show the message, do
       *  not claim the role) from a soft roster failure (code
       *  verified, portal open). Absent on older responses and
       *  on the individual path, where no membership is
       *  attempted. */
      membershipReason?: string;
    }
  | { saved: "device"; reason: string };

/**
 * Save an onboarding choice, never trapping the user: POST it to
 * /api/onboarding/complete; when the server cannot save it (503,
 * network down, any failure) keep the choice in the per-device
 * mirror instead and report "device" — the home page retries the
 * server save on the next refreshAuth, and the wizard shows the
 * honest "saved on this device, will sync" note. `post` is the
 * caller's authed JSON POST; `storage` is window.localStorage.
 * Never throws.
 */
export async function saveOnboardingChoice(
  post: (
    body: OnboardingCompleteBody
  ) => Promise<{
    ok: boolean;
    reason?: string;
    membershipCreated?: boolean;
    membershipError?: string;
    membershipReason?: string;
  }>,
  storage: OnboardingChoiceStorage | null,
  choice: OnboardingCompleteBody
): Promise<OnboardingSaveResult> {
  const local: OnboardingLocalChoice =
    "individual" in choice
      ? { individual: true }
      : {
          schoolId: choice.schoolId,
          role: choice.role,
          ...(choice.ownerBypass === true
            ? { ownerBypass: true as const }
            : {}),
          ...(typeof choice.code === "string" && choice.code !== ""
            ? { code: choice.code }
            : {}),
        };
  try {
    const res = await post(choice);
    if (res.ok) {
      clearOnboardingChoiceLocally(storage);
      return {
        saved: "server",
        ...(typeof res.membershipCreated === "boolean"
          ? { membershipCreated: res.membershipCreated }
          : {}),
        ...(typeof res.membershipError === "string" && res.membershipError !== ""
          ? { membershipError: res.membershipError }
          : {}),
        ...(typeof res.membershipReason === "string" &&
        res.membershipReason !== ""
          ? { membershipReason: res.membershipReason }
          : {}),
      };
    }
    saveOnboardingChoiceLocally(storage, local);
    return {
      saved: "device",
      reason: res.reason ?? "Couldn't save that yet.",
    };
  } catch {
    saveOnboardingChoiceLocally(storage, local);
    return { saved: "device", reason: "Couldn't reach the server." };
  }
}

// ---------------------------------------------------------------------------
// /complete profile repair (Wave 11) — the server route's update
// matches no row when the profile does not exist yet. Repair the
// profile first (insert id + user_id the way lib/profileRepair.ts
// does) and retry the update; only fail if both fail. The store is
// injected so tests can prove the repair without touching the
// live database.
// ---------------------------------------------------------------------------

export type OnboardingProfileValues = {
  /** True when the save completes onboarding; false when the
   *  restore puts a refused join's pre-call columns back (Wave
   *  33 Job B — a fresh wizard onboarding under a saturated cap
   *  goes back to incomplete, so no teacher role is left
   *  saved). */
  onboarding_completed: boolean;
  onboarding_school_id: string | null;
  onboarding_school_role: OnboardingRole | null;
};

export type OnboardingCompleteStore = {
  /** Update the onboarding columns; "no-row" when no profile row
   *  exists for the user, "missing-columns" when migration 0037
   *  is not applied live yet. */
  updateOnboarding: (
    userId: string,
    values: OnboardingProfileValues
  ) => Promise<
    | { status: "updated" }
    | { status: "no-row" }
    | { status: "missing-columns" }
    | { status: "error"; message: string }
  >;
  /** Insert a fresh profile row (id + user_id are the auth user
   *  id). "23505" means the username is taken — try the next
   *  candidate. */
  insertProfile: (row: {
    id: string;
    user_id: string;
    username: string;
    display_name: string;
    age_tier?: string;
    /** Google profile photo (migration 0047, Wave 15 Job 1). */
    avatar_url?: string | null;
  }) => Promise<{ ok: boolean; code?: string; message?: string }>;
};

export type OnboardingRepairResult =
  | { ok: true; repaired: boolean }
  | { ok: false; reason: string; needsMigration?: boolean };

/**
 * Complete onboarding for `user`, repairing a missing profile
 * row first when the update matches nothing. Returns
 * repaired:true when the profile had to be created — the caller
 * reports the same { ok: true } either way. A missing-column
 * failure (migration 0037 not applied) is reported as
 * needsMigration, never as a repaired profile.
 */
export async function saveOnboardingWithProfileRepair(
  store: OnboardingCompleteStore,
  user: {
    id: string;
    email?: string | null;
    user_metadata?: Record<string, unknown> | null;
  },
  values: OnboardingProfileValues
): Promise<OnboardingRepairResult> {
  const first = await store.updateOnboarding(user.id, values);
  if (first.status === "updated") return { ok: true, repaired: false };
  if (first.status === "missing-columns") {
    return {
      ok: false,
      needsMigration: true,
      reason:
        "Onboarding can't be saved yet — a quick database update is still needed. Try again later.",
    };
  }
  if (first.status === "error") {
    return {
      ok: false,
      reason: "Onboarding couldn't be saved — try again in a moment.",
    };
  }
  // No row matched: the profile does not exist yet — create it
  // from the name stored at sign-up (lib/profileRepair.ts) and
  // retry the update once. Username clashes try the next
  // candidate; anything else fails honestly.
  const identity = deriveProfileIdentity(user);
  let repaired = false;
  for (const username of usernameCandidates(identity.username)) {
    const inserted: { ok: boolean; code?: string; message?: string } =
      await store
        .insertProfile({
          id: user.id,
          user_id: user.id,
          username,
          display_name: identity.displayName,
          age_tier: identity.ageTier,
          ...(identity.avatarUrl ? { avatar_url: identity.avatarUrl } : {}),
        })
        .catch(() => ({ ok: false as const }));
    if (inserted.ok) {
      repaired = true;
      break;
    }
    if (inserted.code === "23505") continue;
    // A missing age_tier (42703) or avatar_url column — retry this
    // username without the named column instead of stranding the
    // account. (age_tier is migration 0020, avatar_url 0047.)
    if (
      inserted.code === "42703" &&
      /age_tier|avatar_url/i.test(inserted.message ?? "")
    ) {
      const retryRow: {
        id: string;
        user_id: string;
        username: string;
        display_name: string;
        age_tier?: string;
        avatar_url?: string | null;
      } = {
        id: user.id,
        user_id: user.id,
        username,
        display_name: identity.displayName,
        age_tier: identity.ageTier,
        ...(identity.avatarUrl ? { avatar_url: identity.avatarUrl } : {}),
      };
      if (/age_tier/i.test(inserted.message ?? "")) {
        delete retryRow.age_tier;
      }
      if (/avatar_url/i.test(inserted.message ?? "")) {
        delete retryRow.avatar_url;
      }
      const retried: { ok: boolean; code?: string; message?: string } =
        await store
          .insertProfile(retryRow)
          .catch(() => ({ ok: false as const }));
      if (retried.ok) {
        repaired = true;
        break;
      }
      if (retried.code === "23505") continue;
    }
    return {
      ok: false,
      reason:
        "Your profile isn't set up yet — sign out and sign back in, then try again.",
    };
  }
  if (!repaired) {
    return {
      ok: false,
      reason:
        "Your profile isn't set up yet — sign out and sign back in, then try again.",
    };
  }
  const second = await store.updateOnboarding(user.id, values);
  if (second.status === "updated") return { ok: true, repaired: true };
  if (second.status === "missing-columns") {
    return {
      ok: false,
      needsMigration: true,
      reason:
        "Onboarding can't be saved yet — a quick database update is still needed. Try again later.",
    };
  }
  return {
    ok: false,
    reason: "Onboarding couldn't be saved — try again in a moment.",
  };
}

// ---------------------------------------------------------------------------
// Restoring a finished onboarding after a refused join (Wave 32
// Job B) — the teacher-seat-cap fix, extended in Wave 33 Job B
// to a FRESH wizard onboarding.
// ---------------------------------------------------------------------------
//
// The /complete route saves the new school role on the profile
// BEFORE it attempts the membership row. When the pilot cap
// refuses that row, the profile is left claiming a role the user
// never joined: the version badge flips to Teacher, the welcome
// popup's gate (no onboarding school id) closes forever, and the
// user can never retry from the popup — the Dec 10 re-test's
// signup63 saw exactly that (popup Join closed with no message,
// no membership row, badge Teacher anyway). The cap is a POLICY
// refusal, not a technical failure, so a failed re-join must not
// rewrite a finished onboarding: the previous columns go back.
//
// Wave 32 restored ONLY a finished onboarding. A fresh wizard
// onboarding was deliberately left alone ("restoring it to
// incomplete would loop the wizard") — and the Dec 10 re-test's
// signup71 showed what that costs on the wizard path: the
// profile kept onboarding_school_role = teacher with no
// membership row, the badge flipped to Teacher, the popup gate
// closed, and the wizard closed silently with no cap message.
// Wave 33 removes the special case: a fresh onboarding's
// pre-call columns ARE incomplete with no school and no role, so
// restoring them is the same operation, not a different one.
//
// Why this does NOT loop the wizard: the loop fear was a wizard
// that re-submits by itself. Nothing here re-submits — the
// wizard stays mounted on its code step in-session (Wave 33:
// a cap never reaches setStep("success"), never clears the
// /?role= handoff, never calls onDone), and the device mirror
// was already cleared by the ok:true save, so the home retry in
// refreshAuth has nothing to re-send. On a later load the wizard
// simply opens again, as any incomplete onboarding does — the
// role re-applies from the surviving handoff and the user
// re-taps "Check my code". The popup stays available once the
// wizard is resolved (skip / individual), because no school id
// was ever left saved.

/** The onboarding columns as they stood before a /complete call. */
export type PreviousOnboardingColumns = {
  /** Whether onboarding was already finished before this call. */
  completed: boolean;
  schoolId: string | null;
  role: OnboardingRole | null;
};

export type OnboardingRestoreResult = "restored" | "failed";

/**
 * Put the pre-call onboarding columns back after a join the
 * pilot cap refused. A finished onboarding goes back to its
 * exact pre-call columns; a fresh wizard onboarding (no previous
 * row, or onboarding incomplete) goes back to incomplete with no
 * school and no role — the user never joined, so the profile
 * must not claim teacher. (Wave 32 returned "not-needed" for a
 * fresh onboarding and wrote nothing; Wave 33 removes that
 * special case — the route skips the call entirely when it
 * could not establish the pre-call columns, see
 * app/api/onboarding/complete/route.ts.) "failed" when the
 * restore write itself did not land — the caller logs that,
 * since the badge may still flip until the next successful join.
 * Never throws.
 */
export async function restoreOnboardingAfterRefusedJoin(
  store: OnboardingCompleteStore,
  userId: string,
  previous: PreviousOnboardingColumns | null,
): Promise<OnboardingRestoreResult> {
  // Wave 33 Job B — no more "not-needed" for a fresh onboarding:
  // its pre-call columns are incomplete / null / null, and
  // writing those back is what keeps the badge Free and the
  // popup gate open. (Wave 32 returned "not-needed" here, which
  // left the teacher role saved — the signup71 wizard failure.)
  const target: OnboardingProfileValues =
    previous && previous.completed
      ? {
          onboarding_completed: true,
          onboarding_school_id: previous.schoolId,
          onboarding_school_role: previous.role,
        }
      : {
          onboarding_completed: false,
          onboarding_school_id: null,
          onboarding_school_role: null,
        };
  try {
    const restored = await store.updateOnboarding(userId, target);
    return restored.status === "updated" ? "restored" : "failed";
  } catch {
    return "failed";
  }
}
