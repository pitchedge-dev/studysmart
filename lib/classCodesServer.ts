/**
 * Shared caller resolution for the /api/classes/* routes (Wave 13
 * Fix 2, Dec 7 2026).
 *
 * ROOT CAUSE: the Dec 7 follow-up preview re-test showed the
 * /school-admin "Class codes" panel saying "You don't belong to a
 * school yet" for A and B while the pill showed Test School and the
 * roster listed students. Wave 12 Fix 8 gated the panel's mount on
 * the portal membership — that gate was correct — but the panel's
 * DATA still came from /api/classes/list + /api/classes/create, and
 * both routes resolved the caller ONLY through the service-role
 * client and collapsed ANY lookup failure into "You don't belong to
 * a school yet" (`if (mErr || !membership)`). The service key in
 * Preview is known-unreliable (hand-typed Dec 5, may be mistyped
 * or Production-only — it was already the root cause of the Wave 11
 * code-check failures), so a failed service-role membership read
 * made real members look like non-members — contradicting the pill
 * and roster, which read through the user's own client and worked.
 *
 * The fix (the Wave 12 pattern — stop depending on the service key
 * for reads the user's own client can do):
 *   1. The caller is resolved through the SIGNED-IN USER'S OWN
 *      client first: the token is validated with auth.getUser
 *      (the same call /api/onboarding/complete makes), and the
 *      membership row is read through that client — RLS 0016
 *      ("Members can view their school roster") lets a user read
 *      their own row, so no service key is needed at all.
 *   2. The service-role lookup stays only as a FALLBACK, when the
 *      user-client lookup errors.
 *   3. A lookup ERROR is reported as one (500, "couldn't check
 *      your school membership") — never folded into "you don't
 *      belong". Only a lookup that RAN and found no approved row
 *      gets the 403 don't-belong message, and then it is true by
 *      construction.
 *
 * The resolution decision is injected (small async functions) so
 * lib/wave13-class-codes.test.ts can prove every branch with fakes
 * — no network, no live database. The real Supabase query lives in
 * lookupApprovedMembership below, shared by both routes so they
 * can never disagree about what "belongs to a school" means.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { SchoolRole } from "./school";

/** What one approved-membership lookup returned. */
export type MembershipLookupResult =
  | { status: "found"; schoolId: string; role: SchoolRole }
  | { status: "not-found" }
  | { status: "lookup-failed"; message: string };

/** A resolved classes caller, or the honest failure. */
export type ClassesCaller =
  | { ok: true; userId: string; schoolId: string; role: SchoolRole }
  | { ok: false; status: 401 | 403 | 500; error: string };

/**
 * The one approved-membership lookup, run against one client: the
 * caller's most recent approved membership (a user can in theory
 * belong to more than one school; the most recent is the school
 * they act for here — same rule the routes used before). An error
 * is "lookup-failed", never "not-found": the caller must be able
 * to tell a failed read from a user with no school.
 */
export async function lookupApprovedMembership(
  client: SupabaseClient,
  userId: string,
  schoolId?: string | null,
): Promise<MembershipLookupResult> {
  // Wave 35 Job D: when the caller names a school (the
  // /school-admin panel's own school), the membership must be for
  // THAT school. The old most-recent-membership guess listed a
  // different school's codes for a multi-school admin, so a code
  // created in the panel's school never appeared in its list
  // (RETEST-QR-1211). No schoolId = the old most-recent rule.
  let query = client
    .from("school_memberships")
    .select("school_id, role")
    .eq("user_id", userId)
    .eq("status", "approved");
  if (schoolId) query = query.eq("school_id", schoolId);
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    return { status: "lookup-failed", message: error.message ?? "" };
  }
  if (!data) return { status: "not-found" };
  const row = data as { school_id: string; role: string };
  return {
    status: "found",
    schoolId: row.school_id,
    role: row.role as SchoolRole,
  };
}

