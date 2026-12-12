/**
 * Sign-up code box parsing (Wave 38 Job C, Dec 11 2026 —
 * critical fix 3).
 *
 * The sign-up form's "Have a School, Teacher, or Scholar Code?"
 * box accepts every code shape the app issues, typed or scanned
 * from a QR code:
 *  - Scholar:  SCHOLAR-XXXX-XXXX, and the SCH-XXXX-XXXX short
 *    form (normalised to SCHOLAR-… for the redeem endpoint).
 *  - School role codes (existing): {PREFIX}-STUDENT/TEACHER/
 *    ADMIN/TECH/PRINCIPAL-NNNN, permanent {PREFIX}-TEACHER-NNN,
 *    FREETRIAL-{PREFIX}-NNN (lib/roleCodes.ts).
 *  - Role aliases (Dec 11 spec): STU-…, TCH-…, ADM-…, TECH-…
 *    The alias names the role; the exact code is still verified
 *    server-side against the stored rows, so an alias code only
 *    binds a role when that exact code exists — never on format
 *    alone, and an invalid code never creates a wrong role.
 *  - VIP pilot: {PREFIX}-VIP30 (school admin redeems it; at
 *    sign-up it is recognised and explained, not silently eaten).
 *  - A QR payload that is a URL carrying ?code=… (or ?join=…)
 *    unwraps to the code inside.
 *
 * Parsing is format-only. Validity is always the server's call,
 * checked BEFORE the account is created for every kind (Wave 39
 * Job C — Scholar/VIP used to skip the pre-check and only fail
 * after sign-up): role codes via /api/onboarding/verify-role-code,
 * Scholar/VIP via the read-only /api/signup-code/verify. Binding
 * after creation still goes through /api/scholar-code/redeem,
 * /api/school/pilot-redeem, and the role verify → complete path.
 */

import {
  isOwnerMasterCode,
  parseRoleCode,
  roleForAliasCode,
  type OnboardingRole,
} from "./roleCodes";
import { isScholarCodeFormat, normalizeScholarCode } from "./scholarCodes";
import { normalizeVipCode } from "./school";

export type SignupCode =
  | { kind: "scholar"; code: string }
  | { kind: "role"; code: string; role: OnboardingRole }
  | { kind: "vip"; code: string }
  | { kind: "invalid"; message: string };

export const SIGNUP_CODE_INVALID_MESSAGE =
  "That code doesn't look right — check it and try again. School codes look like MENLO-TEACHER-4821, Scholar codes like SCHOLAR-ABCD-1234.";

/** Unwrap a scanned QR payload: a URL with ?code= / ?classCode= /
 *  ?join=, else raw text. */
export function extractCodeFromQrText(text: string): string {
  const raw = (text ?? "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    const fromQuery =
      url.searchParams.get("code") ??
      url.searchParams.get("classCode") ??
      url.searchParams.get("join");
    if (fromQuery && fromQuery.trim()) return fromQuery.trim();
    // A bare StudySMART link with no code param is not a code.
    if (/^https?:$/i.test(url.protocol)) return "";
  } catch {
    // Not a URL — the payload itself is the code.
  }
  return raw;
}

export function parseSignupCode(input: string): SignupCode {
  const extracted = extractCodeFromQrText(input ?? "");
  const code = extracted.trim().toUpperCase().replace(/\s+/g, "");
  if (!code) return { kind: "invalid", message: "Enter a code first." };

  // Scholar, both spellings.
  if (isScholarCodeFormat(code)) {
    return { kind: "scholar", code: normalizeScholarCode(code) };
  }
  const schShort = code.match(/^SCH-([A-Z0-9]{4})-([A-Z0-9]{4})$/);
  if (schShort) {
    return { kind: "scholar", code: `SCHOLAR-${schShort[1]}-${schShort[2]}` };
  }

  // VIP pilot (PREFIX-VIP30).
  const vip = normalizeVipCode(code);
  if (vip) return { kind: "vip", code: vip };

  // Owner master code binds the teacher role (existing behaviour).
  if (isOwnerMasterCode(code)) {
    return { kind: "role", code, role: "teacher" };
  }

  // Existing school role code formats — the role is in the code.
  const roleCode = parseRoleCode(code);
  if (roleCode?.role) {
    return { kind: "role", code, role: roleCode.role };
  }

  // Dec 11 aliases: STU-/TCH-/ADM-/TECH-… (role named by prefix;
  // the remainder must look like a code body, and the server still
  // verifies the exact code before any role binds).
  const aliasRole = roleForAliasCode(code);
  if (aliasRole) {
    return { kind: "role", code, role: aliasRole };
  }

  return { kind: "invalid", message: SIGNUP_CODE_INVALID_MESSAGE };
}

// ---------------------------------------------------------------------------
// Pending sign-up code: typed/scanned before the account exists
// (or while email confirmation is pending) — kept on this device
// so the code is never lost through the sign-up flow, and applied
// the moment the account is signed in. Same trust level as the
// pending Scholar code / verified-trial-code handoffs: the server
// re-verifies before anything binds.
// ---------------------------------------------------------------------------

export const PENDING_SIGNUP_CODE_KEY = "studysmart-pending-signup-code-v1";
export const PENDING_SIGNUP_CODE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type PendingSignupCode = {
  code: string;
  kind: "scholar" | "role" | "vip";
  role?: OnboardingRole;
};

type StorageLike = {
  getItem: (k: string) => string | null;
  setItem: (k: string, v: string) => void;
  removeItem: (k: string) => void;
} | null;

export function savePendingSignupCode(
  storage: StorageLike,
  pending: PendingSignupCode,
  now: number = Date.now(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(
      PENDING_SIGNUP_CODE_KEY,
      JSON.stringify({ ...pending, at: now }),
    );
    return true;
  } catch {
    return false;
  }
}

export function readPendingSignupCode(
  storage: StorageLike,
  now: number = Date.now(),
): PendingSignupCode | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PENDING_SIGNUP_CODE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingSignupCode> & {
      at?: unknown;
    };
    // Expired (>24h), future-dated, or tampered copies are
    // cleared, never returned: a stale scan must not bind later.
    const discard = () => {
      clearPendingSignupCode(storage);
      return null;
    };
    if (typeof parsed.code !== "string" || !parsed.code.trim()) return discard();
    if (
      parsed.kind !== "scholar" &&
      parsed.kind !== "role" &&
      parsed.kind !== "vip"
    )
      return discard();
    if (
      typeof parsed.at !== "number" ||
      now - parsed.at > PENDING_SIGNUP_CODE_MAX_AGE_MS ||
      parsed.at > now
    )
      return discard();
    // Re-parse: a tampered/stale copy must still be a real shape.
    const reparsed = parseSignupCode(parsed.code);
    if (reparsed.kind === "invalid") return discard();
    return reparsed.kind === "role"
      ? { code: reparsed.code, kind: "role", role: reparsed.role }
      : { code: reparsed.code, kind: reparsed.kind };
  } catch {
    clearPendingSignupCode(storage);
    return null;
  }
}

export function clearPendingSignupCode(storage: StorageLike): void {
  try {
    storage?.removeItem(PENDING_SIGNUP_CODE_KEY);
  } catch {
    // Already gone or unwritable.
  }
}
