import { NextRequest, NextResponse } from "next/server";
import {
  getSupabaseServiceRole,
  getSupabaseWithToken,
} from "@/lib/supabase";
import type { OnboardingRole } from "@/lib/roleCodes";
import {
  saveOnboardingWithProfileRepair,
  type OnboardingCompleteStore,
} from "@/lib/onboarding";

/**
 * POST /api/onboarding/complete { individual?, schoolId?, role?, ownerBypass? }
 *
 * Records that the signed-in user finished onboarding, on their own
 * profiles row: onboarding_completed=true plus the school + role
 * they joined with (migration 0037). One of two paths:
 *   - individual: { individual: true } → no school, no role.
 *   - school:    { schoolId, role } → the school must exist in the
 *     schools table (checked here with the service role) and the
 *     role must be one of the four onboarding roles. The owner path
 *     is { schoolId: null, role, ownerBypass: true } — the owner
 *     bypass verified by /api/onboarding/verify-role-code has no
 *     school, so the role is recorded with no school.
 *
 * The caller is authenticated the established way (see
 * app/api/checkout/route.ts): the Supabase access token rides as
 * `Authorization: Bearer <token>` (the wizard sends it via
 * lib/authedFetch.ts) and the user is resolved with
 * getSupabaseWithToken(token).auth.getUser(token). The write itself
 * goes through the service-role client, keyed on that verified
 * user id — a caller can only ever complete their own onboarding.
 *
 * This route does NOT create school membership rows. Membership
 * approval stays with the existing school-admin flow
 * (lib/schoolSupabase.ts) — onboarding records which school + role
 * the user claimed; the school's admin still approves the
 * membership. (Migration 0037's header says the route writes the
 * membership; that is not what this route does — see above.)
 *
 * Response: { ok: true } or { ok: false, reason }. Malformed JSON
 * is a 400; a missing/invalid token is a 401; a missing service-role
 * key is a 503. Every other honest failure is HTTP 200 with
 * { ok: false, reason } so the wizard can show it inline.
 */

export const dynamic = "force-dynamic";

const ONBOARDING_ROLES: OnboardingRole[] = [
  "student",
  "teacher",
  "administration",
  "tech_department",
];

function isOnboardingRole(value: unknown): value is OnboardingRole {
  return (
    typeof value === "string" &&
    (ONBOARDING_ROLES as string[]).includes(value)
  );
}

function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, reason: "Request body must be JSON." },
      { status: 400 }
    );
  }
  const individual = body?.individual === true;
  const schoolId =
    typeof body?.schoolId === "string" && body.schoolId.trim() !== ""
      ? body.schoolId.trim()
      : null;
  const role = body?.role ?? null;
  const ownerBypass = body?.ownerBypass === true;

  // Authenticate the caller first: no token, or a token that does
  // not resolve to a user, completes nobody's onboarding.
  const token = bearerToken(req);
  if (!token) {
    return NextResponse.json(
      {
        ok: false,
        reason: "Sign in first — onboarding needs a signed-in account.",
      },
      { status: 401 }
    );
  }
  const authed = getSupabaseWithToken(token);
  if (!authed) {
    return NextResponse.json(
      {
        ok: false,
        reason: "Accounts aren't set up yet — onboarding can't be saved.",
      },
      { status: 503 }
    );
  }
  const { data: userData, error: userError } =
    await authed.auth.getUser(token);
  const user = userData?.user;
  if (userError || !user) {
    return NextResponse.json(
      {
        ok: false,
        reason:
          "That sign-in isn't valid any more — sign in again and try once more.",
      },
      { status: 401 }
    );
  }

  // Validate the path: individual takes no school and no role; the
  // school path takes a school that exists plus a valid role; the
  // owner path takes a valid role with no school.
  if (individual) {
    if (schoolId || role !== null) {
      return NextResponse.json({
        ok: false,
        reason: "Pick either individual learning or a school — not both.",
      });
    }
  } else if (ownerBypass) {
    if (schoolId) {
      return NextResponse.json({
        ok: false,
        reason: "Pick either individual learning or a school — not both.",
      });
    }
    if (!isOnboardingRole(role)) {
      return NextResponse.json({
        ok: false,
        reason:
          "Pick a role first — Student, Teacher, Administration, or Tech Department.",
      });
    }
  } else {
    if (!schoolId) {
      return NextResponse.json({
        ok: false,
        reason: "Choose individual learning or enter a school code first.",
      });
    }
    if (!isOnboardingRole(role)) {
      return NextResponse.json({
        ok: false,
        reason:
          "Pick a role first — Student, Teacher, Administration, or Tech Department.",
      });
    }
  }

  const service = getSupabaseServiceRole();
  if (!service) {
    return NextResponse.json(
      {
        ok: false,
        reason:
          "Onboarding can't be saved right now — the server isn't set up for that yet. Try again later.",
      },
      { status: 503 }
    );
  }

  // School path only: the school must really exist — a schoolId the
  // client invented is refused here, never trusted.
  if (!individual && !ownerBypass && schoolId) {
    const { data: school, error: schoolError } = await service
      .from("schools")
      .select("id")
      .eq("id", schoolId)
      .maybeSingle();
    if (schoolError || !school) {
      return NextResponse.json({
        ok: false,
        reason:
          "That school isn't recognised — go back and check the code with your school.",
      });
    }
  }

  // Wave 11: the update matches no row when the profile does not
  // exist yet — repair the profile first (insert id + user_id the
  // way lib/profileRepair.ts does) and retry the update; only fail
  // if both fail. A missing-column failure (migration 0037 not
  // applied live yet) is still the honest migration reason.
  const store: OnboardingCompleteStore = {
    updateOnboarding: async (userId, values) => {
      const { data, error } = await service
        .from("profiles")
        .update({
          onboarding_completed: values.onboarding_completed,
          onboarding_school_id: values.onboarding_school_id,
          onboarding_school_role: values.onboarding_school_role,
        })
        .eq("user_id", userId)
        .select("user_id")
        .maybeSingle();
      if (error) {
        if (
          error.code === "42703" ||
          /onboarding_/i.test(error.message ?? "")
        ) {
          return { status: "missing-columns" };
        }
        return { status: "error", message: error.message ?? "" };
      }
      return data ? { status: "updated" } : { status: "no-row" };
    },
    insertProfile: async (row) => {
      const { error } = await service
        .from("profiles")
        .insert(row)
        .select("user_id")
        .maybeSingle();
      if (!error) return { ok: true };
      return { ok: false, code: error.code, message: error.message };
    },
  };
  const result = await saveOnboardingWithProfileRepair(
    store,
    user,
    {
      onboarding_completed: true,
      onboarding_school_id: individual || ownerBypass ? null : schoolId,
      onboarding_school_role: individual
        ? null
        : (role as OnboardingRole),
    }
  );
  if (!result.ok) {
    return NextResponse.json({
      ok: false,
      reason: result.reason,
    });
  }
  return NextResponse.json({ ok: true });
}
