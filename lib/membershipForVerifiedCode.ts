/**
 * Membership creation for a just-verified school code (Wave 13
 * Fix 1, Dec 7 2026) — the server side of the wizard's school path
 * (app/api/onboarding/complete/route.ts calls this).
 *
 * WHY THIS EXISTS: the Dec 7 follow-up preview re-test showed a
 * fresh admin (TEST-ADMIN-1003, verified first try) getting NO
 * membership row — the wizard reported "We couldn't add you to
 * your school's roster just yet". The student path only worked
 * because the wizard's client-side joinSchool covered it; admin /
 * tech have no client-side join (RLS forbids self-insert), so the
 * server RPC create_school_membership_for_onboarding() (migration
 * 0043) is their ONLY path — and /complete swallowed every failure
 * mode of that one call into a bare membershipCreated: false, with
 * no fallback and no reason. The client side was verified correct
 * (the signed-in user's JWT is sent on every PostgREST call, the
 * re-verification matches, the response shape parses), so the
 * failure is on the live-DB side of that single RPC — one of: the
 * function not visible to PostgREST (0043 not applied / stale
 * schema cache / signature mismatch), permission denied on the
 * grant, the function raising, or auth.uid() null.
 *
 * This helper fixes both defects in the route:
 *   1. FALLBACK: the membership RPC is tried first with the
 *      signed-in user's own client (auth.uid() is the row's
 *      user_id). When that call fails for any reason, it is
 *      retried with the service-role client (migration 0044 lets
 *      the service role name the user explicitly — the route
 *      passes the user id it already validated from the token —
 *      while an authenticated caller can never create a row for
 *      anyone but themselves). A grant problem or a missing
 *      function on one path no longer strands the user.
 *   2. EXACT REASON: the result names the failure instead of a
 *      bare false — the wizard shows that reason on the success
 *      screen, and the next re-test can pinpoint the cause instead
 *      of guessing. A lookup error is never reported as "no
 *      membership": the re-verification must match this school +
 *      role before the membership RPC is ever called, so a code
 *      for another school/role can never create a row here.
 *
 * Wave 31 Job A (Dec 10 2026) — WHY THE RPC-ONLY LADDER WAS NOT
 * ENOUGH: the Dec 10 combined re-test (deployment 935c6a0) showed
 * the Free welcome popup's and the Account modal's code joins for
 * Admin (TEST-ADMIN-1003), Principal (TEST-PRINCIPAL-1005) and
 * Tech (TEST-TECH-1004) saying "You're in!" and routing to the
 * portal, but writing NO school_memberships row — the portals
 * then blocked with "You don't have a membership at this school
 * yet." The /?role= wizard joins for Teacher (pending row) and
 * Student (approved row) worked. The two paths make the SAME
 * /complete call, so the difference is not the request: student /
 * teacher have a client-side joinSchool fallback (RLS lets them
 * self-insert), so a failed server step is invisible for them,
 * while administration / tech_department have NO client-side
 * write at all (RLS 0016 forbids self-insert) — the server RPC
 * is their ONLY path, and live it returned membershipCreated:
 * false. The RPC has never observably created a live admin/tech
 * row (every live admin row comes from registerSchool at school
 * creation), and the re-test did not capture the exact
 * membershipError, so the live cause is one of the known RPC
 * failure modes (function not visible to PostgREST, grant,
 * raise, auth.uid() null) with no alternative write. The fix is
 * a THIRD rung that does not depend on the RPC function at all:
 *   3. DIRECT WRITE: when both RPC attempts fail (and the
 *      refusal is not the pilot teacher seat cap, which is a
 *      policy answer, not a technical failure), the service-role
 *      client inserts the membership row directly
 *      (MembershipDirectStore, wired by the route), with the same
 *      per-role status rule the RPC uses (teacher 'pending',
 *      every other role 'approved' — see membershipStatusForRole
 *      below) and the same
 *      0050 upgrade rule for an already-held row (a unique
 *      conflict reads the existing row and updates it in place,
 *      keeping 'approved' for an already-approved member). The
 *      0048 trigger backstop still enforces the pilot teacher
 *      seat cap on this write too, and its raise maps back to
 *      teacher-seat-cap. The code is still re-verified
 *      in-request before ANY write, so this rung can never
 *      create a row for an unverified code, another school, or
 *      another role.
 *
 * The RPC clients are injected (a minimal { rpc } surface) so
 * lib/wave13-membership.test.ts can prove every branch with fakes
 * — no network, no live database. The direct store is injected
 * the same way (lib/w31-job-a.test.ts proves it with fakes).
 */

