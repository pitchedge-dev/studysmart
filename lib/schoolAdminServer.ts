/**
 * Shared caller auth for the /api/school-admin/* routes (Wave 16
 * Job A, Dec 8 2026).
 *
 * ROOT CAUSE: the Dec 8 re-test showed a fresh admin who verified
 * TEST-ADMIN-1003 first try ("You're in!") getting "You don't
 * belong to a school yet" with zero roster rows from
 * /api/school-admin/accounts — even though /school-admin listed
 * them as an approved School Admin. Every school-admin route
 * resolved its caller ONLY through the service-role client and
 * collapsed ANY lookup failure into the 403
 * (`if (mErr || !membership)`). The service key in Preview is
 * known-unreliable (hand-typed Dec 5, may be mistyped or
 * Production-only), so a failed service-role membership read made
 * a real approved admin look like a non-member — while the pill
 * and roster, which read through the user's own client, worked.
 *
 * The fix is the Wave 13 Fix 2 pattern (lib/classCodesServer.ts):
 * resolve the caller through the SIGNED-IN USER'S OWN client
 * first — RLS 0016 ("Members can view their school roster") lets
 * a user read their own membership row, so no service key is
 * needed — with the service role only as a fallback. A lookup
 * ERROR is a 500, never folded into "you don't belong". Only a
 * lookup that RAN and found no approved row gets the 403, and
 * then it is true by construction.
 *
 * The helper also hands the caller the user client, so roster
 * reads can run on it too (same RLS policy) instead of needing
 * the service key for data the user is allowed to see. Writes
 * (role/status changes, settings saves, code regeneration) stay
 * on the service role in the routes, as before.
 */
import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceRole, getSupabaseWithToken } from "./supabase";
import {
  lookupApprovedMembership,
  resolveClassesCaller,
} from "./classCodesServer";
import type { SchoolRole } from "./school";

export type SchoolAdminCaller = {
  userId: string;
  schoolId: string;
  role: SchoolRole;
};

export type AuthenticatedSchoolCaller =
  | {
      ok: true;
      caller: SchoolAdminCaller;
      /** The caller's own client — use it for reads RLS allows. */
      userClient: SupabaseClient;
      /** Service client, or null when no service key is set. */
      service: SupabaseClient | null;
    }
  | { ok: false; status: number; error: string };

function bearerToken(req: NextRequest): string | null {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token === "" ? null : token;
}

export async function authenticateSchoolCaller(
  req: NextRequest
): Promise<AuthenticatedSchoolCaller> {
  const token = bearerToken(req);
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: "Sign in again — no session token was sent.",
    };
  }
  const userClient = getSupabaseWithToken(token);
  if (!userClient) {
    return {
      ok: false,
      status: 503,
      error:
        "School tools aren't set up yet — the server isn't configured.",
    };
  }
  const service = getSupabaseServiceRole();
  const caller = await resolveClassesCaller({
    token,
    getUserId: async (t) => {
      const { data, error } = await userClient.auth.getUser(t);
      return error || !data?.user ? null : data.user.id;
    },
    lookupMembership: (userId) =>
      lookupApprovedMembership(userClient, userId),
    lookupMembershipViaService: service
      ? (userId) => lookupApprovedMembership(service, userId)
      : undefined,
  });
  if (!caller.ok) {
    return { ok: false, status: caller.status, error: caller.error };
  }
  return {
    ok: true,
    caller: {
      userId: caller.userId,
      schoolId: caller.schoolId,
      role: caller.role,
    },
    userClient,
    service,
  };
}
