/**
 * In-app school role-code entry (Wave 18 Job A, Dec 8 2026) —
 * the client side of "Enter a school role code" for an
 * ALREADY-ONBOARDED signed-in user, in the Your Account modal's
 * Plan & billing block (components/AuthModal.tsx).
 *
 * ROOT CAUSE: the Dec 8 follow-up re-test found NO in-UI path
 * for an already-onboarded account to re-verify a school role
 * code — the onboarding wizard only fires for incomplete
 * onboarding, so a student who later gets a teacher code could
 * never become a Teacher in the app, even though migration 0050
 * made the membership RPC role-aware (an existing row upgrades
 * in place). Nothing in the UI triggered it.
 *
 * This helper runs the WIZARD'S OWN verification path, shared
 * rather than duplicated:
 *   1. POST /api/onboarding/verify-role-code { code, role } —
 *      the exact call the wizard makes (unauthenticated fetch).
 *      The server is the authority: format, role match, and the
 *      30-day expiry are all decided there, and its reason is
 *      shown verbatim on failure.
 *   2. POST /api/onboarding/complete { schoolId, role, code } —
 *      the exact call the wizard makes (authed). It records the
 *      new role on the profile AND creates/upgrades the
 *      membership row through createMembershipForVerifiedCode
 *      (lib/membershipForVerifiedCode.ts → the 0050 role-aware
 *      RPC). The owner bypass (TEACH-ROCKET-4821) completes with
 *      { role, ownerBypass: true } and no school, exactly as the
 *      wizard does.
 *   3. Client-side join fallback — ONLY when the server did not
 *      create the row and the role can self-insert (student /
 *      teacher, lib/onboarding.ts schoolJoinForVerifiedRole),
 *      the same joinSchool the wizard attempts. Administration
 *      and tech_department have no client-side join (RLS forbids
 *      self-insert); for them the server answer is final.
 *      EXCEPTION (Wave 32 Job B): a pilot teacher seat cap is NOT
 *      a soft roster failure — the membership was refused as
 *      policy, the portal is not open, and the join FAILS with
 *      the cap message (ok: false), before any client-side join
 *      is attempted. Every other roster failure keeps the old
 *      shape: ok: true with rosterOk: false and the server's
 *      roster note, because the code verified and the portal is
 *      open.
 *
 * A failed /complete is an honest error here, NOT a device-mirror
 * save the way the wizard does it: the wizard's mirror exists so
 * refreshAuth can retry a save for an INCOMPLETE onboarding, and
 * refreshAuth clears a mirror the moment onboarding is complete —
 * so a mirror for an already-onboarded account would be cleared
 * unapplied on the next refreshAuth. The user simply retries.
 *
 * The caller refreshes auth after success (AuthModal calls
 * onAuthChanged → refreshAuth in app/page.tsx), which re-reads
 * the onboarding role and re-runs school detection (its effect
 * depends on [user, onboardingState]) — the roster, class codes
 * and portal access then reflect the new role with no reload.
 *
 * No network here: verify / complete / join are injected, so
 * lib/roleCodeEntry.test.ts proves every branch with fakes.
 * The AuthModal supplies the real fetch/authedFetch/joinSchool
 * implementations.
 */

import { schoolJoinForVerifiedRole } from "./onboarding";
import { membershipFailureMessage } from "./membershipForVerifiedCode";
import type { OnboardingRole } from "./roleCodes";

/** The verify-route answer, as the wizard reads it
 *  (components/OnboardingWizard.tsx VerifyResult). */
export type RoleCodeVerifyResult =
  | {
      ok: true;
      schoolId: string | null;
      schoolName: string | null;
      ownerBypass?: boolean;
    }
  | { ok: false; reason: string };

/** The complete-route answer, as the wizard reads it
 *  (OnboardingWizard postComplete). */
export type RoleCodeCompleteResult = {
  ok: boolean;
  reason?: string;
  membershipCreated?: boolean;
  membershipError?: string;
  /** Wave 32 Job B — the machine-readable membership failure
   *  reason (/complete sends it whenever a membership was
   *  attempted): "teacher-seat-cap" when the pilot cap refused
   *  the seat. The helper needs it to tell a policy refusal
   *  (the join failed — the portal is NOT open) from a soft
   *  roster failure (the code verified and the portal IS open).
   *  Absent on older responses, where the exact cap sentence
   *  (membershipFailureMessage) is the same signal. */
  membershipReason?: string;
};

export type EnterRoleCodeDeps = {
  /** POST /api/onboarding/verify-role-code { code, role }. */
  verifyCode: (
    code: string,
    role: OnboardingRole,
  ) => Promise<RoleCodeVerifyResult>;
  /** POST /api/onboarding/complete — the verified code rides
   *  along so the server creates/upgrades the membership row. */
  completeOnboarding: (body: {
    schoolId: string | null;
    role: OnboardingRole;
    code?: string;
    ownerBypass?: boolean;
  }) => Promise<RoleCodeCompleteResult>;
  /** Client-side join fallback for student/teacher, mirroring
   *  the wizard (lib/schoolSupabase.ts joinSchool). Omit when
   *  there is no signed-in session to join with. */
  joinSchool?: (
    schoolId: string,
    userId: string,
    role: "student" | "teacher",
  ) => Promise<boolean>;
  /** The signed-in user's id, for the join fallback. */
  userId: string | null;
};

