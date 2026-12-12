import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getSupabase,
  getSupabaseServiceRole,
  isRpcFunctionMissing,
  parseVerifyRoleCodeRpcResult,
  type VerifyRoleCodeRpcRow,
} from "@/lib/supabase";
import {
  isOwnerMasterCode,
  parseRoleCode,
  roleCodeExpiryReason,
  roleForAliasCode,
  type OnboardingRole,
  type RoleCodeKind,
} from "@/lib/roleCodes";

/**
 * POST /api/onboarding/verify-role-code { code, role }
 *
 * Checks a typed school role code against the school_role_codes
 * table (migration 0037) — FIRST through the SECURITY DEFINER
 * function verify_school_role_code(p_code) (migration 0042),
 * called with the public/anon client (Wave 12, Dec 7 2026). The
 * function takes one exact code and returns only that code's row
 * (school + role + kind + expiry, plus the school's name /
 * subscription status / pilot date for the expiry check) — it
 * never lists codes, takes no wildcard, and never returns the
 * stored code value. Code checks therefore work with NO service
 * key at all: the Dec 7 preview re-test hit a generic "can't be
 * checked right now" three times because the service key was
 * typed into Vercel by hand on Dec 5 and may be mistyped or
 * Production-only, and this route no longer depends on it.
 *
 * When migration 0042 has not been applied live yet the RPC call
 * fails as "function does not exist" (detected specifically, via
 * isRpcFunctionMissing in lib/supabase.ts) and the route falls
 * back to the old service-role lookup — and says so specifically
 * when even that is unavailable, instead of the old generic
 * "try again in a moment". A lookup that runs and fails is a
 * different, named failure ("the database lookup failed"). A
 * missing Supabase configuration is a third ("the server isn't
 * set up for code checks yet"). Only a code that is not in the
 * table, or belongs to another role, gets "not recognised".
 *
 * Request:  { code: string; role: OnboardingRole }
 * Response: { ok: true, schoolId, schoolName, role }
 *           { ok: true, ownerBypass: true, role, schoolId: null, schoolName: null }
 *           { ok: false, reason } — HTTP 200 for every honest
 *           failure (same pattern as other honest-failure routes in
 *           this codebase), so the wizard can show the reason
 *           verbatim. Only malformed JSON is a 400. A check that
 *           genuinely cannot run is a 503 with a reason that names
 *           why (see above) — never the generic "try again in a
 *           moment".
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

/** The server is not configured for code checks at all (no
 *  Supabase URL / anon key). */
const NOT_CONFIGURED =
  "School codes can't be checked right now — the server isn't set up for code checks yet.";
/** Migration 0042 is not live yet and there is no service key to
 *  fall back to — the check cannot run at all. */
const RPC_NOT_LIVE =
  "School codes can't be checked right now — the database update that enables school code checks hasn't been applied yet.";
/** The check ran and the database lookup itself failed. */
const LOOKUP_FAILED =
  "School codes can't be checked right now — the database lookup failed.";

/** The service-role fallback reads the two tables directly, the
 *  way this route worked before Wave 12. */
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
function rowKind(row: VerifyRoleCodeRpcRow, parsedKind: RoleCodeKind): RoleCodeKind {
  if (
    row.kind === "shared" ||
    row.kind === "permanent" ||
    row.kind === "freetrial"
  ) {
    return row.kind;
  }
  return parsedKind;
}

/**
 * The shared tail after a row has been found by either path (RPC
 * or service-role fallback): the stored role must be the requested
 * role (same message as an unknown code, never a hint about which
 * role it belongs to), then the 30-day expiry check, then the
 * success response with the school's real name.
 */
function finishVerification(
  row: VerifyRoleCodeRpcRow,
  role: OnboardingRole,
  parsedKind: RoleCodeKind
): NextResponse {
  if (row.role !== role) {
    return NextResponse.json({ ok: false, reason: NOT_RECOGNISED });
  }
  // 30-day expiry (Wave 9 Item 3): a per-row expires_at that has
  // passed, an ended pilot, or a lapsed subscription all refuse
  // the code with an honest "this code has expired" reason —
  // never silently accepted, never folded into "not recognised".
  const expiryReason = roleCodeExpiryReason({
    kind: rowKind(row, parsedKind),
    expiresAt: row.expiresAt,
    subscriptionStatus: row.subscriptionStatus,
    pilotRedeemedAt: row.pilotRedeemedAt,
  });
  if (expiryReason) {
    return NextResponse.json({ ok: false, reason: expiryReason });
  }

  // The school's real name from the row already loaded. "Your
  // school" is only a fallback when the row has no name — a name
  // is never invented here.
  let schoolName = "Your school";
  const name = row.schoolName;
  if (typeof name === "string" && name.trim() !== "") {
    schoolName = name.trim();
  }
  return NextResponse.json({
    ok: true,
    schoolId: row.schoolId,
    schoolName,
    role,
  });
}

