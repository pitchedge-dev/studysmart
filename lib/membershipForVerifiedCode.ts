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
 * The RPC clients are injected (a minimal { rpc } surface) so
 * lib/wave13-membership.test.ts can prove every branch with fakes
 * — no network, no live database.
 */

import {
  isRpcFunctionMissing,
  parseVerifyRoleCodeRpcResult,
} from "./supabase";
import { onboardingRoleToMembershipRole, type OnboardingRole } from "./roleCodes";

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
 * the user-client attempt stands alone then.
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
  // missing on this one — the reason below still names it.
  if (service) {
    try {
      const retried = await service.rpc(
        "create_school_membership_for_onboarding",
        { ...membershipArgs, p_user_id: userId },
      );
      if (!retried.error && retried.data === true) return { created: true };
      if (retried.error) {
        const retryReason = reasonForRpcError(retried.error);
        // The function not existing is the same fact on both
        // paths — it outranks whatever the first attempt said.
        if (retryReason === "membership-missing") {
          return {
            created: false,
            reason: "membership-missing",
            detail: retried.error.message,
          };
        }
        return {
          created: false,
          reason: retryReason,
          detail: retried.error.message,
        };
      }
      return { created: false, reason: "membership-refused" };
    } catch (error) {
      return {
        created: false,
        reason: "membership-error",
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  return {
    created: false,
    reason: firstReason ?? "membership-error",
    ...(firstDetail ? { detail: firstDetail } : {}),
  };
}