import {
  isRpcFunctionMissing,
  parseVerifyRoleCodeRpcResult,
} from "./supabase";
import { onboardingRoleToMembershipRole, type OnboardingRole } from "./roleCodes";

/**
 * The membership status a fresh join gets, per role — the
 * wizard's existing behavior, stated once here so the RPC, the
 * client-side joinSchool fallback and the Wave 31 direct write
 * can never disagree:
 *   - teacher → 'pending': a teacher waits for a School Admin
 *     to approve them (/school-admin shows the pending-approval
 *     state, as the wizard does);
 *   - student, administration (school_admin), tech_department →
 *     'approved' at once: the code itself is the vetting.
 * This is the same rule as lib/schoolSupabase.ts joinSchool
 * (teacher 'pending', student 'approved') and the membership RPC
 * (migration 0050: `case when p_role = 'teacher' then 'pending'
 * else 'approved'`). A principal code grants 'administration',
 * so it is 'approved' like an admin code.
 */
export function membershipStatusForRole(
  role: OnboardingRole,
): "pending" | "approved" {
  return role === "teacher" ? "pending" : "approved";
}

/**
 * The status an already-held membership row keeps when its role
 * is upgraded in place — migration 0050's rule, mirrored here
 * for the direct write: an already-approved member keeps
 * 'approved' (their school membership was already vetted, and
 * the role code proves the new role); otherwise the new role's
 * normal status applies. A brand-new teacher is still 'pending'
 * by design; a student/approved member who verifies a teacher
 * code stays 'approved' as a teacher.
 */
export function upgradedMembershipStatus(
  existingStatus: string,
  newStatus: "pending" | "approved",
): "pending" | "approved" {
  return existingStatus === "approved" || newStatus === "approved"
    ? "approved"
    : newStatus;
}

/** One membership row for the direct write. The role is the
 *  MEMBERSHIP role (onboardingRoleToMembershipRole), never the
 *  onboarding role — 'administration' is stored as
 *  'school_admin'. */
export type MembershipDirectRow = {
  schoolId: string;
  userId: string;
  role: "school_admin" | "teacher" | "music_teacher" | "student" | "tech_department";
  status: "pending" | "approved";
};

/**
 * The direct service-role write surface (Wave 31 Job A) — the
 * third rung of the membership ladder, used only when both RPC
 * attempts failed. It runs on the service-role client (wired by
 * the route), which bypasses RLS: the signed-in user's own
 * client can never do this write for administration /
 * tech_department (RLS 0016 forbids self-insert), and that is
 * by design — nobody may grant themselves admin. The code was
 * already re-verified in-request before this surface is ever
 * touched, so it can only write the row the verified code
 * entitles the user to. Injected like the RPC callers, so tests
 * prove the fallback with fakes.
 */
export type MembershipDirectStore = {
  /** Plain insert of the row. A unique conflict (23505) means a
   *  row already exists for this (school, user) — see
   *  createMembershipForVerifiedCode's conflict handling. */
  insertMembership: (
    row: MembershipDirectRow,
  ) => Promise<
    | { ok: true }
    | { ok: false; code?: string; message?: string }
  >;
  /** The row already held at this school, if any — read so a
   *  conflicting insert can upgrade it in place (0050 rule)
   *  instead of failing. */
  readMembership: (
    userId: string,
    schoolId: string,
  ) => Promise<{ role: string; status: string } | null>;
  /** Update the held row's role/status in place. */
  updateMembership: (
    userId: string,
    schoolId: string,
    patch: { role: string; status: string },
  ) => Promise<{ ok: boolean; message?: string }>;
};

