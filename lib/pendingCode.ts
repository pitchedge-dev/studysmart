/**
 * Pending scanned/typed code through sign-in (Wave 43 Job H).
 *
 * A code scanned or typed BEFORE login — a class code from a
 * teacher's projected QR, a school role code (the
 * {PREFIX}-STUDENT/TEACHER/ADMIN/TECH/PRINCIPAL-NNNN shapes and
 * the STU-/TCH-/ADM-/TECH- aliases), a Scholar code, a VIP pilot
 * code — must survive the sign-in redirect and bind automatically
 * once the account is signed in:
 *
 *   scan/type → saved pending (localStorage, 24h expiry) AND
 *   carried in the URL (?classCode=… / ?code=…) so the OAuth
 *   redirect round-trips it even if storage is cleared →
 *   sign in with email today, Google when a parent connects it
 *   (the button stays honestly "not connected yet" until then —
 *   persistence is built, sign-in is never faked) → the pending
 *   code binds through the SAME server verification as a code
 *   entered signed-in; an invalid code never binds, is cleared,
 *   and the server's plain reason is shown. A network failure
 *   keeps the code pending for the next attempt instead of
 *   losing it.
 *
 * Class-code format, checked against the codebase: there is no
 * CLS-XXXXXX format anywhere — class codes are teacher-named
 * tokens (ALGEBRA-P2, BIO-HONORS; lib/classCodes.ts, 3–24 chars
 * of A–Z/0–9/hyphens), and every display shows that shape. A
 * CLS-… token still parses as a class code if a school ever
 * issues one, because it fits the real class-code format.
 *
 * Pure logic, injected storage/clock — unit tested in
 * lib/pendingCode.test.ts. Run: npx tsx that file.
 */

import { normalizeClassCode } from "./classCodes";
import {
  extractCodeFromQrText,
  parseSignupCode,
  type PendingSignupCode,
} from "./signupCode";
import type { OnboardingRole } from "./roleCodes";

export type PendingCode =
  | { kind: "class"; code: string }
  | { kind: "scholar"; code: string }
  | { kind: "vip"; code: string }
  | { kind: "role"; code: string; role: OnboardingRole };

export const PENDING_CLASS_CODE_KEY = "studysmart-pending-class-code-v1";
export const PENDING_CODE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type PendingCodeStorage = {
  getItem: (k: string) => string | null;
  setItem: (k: string, v: string) => void;
  removeItem: (k: string) => void;
} | null;

export const PENDING_CODE_INVALID_MESSAGE =
  "That code doesn't look right — check it and try again. Class codes look like ALGEBRA-P2, school codes like MENLO-TEACHER-4821, Scholar codes like SCHOLAR-ABCD-1234.";

/**
 * Parse a scanned QR payload or a typed code into the pending
 * shape. URL payloads unwrap: ?classCode= is a class code,
 * ?code= / ?join= recurse into the value. Bare text tries the
 * sign-up code shapes first (role/Scholar/VIP — so STU-… is a
 * student role code, never a class), then the class-code format.
 * Format only: the server still verifies before anything binds.
 */
export function parsePendingCode(
  input: string,
): PendingCode | { kind: "invalid"; message: string } {
  const raw = (input ?? "").trim();
  if (!raw) return { kind: "invalid", message: "Enter a code first." };
  try {
    const url = new URL(raw);
    const classCode = url.searchParams.get("classCode");
    if (classCode && classCode.trim()) {
      const normalized = normalizeClassCode(classCode);
      return normalized
        ? { kind: "class", code: normalized }
        : { kind: "invalid", message: PENDING_CODE_INVALID_MESSAGE };
    }
  } catch {
    // Not a URL — fall through to the bare-code parse.
  }
  const extracted = extractCodeFromQrText(raw);
  if (!extracted) return { kind: "invalid", message: PENDING_CODE_INVALID_MESSAGE };
  const signup = parseSignupCode(extracted);
  if (signup.kind !== "invalid") return signup;
  const classCode = normalizeClassCode(extracted);
  if (classCode) return { kind: "class", code: classCode };
  return { kind: "invalid", message: PENDING_CODE_INVALID_MESSAGE };
}

/** The pending code a landing URL carries, if any: ?classCode=
 *  (class QR) or ?code= (role/Scholar QR + OAuth round-trip). */
export function pendingCodeFromUrl(search: string): PendingCode | null {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return null;
  }
  const classCode = params.get("classCode");
  if (classCode) {
    const parsed = parsePendingCode(
      `https://placeholder.invalid/?classCode=${encodeURIComponent(classCode)}`,
    );
    return parsed.kind === "invalid" ? null : parsed;
  }
  const code = params.get("code");
  if (code) {
    // ?code= is also the OAuth provider's own return param
    // (Supabase PKCE): only a value that parses as a real
    // role/Scholar/VIP code is ours — anything else is left
    // untouched for the auth client, never saved or stripped.
    // Class codes ride ?classCode=, never ?code=.
    const parsed = parseSignupCode(code);
    return parsed.kind === "invalid" ? null : parsed;
  }
  return null;
}

