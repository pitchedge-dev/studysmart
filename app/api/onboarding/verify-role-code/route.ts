import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import {
  isOwnerMasterCode,
  parseRoleCode,
  roleCodeExpiryReason,
  type OnboardingRole,
  type RoleCodeKind,
} from "@/lib/roleCodes";

/**
 * POST /api/onboarding/verify-role-code { code, role }
 *
 * Checks a typed school role code against the school_role_codes
 * table (migration 0037) with the service-role client — never a
 * client-side check, and never a bare format match: a code that
 * looks right but is not in the table is not recognised. The table
 * is service-role-only by design (no RLS policies for authenticated
 * users), so a signed-in client can never list a school's codes.
 *
 * Request:  { code: string; role: OnboardingRole }
 * Response: { ok: true, schoolId, schoolName, role }
 *           { ok: true, ownerBypass: true, role, schoolId: null, schoolName: null }
 *           { ok: false, reason } — HTTP 200 for every honest
 *           failure (same pattern as other honest-failure routes in
 *           this codebase), so the wizard can show the reason
 *           verbatim. Only malformed JSON is a 400.
 *
 * Failure reasons never reveal whether a code exists for another
 * school or another role: a wrong-role code and an unknown code get
 * the exact same message. Stored codes are never returned.
 *
 * Teacher codes: a shared teacher code, a permanent numbered
 * teacher code, or a freetrial code are all accepted by FORMAT —
 * but only when the exact code is a row in the table. A freetrial
 * code whose expires_at has passed is refused as expired.
 *
 * 30-day expiry (Wave 9 Item 3, Dec 6 2026) — enforced here, at
 * verification time, for every kind, via roleCodeExpiryReason
 * (lib/roleCodes.ts):
 *   - a row whose expires_at has passed is dead (freetrial codes
 *     carry expires_at = issue + 30 days; shared codes normally
 *     have none);
 *   - a shared code is valid only while its school's pilot is
 *     active (30 days from pilot_redeemed_at) or the school has a
 *     paid subscription ('active'); a lapsed subscription
 *     ('past_due' / 'cancelled') or an ended pilot kills it. A
 *     pilot that was never activated has no clock running yet, so
 *     its codes stay valid until activation (the Test School seed
 *     codes rely on this).
 * An expired code is rejected with an honest "this code has
 * expired" reason — never silently accepted, never silently
 * swallowed into "not recognised".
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

const NOT_RECOGNISED =
  "That code isn't recognised. Check it with your school — codes are case-insensitive.";

type RoleCodeRow = {
  school_id: string;
  role: string;
  kind: string;
  expires_at: string | null;
};

type SchoolRow = {
  name: string | null;
  subscription_status: string | null;
  pilot_redeemed_at: string | null;
};

/** The stored kind, when it is one of the three known kinds —
 *  otherwise the kind the code's own format parses as. The two
 *  agree for every row the app writes; the format is the fallback
 *  so a mistyped stored kind can never silently change the
 *  expiry rule that applies. */
function rowKind(row: RoleCodeRow, parsedKind: RoleCodeKind): RoleCodeKind {
  if (
    row.kind === "shared" ||
    row.kind === "permanent" ||
    row.kind === "freetrial"
  ) {
    return row.kind;
  }
  return parsedKind;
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
  const role = body?.role;
  const rawCode = body?.code;
  if (!isOnboardingRole(role)) {
    return NextResponse.json({
      ok: false,
      reason:
        "Pick a role first — Student, Teacher, Administration, or Tech Department.",
    });
  }
  if (typeof rawCode !== "string" || rawCode.trim() === "") {
    return NextResponse.json({
      ok: false,
      reason: "Enter your school's code first.",
    });
  }
  const code = rawCode.trim().toUpperCase();

  // Owner bypass (TEACH-ROCKET-4821): the owner has no school, so
  // there is nothing to look up — the complete route records the
  // role with no school. Checked before the format parse, because
  // the owner code is not a school-code format.
  if (isOwnerMasterCode(code)) {
    return NextResponse.json({
      ok: true,
      ownerBypass: true,
      role,
      schoolId: null,
      schoolName: null,
    });
  }

  // Format only: a string that is not one of the three code formats
  // (shared / permanent teacher / freetrial — lib/roleCodes.ts) is
  // not a code at all.
  const parsed = parseRoleCode(code);
  if (!parsed) {
    return NextResponse.json({
      ok: false,
      reason:
        "That doesn't look like a school code — codes look like SCHOOL-TEACHER-4821.",
    });
  }
  // The code's own role must be the role the user picked — a student
  // code typed on the teacher screen is not a teacher code. Same
  // message as an unknown code: never reveal which role a code
  // belongs to.
  if (parsed.role !== role) {
    return NextResponse.json({ ok: false, reason: NOT_RECOGNISED });
  }

  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        reason:
          "School codes can't be checked right now — the server isn't set up for that yet. Try again later.",
      },
      { status: 503 }
    );
  }

  // The exact code, looked up in the table — a bare format match is
  // never enough, and the lookup is case-insensitive because codes
  // are stored upper-case and the input was upper-cased above.
  const { data, error } = await sb
    .from("school_role_codes")
    .select("school_id, role, kind, expires_at")
    .eq("code", code)
    .maybeSingle();
  if (error) {
    // Missing table (migration 0037 not applied live yet) or any
    // other database failure: honest, with no detail leaked.
    return NextResponse.json(
      {
        ok: false,
        reason: "School codes can't be checked right now — try again in a moment.",
      },
      { status: 503 }
    );
  }
  const row = (data as RoleCodeRow | null) ?? null;
  if (!row) {
    return NextResponse.json({ ok: false, reason: NOT_RECOGNISED });
  }
  // The stored role must be the requested role — same message as
  // an unknown code, never a hint about which role it belongs to.
  if (row.role !== role) {
    return NextResponse.json({ ok: false, reason: NOT_RECOGNISED });
  }
  // The school's row: its name for the success screen, and its
  // subscription status + pilot activation date for the expiry
  // check below. A school row the FK guarantees exists but the
  // read cannot load means expiry cannot be evaluated — honest
  // 503, never a guess either way.
  const { data: schoolData, error: schoolErr } = await sb
    .from("schools")
    .select("name, subscription_status, pilot_redeemed_at")
    .eq("id", row.school_id)
    .maybeSingle();
  if (schoolErr || !schoolData) {
    return NextResponse.json(
      {
        ok: false,
        reason: "School codes can't be checked right now — try again in a moment.",
      },
      { status: 503 }
    );
  }
  const school = schoolData as SchoolRow;
  // 30-day expiry (Wave 9 Item 3): a per-row expires_at that has
  // passed, an ended pilot, or a lapsed subscription all refuse
  // the code with an honest "this code has expired" reason —
  // never silently accepted, never folded into "not recognised".
  const expiryReason = roleCodeExpiryReason({
    kind: rowKind(row, parsed.kind),
    expiresAt: row.expires_at,
    subscriptionStatus: school.subscription_status,
    pilotRedeemedAt: school.pilot_redeemed_at,
  });
  if (expiryReason) {
    return NextResponse.json({ ok: false, reason: expiryReason });
  }

  // The school's real name from the row already loaded. "Your
  // school" is only a fallback when the row has no name — a name
  // is never invented here.
  let schoolName = "Your school";
  const name = school.name;
  if (typeof name === "string" && name.trim() !== "") {
    schoolName = name.trim();
  }
  return NextResponse.json({
    ok: true,
    schoolId: row.school_id,
    schoolName,
    role,
  });
}