export type EnterRoleCodeResult =
  | { ok: false; message: string }
  | {
      ok: true;
      role: OnboardingRole;
      schoolName: string | null;
      ownerBypass: boolean;
      /** False when the roster row could not be created — the
       *  code verified and the new role saved, but the roster
       *  part failed; rosterNote says why, honestly. */
      rosterOk: boolean;
      rosterNote: string | null;
    };

/** The wizard's exact fallback note when the roster part fails
 *  with no more specific reason from the server. */
export const ROLE_CODE_ROSTER_FAILED_NOTE =
  "We couldn't add you to your school's roster just yet — your code is verified and your portal is open.";

/** Wave 32 Job B — true when the membership failure is the
 *  pilot teacher seat cap: the 30-day pilot already has 5
 *  teachers, so this teacher code cannot add another seat. The
 *  machine-readable reason is the signal; the exact canonical
 *  cap sentence covers responses that carry no reason. Every
 *  other membership failure is a soft roster failure — the code
 *  verified and the portal is open — so only the cap is a failed
 *  join. */
export function isTeacherSeatCapFailure(
  complete: RoleCodeCompleteResult,
): boolean {
  if (complete.membershipReason === "teacher-seat-cap") return true;
  return (
    complete.membershipError ===
    membershipFailureMessage("teacher-seat-cap")
  );
}

/** The wizard's exact network-failure message. */
export const ROLE_CODE_NETWORK_MESSAGE =
  "Couldn't reach the server — check your connection and try again.";

export async function enterSchoolRoleCode(
  deps: EnterRoleCodeDeps,
  input: { code: string; role: OnboardingRole },
): Promise<EnterRoleCodeResult> {
  const code = input.code.trim();
  if (!code) {
    return { ok: false, message: "Enter your school's code first." };
  }

  // 1. Verify — the server decides; its reason is shown verbatim.
  let verify: RoleCodeVerifyResult;
  try {
    verify = await deps.verifyCode(code, input.role);
  } catch {
    return { ok: false, message: ROLE_CODE_NETWORK_MESSAGE };
  }
  if (verify.ok !== true) {
    return {
      ok: false,
      message:
        verify.reason ||
        "That code isn't recognised — check it and try again.",
    };
  }
  const ownerBypass = verify.ownerBypass === true;

  // 2. Complete — records the new role on the profile and asks
  // the server to create/upgrade the membership row for the
  // just-verified code (0050 role-aware RPC). The owner path
  // carries no school and no code, exactly as the wizard does.
  let complete: RoleCodeCompleteResult;
  try {
    complete = await deps.completeOnboarding(
      ownerBypass
        ? { schoolId: null, role: input.role, ownerBypass: true }
        : { schoolId: verify.schoolId, role: input.role, code },
    );
  } catch {
    return { ok: false, message: ROLE_CODE_NETWORK_MESSAGE };
  }
  if (!complete.ok) {
    return {
      ok: false,
      message:
        complete.reason || "Couldn't save that — try again in a moment.",
    };
  }

  // Wave 32 Job B — the pilot teacher seat cap is a POLICY
  // refusal, not a soft roster failure: the portal is NOT open
  // for this teacher (membershipFailureMessage says so, unlike
  // every other reason, which keeps the "portal is open" line).
  // A cap refusal is therefore a FAILED join, not a success with
  // a note: the caller shows the cap message as an error and
  // stays put. The welcome popup must not close, mark itself
  // seen, or route to a portal the user cannot use — the Dec 10
  // re-test's first attempt did exactly that (the success branch
  // showed "You're in! … Taking you to your portal…" for 1.2s
  // and routed away, so the user saw no message at all). The
  // client-side join is never attempted for a cap either: the
  // 0048 trigger backstop would refuse that write too. The
  // server also restores the previous onboarding role on a cap
  // (/complete), so the badge stays Free.
  if (isTeacherSeatCapFailure(complete)) {
    return {
      ok: false,
      message:
        complete.membershipError ??
        membershipFailureMessage("teacher-seat-cap"),
    };
  }

  // 3. Roster — the server already created/upgraded the row in
  // the common case. Otherwise, the wizard's client-side join
  // fallback for student/teacher; admin/tech have no join and
  // the server's exact reason (membershipError) is the note.
  if (ownerBypass) {
    return {
      ok: true,
      role: input.role,
      schoolName: null,
      ownerBypass: true,
      rosterOk: true,
      rosterNote: null,
    };
  }
  if (complete.membershipCreated === true) {
    return {
      ok: true,
      role: input.role,
      schoolName: verify.schoolName,
      ownerBypass: false,
      rosterOk: true,
      rosterNote: null,
    };
  }
  const join = schoolJoinForVerifiedRole(input.role, verify.schoolId);
  if (join && deps.joinSchool && deps.userId) {
    let joined = false;
    try {
      joined = await deps.joinSchool(join.schoolId, deps.userId, join.role);
    } catch {
      joined = false;
    }
    if (joined) {
      return {
        ok: true,
        role: input.role,
        schoolName: verify.schoolName,
        ownerBypass: false,
        rosterOk: true,
        rosterNote: null,
      };
    }
  }
  return {
    ok: true,
    role: input.role,
    schoolName: verify.schoolName,
    ownerBypass: false,
    rosterOk: false,
    rosterNote: complete.membershipError ?? ROLE_CODE_ROSTER_FAILED_NOTE,
  };
}
