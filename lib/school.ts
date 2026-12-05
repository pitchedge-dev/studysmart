/**
 * School Plan — pure logic (no Supabase, no React).
 *
 * Pricing (fixed by the Dec 4 spec, do not change without the user):
 *   School Plan  $299/mo ($2,999/yr). Founding 10 Schools lock that rate
 *   permanently; the standard rate rises to $499/mo next school year.
 *   Scholar      $5.99/mo (not $3.99).
 *   VIP pilot    30 days, capped at 5 teachers + their classes. The
 *   countdown starts on REDEMPTION day, never on generation day.
 *
 * Nothing here invents a school: a school only exists once a real
 * School Admin registers it (domain + name) or redeems a real VIP code.
 * Domain detection only matches domains already in the registry.
 */

export const SCHOOL_PRICE_MONTHLY_USD = 299;
export const SCHOOL_PRICE_YEARLY_USD = 2999;
export const SCHOOL_STANDARD_NEXT_YEAR_MONTHLY_USD = 499;
export const SCHOLAR_PRICE_MONTHLY_USD = 5.99;
/** Department budget split: Academics + Performing Arts = $299/mo. */
export const SCHOOL_SPLIT_ACADEMICS_USD = 149.5;
export const SCHOOL_SPLIT_PERFORMING_ARTS_USD = 149.5;
export const FOUNDING_SCHOOLS_LIMIT = 10;
export const PILOT_DAYS = 30;
export const PILOT_MAX_TEACHERS = 5;

export type SchoolRole = "school_admin" | "teacher" | "student";

export type RegisteredSchool = {
  id: string;
  name: string;
  /** Lowercase email domain, e.g. "menloschool.org". */
  domain: string;
  /** True while the school is on a VIP pilot instead of a paid plan. */
  pilotActive?: boolean;
  /** ISO date the pilot was redeemed (countdown starts here). */
  pilotRedeemedAt?: string | null;
  /** True when this school holds one of the Founding 10 rate locks. */
  foundingLocked?: boolean;
  subscriptionStatus?: "pilot" | "active" | "past_due" | "cancelled";
  /** Master schedule feed URL, when the admin set one. */
  masterScheduleFeedUrl?: string | null;
  /** Grade range the school covers (Batch 4, B8; K = 0). Set by the
   *  School Admin at registration; null when never set. School Plan
   *  accounts auto-detect the age tier from this range. */
  gradeRangeMin?: number | null;
  gradeRangeMax?: number | null;
};

/** Extract the domain from an email address; null when malformed. */
export function emailDomain(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.trim().lastIndexOf("@");
  if (at < 1 || at === email.trim().length - 1) return null;
  const domain = email.trim().slice(at + 1).toLowerCase();
  if (!domain.includes(".") || /\s/.test(domain)) return null;
  return domain;
}

/** Normalise a domain for registry matching (lowercase, no trailing dot). */
export function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/\.$/, "");
}

export type SchoolAccess =
  | {
      matched: true;
      school: RegisteredSchool;
      role: SchoolRole;
      /** Where this user lands after sign-in. */
      route: "/school-admin" | "school-student";
    }
  | { matched: false; school: null; role: null; route: "standard" };

/**
 * Decide where a signed-in user lands.
 *
 * A registered domain matches → the Custom School Student Version for
 * students, /school-admin for teachers/staff. The role comes from the
 * school membership record when one exists; a first-time sign-in with
 * a registered domain defaults to "student" — teachers get their role
 * when a School Admin approves their account (see lib/schoolSupabase).
 * An unregistered domain → standard Free/Scholar, with manual School
 * Access / Pilot Code entry as the backup path.
 */
export function detectSchoolAccess(
  email: string | null | undefined,
  registeredSchools: RegisteredSchool[],
  membershipRole?: SchoolRole | null
): SchoolAccess {
  const domain = emailDomain(email);
  if (!domain) return { matched: false, school: null, role: null, route: "standard" };
  const school =
    registeredSchools.find((s) => normalizeDomain(s.domain) === domain) ?? null;
  if (!school) return { matched: false, school: null, role: null, route: "standard" };
  const role: SchoolRole = membershipRole ?? "student";
  return {
    matched: true,
    school,
    role,
    route: role === "student" ? "school-student" : "/school-admin",
  };
}

// ---------------------------------------------------------------------------
// Role permissions — School Admin vs Teacher (student has neither).
// ---------------------------------------------------------------------------

export const SCHOOL_PERMISSIONS = {
  manageSeats: ["school_admin"],
  manageDomains: ["school_admin"],
  approveTeachers: ["school_admin"],
  manageScheduleFeed: ["school_admin"],
  manageVipCodes: ["school_admin"],
  viewStudentTracker: ["school_admin", "teacher"],
  createTasks: ["school_admin", "teacher"],
  generateAiMaterial: ["school_admin", "teacher"],
  staffLounge: ["school_admin", "teacher"],
  viewOwnClasses: ["school_admin", "teacher"],
} as const satisfies Record<string, readonly SchoolRole[]>;

