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

/**
 * Membership-level school roles. "administration" (the onboarding
 * name) stays "school_admin" here — see
 * onboardingRoleToMembershipRole in lib/roleCodes.ts. "tech_department"
 * is its own membership role (migration 0037 widens the membership
 * role check to allow it).
 */
export type SchoolRole =
  | "school_admin"
  | "teacher"
  | "student"
  | "tech_department";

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
 *
 * NOTE (Wave 8): this domain-detection routing is UNCHANGED — it
 * still only routes school_admin/teacher → /school-admin and student
 * → school-student. The new onboarding roles "administration" and
 * "tech_department" do NOT route through domain detection; they
 * route via the role-code onboarding flow (lib/roleCodes.ts
 * roleRoute: administration → /school-admin/executive,
 * tech_department → /school-admin/tech), which writes the membership
 * first. A tech_department member reaching this function still lands
 * on /school-admin through the teacher/staff branch.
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
// Multi-domain matching (Dec 5): a school owns one primary domain
// (schools.domain) plus extras (schools_domains, migration 0022).
// ---------------------------------------------------------------------------

/** A school + every domain it owns (primary first, extras after). */
export type SchoolDomainOwner = {
  school: RegisteredSchool;
  domains: string[];
};

/**
 * Pure domain → school match across primary + extra domains.
 *
 * Primary domains win over extras: a domain listed as extra for one
 * school while primary for another always resolves to its primary
 * owner. The DB unique constraints stop one domain being primary for
 * two schools, or extra for two schools — this is the deterministic
 * tiebreak for the cross-table case no constraint covers yet.
 * Unknown domains return null, never a guessed school.
 */