/** The one Supabase call this helper makes: rpc(fn, args) -> the
 *  { data, error } pair supabase-js resolves to. A real
 *  SupabaseClient satisfies it through a tiny adapter in the
 *  route (its rpc() returns a builder, not a plain promise). */
export type MembershipRpcCaller = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
};

/** Why a membership was not created — machine-readable, so the
 *  wizard and the re-test can tell the causes apart. */
export type MembershipFailureReason =
  /** The in-request re-verification RPC errored (database / lookup
   *  failure) — the code was never confirmed for this request. */
  | "verify-failed"
  /** The re-verification ran but the code does not belong to this
   *  school + role any more — never call the membership RPC. */
  | "verify-no-match"
  /** The membership RPC does not exist live (PostgREST PGRST202 /
   *  Postgres 42883) — its migration has not been applied yet. */
  | "membership-missing"
  /** Calling the membership RPC was refused (RLS / permission
   *  denied) — the grant does not cover the caller. */
  | "membership-denied"
  /** The membership RPC raised (any other error) — the database
   *  refused the call itself. */
  | "membership-error"
  /** The membership RPC ran and returned false — its own guard
   *  refused (no signed-in user it could attribute the row to). */
  | "membership-refused"
  /** Wave 15 Job 1: the school's 30-day pilot already has 5
   *  teachers — the membership RPC (migration 0048) refused this
   *  6th teacher seat. The code verified, but the portal is NOT
   *  open for this teacher (unlike the other reasons, which keep
   *  the "portal is open" line). */
  | "teacher-seat-cap";

export type MembershipCreationResult =
  | { created: true }
  | {
      created: false;
      reason: MembershipFailureReason;
      /** The underlying error message, when one exists — logged
       *  server-side, never shown verbatim to the user. */
      detail?: string;
    };

/** The plain sentence the wizard shows for a failure reason —
 *  specific about the cause, never the generic "couldn't add you"
 *  on its own. The code verified, so every sentence also says the
 *  portal is open — EXCEPT the teacher-seat-cap, where the portal
 *  is genuinely not open for this teacher. */
export function membershipFailureMessage(reason: MembershipFailureReason): string {
  switch (reason) {
    case "verify-failed":
      return "We couldn't add you to your school's roster just yet — the code couldn't be re-checked (the database lookup failed). Your code is verified and your portal is open.";
    case "verify-no-match":
      return "We couldn't add you to your school's roster just yet — the code doesn't match this school and role any more. Your code is verified and your portal is open.";
    case "membership-missing":
      return "We couldn't add you to your school's roster just yet — the database update that enables roster sign-ups hasn't been applied yet. Your code is verified and your portal is open.";
    case "membership-denied":
      return "We couldn't add you to your school's roster just yet — the roster update was refused (permission denied). Your code is verified and your portal is open.";
    case "membership-error":
      return "We couldn't add you to your school's roster just yet — the roster update failed. Your code is verified and your portal is open.";
    case "membership-refused":
      return "We couldn't add you to your school's roster just yet — the roster update couldn't confirm your sign-in. Your code is verified and your portal is open.";
    case "teacher-seat-cap":
      return "Your school's 30-day pilot already has 5 teachers, so this teacher code can't add another seat yet. Ask your school admin about upgrading to the School Plan — your code is verified.";
  }
}

function reasonForRpcError(error: {
  code?: string;
  message?: string;
}): MembershipFailureReason {
  if (isRpcFunctionMissing(error)) return "membership-missing";
  // Wave 15 Job 1: the membership RPC (migration 0048) raises
  // 'pilot_teacher_cap_reached' when a pilot school already has 5
  // teachers — the trigger backstop raises the same message.
  if (/pilot_teacher_cap_reached/i.test(error.message ?? "")) {
    return "teacher-seat-cap";
  }
  // 42501 is the Postgres RLS/permission-denied code; the message
  // match covers PostgREST's rendering of the same denial.
  if (
    error.code === "42501" ||
    /permission denied|row-level security/i.test(error.message ?? "")
  ) {
    return "membership-denied";
  }
  return "membership-error";
}

