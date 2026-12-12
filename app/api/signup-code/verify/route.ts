import { NextRequest, NextResponse } from "next/server";
import { getSupabase, getSupabaseServiceRole } from "@/lib/supabase";
import { parseSignupCode } from "@/lib/signupCode";
import {
  evaluateSignupCodeRow,
  evaluateSignupCodeRpcResult,
  SIGNUP_CODE_CHECK_FAILED_MESSAGE,
  type SignupCodeVerifyOutcome,
} from "@/lib/signupCodeVerify";

/**
 * POST /api/signup-code/verify { code } — Wave 39 Job C.
 *
 * Read-only pre-check for the Scholar and VIP codes typed on the
 * sign-up form, run BEFORE the account is created (role codes
 * already had this via /api/onboarding/verify-role-code; Scholar
 * and VIP codes were only format-checked, so an invalid
 * SCH-XXXX-XXXX created the account first and failed after).
 *
 * The check NEVER consumes or reserves the code: it only asks
 * "does this exact code exist and is it still unused?" The code
 * binds/redeems after creation through the existing endpoints.
 * Race: another account could redeem a single-use code between
 * this check and creation; the post-creation redeem then fails
 * with its plain message. Acceptable — reserving codes for
 * accounts that may never exist would strand them.
 *
 * An unknown code and an already-used code get the exact same
 * plain message, so the response never leaks whether a code
 * exists. No school/owner details are ever returned.
 *
 * Lookup paths, mirroring verify-role-code:
 *  1. verify_signup_code(p_code) SECURITY DEFINER RPC (migration
 *     0060) through the anon client — no service key needed, and
 *     it returns a bare boolean for one exact code.
 *  2. Service-role table lookup, when the RPC is not live yet
 *     (or errors). Neither table is anon-readable by design
 *     (scholar_access_codes: own rows only, 0046; school_vip_codes:
 *     signed-in only, 0016), so there is no anon table path.
 *  3. Neither path available → 503 checkFailed. The client fails
 *     closed: no account is created with an unchecked code, and
 *     the message offers clearing the code to sign up without it.
 *
 * Response: { ok: true } | { ok: false, message, checkFailed? }
 * HTTP 200 for a verdict on the code, 503 when the check itself
 * could not run, 400 for malformed JSON.
 */

export const dynamic = "force-dynamic";

function respond(outcome: SignupCodeVerifyOutcome): NextResponse {
  if (outcome.ok) return NextResponse.json({ ok: true });
  return NextResponse.json(
    {
      ok: false,
      message: outcome.message,
      ...(outcome.checkFailed ? { checkFailed: true } : {}),
    },
    { status: outcome.checkFailed ? 503 : 200 },
  );
}

const CHECK_FAILED: SignupCodeVerifyOutcome = {
  ok: false,
  message: SIGNUP_CODE_CHECK_FAILED_MESSAGE,
  checkFailed: true,
};

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, message: "Request body must be JSON." },
      { status: 400 },
    );
  }
  const rawCode = typeof body?.code === "string" ? body.code : "";
  const parsed = parseSignupCode(rawCode);
  if (parsed.kind === "invalid") {
    return NextResponse.json({ ok: false, message: parsed.message });
  }
  if (parsed.kind === "role") {
    // Role codes verify through /api/onboarding/verify-role-code,
    // which also returns the school for the sign-up handoff. A
    // role code sent here is a client bug — fail closed rather
    // than wave it through unchecked.
    return respond(CHECK_FAILED);
  }

  // 1. SECURITY DEFINER RPC through the anon client.
  const anon = getSupabase();
  if (anon) {
    const { data, error } = await anon.rpc("verify_signup_code", {
      p_code: parsed.code,
    });
    if (!error) return respond(evaluateSignupCodeRpcResult(data));
    console.error(
      "[signup-code/verify] rpc lookup failed, trying service-role fallback:",
      error.message,
    );
  }

  // 2. Service-role fallback (migration 0060 not live yet, or the
  // RPC errored). Read-only select of the one exact code.
  const service = getSupabaseServiceRole();
  if (!service) return respond(CHECK_FAILED);
  if (parsed.kind === "scholar") {
    const { data, error } = await service
      .from("scholar_access_codes")
      .select("status")
      .eq("code", parsed.code)
      .maybeSingle();
    if (error) {
      console.error(
        "[signup-code/verify] scholar lookup failed:",
        error.message,
      );
      return respond(CHECK_FAILED);
    }
    return respond(
      evaluateSignupCodeRow("scholar", data as { status?: unknown } | null),
    );
  }
  const { data, error } = await service
    .from("school_vip_codes")
    .select("redeemed_at")
    .eq("code", parsed.code)
    .maybeSingle();
  if (error) {
    console.error("[signup-code/verify] vip lookup failed:", error.message);
    return respond(CHECK_FAILED);
  }
  return respond(
    evaluateSignupCodeRow(
      "vip",
      data as { redeemed_at?: unknown } | null,
    ),
  );
}
