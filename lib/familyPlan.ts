/**
 * Wave 45 Parts 1–2 — Family plan foundation, pure logic.
 *
 * Plans: free / scholar ($5.99) / family ($9.99/mo or $89.99/yr,
 * 4 accounts = 2 parents + 2 children) / school. Limits stay in
 * lib/pricing.ts TIER_LIMITS (single source of truth): Free =
 * 2 guides/week, 4 homework problems/DAY (existing pricing.ts
 * window — the Wave 45 master summary said weekly; the existing
 * shipped window wins and is NOT silently changed), 10 arena
 * games/week, + 1 lifetime Video Studio preview + 1 lifetime
 * Music Studio preview. Weekly counters reset Monday (ISO week).
 *
 * Default-to-free: a new account is Free/student unless a code is
 * VERIFIED server-side (SCH/FAM/school role) or a verified school
 * record matches. An email domain alone NEVER grants premium
 * (same rule as lib/googleSchoolAccess.ts).
 *
 * Pure logic, no Supabase/React — tested in lib/w45a-family-plan.test.ts.
 */
import { TIER_LIMITS, isoWeekKey, rollUsage, type PlanId, type UsageRecord } from "./pricing";
import { parseRoleCode, roleForAliasCode, type OnboardingRole } from "./roleCodes";
import { isScholarCodeFormat, normalizeScholarCode } from "./scholarCodes";

export type { PlanId };
export type FamilyRole = "parent" | "child";
export type AccountRole = "student" | "teacher" | "music_teacher" | "administration" | "tech_department" | FamilyRole;

export const FAMILY_PRICE_MONTHLY_USD = 9.99;
export const FAMILY_PRICE_YEARLY_USD = 89.99;
export const FAMILY_PARENT_SEATS = 2;
export const FAMILY_CHILD_SEATS = 2;

/** Student home route. There is no /study-hub route in the app —
 *  the student hub is "/" (app/page.tsx). Spec mapping noted. */
export const STUDENT_HOME_ROUTE = "/";

// ---------------------------------------------------------------------------
// Code prefix detection + routing (universal redeem box).
// ---------------------------------------------------------------------------

export type CodeKind =
  | "family-parent" | "family-child" | "scholar"
  | "school-student" | "school-teacher" | "school-music-teacher" | "school-admin" | "school-tech"
  | "unknown";

export type DetectedCode = { kind: CodeKind; code: string; role: AccountRole | null; redirect: string | null };

const SCHOOL_KIND: Record<OnboardingRole, CodeKind> = {
  student: "school-student", teacher: "school-teacher",
  music_teacher: "school-music-teacher",
  administration: "school-admin", tech_department: "school-tech",
};
/** Existing portal routes (verified in app/): /teacher, /school-admin, /tech. */
export const CODE_REDIRECTS: Record<Exclude<CodeKind, "unknown">, string> = {
  "family-parent": "/parent-portal",
  "family-child": STUDENT_HOME_ROUTE, // spec /study-hub → actual "/"
  scholar: STUDENT_HOME_ROUTE,
  "school-student": STUDENT_HOME_ROUTE,
  "school-teacher": "/teacher",
  "school-music-teacher": "/music-teacher",
  "school-admin": "/school-admin",
  "school-tech": "/tech",
};