/** The URL param that carries this pending code through a
 *  redirect: class codes keep their established ?classCode=
 *  param, everything else rides ?code=. */
export function pendingCodeUrlParam(pending: PendingCode): {
  name: "classCode" | "code";
  value: string;
} {
  return pending.kind === "class"
    ? { name: "classCode", value: pending.code }
    : { name: "code", value: pending.code };
}

/**
 * The OAuth redirect target: the site origin plus the pending
 * code param, so the code round-trips through the provider
 * redirect in the URL as well as in localStorage. No pending
 * code (or an unusable origin) keeps the plain origin behaviour.
 */
export function pendingCodeRedirectUrl(
  origin: string,
  pending: PendingCode | null,
): string {
  if (!pending) return origin;
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return origin;
    const param = pendingCodeUrlParam(pending);
    url.searchParams.set(param.name, param.value);
    return url.toString();
  } catch {
    return origin;
  }
}

/** Remove the code params from a landing URL once the code is
 *  safely pending in storage, so a reload never re-binds or
 *  re-opens sign-in. Other params (section, role…) are kept. */
export function stripPendingCodeParams(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete("classCode");
    parsed.searchParams.delete("code");
    return parsed.toString();
  } catch {
    return url;
  }
}

// ---------------------------------------------------------------------------
// Class-code pending store (role/Scholar/VIP pending already lives
// in lib/signupCode.ts; this is the class half, same contract).
// ---------------------------------------------------------------------------

export function savePendingClassCode(
  storage: PendingCodeStorage,
  code: string,
  now: number = Date.now(),
): boolean {
  const normalized = normalizeClassCode(code);
  if (!storage || !normalized) return false;
  try {
    storage.setItem(
      PENDING_CLASS_CODE_KEY,
      JSON.stringify({ code: normalized, at: now }),
    );
    return true;
  } catch {
    return false;
  }
}

/** The pending class code, or null. Expired (>24h) and tampered
 *  copies are cleared, never returned — a stale scan must not
 *  bind a class a day later. */
export function readPendingClassCode(
  storage: PendingCodeStorage,
  now: number = Date.now(),
): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PENDING_CLASS_CODE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { code?: unknown; at?: unknown };
    const code =
      typeof parsed.code === "string" ? normalizeClassCode(parsed.code) : null;
    const expired =
      typeof parsed.at !== "number" ||
      now - parsed.at > PENDING_CODE_MAX_AGE_MS ||
      parsed.at > now;
    if (!code || expired) {
      clearPendingClassCode(storage);
      return null;
    }
    return code;
  } catch {
    clearPendingClassCode(storage);
    return null;
  }
}

export function clearPendingClassCode(storage: PendingCodeStorage): void {
  try {
    storage?.removeItem(PENDING_CLASS_CODE_KEY);
  } catch {
    // Already gone or unwritable.
  }
}

/** Save any pending code to its store. Returns false when the
 *  device could not keep it (the caller says so plainly). */
export function savePendingCode(
  storage: PendingCodeStorage,
  pending: PendingCode,
  saveSignup: (pending: PendingSignupCode) => boolean,
  now: number = Date.now(),
): boolean {
  if (pending.kind === "class") {
    return savePendingClassCode(storage, pending.code, now);
  }
  return saveSignup(
    pending.kind === "role"
      ? { code: pending.code, kind: "role", role: pending.role }
      : { code: pending.code, kind: pending.kind },
  );
}

// ---------------------------------------------------------------------------
// Bind decision: what happens to a pending code right now.
// ---------------------------------------------------------------------------

export type PendingBindDecision =
  | { action: "none" }
  | { action: "wait-for-sign-in"; pending: PendingCode }
  | { action: "bind"; pending: PendingCode };

export function decidePendingBind(input: {
  pending: PendingCode | null;
  signedIn: boolean;
}): PendingBindDecision {
  if (!input.pending) return { action: "none" };
  return input.signedIn
    ? { action: "bind", pending: input.pending }
    : { action: "wait-for-sign-in", pending: input.pending };
}

/**
 * What to do with the pending copy after a bind attempt: a final
 * server answer (bound, or refused with a plain reason) clears
 * it — an invalid code is never retried or bound — while a
 * network failure keeps it pending for the next attempt.
 */
export function pendingAfterBindAttempt(outcome: {
  ok: boolean;
  networkError?: boolean;
}): "clear" | "keep" {
  return outcome.networkError ? "keep" : "clear";
}
