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
 * ROLE word: STUDENT / TEACHER / ADMIN / TECH / PRINCIPAL. A
 * principal is the school's administrator, so there is no separate
 * Principal role in the codebase: a PRINCIPAL code grants the
 * Administration role (roleRoute → /school-admin/executive, the
 * same portal the Admin code uses). It is a distinct WORD, not a
 * distinct role — the stored row still says role 'administration'
 * (kind 'principal', migration 0053, so it never collides with the
 * school's single shared ADMIN row under the partial unique index
 * on (school_id, role) for kind = 'shared'). PREFIX comes from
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
import { isPilotActive, PILOT_DAYS } from "./school";

/** The five sign-up/onboarding roles. "administration" is the
 *  onboarding name for the membership role "school_admin"; see
 *  onboardingRoleToMembershipRole. */
export type OnboardingRole =
  | "student"
  | "teacher"
  | "music_teacher"
  | "administration"
  | "tech_department";

/** Type guard for the four onboarding roles — one shared check so
 *  the wizard, /api/onboarding/complete, /api/school/detect and the
 *  local-choice mirror can never disagree about what a role is. */
export function isOnboardingRole(value: unknown): value is OnboardingRole {
  return (
    typeof value === "string" &&
    (
      ["student", "teacher", "music_teacher", "administration", "tech_department"] as string[]
    ).includes(value)
  );
}

/** Which flavour of role code a string is, by format alone. */
export type RoleCodeKind = "shared" | "permanent" | "freetrial";

/** The ROLE word inside a shared code, per onboarding role. */
export const ROLE_CODE_WORDS: Record<OnboardingRole, string> = {
  student: "STUDENT",
  teacher: "TEACHER",
  music_teacher: "MUSIC",
  administration: "ADMIN",
  tech_department: "TECH",
};

const ROLE_WORD_TO_ROLE: Record<string, OnboardingRole> = {
  STUDENT: "student",
  TEACHER: "teacher",
  MUSIC: "music_teacher",
  ADMIN: "administration",
  TECH: "tech_department",
  // Wave 30 Job B — Principal: a principal is the school's
  // administrator, so the PRINCIPAL word maps to the Administration
  // role (same portal, same membership role "school_admin"). The
  // verify route and the membership helper both compare the stored
  // row's role against the requested role, and a principal row is
  // stored with role 'administration', so a principal code typed
  // for role "administration" verifies exactly like an ADMIN code.
  PRINCIPAL: "administration",
};

/** The ROLE word a principal code carries: {PREFIX}-PRINCIPAL-NNNN
 *  (Wave 30 Job B). Distinct from ADMIN so a school can hand its
 *  principal a code that reads as theirs, while granting the same
 *  Administration role. */
export const PRINCIPAL_CODE_WORD = "PRINCIPAL";

/** Human label for the code a user is asked to type, per role. */
export const ROLE_CODE_LABELS: Record<OnboardingRole, string> = {
  student: "School Student Code",
  teacher: "School Teacher Code",
  music_teacher: "School Music Teacher Code",
  administration: "School Administration Code",
  tech_department: "School Tech Department Code",
};

/**
 * Plain role names, per role — the wizard's success screen
 * ("You're set up as Teacher at …") and the in-app role-code
 * entry in the Your Account modal (Wave 18 Job A) share these
 * so the two surfaces can never drift apart.
 */
export const ROLE_LABELS: Record<OnboardingRole, string> = {
  student: "Student",
  teacher: "Teacher",
  music_teacher: "Music Teacher",
  administration: "Administration",
  tech_department: "Tech Department",
};

/**
 * Format illustration per role, shown as a code-input
 * placeholder so the user knows what a code looks like. These
 * are examples, not real codes — the school gives each user
 * their own code. Shared by the wizard and the in-app role-code
 * entry (Wave 18 Job A).
 */
export const ROLE_CODE_EXAMPLES: Record<OnboardingRole, string> = {
  student: "MENLO-STUDENT-7392",
  teacher: "MENLO-TEACHER-4821",
  music_teacher: "MENLO-MUSIC-4821",
  administration: "MENLO-ADMIN-1234",
  tech_department: "MENLO-TECH-1234",
};

/** A shared code is PREFIX-ROLE-4DIGITS; a permanent teacher code
 *  is PREFIX-TEACHER-3DIGITS; a freetrial code is
 *  FREETRIAL-PREFIX-3DIGITS. PREFIX is 2–12 alphanumerics. The
 *  digit counts are what tell the three formats apart. The ROLE
 *  word includes PRINCIPAL (Wave 30 Job B): a principal code is a
 *  shared administration code whose word reads PRINCIPAL, so it
 *  parses to role "administration" — there is no separate
 *  Principal role. */
const SHARED_CODE_RE =
  /^([A-Z0-9]{2,12})-(STUDENT|TEACHER|MUSIC|ADMIN|TECH|PRINCIPAL)-(\d{4})$/;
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
 * The principal code for one school, e.g.
 * principalCodeForSchool("MENLO") → "MENLO-PRINCIPAL-4821"
 * (digits random each call). A principal code grants the
 * Administration role — see PRINCIPAL_CODE_WORD above — so this
 * is the only generator that produces the PRINCIPAL word; the
 * administration generator still produces the ADMIN word.
 * Throws on an unusable prefix.
 */
