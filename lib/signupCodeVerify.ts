/**
 * Sign-up code pre-check decision logic (Wave 39 Job C, Dec 12
 * 2026).
 *
 * Root cause of the Wave 38 re-test failure: AuthModal verified
 * only ROLE codes server-side before creating the account. A
 * Scholar (or VIP) code was checked for FORMAT alone
 * (lib/signupCode.ts parseSignupCode), saved as pending, and only
 * redeemed AFTER signUp() — so an invalid SCH-XXXX-XXXX created
 * the account first and then failed with "Your Scholar code
 * couldn't be applied", despite the form copy promising "Your
 * code is checked before your account is created".
 *
 * This module is the pure decision half of the fix:
 *  - collectSignupCodesToVerify gathers EVERY code that would be
 *    applied after creation — the sign-up code box, the separate
 *    Scholar access-code box, and any pending code saved on this
 *    device from an earlier visit — so none of them can slip past
 *    the pre-check. Empty everywhere = no codes = normal sign-up.
 *  - classifySignupCodeVerifyResponse fails closed: only an
 *    explicit { ok: true } from the server lets sign-up proceed.
 *  - evaluateSignupCodeRow / evaluateSignupCodeRpcResult are the
 *    server's verdicts: an unknown code and an already-used code
 *    get the EXACT same plain message, so the pre-check never
 *    leaks whether a code exists.
 *
 * The check never consumes or reserves a code (read-only lookup);
 * the code still binds/redeems after the account exists. Race:
 * another account could redeem a single-use code between the
 * check and creation — then the post-creation redeem fails with
 * its plain message and the account simply starts without it.
 * That is acceptable; reserving codes for accounts that may never
 * be created would be worse.
 */

import {
  parseSignupCode,
  type PendingSignupCode,
  type SignupCode,
} from "./signupCode";

/** Plain refusal for an unknown OR already-used code — identical
 *  either way, so existence is never leaked. Tells the user the
 *  two ways forward: fix it, or clear it and sign up without. */
export const SIGNUP_CODE_NOT_RECOGNISED_MESSAGE =
  "That code isn't recognised — check it and try again, or clear the code to sign up without it.";

/** The check itself could not run (server/database unreachable).
 *  Still fail closed — no account is created with an unchecked
 *  code — but say so honestly instead of blaming the code. */
export const SIGNUP_CODE_CHECK_FAILED_MESSAGE =
  "That code couldn't be checked right now — try again in a moment, or clear the code to sign up without it.";

export type ParsedSignupCode = Exclude<SignupCode, { kind: "invalid" }>;

export type SignupCodeSource =
  | "signup-box"
  | "scholar-box"
  | "pending-signup"
  | "pending-scholar";

export type SignupCodeToVerify = {
  parsed: ParsedSignupCode;
  source: SignupCodeSource;
};

export type CollectSignupCodesResult =
  | { ok: true; codes: SignupCodeToVerify[] }
  | { ok: false; message: string; source: SignupCodeSource };

/**
 * Every code that sign-up would apply after creation, deduped by
 * kind + code (the same Scholar code typed in both boxes, or
 * saved pending, is checked once). A format-invalid entered code
 * is an immediate plain error — the account must not be created
 * until it is fixed or cleared.
 */
export function collectSignupCodesToVerify(input: {
  signupInput: string;
  scholarInput: string;
  pendingSignupCode: PendingSignupCode | null;
  pendingScholarCode: string | null;
}): CollectSignupCodesResult {
  const entered: { raw: string; source: SignupCodeSource }[] = [
    { raw: input.signupInput ?? "", source: "signup-box" },
    { raw: input.scholarInput ?? "", source: "scholar-box" },
    {
      raw: input.pendingSignupCode?.code ?? "",
      source: "pending-signup",
    },
    { raw: input.pendingScholarCode ?? "", source: "pending-scholar" },
  ];
  const codes: SignupCodeToVerify[] = [];
  const seen = new Set<string>();
  for (const { raw, source } of entered) {
    if (!raw.trim()) continue;
    const parsed = parseSignupCode(raw);
    if (parsed.kind === "invalid") {
      return { ok: false, message: parsed.message, source };
    }
    const key = `${parsed.kind}:${parsed.code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    codes.push({ parsed, source });
  }
  return { ok: true, codes };
}

/** Role codes keep their existing verify endpoint (it also
 *  returns the school for the verified-code handoff); Scholar and
 *  VIP codes go to the read-only sign-up verify endpoint. */
export function signupCodeVerifyEndpoint(
  parsed: ParsedSignupCode,
): "/api/onboarding/verify-role-code" | "/api/signup-code/verify" {
  return parsed.kind === "role"
    ? "/api/onboarding/verify-role-code"
    : "/api/signup-code/verify";
}

export type SignupCodeVerifyOutcome =
  | { ok: true }
  | { ok: false; message: string; checkFailed: boolean };

/**
 * Classify a POST /api/signup-code/verify response. Fail closed:
 * anything that is not an explicit ok:true blocks sign-up. The
 * server's plain message is shown when it sent one; otherwise
 * the generic not-recognised message stands.
 */
export function classifySignupCodeVerifyResponse(
  body: unknown,
): SignupCodeVerifyOutcome {
  if (
    body !== null &&
    typeof body === "object" &&
    (body as { ok?: unknown }).ok === true
  ) {
    return { ok: true };
  }
  const record =
    body !== null && typeof body === "object"
      ? (body as { message?: unknown; checkFailed?: unknown })
      : {};
  const checkFailed = record.checkFailed === true;
  const message =
    typeof record.message === "string" && record.message.trim()
      ? record.message
      : checkFailed
        ? SIGNUP_CODE_CHECK_FAILED_MESSAGE
        : SIGNUP_CODE_NOT_RECOGNISED_MESSAGE;
  return { ok: false, message, checkFailed };
}

/**
 * Server verdict from a table row (service-role fallback path):
 * a Scholar row must exist with status 'unused'; a VIP row must
 * exist with redeemed_at null. No row and a used row are the
 * same plain refusal — existence is never leaked. Read-only:
 * this decides, it never writes.
 */
export function evaluateSignupCodeRow(
  kind: "scholar" | "vip",
  row: { status?: unknown; redeemed_at?: unknown } | null,
): SignupCodeVerifyOutcome {
  const usable =
    row !== null &&
    (kind === "scholar"
      ? row.status === "unused"
      : row.redeemed_at === null || row.redeemed_at === undefined);
  if (usable) return { ok: true };
  return {
    ok: false,
    message: SIGNUP_CODE_NOT_RECOGNISED_MESSAGE,
    checkFailed: false,
  };
}

/**
 * Server verdict from the verify_signup_code RPC (migration
 * 0061), which returns a bare boolean. Anything that is not a
 * boolean means the check did not really run — fail closed as a
 * check failure, never as a verdict on the code.
 */
export function evaluateSignupCodeRpcResult(
  data: unknown,
): SignupCodeVerifyOutcome {
  if (data === true) return { ok: true };
  if (data === false) {
    return {
      ok: false,
      message: SIGNUP_CODE_NOT_RECOGNISED_MESSAGE,
      checkFailed: false,
    };
  }
  return {
    ok: false,
    message: SIGNUP_CODE_CHECK_FAILED_MESSAGE,
    checkFailed: true,
  };
}