export function normalizeRedeemCode(input: string): string {
  return (input ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

/** Format-only detection; the server still verifies every code. */
export function detectCodePrefix(input: string): DetectedCode {
  const code = normalizeRedeemCode(input);
  const mk = (kind: CodeKind, role: AccountRole | null, normalized = code): DetectedCode =>
    ({ kind, code: normalized, role, redirect: kind === "unknown" ? null : CODE_REDIRECTS[kind] });
  if (!code) return mk("unknown", null);
  if (/^FAM-PAR-[A-Z0-9][A-Z0-9-]{2,}$/.test(code)) return mk("family-parent", "parent");
  if (/^FAM-KID-[A-Z0-9][A-Z0-9-]{2,}$/.test(code)) return mk("family-child", "child");
  // Scholar: SCHOLAR-XXXX-XXXX and the SCH-XXXX-XXXX short form.
  if (isScholarCodeFormat(code)) return mk("scholar", "student", normalizeScholarCode(code));
  const sch = code.match(/^SCH-([A-Z0-9]{4})-([A-Z0-9]{4})$/);
  if (sch) return mk("scholar", "student", `SCHOLAR-${sch[1]}-${sch[2]}`);
  // School role word codes ({PREFIX}-STUDENT/TEACHER/ADMIN/TECH/PRINCIPAL-NNNN).
  const roleCode = parseRoleCode(code);
  if (roleCode?.role) return mk(SCHOOL_KIND[roleCode.role], roleCode.role);
  // Aliases STU-/TCH-/ADM-/TECH- (TECH- also matches word codes above first).
  const alias = roleForAliasCode(code);
  if (alias) return mk(SCHOOL_KIND[alias], alias);
  return mk("unknown", null);
}

export const REDEEM_UNKNOWN_MESSAGE =
  "That code doesn't look right — check it and try again. Family codes look like FAM-PAR-XXXX or FAM-KID-XXXX, Scholar codes like SCHOLAR-ABCD-1234, school codes like MENLO-TEACHER-4821.";

// ---------------------------------------------------------------------------
// Default-to-free signup decision.
// ---------------------------------------------------------------------------

export type SignupPlanDecision = { plan: PlanId; role: AccountRole; reason: string };

/**
 * Decide a new account's plan/role. ONLY a server-verified code or
 * a verified school record (a schools row matched + approved
 * membership — not a bare domain) lifts an account off Free.
 * `emailDomainLooksLikeSchool` is accepted to pin the rule: it
 * changes nothing on its own.
 */
export function decideSignupPlan(input: {
  codeKind?: CodeKind | null;
  codeVerified?: boolean;
  emailDomainLooksLikeSchool?: boolean;
  verifiedSchoolRecord?: boolean;
}): SignupPlanDecision {
  if (input.codeVerified && input.codeKind && input.codeKind !== "unknown") {
    switch (input.codeKind) {
      case "family-parent": return { plan: "family", role: "parent", reason: "verified family parent code" };
      case "family-child": return { plan: "family", role: "child", reason: "verified family child code" };
      case "scholar": return { plan: "scholar", role: "student", reason: "verified Scholar code" };
      case "school-teacher": return { plan: "school", role: "teacher", reason: "verified school code" };
      case "school-admin": return { plan: "school", role: "administration", reason: "verified school code" };
      case "school-tech": return { plan: "school", role: "tech_department", reason: "verified school code" };
      case "school-student": return { plan: "school", role: "student", reason: "verified school code" };
    }
  }
  if (input.verifiedSchoolRecord) {
    return { plan: "school", role: "student", reason: "verified school record" };
  }
  // No code / unverified code / school-looking domain alone → Free.
  return { plan: "free", role: "student", reason: "default: no verified code or school record" };
}

// ---------------------------------------------------------------------------
// Monday week reset + remaining allowances.
// ---------------------------------------------------------------------------

/** Next Monday 00:00 UTC strictly after `now` (weekly reset moment). */
export function nextMondayReset(now: Date = new Date()): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = d.getUTCDay() || 7; // Mon=1 … Sun=7
  d.setUTCDate(d.getUTCDate() + (8 - dow));
  return d;
}
export function weekResetTimestamp(now: Date = new Date()): string {
  return nextMondayReset(now).toISOString();
}
export { isoWeekKey };

export type RemainingAllowances = {
  guides: number | null; homework: number | null; arena: number | null;
  videoPreviews: number | null; musicPreviews: number | null;
};
const left = (limit: number | null, used: number) =>
  limit === null ? null : Math.max(0, limit - used);

export function remainingAllowances(
  plan: PlanId, usage: UsageRecord, now: Date = new Date(),
): RemainingAllowances {
  const r = rollUsage(usage, now);
  const l = TIER_LIMITS[plan];
  return {
    guides: left(l.guidesPerWeek, r.guides),
    homework: left(l.homeworkPerDay, r.homework),
    arena: left(l.arenasPerWeek, r.arenas),
    videoPreviews: left(l.videoPreviews, r.videoPreviews ?? 0),
    musicPreviews: left(l.musicPreviews, r.musicPreviews ?? 0),
  };
}

// ---------------------------------------------------------------------------
// Family seats (2 parents + 2 children, single-use binding).
// ---------------------------------------------------------------------------

export type FamilyGroupSlots = {
  parent_code_1: string | null; parent_user_id_1: string | null;
  parent_code_2: string | null; parent_user_id_2: string | null;
  child_code_1: string | null; child_user_id_1: string | null;
  child_code_2: string | null; child_user_id_2: string | null;
};
export type SeatCheck =
  | { ok: true; slot: "parent_1" | "parent_2" | "child_1" | "child_2"; alreadyBound: boolean }
  | { ok: false; reason: "code-not-found" | "code-already-used" | "seats-full" };

/** Pure seat decision mirroring redeem_family_code (migration 0076). */
export function checkFamilySeat(
  group: FamilyGroupSlots, code: string, userId: string,
): SeatCheck {
  const c = normalizeRedeemCode(code);
  const slots = [
    ["parent_1", group.parent_code_1, group.parent_user_id_1],
    ["parent_2", group.parent_code_2, group.parent_user_id_2],
    ["child_1", group.child_code_1, group.child_user_id_1],
    ["child_2", group.child_code_2, group.child_user_id_2],
  ] as const;
  const match = slots.find(([, slotCode]) => slotCode !== null && normalizeRedeemCode(slotCode) === c);
  if (!match) return { ok: false, reason: "code-not-found" };
  const [slot, , boundUser] = match;
  if (boundUser === userId) return { ok: true, slot, alreadyBound: true };
  if (boundUser !== null) return { ok: false, reason: "code-already-used" };
  return { ok: true, slot, alreadyBound: false };
}
export function familySeatsUsed(group: FamilyGroupSlots): { parents: number; children: number } {
  return {
    parents: [group.parent_user_id_1, group.parent_user_id_2].filter(Boolean).length,
    children: [group.child_user_id_1, group.child_user_id_2].filter(Boolean).length,
  };
}

// ---------------------------------------------------------------------------
// Free-only header pill / nav / modal gating (genuine Free account).
// ---------------------------------------------------------------------------

export const isPaidPlan = (plan: PlanId) => plan !== "free";
/** Header pill + "Upgrade & Pricing" nav: Free accounts only;
 *  hidden for scholar/family/school. Signed-out (plan unknown)
 *  shows neither — never guess a plan. */
export function showFreePlanChrome(plan: PlanId | null, signedIn: boolean): boolean {
  return signedIn && plan === "free";
}
export function freePlanPillLabel(guidesLeft: number | null): string {
  return guidesLeft === null
    ? "Free Plan"
    : `Free Plan • ${guidesLeft}/${TIER_LIMITS.free.guidesPerWeek} Guides Left`;
}
/** Upgrade modal may trigger only for a genuine Free account
 *  (paid plans never see it; dismissal/test-surface rules live in
 *  lib/scholarUpgrade.ts shouldShowUpgradeModal). */
export function upgradeModalEligible(plan: PlanId | null): boolean {
  return plan === "free";
}

// ---------------------------------------------------------------------------
// /upgrade-pricing comparison (11 rows, Wave 45 Part 2).
// ---------------------------------------------------------------------------

export type ComparisonRow = { feature: string; free: string; scholar: string; family: string };
export const COMPARISON_ROWS: ComparisonRow[] = [
  { feature: "Study guides", free: "2 per week", scholar: "Unlimited", family: "Unlimited" },
  { feature: "Popup video explainers", free: "1 preview", scholar: "Unlimited", family: "Unlimited" },
  { feature: "Homework Helper", free: "4 problems per day", scholar: "Unlimited", family: "Unlimited" },
  { feature: "Calculator", free: "Included", scholar: "Included", family: "Included" },
  { feature: "Battle Arena games", free: "10 per week", scholar: "Unlimited", family: "Unlimited" },
  { feature: "Music Studio", free: "1 preview", scholar: "Unlimited", family: "Unlimited" },
  { feature: "Video Studio exports", free: "1 preview", scholar: "Unlimited", family: "Unlimited" },
  { feature: "Notability notes & Brain Dump", free: "Included", scholar: "Unlimited", family: "Unlimited" },
  { feature: "Mascot, coins & streaks", free: "Included", scholar: "Included", family: "Included + Family Quests" },
  { feature: "Accounts included", free: "1", scholar: "1", family: "4 (2 parents + 2 children)" },
  { feature: "Parent portal & permissions", free: "—", scholar: "—", family: "Included" },
];