export function principalCodeForSchool(prefix: string): string {
  const cleanPrefix = normalizeRoleCodePrefix(prefix);
  return `${cleanPrefix}-${PRINCIPAL_CODE_WORD}-${randomDigits(4)}`;
}

/**
 * All five shared codes for one school. Distinct by construction —
 * the ROLE word differs per code — but the set is checked anyway so
 * a caller never receives two identical codes.
 */
export function generateRoleCodesForSchool(
  prefix: string,
): Record<OnboardingRole, string> {
  const roles: OnboardingRole[] = [
    "student",
    "teacher",
    "music_teacher",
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
): "/" | "/music-teacher" | "/school-admin" | "/school-admin/executive" | "/school-admin/tech" {
  switch (role) {
    case "student":
      return "/";
    case "teacher":
      return "/school-admin";
    case "music_teacher":
      return "/music-teacher";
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

/** Role-alias prefixes (Dec 11 spec): STU-/TCH-/ADM-/TECH-… name
 *  the role in the prefix instead of the middle word. Format
 *  only — an alias binds a role only when that exact code is a
 *  stored school_role_codes row, verified server-side exactly
 *  like a shared code (Wave 39 Job C: the verify route used to
 *  reject alias shapes before the lookup, so a stored alias code
 *  could never verify at all). */
const ROLE_ALIAS_PREFIXES: Record<string, OnboardingRole> = {
  STU: "student",
  TCH: "teacher",
  MUS: "music_teacher",
  ADM: "administration",
  TECH: "tech_department",
  PRINCIPAL: "administration",
};

export function roleForAliasCode(input: string): OnboardingRole | null {
  const code = (input ?? "").trim().toUpperCase().replace(/\s+/g, "");
  const alias = code.match(
    /^(STU|TCH|MUS|ADM|TECH|PRINCIPAL)-([A-Z0-9][A-Z0-9-]{2,})$/,
  );
  return alias ? ROLE_ALIAS_PREFIXES[alias[1]] : null;
}

/**
 * The membership-level role a successfully onboarded user gets.
 * "administration" stays "school_admin" at membership level (the
 * membership table has no "administration" role); "tech_department"
 * is its own membership role (migration 0037 widens the check).
 */
export function onboardingRoleToMembershipRole(
  role: OnboardingRole,
): "school_admin" | "teacher" | "music_teacher" | "student" | "tech_department" {
  switch (role) {
    case "administration":
      return "school_admin";
    case "teacher":
      return "teacher";
    case "music_teacher":
      return "music_teacher";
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

// ---------------------------------------------------------------------------
// 30-day expiry (Wave 9 Item 3, Dec 6 2026).
//
// Two clocks, both 30 days:
//   - A freetrial code carries its own expiry: expires_at is set
//     30 days from issue when the row is created (see the Test
//     School seed — FREETRIAL-TEST-001, now() + 30 days), and the
//     code dies when that instant passes. A permanent teacher code
//     has no expiry (expires_at null) and never expires.
//   - A shared code has no per-row expiry (expires_at null); it
//     lives and dies with the school's pilot/subscription, read
//     live from the schools row at verification time: valid while
//     the subscription is 'active', or while the pilot is inside
//     its 30 days from pilot_redeemed_at. A pilot that was never
//     redeemed has no clock running yet — the codes stay valid
//     until activation starts the 30 days (this is what the Test
//     School seed codes rely on: Test School has no
//     pilot_redeemed_at). A lapsed subscription ('past_due' /
//     'cancelled') kills the codes.
// Expiry is enforced ONLY at verification time, server-side
// (app/api/onboarding/verify-role-code/route.ts) — never in this
// module's format checks, and never silently: an expired code is
// rejected with the honest reason below, never accepted and never
// swallowed into a generic "not recognised".
// ---------------------------------------------------------------------------

/** The instant a code issued at `issuedAt` stops working: 30 days
 *  later (PILOT_DAYS, lib/school.ts). `issuedAt` must parse as a
 *  date — callers pass real timestamps. */
export function roleCodeExpiresAt(issuedAt: Date | string): Date {
  const start = new Date(issuedAt).getTime();
  return new Date(start + PILOT_DAYS * 24 * 60 * 60 * 1000);
}

/** True when a code whose expiry instant is `expiresAt` is dead at
 *  `now`: the instant itself counts as expired (same boundary as
 *  the teacher-invite check in lib/teacherInviteCodes.ts). No
 *  expiry recorded (null/blank) means the code never expires this
 *  way; an unparseable expiry fails closed — treated as expired,
 *  never as open-ended. */
export function isRoleCodeExpired(
  expiresAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!expiresAt) return false;
  const at = new Date(expiresAt).getTime();
  if (Number.isNaN(at)) return true;
  return at <= now.getTime();
}

/** The honest rejection shown when a code has expired — the user
 *  is told it expired and who can give them a fresh one, never a
 *  bare "invalid". */
export const ROLE_CODE_EXPIRED_FREETRIAL_MESSAGE =
  "This free-trial code has expired — ask your school for a fresh code.";
export const ROLE_CODE_EXPIRED_PILOT_MESSAGE =
  "This code has expired — your school's 30-day free trial has ended. Ask your school's admin for a fresh code.";
export const ROLE_CODE_EXPIRED_SUBSCRIPTION_MESSAGE =
  "This code has expired — your school's subscription has ended. Ask your school's admin for a fresh code.";
export const ROLE_CODE_EXPIRED_GENERIC_MESSAGE =
  "This code has expired — ask your school's admin for a fresh code.";

/** Everything the expiry decision needs: the code row's kind +
 *  expires_at, and the school row's subscription status + pilot
 *  activation date. */
export type RoleCodeExpiryInput = {
  kind: RoleCodeKind;
  expiresAt: string | null;
  subscriptionStatus: string | null;
  pilotRedeemedAt: string | null;
};

/**
 * Null when the code is still valid at `now`, otherwise the honest
 * expiry reason to show the user. A per-row expiry kills any kind
 * first; then, for shared codes, the school's pilot/subscription
 * decides (see the section header). An unknown subscription status
 * (a school row the database should never produce) does not kill
 * the code on its own — the per-row expiry above still applies.
 */
export function roleCodeExpiryReason(
  input: RoleCodeExpiryInput,
  now: Date = new Date(),
): string | null {
  if (isRoleCodeExpired(input.expiresAt, now)) {
    return input.kind === "freetrial"
      ? ROLE_CODE_EXPIRED_FREETRIAL_MESSAGE
      : ROLE_CODE_EXPIRED_GENERIC_MESSAGE;
  }
  if (input.kind !== "shared") return null;
  const status = input.subscriptionStatus;
  if (status === "active") return null;
  if (status === "past_due" || status === "cancelled") {
    return ROLE_CODE_EXPIRED_SUBSCRIPTION_MESSAGE;
  }
  if (status === "pilot") {
    // No activation date yet: the 30-day clock has not started,
    // so the code is still valid (Test School seed codes).
    if (!input.pilotRedeemedAt) return null;
    return isPilotActive(input.pilotRedeemedAt, now)
      ? null
      : ROLE_CODE_EXPIRED_PILOT_MESSAGE;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Per-role trial buttons + deep links (Wave 9 Item 3, Dec 6 2026).
//
// /schools-partner shows one button per role (TRIAL_ROLE_BUTTONS,
// exact labels below). Each button deep-links to the MAIN
// make-an-account page — the site root, where the OnboardingWizard
// mounts — with the role as a query param the wizard reads on
// mount (roleFromQueryParam). No second sign-up page exists and
// none is built: the link is `/?role=<role>`.
// ---------------------------------------------------------------------------

/** The five per-role trial buttons on /schools-partner, in the
 *  order the page shows them. Labels are the user's exact wording. */
export const TRIAL_ROLE_BUTTONS: {
  role: OnboardingRole;
  label: string;
}[] = [
  { role: "student", label: "Students — activate your 30-day free trial" },
  { role: "teacher", label: "Teachers — activate your 30-day free trial" },
  {
    role: "music_teacher",
    label: "Music Teachers — activate your 30-day free trial",
  },
  {
    role: "administration",
    label: "Administration — activate your 30-day free trial",
  },
  {
    role: "tech_department",
    label: "Technology Department — activate your 30-day free trial",
  },
];

/** Deep link to the main make-an-account page with `role`
 *  preselected, e.g. onboardingLinkForRole("teacher") →
 *  "/?role=teacher". */
export function onboardingLinkForRole(role: OnboardingRole): string {
  return `/?role=${role}`;
}

/**
 * The role a make-an-account deep link preselects, from the raw
 * `role` query value. Strict: only the four exact role words count
 * (case-insensitive, trimmed) — "admin", "tech", "" and anything
 * else yield null, and the wizard then shows its normal role
 * picker instead of preselecting a wrong role.
 */
export function roleFromQueryParam(
  value: string | null | undefined,
): OnboardingRole | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if (
    v === "student" ||
    v === "teacher" ||
    v === "music_teacher" ||
    v === "administration" ||
    v === "tech_department"
  ) {
    return v;
  }
  return null;
}

/**
 * The notice the make-an-account page (OnboardingWizard, code
 * step) shows so nobody wonders where their code is. Wave 73:
 * the school was emailed ONE school code; entering it on
 * /schools-partner shows the four role codes. Built from
 * ROLE_CODE_LABELS so the four code names can never drift.
 */
export const EMAILED_CODES_NOTICE =
  `Your school was emailed one school code — entering it on our ` +
  `schools page shows the five codes, one for each role ` +
  `(${ROLE_CODE_LABELS.student}, ${ROLE_CODE_LABELS.teacher}, ` +
  `${ROLE_CODE_LABELS.music_teacher}, ` +
  `${ROLE_CODE_LABELS.administration}, ${ROLE_CODE_LABELS.tech_department}). ` +
  `Enter the code for your role below.`;