/**
 * Resolve the caller of a /api/classes/* route: validate the
 * Bearer token, then find their most recent approved membership —
 * user client first, service-role lookup only when that errors.
 * Never throws: every failure is a ClassesCaller with the honest
 * status + message. `lookupMembershipViaService` is null when no
 * service key is configured.
 */
export async function resolveClassesCaller(args: {
  token: string | null;
  getUserId: (token: string) => Promise<string | null>;
  lookupMembership: (userId: string) => Promise<MembershipLookupResult>;
  lookupMembershipViaService?: (
    userId: string,
  ) => Promise<MembershipLookupResult>;
}): Promise<ClassesCaller> {
  const { token } = args;
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: "Sign in again — no session token was sent.",
    };
  }
  let userId: string | null;
  try {
    userId = await args.getUserId(token);
  } catch {
    userId = null;
  }
  if (!userId) {
    return {
      ok: false,
      status: 401,
      error: "That session isn't valid any more — sign in again.",
    };
  }
  const found = await args.lookupMembership(userId);
  if (found.status === "found") {
    return { ok: true, userId, schoolId: found.schoolId, role: found.role };
  }
  if (found.status === "not-found") {
    return {
      ok: false,
      status: 403,
      error: "You don't belong to a school yet — join your school first.",
    };
  }
  // The user-client lookup errored — retry through the service
  // role before reporting anything. A lookup that fails on both
  // paths is a 500, never a "you don't belong".
  if (args.lookupMembershipViaService) {
    try {
      const viaService = await args.lookupMembershipViaService(userId);
      if (viaService.status === "found") {
        return {
          ok: true,
          userId,
          schoolId: viaService.schoolId,
          role: viaService.role,
        };
      }
      if (viaService.status === "not-found") {
        return {
          ok: false,
          status: 403,
          error: "You don't belong to a school yet — join your school first.",
        };
      }
      return {
        ok: false,
        status: 500,
        error:
          "Couldn't check your school membership — the database lookup failed.",
      };
    } catch {
      return {
        ok: false,
        status: 500,
        error:
          "Couldn't check your school membership — the database lookup failed.",
      };
    }
  }
  return {
    ok: false,
    status: 500,
    error:
      "Couldn't check your school membership — the database lookup failed.",
  };
}

/**
 * Which membership the class-codes panel gates on (Wave 13 Fix 2)
 * — the roster row wins over the portal's membership prop. The
 * panel sits directly under the roster in ScheduleSection and must
 * never contradict it: the roster is loaded from
 * listSchoolMembers(school.id) and provably renders, so when it
 * holds this user's row, THAT row decides the panel — even if the
 * portal's own membership load (a separate, token-less call in
 * app/school-admin/page.tsx) came back empty. While the roster has
 * not loaded yet, the prop stands (no flash of the wrong message);
 * when neither source has a row, the panel honestly says the user
 * belongs to no school.
 */
export function panelMembershipForRoster<T extends { user_id: string }>(
  portalMembership: T | null,
  rosterMembers: T[],
  userId: string,
): T | null {
  return (
    rosterMembers.find((m) => m.user_id === userId) ?? portalMembership
  );
}

/**
 * How much of the school's class-code list a role sees
 * (Wave 19 Job A, Dec 8 2026).
 *
 * ROOT CAUSE (combined Waves 18+17 re-test): a teacher saw only
 * their OWN codes — /api/classes/list filtered
 * `teacher_id = caller` for every non-admin — so B, freshly
 * upgraded to Teacher, saw an empty panel ("No class codes yet")
 * and was auto-issued CLASS-1-4, while the admin view listed the
 * school's real codes (CLASS-1, CLASS-1-2). Codes are join keys,
 * not secrets (migration 0038: any signed-in user may select
 * class_codes), and a teacher needs the school's codes to tell a
 * class which code to use — so teachers see the whole school's
 * list, exactly like a school_admin, with the creating teacher
 * shown on each row. Students never reach the list (the route
 * 403s them first); the "own" branch below is the defensive
 * default for any other role.
 */
export function classCodeListScope(role: SchoolRole): "school" | "own" {
  return role === "teacher" || role === "school_admin" ? "school" : "own";
}