/**
 * Create the school membership row for a code the caller just
 * verified in this same onboarding. The code is re-verified here
 * (RPC, migration 0042) and must match this school + role; only
 * then is the membership RPC called — first with the signed-in
 * user's own client, then (on any failure of that call) with the
 * service-role client naming the validated user id (migration
 * 0044). `service` is null when no service key is configured, and
 * the user-client attempt stands alone then. Wave 31 Job A: when
 * both RPC attempts fail and `direct` is provided, the
 * service-role client writes the row directly (insert, or an
 * in-place upgrade when the row already exists) — the RPC
 * function itself is no longer a single point of failure for
 * administration / tech_department, who have no client-side
 * write. `direct` is null when no service key is configured.
 *
 * Never throws: every failure is a { created: false, reason }
 * result, and the caller still completes onboarding.
 */
export async function createMembershipForVerifiedCode(
  authed: MembershipRpcCaller,
  service: MembershipRpcCaller | null,
  userId: string,
  schoolId: string,
  role: OnboardingRole,
  code: string,
  direct: MembershipDirectStore | null = null,
): Promise<MembershipCreationResult> {
  const membershipArgs = {
    p_school_id: schoolId,
    p_role: onboardingRoleToMembershipRole(role),
  };
  let firstReason: MembershipFailureReason | null = null;
  let firstDetail: string | undefined;

  // 1. Re-verify the code in this request: it must belong to this
  // school + role, or no membership row is created at all.
  try {
    const verify = await authed.rpc("verify_school_role_code", {
      p_code: code.trim().toUpperCase(),
    });
    if (verify.error || !verify.data) {
      return {
        created: false,
        reason: "verify-failed",
        detail: verify.error?.message,
      };
    }
    const row = parseVerifyRoleCodeRpcResult(verify.data);
    if (!row || row.schoolId !== schoolId || row.role !== role) {
      return { created: false, reason: "verify-no-match" };
    }
  } catch (error) {
    return {
      created: false,
      reason: "verify-failed",
      detail: error instanceof Error ? error.message : String(error),
    };
  }

  // 2. The membership RPC, user client first.
  try {
    const created = await authed.rpc(
      "create_school_membership_for_onboarding",
      membershipArgs,
    );
    if (!created.error && created.data === true) return { created: true };
    if (created.error) {
      firstReason = reasonForRpcError(created.error);
      firstDetail = created.error.message;
    } else {
      firstReason = "membership-refused";
    }
  } catch (error) {
    firstReason = "membership-error";
    firstDetail = error instanceof Error ? error.message : String(error);
  }

  // 3. Fallback: the service-role client, naming the validated
  // user id (migration 0044 honours p_user_id only for the
  // service role). A missing function on the first path stays
  // missing on this one — the reason below still names it, and
  // the direct write in step 4 is what recovers from it.
  // (Wave 31 Job A: this step no longer returns early — a
  // technical failure here falls through to the direct write
  // instead of stranding an admin/tech user. Only the teacher
  // seat cap is final: it is a policy refusal, and the 0048
  // trigger backstop raises the same cap on every write path,
  // so no later rung can help.)
  let retryReason: MembershipFailureReason | null = null;
  let retryDetail: string | undefined;
  if (service) {
    try {
      const retried = await service.rpc(
        "create_school_membership_for_onboarding",
        { ...membershipArgs, p_user_id: userId },
      );
      if (!retried.error && retried.data === true) return { created: true };
      if (retried.error) {
        retryReason = reasonForRpcError(retried.error);
        retryDetail = retried.error.message;
      } else {
        retryReason = "membership-refused";
      }
    } catch (error) {
      retryReason = "membership-error";
      retryDetail = error instanceof Error ? error.message : String(error);
    }
  }
  if (retryReason === "teacher-seat-cap" || firstReason === "teacher-seat-cap") {
    const capDetail =
      retryReason === "teacher-seat-cap" ? retryDetail : firstDetail;
    return {
      created: false,
      reason: "teacher-seat-cap",
      ...(capDetail ? { detail: capDetail } : {}),
    };
  }

  // 4. Wave 31 Job A — direct service-role write. Both RPC
  // attempts failed, so the RPC function itself (missing from
  // PostgREST, ungranted, or raising) is the suspect — this rung
  // does not call it at all. The service-role client inserts the
  // row directly, with the same per-role status rule
  // (membershipStatusForRole) and the same 0050 upgrade rule for
  // an already-held row. The code was re-verified in step 1, so
  // this can only write the row the verified code entitles the
  // user to; the 0048 trigger backstop still enforces the pilot
  // teacher seat cap on this write too. Without a service client
  // there is no direct write — the RPC reason stands, honestly.
  if (direct) {
    return createMembershipDirect(
      direct,
      userId,
      schoolId,
      role,
      retryDetail ?? firstDetail,
    );
  }

  return {
    created: false,
    reason: retryReason ?? firstReason ?? "membership-error",
    ...(retryDetail ?? firstDetail
      ? { detail: retryDetail ?? firstDetail }
      : {}),
  };
}

