/**
 * Google Sign-In + access security routing (Wave 15 Job 1, Dec 7 2026).
 *
 * THE ACCESS SECURITY RULE (user spec, section 6) governs every
 * routing decision in this module: a school-style email (.edu /
 * .org / district domain) does NOT by itself grant premium or
 * School Plan access. School portals unlock ONLY when the domain
 * (or the Google Workspace hosted domain) matches a school in the
 * verified active database — an active paid Stripe School Plan OR
 * an active 30-Day VIP Pilot — OR the user holds a verified active
 * School Role Code (STU-/TCH-/ADM-/TECH-) or VIP Pilot Code
 * (-VIP30), i.e. an approved membership on such a school.
 * Unregistered school emails get the standard Free plan (2 guides/
 * week, 4 Homework Helper problems/day, 10 Battle Arena games/
 * week) unless they upgrade to Scholar, plus the banner below.
 *
 * Pure logic, no Supabase, no React — tested in
 * lib/googleSchoolAccess.test.ts. The database reads (domain match,
 * membership) live in the callers (lib/schoolSupabase.ts,
 * app/api/school/detect/route.ts); this module only decides.
 */

import {
  emailDomain,
  isSchoolPlanActive,
  normalizeDomain,
  PILOT_MAX_TEACHERS,
  type RegisteredSchool,
  type SchoolRole,
} from "./school";

/** Exact banner shown in profile/settings when a school-style
 *  email has no active School Plan behind it. The wording is the
 *  user's, verbatim — do not rephrase it. */
export const UNREGISTERED_SCHOOL_BANNER =
  "Your school doesn't have an active StudySMART School Plan yet—enter a School Role Code if your school provided one, or share our school partner link with your teacher/principal!";

// ---------------------------------------------------------------------------
// Google profile extraction.
// ---------------------------------------------------------------------------

/** What Google sign-in gives us, mapped from the Supabase session —
 *  nothing invented: every field comes from the provider's own
 *  user_metadata (or the identity data Supabase stores for it).
 *  `fullName` / `avatarUrl` are null when Google did not supply
 *  them; callers fall back to the username / initials, never a
 *  guessed name or picture. */
export type GoogleProfile = {
  /** Google full_name (or name) — the display name. */
  fullName: string | null;
  email: string | null;
  /** Google avatar_url (or picture). */
  avatarUrl: string | null;
  /** Google Workspace hosted domain (hd) — the school's Workspace
   *  domain, which can differ from the email domain's suffix and
   *  is the authoritative domain for school routing when present. */
  hostedDomain: string | null;
};

type GoogleUserLike = {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
  identities?: Array<{
    identity_data?: Record<string, unknown> | null;
  }> | null;
};

function metaString(
  meta: Record<string, unknown> | null | undefined,
  ...keys: string[]
): string | null {
  if (!meta) return null;
  for (const key of keys) {
    const value = meta[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim();
    }
  }
  return null;
}

/**
 * Map a Supabase user (after Google OAuth sign-in) to the Google
 * profile fields the app stores. Email domain and hosted domain
 * are both extracted here so the router can check either: the hd
 * claim is the Workspace domain Google asserts, and wins over the
 * plain email domain when both are present and differ.
 */
export function extractGoogleProfile(
  user: GoogleUserLike | null | undefined
): GoogleProfile {
  if (!user) {
    return { fullName: null, email: null, avatarUrl: null, hostedDomain: null };
  }
  const meta = user.user_metadata ?? null;
  const email =
    typeof user.email === "string" && user.email.trim() !== ""
      ? user.email.trim()
      : metaString(meta, "email");
  // hd lives in the identity data Supabase stores per provider;
  // some Supabase versions also copy it into user_metadata.
  let hostedDomain = metaString(meta, "hd");
  if (!hostedDomain && Array.isArray(user.identities)) {
    for (const identity of user.identities) {
      const hd = metaString(identity.identity_data, "hd");
      if (hd) {
        hostedDomain = hd;
        break;
      }
    }
  }
  return {
    fullName: metaString(meta, "full_name", "name"),
    email,
    avatarUrl: metaString(meta, "avatar_url", "picture"),
    hostedDomain: hostedDomain ? normalizeDomain(hostedDomain) : null,
  };
}

// ---------------------------------------------------------------------------
// School-style domains + the banner.
// ---------------------------------------------------------------------------

/**
 * True when a domain looks like a school's: .edu / .org, a K-12
 * district domain, or an academic (.ac.*) domain. This only decides
 * whether the unregistered-school banner applies — it NEVER grants
 * access (see resolveGoogleSchoolAccess).
 */
export function isSchoolStyleDomain(domain: string | null | undefined): boolean {
  if (!domain) return false;
  const d = normalizeDomain(domain);
  if (d.endsWith(".edu") || d.endsWith(".org")) return true;
  if (d.includes(".k12.")) return true;
  if (/\.ac\.[a-z]{2}$/.test(d)) return true;
  return false;
}