export type SchoolPermission = keyof typeof SCHOOL_PERMISSIONS;

export function hasSchoolPermission(
  role: SchoolRole | null | undefined,
  permission: SchoolPermission
): boolean {
  if (!role) return false;
  return (SCHOOL_PERMISSIONS[permission] as readonly SchoolRole[]).includes(role);
}

export function canAccessSchoolAdmin(role: SchoolRole | null | undefined): boolean {
  return role === "school_admin" || role === "teacher";
}

// ---------------------------------------------------------------------------
// VIP pilot codes — format SCHOOLCODE-VIP30, derived from the school's
// real name/domain. Never invented: a code only exists for a registered
// school, and redemption is what registers the domain + starts the clock.
// ---------------------------------------------------------------------------

/** Derive the code prefix from a school name, e.g. "Menlo School" → "MENLO". */
export function schoolCodePrefix(name: string, domain: string): string {
  const fromName = name
    .replace(/[^a-zA-Z0-9 ]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0)
    .map((w) => w.toUpperCase());
  // Drop generic words; keep the distinctive part of the name.
  const stop = new Set(["SCHOOL", "THE", "OF", "ACADEMY", "HIGH", "PREP", "COLLEGE"]);
  const kept = fromName.filter((w) => !stop.has(w));
  const base = (kept[0] ?? fromName[0] ?? "").slice(0, 12);
  if (base) return base;
  // Fallback: first label of the domain, e.g. "menloschool.org" → "MENLOSCHOOL".
  return domain
    .split(".")[0]
    .replace(/[^a-z0-9]/gi, "")
    .toUpperCase()
    .slice(0, 12);
}

export function vipCodeForSchool(name: string, domain: string): string {
  return `${schoolCodePrefix(name, domain)}-VIP${PILOT_DAYS}`;
}

const VIP_CODE_RE = /^([A-Z0-9]{2,12})-VIP30$/;

/** Parse + validate a VIP code string; returns the school prefix or null. */
export function parseVipCode(code: string | null | undefined): string | null {
  if (!code) return null;
  const match = code.trim().toUpperCase().match(VIP_CODE_RE);
  return match ? match[1] : null;
}

/**
 * Normalise a VIP code to its full form ("MENLO-VIP30") or null.
 * (parseVipCode returns only the school prefix — use this when the
 * full code value is what the database stores.)
 */
export function normalizeVipCode(code: string | null | undefined): string | null {
  const prefix = parseVipCode(code);
  return prefix ? `${prefix}-VIP${PILOT_DAYS}` : null;
}

/** Whole days left on a pilot redeemed at `redeemedAt` (ISO), as of `now`. */
export function pilotDaysRemaining(
  redeemedAt: string | Date,
  now: Date = new Date()
): number {
  const start = new Date(redeemedAt).getTime();
  if (Number.isNaN(start)) return 0;
  const elapsedMs = now.getTime() - start;
  if (elapsedMs < 0) return PILOT_DAYS;
  const elapsedDays = Math.floor(elapsedMs / (1000 * 60 * 60 * 24));
  return Math.max(0, PILOT_DAYS - elapsedDays);
}

export function pilotExpiryDate(redeemedAt: string | Date): Date | null {
  const start = new Date(redeemedAt).getTime();
  if (Number.isNaN(start)) return null;
  return new Date(start + PILOT_DAYS * 24 * 60 * 60 * 1000);
}

export function isPilotActive(redeemedAt: string | Date | null | undefined, now: Date = new Date()): boolean {
  if (!redeemedAt) return false;
  return pilotDaysRemaining(redeemedAt, now) > 0;
}

// ---------------------------------------------------------------------------
// Founding 10 rate lock + department budget split.
// ---------------------------------------------------------------------------

export function foundingSlotsRemaining(foundingCount: number): number {
  return Math.max(0, FOUNDING_SCHOOLS_LIMIT - Math.max(0, Math.floor(foundingCount)));
}

export function isFoundingSlotAvailable(foundingCount: number): boolean {
  return foundingSlotsRemaining(foundingCount) > 0;
}

export type InvoiceSplit = {
  academicsUsd: number;
  performingArtsUsd: number;
  totalUsd: number;
  /** True when the two halves add up to the School Plan price. */
  balanced: boolean;
};

export function schoolInvoiceSplit(): InvoiceSplit {
  const total = SCHOOL_SPLIT_ACADEMICS_USD + SCHOOL_SPLIT_PERFORMING_ARTS_USD;
  return {
    academicsUsd: SCHOOL_SPLIT_ACADEMICS_USD,
    performingArtsUsd: SCHOOL_SPLIT_PERFORMING_ARTS_USD,
    totalUsd: total,
    balanced: Math.abs(total - SCHOOL_PRICE_MONTHLY_USD) < 0.001,
  };
}

export function formatUsd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}
