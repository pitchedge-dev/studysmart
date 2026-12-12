/**
 * Pricing tiers (Dec 1–3 mega-spec).
 *
 *   Free    — 2 guides/week, 4 homework problems/day, 10 arenas played/week
 *   Scholar — $5.99/month, everything unlimited
 *   School  — enter a school code → everything included (pilot schools)
 *
 * Enforcement is honest and local-first: usage is counted in
 * localStorage (per ISO week / per day buckets) and checked before a
 * generation / homework send / arena start. Scholar and School gating
 * is NOT a fake checkout — there is no payment flow in the app. The
 * upgrade path is a clearly-labelled page that explains Scholar costs
 * $5.99/month and that payment is set up outside the app for now; a
 * School code is validated against the `school_codes` table in
 * Supabase (see lib/schoolCodes.ts) and never unlocks on a guess.
 *
 * This module is pure logic (no imports) so the limits are unit
 * testable without a browser or a database.
 */

export type PlanId = "free" | "scholar" | "school" | "family";

// Prices are the single source of truth in lib/school.ts (Batch 2,
// Dec 4 spec) — re-exported here so the tier code never drifts from
// the School Plan module.
import {
  SCHOLAR_PRICE_MONTHLY_USD,
  SCHOOL_PRICE_MONTHLY_USD,
  SCHOOL_PRICE_YEARLY_USD,
} from "./school";

export const SCHOLAR_PRICE_MONTHLY = SCHOLAR_PRICE_MONTHLY_USD;
export const SCHOOL_FOUNDING_MONTHLY = SCHOOL_PRICE_MONTHLY_USD;
export const SCHOOL_FOUNDING_YEARLY = SCHOOL_PRICE_YEARLY_USD;

export type TierLimits = {
  /** Guides a Free plan may generate per ISO week (null = unlimited). */
  guidesPerWeek: number | null;
  /** Homework problems a Free plan may send per day (null = unlimited). */
  homeworkPerDay: number | null;
  /** Arena games a Free plan may play per ISO week (null = unlimited). */
  arenasPerWeek: number | null;
  /** Wave 45: lifetime Video Studio previews on Free (null = unlimited). */
  videoPreviews: number | null;
  /** Wave 45: lifetime Music Studio previews on Free (null = unlimited). */
  musicPreviews: number | null;
};

export const TIER_LIMITS: Record<PlanId, TierLimits> = {
  free: { guidesPerWeek: 2, homeworkPerDay: 4, arenasPerWeek: 10, videoPreviews: 1, musicPreviews: 1 },
  scholar: { guidesPerWeek: null, homeworkPerDay: null, arenasPerWeek: null, videoPreviews: null, musicPreviews: null },
  school: { guidesPerWeek: null, homeworkPerDay: null, arenasPerWeek: null, videoPreviews: null, musicPreviews: null },
  // Wave 45 Family ($9.99/mo, 4 accounts): unlimited like Scholar.
  family: { guidesPerWeek: null, homeworkPerDay: null, arenasPerWeek: null, videoPreviews: null, musicPreviews: null },
};

export type UsageKind = "guide" | "homework" | "arena" | "video" | "music";

export type UsageRecord = {
  /** ISO week key, e.g. "2026-W49". */
  week: string;
  /** Day key, e.g. "2026-12-04". */
  day: string;
  guides: number;
  homework: number;
  arenas: number;
  /** Wave 45 lifetime previews (optional: older stored records lack them). */
  videoPreviews?: number;
  musicPreviews?: number;
};

export const USAGE_STORAGE_KEY = "studysmart-usage-v1";
export const PLAN_STORAGE_KEY = "studysmart-plan-v1";
export const SCHOOL_CODE_STORAGE_KEY = "studysmart-school-code-v1";
/** Written by PricingTiers on a verified school code (the
 *  school's display name) and on the Scholar reminder toggle —
 *  both per-account, so sign-out removes them (Wave 16 Job D(c)). */
export const SCHOOL_NAME_STORAGE_KEY = "studysmart-school-name-v1";
export const SCHOLAR_REMINDER_STORAGE_KEY = "studysmart-scholar-reminder-v1";

/** ISO week key for a date (Monday-start weeks). */
export function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7; // Monday=1 … Sunday=7
  d.setUTCDate(d.getUTCDate() + 4 - day); // Thursday of this week
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export function dayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** A fresh usage record for the given moment (new week/day resets counts). */
export function freshUsage(now: Date = new Date()): UsageRecord {
  return { week: isoWeekKey(now), day: dayKey(now), guides: 0, homework: 0, arenas: 0, videoPreviews: 0, musicPreviews: 0 };
}

