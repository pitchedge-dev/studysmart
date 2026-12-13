/**
 * School SSO — pure logic (Wave 50 part A, Dec 12 2026).
 *
 * No Supabase, no React. The database reads/writes live in
 * app/api/school/sso/route.ts (school_sso_domains, migration 0079);
 * this module only decides:
 *
 *   1. Pending QR connect code — a code scanned/typed BEFORE sign-in
 *      (CLS-/STU-/TCH-/ADM-/TECH-/FAM-/SCH- prefixes) is kept in
 *      sessionStorage under PENDING_CONNECT_CODE_KEY so it survives
 *      the OAuth redirect in the same tab and can bind after sign-in
 *      through the SAME server verification as a code entered
 *      signed-in. Format only here: a well-formed prefix never grants
 *      anything by itself.
 *   2. Domain allowlist match — exact domain, or a SUBDOMAIN of an
 *      allowlisted domain (students.rivers.org matches rivers.org).
 *      The reverse never matches (rivers.org does not match an
 *      allowlisted students.rivers.org), and lookalikes never match
 *      (evilrivers.org, rivers.org.evil.com). By default only
 *      VERIFIED domains match — an unverified row is a claim, not
 *      proof, and must never route or elevate anyone.
 *   3. Role auto-mapping — faculty/staff/teacher subdomain → teacher,
 *      student(s) subdomain → student, and an explicit per-domain
 *      mapping set by the school's admin/tech staff. Admin/tech
 *      mappings are an explicit override: they apply ONLY on an exact
 *      verified-domain match (tech.rivers.org → tech_department),
 *      never inherited by subdomains, and never inferred from a
 *      subdomain label or email local-part. A per-person staff
 *      override (approved membership role) always wins.
 *   4. Firewall allowlist — the real domains a school firewall must
 *      allow for StudySMART + Google sign-in (see below).
 *   5. Strict free/student default — resolveSsoAccess extends
 *      resolveGoogleSchoolAccess (lib/googleSchoolAccess.ts): anything
 *      that is not a verified SSO domain (or an approved membership)
 *      on a VERIFIED ACTIVE school plan is Free with role "student".
 *      A school-style email, an unverified domain, or a faculty
 *      subdomain on an inactive/unregistered school grants nothing.
 *
 * Tested in lib/sso.test.ts (npx tsx lib/sso.test.ts).
 */

import {
  resolveGoogleSchoolAccess,
  type SchoolAccessDecision,
  type SchoolAccessInput,
} from "./googleSchoolAccess";
import {
  emailDomain,
  isSchoolPlanActive,
  normalizeDomain,
  type RegisteredSchool,
  type SchoolRole,
} from "./school";

// ---------------------------------------------------------------------------
// 1. Pending QR connect code (sessionStorage).
// ---------------------------------------------------------------------------

export const PENDING_CONNECT_CODE_KEY = "studysmart-pending-connect-code";

/** Every connect-code prefix a QR/typed code may carry into sign-in:
 *  CLS class, STU student, TCH teacher, ADM admin, TECH tech
 *  department, FAM family (FAM-PAR-…/FAM-KID-…), SCH Scholar
 *  (SCH-XXXX-XXXX). The prefix only NAMES the kind of code — the
 *  server still verifies the exact code before anything binds. */
export const PENDING_CONNECT_CODE_PREFIXES = [
  "CLS",
  "STU",
  "TCH",
  "ADM",
  "TECH",
  "FAM",
  "SCH",
] as const;

export type PendingConnectCodePrefix =
  (typeof PENDING_CONNECT_CODE_PREFIXES)[number];

export type PendingConnectCode = {
  code: string;
  prefix: PendingConnectCodePrefix;
};

/** The smallest storage surface the pending-code helpers need —
 *  sessionStorage in the browser, an in-memory fake in tests. */
export type SsoStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
} | null;