/**
 * The direct service-role write (Wave 31 Job A, step 4 above):
 * insert the membership row for a just-verified code, or upgrade
 * the already-held row in place when the insert conflicts on
 * (school_id, user_id) — the 0050 rule, mirrored from the RPC,
 * so a re-verify with a different role never leaves a stale
 * role behind. A pilot-cap raise from the 0048 trigger backstop
 * maps back to teacher-seat-cap; any other write failure is a
 * membership-error carrying the database's own message, so the
 * next re-test can name the cause (e.g. a role CHECK the live
 * database does not widen yet) instead of guessing.
 */
async function createMembershipDirect(
  direct: MembershipDirectStore,
  userId: string,
  schoolId: string,
  role: OnboardingRole,
  fallbackDetail?: string,
): Promise<MembershipCreationResult> {
  const membershipRole = onboardingRoleToMembershipRole(role);
  const status = membershipStatusForRole(role);
  const row: MembershipDirectRow = {
    schoolId,
    userId,
    role: membershipRole,
    status,
  };
  const inserted = await direct.insertMembership(row);
  if (inserted.ok) return { created: true };
  if (/pilot_teacher_cap_reached/i.test(inserted.message ?? "")) {
    return {
      created: false,
      reason: "teacher-seat-cap",
      detail: inserted.message,
    };
  }
  if (inserted.code === "23505") {
    // A row already exists for this (school, user) — the RPC's
    // existing-row branch never ran, so upgrade it here: same
    // role + same resulting status is already correct, otherwise
    // write the new role and the 0050 status in place.
    const existing = await direct.readMembership(userId, schoolId);
    if (existing) {
      const newStatus = upgradedMembershipStatus(existing.status, status);
      if (existing.role === membershipRole && existing.status === newStatus) {
        return { created: true };
      }
      const updated = await direct.updateMembership(userId, schoolId, {
        role: membershipRole,
        status: newStatus,
      });
      if (updated.ok) return { created: true };
      return {
        created: false,
        reason: "membership-error",
        detail: updated.message ?? fallbackDetail,
      };
    }
    // The conflicting row vanished between the insert and the
    // read — retry the insert once. A second conflict means the
    // row exists after all (the RPC itself returns true on a
    // unique_violation for the same reason).
    const retried = await direct.insertMembership(row);
    if (retried.ok || retried.code === "23505") return { created: true };
    if (/pilot_teacher_cap_reached/i.test(retried.message ?? "")) {
      return {
        created: false,
        reason: "teacher-seat-cap",
        detail: retried.message,
      };
    }
    return {
      created: false,
      reason: "membership-error",
      detail: retried.message ?? fallbackDetail,
    };
  }
  return {
    created: false,
    reason: "membership-error",
    detail: inserted.message ?? fallbackDetail,
  };
}