/**
 * Whether the unregistered-school banner belongs in
 * profile/settings: the user's email is school-style AND they do
 * not currently have active School Plan access. A Scholar with a
 * .edu email still sees it — the banner is about their school not
 * having a plan, not about their own plan.
 */
export function shouldShowUnregisteredSchoolBanner(input: {
  email: string | null | undefined;
  /** True when the user currently has active School Plan access
   *  (verified active school, any route in). */
  hasActiveSchoolAccess: boolean;
}): boolean {
  if (input.hasActiveSchoolAccess) return false;
  return isSchoolStyleDomain(emailDomain(input.email));
}

// ---------------------------------------------------------------------------
// Pilot teacher seat cap.
// ---------------------------------------------------------------------------

/** Teacher membership rows that occupy a pilot seat: approved and
 *  pending teachers count; rejected requests do not. */
export function countPilotTeachers(
  memberships: Array<{ role: string; status: string }>
): number {
  return (memberships ?? []).filter(
    (m) => m.role === "teacher" && m.status !== "rejected"
  ).length;
}

/**
 * May one more teacher join this pilot school? The 5th teacher is
 * allowed (count 4 → allowed, 4 seats left becomes 0 after they
 * join); the 6th is blocked (count 5 → not allowed). Paid schools
 * never call this — the cap is pilot-only.
 */
export function pilotTeacherSeatCheck(teacherCount: number): {
  allowed: boolean;
  /** Seats still free before this join (0 when the cap is hit). */
  remaining: number;
} {
  const count = Math.max(0, Math.floor(teacherCount));
  return {
    allowed: count < PILOT_MAX_TEACHERS,
    remaining: Math.max(0, PILOT_MAX_TEACHERS - count),
  };
}

// ---------------------------------------------------------------------------
// The routing decision table.
// ---------------------------------------------------------------------------

export type SchoolAccessDecision =
  | {
      outcome: "school";
      school: RegisteredSchool;
      role: SchoolRole;
      /** Where the user lands after sign-in. */
      route: "/school-admin" | "school-student";
    }
  | {
      outcome: "free";
      /** Why the user is on Free — never a guess, always the
       *  check that failed. */
      reason:
        | "unregistered-domain"
        | "pilot-expired"
        | "subscription-lapsed"
        | "no-school-domain";
      /** The banner belongs in profile/settings when true. */
      showBanner: boolean;
    };

export type SchoolAccessInput = {
  /** The signed-in user's email (Google or otherwise). */
  email: string | null | undefined;
  /** Google Workspace hosted domain (hd), when Google supplied
   *  one — checked alongside the email domain. */
  hostedDomain?: string | null | undefined;
  /** School matched by email domain or hosted domain, if any. */
  domainSchool?: RegisteredSchool | null;
  /** School the user holds an approved membership on (verified
   *  role code / VIP code path), if any — this is the override:
   *  it grants access even when the email domain matches nothing. */
  membershipSchool?: RegisteredSchool | null;
  /** The membership role, when one exists. */
  membershipRole?: SchoolRole | null;
  now?: Date;
};

/**
 * Decide where a signed-in user lands — the one place the access
 * security rule is enforced in pure form. Precedence:
 *   1. An approved membership on a VERIFIED ACTIVE school wins,
 *      even for an unregistered email domain (the role-code /
 *      VIP-code override).
 *   2. A domain/hd match on a VERIFIED ACTIVE school wins.
 *   3. A matched school whose plan is NOT active (expired pilot,
 *      lapsed subscription) → Free, with the banner when the
 *      domain is school-style.
 *   4. No match, school-style domain → Free + banner.
 *   5. No match, ordinary domain → Free, no banner.
 * A membership on an expired pilot does NOT override expiry: the
 * pilot is over, so the account reverts to Free limits.
 */
export function resolveGoogleSchoolAccess(
  input: SchoolAccessInput
): SchoolAccessDecision {
  const now = input.now ?? new Date();
  const emailDom = emailDomain(input.email);
  const schoolStyle =
    isSchoolStyleDomain(emailDom) ||
    isSchoolStyleDomain(input.hostedDomain);
  const effectiveSchool = input.membershipSchool ?? input.domainSchool ?? null;

  if (effectiveSchool && isSchoolPlanActive(effectiveSchool, now)) {
    const role: SchoolRole = input.membershipRole ?? "student";
    return {
      outcome: "school",
      school: effectiveSchool,
      role,
      route: role === "student" ? "school-student" : "/school-admin",
    };
  }
  if (effectiveSchool) {
    const reason =
      effectiveSchool.subscriptionStatus === "pilot"
        ? "pilot-expired"
        : "subscription-lapsed";
    return { outcome: "free", reason, showBanner: schoolStyle };
  }
  if (schoolStyle) {
    return { outcome: "free", reason: "unregistered-domain", showBanner: true };
  }
  return { outcome: "free", reason: "no-school-domain", showBanner: false };
}