export function matchSchoolForDomain(
  domain: string | null | undefined,
  owners: SchoolDomainOwner[]
): RegisteredSchool | null {
  if (!domain) return null;
  const want = normalizeDomain(domain);
  for (const owner of owners) {
    if (normalizeDomain(owner.school.domain) === want) return owner.school;
  }
  for (const owner of owners) {
    if (owner.domains.some((d) => normalizeDomain(d) === want)) {
      return owner.school;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Server detection result (POST /api/school/detect) — the sign-in
// flow's source of truth. `matched` means the email domain matched a
// registered school; `route` is where the user lands. A rejected
// teacher/admin request keeps matched: true but route "standard" —
// the domain matched, this user just isn't routed into the school
// version (see /school-admin for the declined message).
// ---------------------------------------------------------------------------

export type SchoolDetectResult = {
  matched: boolean;
  school: RegisteredSchool | null;
  /** Membership role, or "student" when matched with no membership yet. */
  role: SchoolRole | null;
  membershipStatus: "pending" | "approved" | "rejected" | null;
  hasMembership: boolean;
  /** Where the user lands. The executive / tech portals are
   *  Wave 11 additions: an onboarded administration / tech
   *  user routes to their own portal, not /school-admin. */
  route:
    | "/school-admin"
    | "/school-admin/executive"
    | "/school-admin/tech"
    | "school-student"
    | "standard";
};

// ---------------------------------------------------------------------------
// School-admin once-per-sign-in routing flag (Dec 5, Wave 3).
// ---------------------------------------------------------------------------

/**
 * sessionStorage key for the pending school-admin route. The home
 * page sets it when a genuine sign-in happens and consumes it the
 * first time school detection runs after that sign-in.
 *
 * WHY sessionStorage, not a useRef: the old code kept "already
 * routed" in a useRef, which resets on every remount — every reload
 * or return to / re-ran the detection effect with a fresh ref and
 * bounced a School Admin back to /school-admin within ~1s, before
 * the header could be reached (and the only sign-out control lives
 * on the home page, so the admin was trapped). sessionStorage
 * survives remounts and reloads within the tab, but dies with the
 * tab, and the flag is consumed on first use — so it still fires
 * exactly once per sign-in.
 */
export const ADMIN_ROUTE_PENDING_KEY = "studysmart:admin-route-pending";

/** The storage surface the flag helpers need — Storage in the app,
 *  a tiny in-memory fake in tests. */
export type AdminRoutePendingStorage = Pick<
  Storage,
  "getItem" | "removeItem" | "setItem"
>;

/**
 * Mark that `userId` has just signed in, so the home page's school
 * detection may route them to /school-admin once. Called ONLY from
 * the SIGNED_IN branch of the home page's onAuthStateChange
 * listener: a session restored from storage on page load emits
 * INITIAL_SESSION instead, and token refreshes emit
 * TOKEN_REFRESHED, so neither sets the flag and a reload never
 * re-routes. Storage failures are swallowed — a routing flag must
 * never break sign-in.
 */
export function markAdminRoutePending(
  storage: AdminRoutePendingStorage,
  userId: string,
): void {
  try {
    storage.setItem(ADMIN_ROUTE_PENDING_KEY, userId);
  } catch {
    // No storage (private mode, blocked cookies) — the admin just
    // stays on the Hub and reaches the portal from the account menu.
  }
}

/**
 * Consume the pending-route flag for `userId`. Returns true only
 * when the flag was set for THIS user — that is the one moment the
 * home page may redirect them to /school-admin. Any flag present is
 * removed on read (a stale flag left by another user is cleared
 * without redirecting), so a later reload or return to the Hub
 * never redirects again until a genuinely new sign-in sets the flag.
 */
export function consumeAdminRoutePending(
  storage: AdminRoutePendingStorage,
  userId: string,
): boolean {
  let pending: string | null;
  try {
    pending = storage.getItem(ADMIN_ROUTE_PENDING_KEY);
  } catch {
    return false;
  }
  if (pending === null) return false;
  try {
    storage.removeItem(ADMIN_ROUTE_PENDING_KEY);
  } catch {
    // Already gone or unwritable — the flag cannot fire twice
    // without a fresh mark, which is the safe direction.
  }
  return pending === userId;
}

/**
 * Drop the pending-route flag without routing. Used when the
 * session ends (SIGNED_OUT): a flag left over from the previous
 * sign-in must not survive into the next user's sign-in.
 */
export function clearAdminRoutePending(
  storage: AdminRoutePendingStorage,
): void {
  try {
    storage.removeItem(ADMIN_ROUTE_PENDING_KEY);
  } catch {
    // Unwritable storage — the flag simply stays, and consume
    // still only fires it for the user it was marked for.
  }
}

/**
 * Is this SIGNED_IN a genuine sign-in, or the echo auth-js emits
 * when it recovers a stored session on client init?
 *
 * Wave 12 Fix 3: the installed auth-js (2.119.2) re-emits
 * SIGNED_IN from _recoverAndRefresh whenever a valid session is
 * found in storage — every page load and every return to the Hub
 * — so a bare `event === "SIGNED_IN"` check re-marks the flag on
 * every load and the admin is bounced to /school-admin again and
 * again. The listener tracks the user id the client already knows
 * about (from INITIAL_SESSION, which auth-js sends every new
 * subscriber after init, before any genuine sign-in can happen):
 *   - `undefined` (INITIAL_SESSION not seen yet): the event can
 *     only be the init recovery echo — never genuine, so false.
 *     Treating it as recovery is the safe direction: a missed
 *     once-per-sign-in route leaves the admin on the Hub with the
 *     portal one tap away, while a wrong route is the bug.
 *   - same user id: a duplicate / recovery echo — false.
 *   - null (signed out) or a different user id: a genuine sign-in
 *     (or user switch) — true.
 * TOKEN_REFRESHED never reaches this helper — it is not a sign-in.
 */
export function isGenuineSignIn(
  eventUserId: string,
  knownUserId: string | null | undefined,
): boolean {
  if (knownUserId === undefined) return false;
  return knownUserId !== eventUserId;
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
  viewExecutivePortal: ["school_admin"],
  manageRoleCodes: ["school_admin"],
  viewTechPortal: ["school_admin", "tech_department"],
  manageTechSettings: ["school_admin", "tech_department"],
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

/**
 * Wave 33 Job F — which portal links the nav / Account modal may
 * offer for a membership role. Built on SCHOOL_PERMISSIONS above
 * (the same map the portal pages enforce with
 * hasSchoolPermission): Executive for school_admin only; Tech for
 * school_admin + tech_department. Teachers and students get
 * neither — a student must never be offered a link to a portal
 * they cannot access. Null / unknown / unrecognised fails closed
 * (no links). Takes a plain string so callers with a loosely-typed
 * role (the Account modal's membershipRole prop) need no cast.
 */
export function portalLinksForRole(role: string | null | undefined): {
  executive: boolean;
  tech: boolean;
} {
  const r = role as SchoolRole | null | undefined;
  return {
    executive: hasSchoolPermission(r, "viewExecutivePortal"),
    tech: hasSchoolPermission(r, "viewTechPortal"),
  };
}

export function canAccessSchoolAdmin(role: SchoolRole | null | undefined): boolean {
  return role === "school_admin" || role === "teacher";
}

/**
 * Wave 30 Job C — the Educator Portal (/school-admin) gate. Students
 * are routed to the Custom School Student Version and must never see
 * the teacher portal — the page used to render it for ANY approved
 * membership (it checked pending/rejected only), so a signed-in
 * student who opened /school-admin (e.g. from the Account modal's
 * "Teacher Portal" link) saw rosters, the tracker, tasks and the
 * Staff Lounge. school_admin + teacher are the portal's roles;
 * tech_department keeps its existing access here (its dedicated
 * portal is /school-admin/tech, but tech staff also use this
 * portal's nav today — this gate only closes the student hole, it
 * does not change tech). Null/unknown fails closed. The Executive
 * and Tech portals already gate themselves (hasSchoolPermission
 * "viewExecutivePortal" / "viewTechPortal"); this is the main
 * portal's missing equivalent.
 */
export function canAccessTeacherPortal(role: SchoolRole | null | undefined): boolean {
  return role === "school_admin" || role === "teacher" || role === "tech_department";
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

/**
 * Wave 15 Job 1 — ACCESS SECURITY RULE: is this school's plan
 * actually live right now? A school-style email domain alone never
 * grants premium access; only a verified ACTIVE plan does.
 *   - subscription_status "active" (paid Stripe School Plan) → live.
 *   - "pilot" → live only while the 30-day clock is still running.
 *     A pilot whose redeemed date is null has no clock running yet
 *     (never activated), so it counts as live — the same rule the
 *     role-code expiry check (lib/roleCodes.ts) already uses.
 *   - "past_due" / "cancelled" / anything else → not live.
 * Callers that skip this check (domain match alone) re-introduce
 * the bug this rule closes: expired pilots and lapsed schools
 * routing users into the school portals.
 */
export function isSchoolPlanActive(
  school: RegisteredSchool,
  now: Date = new Date()
): boolean {
  if (school.subscriptionStatus === "active") return true;
  if (school.subscriptionStatus === "pilot") {
    if (!school.pilotRedeemedAt) return true;
    return isPilotActive(school.pilotRedeemedAt, now);
  }
  return false;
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

// ---------------------------------------------------------------------------
// Teacher portal (Dec 5, gap-closure job 3) — pure helpers.
// ---------------------------------------------------------------------------

/** Short stand-in shown when no display name exists for a user id. */
export function truncateUserId(userId: string): string {
  return `${userId.slice(0, 8)}…`;
}

export type ProfileName = {
  displayName?: string | null;
  username?: string | null;
};

/**
 * Display name for a tracker/roster row. display_name wins, then
 * username; the truncated user id is the LAST resort — only when no
 * profile (or no name on it) exists. Never invents a name.
 */
export function resolveStudentDisplayName(
  userId: string,
  profiles: Map<string, ProfileName> | Record<string, ProfileName> | null | undefined
): string {
  const p =
    profiles instanceof Map ? profiles.get(userId) : profiles?.[userId];
  const name = (p?.displayName ?? p?.username ?? "").trim();
  return name || truncateUserId(userId);
}

/**
 * The same name, but honest while the profiles lookup is still in
 * flight: a truncated id is only ever a FALLBACK, so before the
 * lookup finishes the row shows "Loading…" instead of a raw id
 * fragment that then snaps to the real name.
 *
 * REGRESSION (live test 2026-12-05): the roster flashed
 * "7b460c10… · approved" while names resolved, because the empty
 * profiles map made resolveStudentDisplayName fall back to the
 * truncated id on the first paint. Callers pass the names-loaded
 * flag (useDisplayNames / the tracker's `loaded`); only after it
 * is true with no profile found does the truncated id appear.
 */
export function displayNameWhileLoading(
  userId: string,
  profiles: Map<string, ProfileName> | Record<string, ProfileName> | null | undefined,
  namesLoaded: boolean
): string {
  const p =
    profiles instanceof Map ? profiles.get(userId) : profiles?.[userId];
  const name = (p?.displayName ?? p?.username ?? "").trim();
  if (name) return name;
  return namesLoaded ? truncateUserId(userId) : "Loading…";
}

/**
 * Bulk VIP codes (Dec 5): N distinct redeemable codes for one school.
 * Every code must match the redeem format `^[A-Z0-9]{2,12}-VIP30$`
 * (see parseVipCode / /api/school/pilot-redeem), so each code is the
 * school prefix plus a 2-digit suffix, truncated to fit the 12-char
 * prefix limit. The single-code generator (vipCodeForSchool) is the
 * unsuffixed form; bulk codes never collide with it.
 */
export function bulkVipCodes(prefix: string, count: number): string[] {
  const n = Math.max(0, Math.min(99, Math.floor(count)));
  if (n === 0) return [];
  const base = prefix
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 10);
  if (!base) return [];
  const codes: string[] = [];
  for (let i = 1; i <= n; i++) {
    const code = `${base}${String(i).padStart(2, "0")}-VIP${PILOT_DAYS}`;
    if (parseVipCode(code)) codes.push(code);
  }
  return codes;
}

// ---------------------------------------------------------------------------
// Study Kit push (Dec 5): a bundle is one saved guide + the flashcards
// built from its key concepts + its practice quiz, pushed to a class
// period as one Hint-Only school task. The bundle is only buildable
// when all three parts really exist on the saved guide row — a guide
// with no quiz (or no key concepts) cannot claim a quiz (or
// flashcards), so it is listed as not pushable instead.
// ---------------------------------------------------------------------------

export type StudyKitGuideInput = {
  id: string;
  topic: string;
  guide?: Record<string, unknown> | null;
  quiz?: unknown;
};

export type StudyKitBundle = {
  guideId: string;
  title: string;
  flashcardCount: number;
  quizQuestionCount: number;
  /** Task title + description for the school_tasks creation path. */
  taskTitle: string;
  taskDescription: string;
};

function countQuizQuestions(quiz: unknown): number {
  if (quiz && typeof quiz === "object") {
    const q = (quiz as Record<string, unknown>).questions;
    if (Array.isArray(q)) return q.length;
  }
  return 0;
}

function countFlashcards(guide: Record<string, unknown> | null | undefined): number {
  if (!guide) return 0;
  const concepts = guide.keyConcepts;
  return Array.isArray(concepts) ? concepts.length : 0;
}

/**
 * Build the pushable Study Kit bundle for a saved guide row, or null
 * (with the reason) when a part is missing. "Verified" here means the
 * saved row actually carries guide content, flashcards and quiz
 * questions — the teacher picked a real guide, not a placeholder.
 */
export function studyKitBundleForGuide(
  row: StudyKitGuideInput
): { bundle: StudyKitBundle | null; missingReason: string | null } {
  const flashcardCount = countFlashcards(row.guide);
  const quizQuestionCount = countQuizQuestions(row.quiz);
  const hasGuide =
    !!row.guide &&
    (Array.isArray(row.guide.modules) ||
      Array.isArray(row.guide.keyConcepts));
  if (!hasGuide) {
    return { bundle: null, missingReason: "no guide content saved yet" };
  }
  if (flashcardCount === 0) {
    return { bundle: null, missingReason: "no key concepts to make flashcards from" };
  }
  if (quizQuestionCount === 0) {
    return { bundle: null, missingReason: "no practice quiz saved on this guide" };
  }
  const title = row.topic.trim() || "Study guide";
  return {
    bundle: {
      guideId: row.id,
      title,
      flashcardCount,
      quizQuestionCount,
      taskTitle: `Study Kit: ${title}`,
      taskDescription:
        `Study Kit — guide "${title}" with ${flashcardCount} flashcards ` +
        `and a ${quizQuestionCount}-question practice quiz. ` +
        `Hint-Only: the tutor gives hints, never the answer.`,
    },
    missingReason: null,
  };
}