/**
 * Service-role fallback, used ONLY when the RPC function does not
 * exist yet (migration 0042 not applied live). The exact code,
 * looked up in the table — a bare format match is never enough,
 * and the lookup is case-insensitive because codes are stored
 * upper-case and the input was upper-cased above. Returns a 503
 * with a named reason when the lookup itself fails, or null when
 * the code is simply not in the table.
 */
async function lookupWithServiceRole(
  sb: SupabaseClient,
  code: string
): Promise<
  | { status: "found"; row: VerifyRoleCodeRpcRow }
  | { status: "not-found" }
  | { status: "lookup-failed" }
> {
  const { data, error } = await sb
    .from("school_role_codes")
    .select("school_id, role, kind, expires_at")
    .eq("code", code)
    .maybeSingle();
  if (error) {
    console.error("[verify-role-code] service-role lookup failed:", error.message);
    return { status: "lookup-failed" };
  }
  const codeRow = (data as RoleCodeRow | null) ?? null;
  if (!codeRow) return { status: "not-found" };
  // The school's row: its name for the success screen, and its
  // subscription status + pilot activation date for the expiry
  // check. A school row the FK guarantees exists but the read
  // cannot load means expiry cannot be evaluated — a lookup
  // failure, never a guess either way.
  const { data: schoolData, error: schoolErr } = await sb
    .from("schools")
    .select("name, subscription_status, pilot_redeemed_at")
    .eq("id", codeRow.school_id)
    .maybeSingle();
  if (schoolErr || !schoolData) {
    console.error(
      "[verify-role-code] service-role school lookup failed:",
      schoolErr?.message ?? "no school row"
    );
    return { status: "lookup-failed" };
  }
  const school = schoolData as SchoolRow;
  return {
    status: "found",
    row: {
      schoolId: codeRow.school_id,
      role: codeRow.role,
      kind: codeRow.kind,
      expiresAt: codeRow.expires_at,
      schoolName: school.name,
      subscriptionStatus: school.subscription_status,
      pilotRedeemedAt: school.pilot_redeemed_at,
    },
  };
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
  // not a code at all. Role aliases (STU-/TCH-/ADM-/TECH-…, Dec 11
  // spec) are the exception (Wave 39 Job C): the alias names the
  // role, and the exact code is then looked up like any other —
  // before this, alias shapes were rejected here on format alone,
  // so a stored alias code could never verify. An alias with no
  // stored row gets the same NOT_RECOGNISED as any unknown code.
  const parsed = parseRoleCode(code);
  const aliasRole = parsed ? null : roleForAliasCode(code);
  if (!parsed && !aliasRole) {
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
  if ((parsed?.role ?? aliasRole) !== role) {
    return NextResponse.json({ ok: false, reason: NOT_RECOGNISED });
  }
  // Expiry kind fallback when the stored kind is unrecognised:
  // alias codes carry no kind in their format, so they follow the
  // shared-code rule (the stored row's kind still wins when known).
  const parsedKind: RoleCodeKind = parsed?.kind ?? "shared";

  // Primary path (Wave 12): the SECURITY DEFINER RPC through the
  // anon client — no service key needed. The function returns only
  // this exact code's row (or nothing).
  const anon = getSupabase();
  if (!anon) {
    return NextResponse.json(
      { ok: false, reason: NOT_CONFIGURED },
      { status: 503 }
    );
  }
  const { data, error } = await anon.rpc("verify_school_role_code", {
    p_code: code,
  });
  if (!error) {
    const row = parseVerifyRoleCodeRpcResult(data);
    if (!row) {
      return NextResponse.json({ ok: false, reason: NOT_RECOGNISED });
    }
    return finishVerification(row, role, parsedKind);
  }
  if (!isRpcFunctionMissing(error)) {
    // The function exists but the lookup itself failed — a
    // database failure, named as one. (The service-role fallback
    // would hit the same database, so there is nothing to fall
    // back to here.)
    console.error("[verify-role-code] rpc lookup failed:", error.message);
    return NextResponse.json(
      { ok: false, reason: LOOKUP_FAILED },
      { status: 503 }
    );
  }

  // The RPC function does not exist yet — migration 0042 has not
  // been applied live. Fall back to the service-role lookup; when
  // there is no service key either, say exactly that instead of
  // the old generic "try again in a moment".
  const service = getSupabaseServiceRole();
  if (!service) {
    return NextResponse.json(
      { ok: false, reason: RPC_NOT_LIVE },
      { status: 503 }
    );
  }
  const fallback = await lookupWithServiceRole(service, code);
  if (fallback.status === "lookup-failed") {
    return NextResponse.json(
      { ok: false, reason: LOOKUP_FAILED },
      { status: 503 }
    );
  }
  if (fallback.status === "not-found") {
    return NextResponse.json({ ok: false, reason: NOT_RECOGNISED });
  }
  return finishVerification(fallback.row, role, parsedKind);
}