/** sessionStorage when available, null otherwise (SSR, private mode). */
export function pendingConnectCodeStorage(): SsoStorage {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return null;
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const PENDING_CONNECT_CODE_RE =
  /^(CLS|STU|TCH|ADM|TECH|FAM|SCH)-[A-Z0-9]+(?:-[A-Z0-9]+)*$/;

/**
 * Parse a scanned QR payload or typed code into a pending connect
 * code, or null when it is not one of the connect prefixes. URL
 * payloads unwrap (?code= / ?classCode= / ?join=); a bare StudySMART
 * link with no code param is not a code. Case/whitespace-insensitive;
 * the stored form is uppercase with no spaces. Format only — server
 * verification still decides whether the code is real.
 */
export function parsePendingConnectCode(
  input: string | null | undefined
): PendingConnectCode | null {
  let raw = (input ?? "").trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const fromQuery =
      url.searchParams.get("code") ??
      url.searchParams.get("classCode") ??
      url.searchParams.get("join");
    if (fromQuery && fromQuery.trim()) {
      raw = fromQuery.trim();
    } else if (/^https?:$/i.test(url.protocol)) {
      return null;
    }
  } catch {
    // Not a URL — the payload itself is the code.
  }
  const code = raw.toUpperCase().replace(/\s+/g, "");
  if (code.length < 6 || code.length > 64) return null;
  const match = code.match(PENDING_CONNECT_CODE_RE);
  if (!match) return null;
  return { code, prefix: match[1] as PendingConnectCodePrefix };
}

export function isPendingConnectCode(
  input: string | null | undefined
): boolean {
  return parsePendingConnectCode(input) !== null;
}

/**
 * Save a pending connect code for after sign-in. Returns false when
 * the code is not a connect code or storage is unavailable/unwritable
 * (the caller says so plainly instead of pretending it was kept).
 */
export function savePendingConnectCode(
  storage: SsoStorage,
  input: string | null | undefined
): boolean {
  const parsed = parsePendingConnectCode(input);
  if (!storage || !parsed) return false;
  try {
    // Plain code string — the same shape components/RedeemCodeBox.tsx
    // writes/reads under this key, so either store can read the
    // other's copy after the OAuth redirect.
    storage.setItem(PENDING_CONNECT_CODE_KEY, parsed.code);
    return true;
  } catch {
    return false;
  }
}

/**
 * The pending connect code, or null. A tampered/unparseable copy is
 * cleared, never returned. sessionStorage dies with the tab, so no
 * age expiry is applied here — the server re-verifies before binding
 * either way. The stored value is the plain code string; a JSON
 * { code } value is also accepted when it still parses.
 */
export function readPendingConnectCode(
  storage: SsoStorage
): PendingConnectCode | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PENDING_CONNECT_CODE_KEY);
    if (!raw) return null;
    let candidate: string | null = raw;
    try {
      const parsed = JSON.parse(raw) as { code?: unknown };
      candidate = typeof parsed.code === "string" ? parsed.code : null;
    } catch {
      // Plain string value — validate it below.
    }
    const pending = parsePendingConnectCode(candidate);
    if (!pending) {
      clearPendingConnectCode(storage);
      return null;
    }
    return pending;
  } catch {
    clearPendingConnectCode(storage);
    return null;
  }
}

export function clearPendingConnectCode(storage: SsoStorage): void {
  try {
    storage?.removeItem(PENDING_CONNECT_CODE_KEY);
  } catch {
    // Already gone or unwritable.
  }
}

/** Read-and-clear: the bind-after-sign-in path takes the code once, so
 *  a reload never re-binds it. */
export function consumePendingConnectCode(
  storage: SsoStorage
): PendingConnectCode | null {
  const pending = readPendingConnectCode(storage);
  if (pending) clearPendingConnectCode(storage);
  return pending;
}

// ---------------------------------------------------------------------------
// 2. Domain allowlist match.
// ---------------------------------------------------------------------------

/** Per-domain role mapping a school admin/tech can set: "auto"
 *  (subdomain heuristic, else student) or an explicit role. Explicit
 *  school_admin/tech_department mappings are overrides — exact
 *  verified match only, never subdomain-inherited (see header). */
export type SsoRoleMapping = "auto" | SchoolRole;

export const SSO_ROLE_MAPPINGS: readonly SsoRoleMapping[] = [
  "auto",
  "student",
  "teacher",
  "school_admin",
  "tech_department",
];

export function isSsoRoleMapping(value: unknown): value is SsoRoleMapping {
  return (
    value === "auto" ||
    value === "student" ||
    value === "teacher" ||
    value === "school_admin" ||
    value === "tech_department"
  );
}

/** One school_sso_domains row (migration 0079), camelCased. */
export type SsoDomain = {
  id?: string;
  schoolId?: string;
  domain: string;
  roleMapping?: SsoRoleMapping | string | null;
  /** Only a verified domain may route/elevate anyone. Rows start
   *  unverified (verified=false) until admin/tech verifies them. */
  verified?: boolean | null;
};

const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

