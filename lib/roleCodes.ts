/**
 * School role codes — sign-up/onboarding rewrite (Wave 8, Dec 6 2026).
 *
 * One shared code per school per onboarding role (Student, Teacher,
 * Administration, Tech Department), generated when a pilot or
 * subscription is activated. A user types their school's code for
 * their role at sign-up and lands in the right portal.
 *
 * HONEST LIMIT — READ THIS FIRST: these codes are a lightweight gate
 * like the access codes in lib/accessCodes.ts, NOT real
 * authentication. The shared codes are meant to be handed out to a
 * whole school (they are not secrets), so they must never be treated
 * as a security boundary. Teacher access is still governed by school
 * membership/roles — a code only routes the user into onboarding;
 * the server route verifies the code against the school_role_codes
 * table (migration 0037) and writes the membership. If a shared code
 * leaks, the School Admin regenerates it — no other change is needed.
 *
 * RECONCILIATION (Dec 6 spec): the shared role-code system is
 * canonical. For TEACHERS additionally accept (a) permanent numbered
 * per-teacher codes and (b) freetrial codes — both are recognised
 * here by FORMAT only; whether one is still valid / unexpired is
 * checked server-side against the database, never in this module.
 *
 * Code formats (all case-insensitive on input, stored upper-case):
 *   shared      {PREFIX}-{ROLE}-{4 random digits}  e.g. MENLO-STUDENT-7392
 *   permanent   {PREFIX}-TEACHER-{3 digits}        e.g. MENLO-TEACHER-014
 *   freetrial   FREETRIAL-{PREFIX}-{3 digits}      e.g. FREETRIAL-MENLO-001
 * ROLE word: STUDENT / TEACHER / ADMIN / TECH. PREFIX comes from
 * schoolCodePrefix in lib/school.ts (2–12 alphanumerics).
 *
 * Owner master code TEACH-ROCKET-4821 (lib/accessCodes.ts) bypasses
 * all gates — see isOwnerMasterCode.
 */

import {
  ACCESS_CODE_TEACHER,
  constantTimeEqual,
  normalizeAccessCode,
} from "./accessCodes";

/** The four sign-up/onboarding roles. "administration" is the
 *  onboarding name for the membership role "school_admin"; see
 *  onboardingRoleToMembershipRole. */
export type OnboardingRole =
  | "student"
  | "teacher"
  | "administration"
  | "tech_department";

/** Which flavour of role code a string is, by format alone. */
export type RoleCodeKind = "shared" | "permanent" | "freetrial";

/** The ROLE word inside a shared code, per onboarding role. */
export const ROLE_CODE_WORDS: Record<OnboardingRole, string> = {
  student: "STUDENT",
  teacher: "TEACHER",
  administration: "ADMIN",
  tech_department: "TECH",
};

const ROLE_WORD_TO_ROLE: Record<string, OnboardingRole> = {
  STUDENT: "student",
  TEACHER: "teacher",
  ADMIN: "administration",
  TECH: "tech_department",
};

/** Human label for the code a user is asked to type, per role. */
export const ROLE_CODE_LABELS: Record<OnboardingRole, string> = {
  student: "School Student Code",
  teacher: "School Teacher Code",
  administration: "School Administration Code",
  tech_department: "School Tech Department Code",
};

/** A shared code is PREFIX-ROLE-4DIGITS; a permanent teacher code
 *  is PREFIX-TEACHER-3DIGITS; a freetrial code is
 *  FREETRIAL-PREFIX-3DIGITS. PREFIX is 2–12 alphanumerics. The
 *  digit counts are what tell the three formats apart. */
const SHARED_CODE_RE =
  /^([A-Z0-9]{2,12})-(STUDENT|TEACHER|ADMIN|TECH)-(\d{4})$/;
const PERMANENT_TEACHER_CODE_RE = /^([A-Z0-9]{2,12})-TEACHER-(\d{3})$/;
const FREETRIAL_CODE_RE = /^FREETRIAL-([A-Z0-9]{2,12})-(\d{3})$/;

/** Normalise a school prefix the way schoolCodePrefix produces it:
 *  upper-case alphanumerics, at most 12 chars. Throws when nothing
 *  usable is left (a prefix shorter than 2 chars cannot appear in a
 *  valid code — see the format regexes above). */
function normalizeRoleCodePrefix(prefix: string): string {
  const clean = prefix
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 12);
  if (clean.length < 2) {
    throw new Error(
      "roleCodes: school prefix must be 2–12 alphanumerics " +
        "(derive it with schoolCodePrefix in lib/school.ts).",
    );
  }
  return clean;
}

/**
 * Random decimal digits — same pattern as generateVipCodeBatch in
 * lib/schoolCodes.ts: crypto.getRandomValues where available, with a
 * Math.random fallback (role codes are not secrets, so the fallback
 * is acceptable here, as it is there).
 */