/**
 * Roll a stored record forward to the current week/day: counts reset
 * when the bucket changes, so a Free plan really does get 2 fresh
 * guides each week and 4 fresh homework problems each day.
 */
export function rollUsage(record: UsageRecord, now: Date = new Date()): UsageRecord {
  const week = isoWeekKey(now);
  const day = dayKey(now);
  if (record.week !== week) {
    // Lifetime video/music previews never reset with the week.
    return { week, day, guides: 0, homework: 0, arenas: 0,
      videoPreviews: record.videoPreviews ?? 0, musicPreviews: record.musicPreviews ?? 0 };
  }
  if (record.day !== day) {
    return { ...record, day, homework: 0 };
  }
  return record;
}

function limitFor(plan: PlanId, kind: UsageKind): number | null {
  const limits = TIER_LIMITS[plan];
  if (kind === "guide") return limits.guidesPerWeek;
  if (kind === "homework") return limits.homeworkPerDay;
  if (kind === "video") return limits.videoPreviews;
  if (kind === "music") return limits.musicPreviews;
  return limits.arenasPerWeek;
}

function usedCount(record: UsageRecord, kind: UsageKind): number {
  if (kind === "guide") return record.guides;
  if (kind === "homework") return record.homework;
  if (kind === "video") return record.videoPreviews ?? 0;
  if (kind === "music") return record.musicPreviews ?? 0;
  return record.arenas;
}

export type LimitCheck = {
  allowed: boolean;
  /** How many of this kind remain this bucket (null = unlimited). */
  remaining: number | null;
  /** Honest message shown when the limit is hit (null when allowed). */
  message: string | null;
};

/** Check whether one more use of `kind` is allowed under `plan`. */
export function checkLimit(plan: PlanId, kind: UsageKind, record: UsageRecord, now: Date = new Date()): LimitCheck {
  const limit = limitFor(plan, kind);
  if (limit === null) return { allowed: true, remaining: null, message: null };
  const rolled = rollUsage(record, now);
  const used = usedCount(rolled, kind);
  const remaining = Math.max(0, limit - used);
  if (used < limit) return { allowed: true, remaining, message: null };
  const kindLabel =
    kind === "guide" ? "study guides" : kind === "homework" ? "homework problems"
    : kind === "video" ? "Video Studio previews" : kind === "music" ? "Music Studio previews" : "arena games";
  const bucket = kind === "homework" ? "today" : kind === "video" || kind === "music" ? "on the Free plan" : "this week";
  return {
    allowed: false,
    remaining: 0,
    message:
      `You've used your ${limit} free ${kindLabel} for ${bucket}. ` +
      `Upgrade to Scholar ($${SCHOLAR_PRICE_MONTHLY}/month) for unlimited ${kindLabel}, ` +
      `or enter a school code if your school is part of the pilot.`,
  };
}

/** Return a new usage record with one use of `kind` recorded. */
export function recordUsage(plan: PlanId, kind: UsageKind, record: UsageRecord, now: Date = new Date()): UsageRecord {
  const rolled = rollUsage(record, now);
  const next = { ...rolled };
  if (kind === "guide") next.guides += 1;
  else if (kind === "homework") next.homework += 1;
  else if (kind === "video") next.videoPreviews = (next.videoPreviews ?? 0) + 1;
  else if (kind === "music") next.musicPreviews = (next.musicPreviews ?? 0) + 1;
  else next.arenas += 1;
  void plan; // limits do not change how usage is counted
  return next;
}

/** Human-readable plan label, e.g. "Free" / "Scholar ($5.99/month)". */
export function planLabel(plan: PlanId): string {
  if (plan === "scholar") return `Scholar ($${SCHOLAR_PRICE_MONTHLY}/month)`;
  if (plan === "school") return "School (pilot)";
  if (plan === "family") return "Family ($9.99/month)";
  return "Free";
}

/** A school code is 4–32 letters/digits/hyphens — anything else is not a code at all. */
export function isPlausibleSchoolCode(code: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9-]{3,31}$/.test(code.trim());
}

/** Normalise a school code for lookup (upper-case, trimmed). */
export function normalizeSchoolCode(code: string): string {
  return code.trim().toUpperCase();
}