/**
 * Normalise + validate a domain an admin/tech typed: strips a scheme,
 * path, port, leading "@"/"*.", and trailing dot; lowercases. Returns
 * the clean domain, or null when it is not a plausible public domain
 * (needs at least two labels, a letters-only TLD of 2+, no spaces or
 * underscores, no bare IP). Never guesses a correction.
 */
export function normalizeSsoDomain(
  input: string | null | undefined
): string | null {
  if (!input) return null;
  let d = input.trim().toLowerCase();
  d = d.replace(/^[a-z][a-z0-9+.-]*:\/\//, ""); // scheme://
  d = d.split(/[/?#]/)[0]; // path / query / fragment
  d = d.replace(/^[^@]*@/, ""); // user@ / leading @
  d = d.replace(/:\d+$/, ""); // :port
  d = d.replace(/^\*\./, ""); // *. wildcard prefix
  d = normalizeDomain(d);
  if (!d || d.length > 253 || /\s|_/.test(d)) return null;
  const labels = d.split(".");
  if (labels.length < 2) return null;
  if (labels.some((label) => !DOMAIN_LABEL_RE.test(label) || label.length > 63)) {
    return null;
  }
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,}$/.test(tld)) return null; // rejects IPs / numeric TLDs
  return d;
}

export function validateSsoDomain(
  input: string | null | undefined
): { ok: true; domain: string } | { ok: false; error: string } {
  const domain = normalizeSsoDomain(input);
  if (!domain) {
    return {
      ok: false,
      error:
        "That doesn't look like a school domain — enter just the domain, like rivers.org or students.rivers.org.",
    };
  }
  return { ok: true, domain };
}

/** The domain to match for an email address or a bare domain. */
function domainOf(emailOrDomain: string | null | undefined): string | null {
  if (!emailOrDomain) return null;
  if (emailOrDomain.includes("@")) return emailDomain(emailOrDomain);
  return normalizeSsoDomain(emailOrDomain);
}

/**
 * Exact-or-subdomain rule: `domain` matches `allowlisted` when they
 * are equal, or `domain` ends with "." + allowlisted. Nothing else —
 * evilrivers.org does not match rivers.org, rivers.org.evil.com does
 * not match rivers.org, and rivers.org does not match an allowlisted
 * students.rivers.org.
 */
export function domainMatchesAllowlist(
  domain: string | null | undefined,
  allowlisted: string | null | undefined
): boolean {
  const d = domainOf(domain);
  const a = normalizeSsoDomain(allowlisted);
  if (!d || !a) return false;
  return d === a || d.endsWith(`.${a}`);
}

export type SsoDomainMatch = {
  entry: SsoDomain;
  /** The allowlisted domain that matched (normalised). */
  domain: string;
  /** True when the email/hosted domain equals the entry exactly;
   *  false when it matched as a subdomain of the entry. */
  exact: boolean;
};

/**
 * Best allowlist match for an email (or bare domain): the LONGEST
 * matching allowlisted domain wins, so students.rivers.org beats
 * rivers.org for ada@students.rivers.org. Only verified entries match
 * unless `requireVerified: false` is passed (admin preview of a
 * not-yet-verified row — never for routing). Hosted domain (Google
 * hd) is checked alongside the email domain when supplied; the email
 * domain's match wins ties, then the longer domain wins overall.
 */
export function matchSsoDomain(
  emailOrDomain: string | null | undefined,
  entries: readonly SsoDomain[] | null | undefined,
  options?: {
    hostedDomain?: string | null;
    requireVerified?: boolean;
  }
): SsoDomainMatch | null {
  const requireVerified = options?.requireVerified ?? true;
  const candidates = [domainOf(emailOrDomain), domainOf(options?.hostedDomain)]
    .filter((d): d is string => d !== null);
  let best: SsoDomainMatch | null = null;
  for (const entry of entries ?? []) {
    if (requireVerified && entry.verified !== true) continue;
    const allowlisted = normalizeSsoDomain(entry.domain);
    if (!allowlisted) continue;
    for (const candidate of candidates) {
      if (candidate !== allowlisted && !candidate.endsWith(`.${allowlisted}`)) {
        continue;
      }
      const match: SsoDomainMatch = {
        entry,
        domain: allowlisted,
        exact: candidate === allowlisted,
      };
      if (!best || allowlisted.length > best.domain.length) best = match;
    }
  }
  return best;
}

export function isDomainAllowlisted(
  emailOrDomain: string | null | undefined,
  entries: readonly SsoDomain[] | null | undefined,
  options?: { hostedDomain?: string | null; requireVerified?: boolean }
): boolean {
  return matchSsoDomain(emailOrDomain, entries, options) !== null;
}

// ---------------------------------------------------------------------------
// 3. Role auto-mapping + staff overrides.
// ---------------------------------------------------------------------------

const TEACHER_SUBDOMAIN_LABELS = new Set([
  "faculty",
  "staff",
  "teacher",
  "teachers",
]);
const STUDENT_SUBDOMAIN_LABELS = new Set([
  "student",
  "students",
  "pupil",
  "pupils",
]);

/** Roles a staff override may grant. Revoking an override returns the
 *  member to "student" (see the API route) — it never deletes them. */
export const SSO_STAFF_OVERRIDE_ROLES: readonly SchoolRole[] = [
  "teacher",
  "school_admin",
  "tech_department",
];

export function isSsoStaffOverrideRole(
  value: unknown
): value is "teacher" | "school_admin" | "tech_department" {
  return (
    value === "teacher" ||
    value === "school_admin" ||
    value === "tech_department"
  );
}

function isSchoolRole(value: unknown): value is SchoolRole {
  return (
    value === "student" ||
    value === "teacher" ||
    value === "school_admin" ||
    value === "tech_department"
  );
}

/**
 * Subdomain heuristic for an email/hosted domain against its matched
 * allowlisted domain: faculty/staff/teacher(s) → teacher,
 * student(s)/pupil(s) → student, otherwise null (no signal). Labels
 * are the ones left of the matched domain; on an exact match against
 * a multi-label entry (faculty.rivers.org) the entry's own leading
 * labels count too. When both signals appear, student wins — least
 * privilege. The email local-part is never a signal (admin@… proves
 * nothing).
 */
export function subdomainRoleHint(
  emailOrDomain: string | null | undefined,
  matchedDomain: string | null | undefined,
  hostedDomain?: string | null
): "student" | "teacher" | null {
  const matched = normalizeSsoDomain(matchedDomain);
  const candidates = [domainOf(emailOrDomain), domainOf(hostedDomain)].filter(
    (d): d is string => d !== null
  );
  let hint: "student" | "teacher" | null = null;
  for (const candidate of candidates) {
    let labels: string[];
    if (matched && candidate.endsWith(`.${matched}`)) {
      labels = candidate.slice(0, candidate.length - matched.length - 1).split(".");
    } else if (matched && candidate === matched) {
      // Exact match: leading labels of a multi-label entry
      // (faculty.rivers.org, students.school.ac.uk) are the signal;
      // a two-label entry (rivers.org) has none.
      const parts = matched.split(".");
      labels = parts.length > 2 ? parts.slice(0, parts.length - 2) : [];
    } else {
      labels = candidate.split(".").slice(0, -2);
    }
    for (const label of labels) {
      if (STUDENT_SUBDOMAIN_LABELS.has(label)) return "student";
      if (TEACHER_SUBDOMAIN_LABELS.has(label)) hint = "teacher";
    }
  }
  return hint;
}

export type SsoRoleSource =
  | "staff-override"
  | "membership"
  | "domain-mapping"
  | "subdomain"
  | "default-student";

export type SsoRoleResolution = {
  role: SchoolRole;
  source: SsoRoleSource;
};

/**
 * Resolve the role for a verified-SSO sign-in. Precedence:
 *   1. Explicit per-person staff override (admin/tech/teacher set by
 *      the school's admin/tech staff).
 *   2. Existing approved membership role (never demote a teacher or
 *      admin because their email sits on a students subdomain).
 *   3. On an EXACT domain match, the entry's explicit role_mapping
 *      (not "auto") — including a school_admin/tech_department
 *      override the school's admin/tech deliberately set.
 *   4. Subdomain heuristic (faculty… → teacher, students… → student).
 *      On a subdomain match this beats a parent domain's mapping, so
 *      mapping rivers.org → teacher cannot make every
 *      students.rivers.org account a teacher.
 *   5. On a subdomain match with no heuristic signal, the parent
 *      entry's student/teacher mapping when set. An admin/tech
 *      parent mapping is NOT inherited by subdomains.
 *   6. Default: student. Always.
 */
export function resolveSsoRole(input: {
  email?: string | null;
  hostedDomain?: string | null;
  match?: SsoDomainMatch | null;
  /** Role set by staff override, when one exists. */
  overrideRole?: SchoolRole | string | null;
  /** Existing approved membership role, when one exists. */
  membershipRole?: SchoolRole | string | null;
}): SsoRoleResolution {
  if (isSsoStaffOverrideRole(input.overrideRole)) {
    return { role: input.overrideRole, source: "staff-override" };
  }
  if (isSchoolRole(input.membershipRole)) {
    return { role: input.membershipRole, source: "membership" };
  }
  const match = input.match ?? null;
  const mapping = isSsoRoleMapping(match?.entry.roleMapping)
    ? match.entry.roleMapping
    : "auto";
  const hint = subdomainRoleHint(
    input.email,
    match?.domain,
    input.hostedDomain
  );
  if (match?.exact && mapping !== "auto") {
    return { role: mapping, source: "domain-mapping" };
  }
  if (hint) return { role: hint, source: "subdomain" };
  if (match && (mapping === "student" || mapping === "teacher")) {
    return { role: mapping, source: "domain-mapping" };
  }
  return { role: "student", source: "default-student" };
}

// ---------------------------------------------------------------------------
// 4. Firewall allowlist.
// ---------------------------------------------------------------------------

export type FirewallAllowlistEntry = {
  domain: string;
  purpose: string;
  /** True when the domain still needs the school's/our real value
   *  substituted (the Supabase project ref) before it will work. */
  placeholder?: boolean;
};

/** The production app domain a school firewall must allow. */
export const STUDYSMART_APP_DOMAIN = "studysmart-tau.vercel.app";

/**
 * Real Google OAuth / sign-in endpoints (no invented hosts):
 * accounts.google.com serves the sign-in + consent screens,
 * oauth2.googleapis.com is the token endpoint, www.googleapis.com
 * and openidconnect.googleapis.com serve userinfo/OIDC,
 * lh3.googleusercontent.com serves Google profile photos, and the
 * fonts hosts serve the app's web fonts. Token/userinfo calls are
 * server-to-server (Supabase → Google), so a browser-only firewall
 * strictly needs accounts.google.com + the app/Supabase/fonts hosts;
 * the API hosts are listed for egress-filtering networks.
 */
export const GOOGLE_OAUTH_FIREWALL_ENTRIES: readonly FirewallAllowlistEntry[] = [
  { domain: "accounts.google.com", purpose: "Google sign-in and consent screens" },
  { domain: "oauth2.googleapis.com", purpose: "Google OAuth token endpoint" },
  { domain: "www.googleapis.com", purpose: "Google userinfo / APIs" },
  { domain: "openidconnect.googleapis.com", purpose: "Google OpenID Connect discovery and userinfo" },
  { domain: "lh3.googleusercontent.com", purpose: "Google profile photos" },
  { domain: "fonts.googleapis.com", purpose: "Web font stylesheets" },
  { domain: "fonts.gstatic.com", purpose: "Web font files" },
];

/** Host of a Supabase project URL (NEXT_PUBLIC_SUPABASE_URL), or null
 *  when unset/unparseable — never a guessed project ref. */
export function supabaseAuthDomain(
  supabaseUrl: string | null | undefined
): string | null {
  if (!supabaseUrl) return null;
  try {
    const host = new URL(supabaseUrl).hostname.toLowerCase();
    return normalizeSsoDomain(host);
  } catch {
    return normalizeSsoDomain(supabaseUrl);
  }
}

/**
 * The full firewall allowlist to hand a school's tech department.
 * `supabaseUrl` should be NEXT_PUBLIC_SUPABASE_URL: its host is where
 * the Google OAuth callback lands
 * (https://<project-ref>.supabase.co/auth/v1/callback). Without it,
 * a clearly-flagged *.supabase.co placeholder is returned instead of
 * an invented project ref — substitute the real host before use.
 */
export function buildFirewallAllowlist(input?: {
  supabaseUrl?: string | null;
  appDomain?: string | null;
}): FirewallAllowlistEntry[] {
  const appDomain =
    normalizeSsoDomain(input?.appDomain) ?? STUDYSMART_APP_DOMAIN;
  const supabaseHost = supabaseAuthDomain(input?.supabaseUrl);
  return [
    { domain: appDomain, purpose: "StudySMART app" },
    supabaseHost
      ? {
          domain: supabaseHost,
          purpose: "Supabase auth (Google OAuth callback: /auth/v1/callback)",
        }
      : {
          domain: "*.supabase.co",
          purpose:
            "Supabase auth (Google OAuth callback: /auth/v1/callback) — replace * with the StudySMART Supabase project ref",
          placeholder: true,
        },
    ...GOOGLE_OAUTH_FIREWALL_ENTRIES,
  ];
}

/** Just the domains, for a copy-paste firewall list. */
export function firewallAllowlistDomains(input?: {
  supabaseUrl?: string | null;
  appDomain?: string | null;
}): string[] {
  return buildFirewallAllowlist(input).map((entry) => entry.domain);
}

// ---------------------------------------------------------------------------
// 5. Strict free/student default decision (extends googleSchoolAccess).
// ---------------------------------------------------------------------------

export type SsoAccessInput = SchoolAccessInput & {
  /** The school's school_sso_domains rows (any school's rows may be
   *  passed; only verified matches count). */
  ssoDomains?: readonly SsoDomain[] | null;
  /** Staff-override role for this user, when admin/tech set one. */
  overrideRole?: SchoolRole | string | null;
};

export type SsoAccessDecision =
  | {
      outcome: "school";
      plan: "school";
      school: RegisteredSchool;
      role: SchoolRole;
      route: "/school-admin" | "school-student";
      /** Verified SSO domain that matched, or null when access came
       *  from membership/registered-domain alone. */
      ssoDomain: string | null;
      roleSource: SsoRoleSource;
    }
  | {
      outcome: "free";
      plan: "free";
      /** Strict default: a free account is a student, never staff. */
      role: "student";
      reason: Extract<SchoolAccessDecision, { outcome: "free" }>["reason"];
      showBanner: boolean;
      ssoDomain: string | null;
      roleSource: "default-student";
    };

/**
 * Decide where an SSO sign-in lands, extending
 * resolveGoogleSchoolAccess with the verified-domain allowlist:
 *   - Verified SSO domain match + VERIFIED ACTIVE school plan →
 *     school access with the auto-mapped role (staff override /
 *     membership still win; faculty subdomain → teacher; otherwise
 *     student).
 *   - Verified SSO domain but no active plan (unregistered, expired
 *     pilot, lapsed) → Free/student. The domain alone grants nothing.
 *   - Unverified SSO domain → ignored entirely; the base decision
 *     applies unchanged (membership/registered-domain rules).
 *   - No match at all → the base decision: Free/student (+ banner for
 *     school-style domains), unless an approved membership on an
 *     active school grants access (role-code override, preserved).
 * A teacher auto-mapping is therefore impossible without BOTH a
 * verified domain AND an active school plan.
 */
export function resolveSsoAccess(input: SsoAccessInput): SsoAccessDecision {
  const rawMatch = matchSsoDomain(input.email, input.ssoDomains, {
    hostedDomain: input.hostedDomain,
    requireVerified: true,
  });
  const base = resolveGoogleSchoolAccess(input);
  const effectiveSchool =
    input.membershipSchool ?? input.domainSchool ?? null;
  // A verified domain belonging to a DIFFERENT school never maps a
  // role onto this school — the match only counts for its own school
  // (rows without a schoolId are the caller's already-scoped list).
  const match =
    rawMatch &&
    (!rawMatch.entry.schoolId ||
      !effectiveSchool ||
      rawMatch.entry.schoolId === effectiveSchool.id)
      ? rawMatch
      : null;

  if (match && effectiveSchool && isSchoolPlanActive(effectiveSchool, input.now)) {
    const { role, source } = resolveSsoRole({
      email: input.email,
      hostedDomain: input.hostedDomain,
      match,
      overrideRole: input.overrideRole,
      membershipRole: input.membershipRole,
    });
    return {
      outcome: "school",
      plan: "school",
      school: effectiveSchool,
      role,
      route: role === "student" ? "school-student" : "/school-admin",
      ssoDomain: match.domain,
      roleSource: source,
    };
  }

  if (base.outcome === "school") {
    // Membership / registered-domain access with no verified SSO
    // match: keep the base role (membership role, else student).
    // A staff override still wins over the base student default.
    const override = isSsoStaffOverrideRole(input.overrideRole)
      ? input.overrideRole
      : null;
    const role = override ?? base.role;
    return {
      outcome: "school",
      plan: "school",
      school: base.school,
      role,
      route: role === "student" ? "school-student" : "/school-admin",
      ssoDomain: match?.domain ?? null,
      roleSource: override
        ? "staff-override"
        : input.membershipRole
          ? "membership"
          : "default-student",
    };
  }

  return {
    outcome: "free",
    plan: "free",
    role: "student",
    reason: base.reason,
    showBanner: base.showBanner,
    ssoDomain: match?.domain ?? null,
    roleSource: "default-student",
  };
}