function randomDigits(count: number): string {
  const bytes = new Uint8Array(count);
  const cryptoObj =
    typeof globalThis !== "undefined"
      ? (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto
      : undefined;
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = "";
  for (const b of bytes) out += String(b % 10);
  return out;
}

/**
 * The shared code for one role at one school, e.g.
 * roleCodeForSchool("MENLO", "student") → "MENLO-STUDENT-7392"
 * (digits random each call). Throws on an unusable prefix.
 */
export function roleCodeForSchool(
  prefix: string,
  role: OnboardingRole,
): string {
  const cleanPrefix = normalizeRoleCodePrefix(prefix);
  return `${cleanPrefix}-${ROLE_CODE_WORDS[role]}-${randomDigits(4)}`;
}

/**
 * All four shared codes for one school. Distinct by construction —
 * the ROLE word differs per code — but the set is checked anyway so
 * a caller never receives two identical codes.
 */
export function generateRoleCodesForSchool(
  prefix: string,
): Record<OnboardingRole, string> {
  const roles: OnboardingRole[] = [
    "student",
    "teacher",
    "administration",
    "tech_department",
  ];
  const codes = {} as Record<OnboardingRole, string>;
  const seen = new Set<string>();
  for (const role of roles) {
    let code = roleCodeForSchool(prefix, role);
    let guard = 0;
    while (seen.has(code)) {
      if (++guard > 100) {
        throw new Error(
          "generateRoleCodesForSchool: could not generate distinct codes — try a different prefix.",
        );
      }
      code = roleCodeForSchool(prefix, role);
    }
    seen.add(code);
    codes[role] = code;
  }
  return codes;
}

/** Format-only parse of a role code. Case-insensitive, trims
 *  whitespace. Returns null for anything that is not one of the
 *  three formats above. `role` is always set for a recognised
 *  format (null only in the type, for a future kind with no role);
 *  `number` is the trailing digit run ("7392", "014", "001"). */
export function parseRoleCode(input: string): {
  kind: RoleCodeKind;
  role: OnboardingRole | null;
  prefix: string;
  number: string;
} | null {
  const code = input.trim().toUpperCase();
  if (!code) return null;
  let match = code.match(SHARED_CODE_RE);
  if (match) {
    return {
      kind: "shared",
      role: ROLE_WORD_TO_ROLE[match[2]],
      prefix: match[1],
      number: match[3],
    };
  }
  match = code.match(PERMANENT_TEACHER_CODE_RE);
  if (match) {
    return {
      kind: "permanent",
      role: "teacher",
      prefix: match[1],
      number: match[2],
    };
  }
  match = code.match(FREETRIAL_CODE_RE);
  if (match) {
    return {
      kind: "freetrial",
      role: "teacher",
      prefix: match[1],
      number: match[2],
    };
  }
  return null;
}

/** True when the input is a permanent-teacher-code format
 *  (PREFIX-TEACHER-NNN, exactly 3 digits). Format only — validity
 *  is checked server-side against the database. */
export function isPermanentTeacherCode(input: string): boolean {
  return parseRoleCode(input)?.kind === "permanent";
}

/** True when the input is a freetrial-code format
 *  (FREETRIAL-PREFIX-NNN, exactly 3 digits). Format only — expiry
 *  is checked server-side against the database. */
export function isFreetrialCode(input: string): boolean {
  return parseRoleCode(input)?.kind === "freetrial";
}

/**
 * True when a teacher's typed code is acceptable by format/value:
 * it equals the school's shared teacher code, OR it is a
 * permanent-teacher-code format, OR it is a freetrial-code format.
 *
 * Permanent/freetrial codes are accepted here on FORMAT alone —
 * whether that numbered code exists for this school and (for
 * freetrial) has not expired is checked server-side against the
 * school_role_codes table, NOT here. A shared code for any other
 * role (e.g. a student code) is false, as is any other string.
 */
export function teacherCodeMatches(
  input: string,
  sharedTeacherCode: string | null,
): boolean {
  const code = input.trim().toUpperCase();
  if (!code) return false;
  if (sharedTeacherCode) {
    const shared = sharedTeacherCode.trim().toUpperCase();
    if (shared && constantTimeEqual(code, shared)) return true;
  }
  const parsed = parseRoleCode(code);
  return parsed?.kind === "permanent" || parsed?.kind === "freetrial";
}

/**
 * True when `code` is the right code for `role` at this school:
 * the shared code for that role must match exactly — except for
 * teachers, who are additionally accepted on a permanent or
 * freetrial format (see teacherCodeMatches). A missing shared code
 * for the role never matches (fail-closed).
 */
export function roleCodeMatchesRole(
  code: string,
  role: OnboardingRole,
  sharedCodes: Partial<Record<OnboardingRole, string>>,
): boolean {
  const input = code.trim().toUpperCase();
  if (!input) return false;
  if (role === "teacher") {
    return teacherCodeMatches(input, sharedCodes.teacher ?? null);
  }
  const shared = sharedCodes[role];
  if (!shared) return false;
  return constantTimeEqual(input, shared.trim().toUpperCase());
}

/** Where a signed-in user lands after onboarding, per role. */
export function roleRoute(
  role: OnboardingRole,
): "/" | "/school-admin" | "/school-admin/executive" | "/school-admin/tech" {
  switch (role) {
    case "student":
      return "/";
    case "teacher":
      return "/school-admin";
    case "administration":
      return "/school-admin/executive";
    case "tech_department":
      return "/school-admin/tech";
  }
}

/** True only for the owner master code TEACH-ROCKET-4821
 *  (lib/accessCodes.ts) — case-insensitive, trimmed. Bypasses all
 *  role-code gates; the onboarding server route checks this first. */
export function isOwnerMasterCode(input: string): boolean {
  const code = normalizeAccessCode(input);
  if (!code) return false;
  return constantTimeEqual(code, ACCESS_CODE_TEACHER);
}

/**
 * The membership-level role a successfully onboarded user gets.
 * "administration" stays "school_admin" at membership level (the
 * membership table has no "administration" role); "tech_department"
 * is its own membership role (migration 0037 widens the check).
 */
export function onboardingRoleToMembershipRole(
  role: OnboardingRole,
): "school_admin" | "teacher" | "student" | "tech_department" {
  switch (role) {
    case "administration":
      return "school_admin";
    case "teacher":
      return "teacher";
    case "student":
      return "student";
    case "tech_department":
      return "tech_department";
  }
}

/** Label shown where the user is asked to type their code, e.g.
 *  "School Student Code". */
export function roleCodeLabel(role: OnboardingRole): string {
  return ROLE_CODE_LABELS[role];
}
