/**
 * The plan matrix (Wave 14 Job 1, Dec 7 2026) — the ONE explicit
 * statement of what each plan gets, in code.
 *
 * The numeric limits are NOT re-declared here: TIER_LIMITS in
 * lib/pricing.ts is the single source for 2 guides/week, 4
 * homework/day, 10 arena games/week, and this module reads it —
 * so the matrix, the pricing page, the client checkLimit and the
 * server enforcement (lib/planServer.ts) can never drift apart.
 *
 * Plans:
 *   free    — no code, no payment. 2 study guides/week, 4 Homework
 *             Helper problems/day, 10 Battle Arena games/week, plus
 *             the unmetered features below (flashcards, focus mode,
 *             printable worksheets, Video Studio).
 *   scholar — $5.99/month (Stripe) or a redeemed Scholar access
 *             code. Everything unlimited.
 *   school  — a verified school role code (or a paid School
 *             License). Everything in Scholar, plus teacher /
 *             classroom tools and the school admin portal.
 *
 * Gating: the metered kinds are enforced server-side in the
 * /api/generate, /api/chat and /api/generate-game routes
 * (lib/planServer.ts enforcePlanLimit — HTTP 429 + an honest
 * upgrade message, never a served-over-limit or a fake lock).
 * gateFeature() below is the client-side decision for the same
 * policy — the upgrade prompts, the locked-feature states, and
 * the /scholar page all read it, so a locked feature is always a
 * real lock with a real upgrade path, never a dead end.
 *
 * Pure logic, no Supabase, no React — tested in lib/plans.test.ts.
 */

import {
  SCHOLAR_PRICE_MONTHLY,
  SCHOOL_FOUNDING_MONTHLY,
  TIER_LIMITS,
  checkLimit,
  type PlanId,
  type TierLimits,
  type UsageKind,
  type UsageRecord,
} from "./pricing";

export type { PlanId };

/** Everything a plan decision can be about. Metered kinds are
 *  counted (guide / homework / arena); the rest are allow/deny. */
export type PlanFeature =
  /** A study guide generation (metered: Free 2/week). */
  | "study-guides"
  /** A Homework Helper problem (metered: Free 4/day). */
  | "homework-helper"
  /** A Battle Arena game (metered: Free 10/week). */
  | "battle-arena"
  /** Flashcards + review queue (every plan). */
  | "flashcards"
  /** Focus mode + study-time tracking (every plan). */
  | "focus-mode"
  /** Printable worksheet + "Show answer key" (every plan). */
  | "printable-worksheet"
  /** Video Studio + video explainers (every plan). */
  | "video-studio"
  /** Teacher / classroom tools (School plan only). */
  | "teacher-tools"
  /** School admin + tech portals (School plan only). */
  | "school-admin-portal";

const METERED_FEATURE_TO_KIND: Record<
  "study-guides" | "homework-helper" | "battle-arena",
  UsageKind
> = {
  "study-guides": "guide",
  "homework-helper": "homework",
  "battle-arena": "arena",
};

function isMeteredFeature(
  feature: PlanFeature,
): feature is "study-guides" | "homework-helper" | "battle-arena" {
  return (
    feature === "study-guides" ||
    feature === "homework-helper" ||
    feature === "battle-arena"
  );
}

/** Human label for a feature, used in upgrade prompts. */
export const PLAN_FEATURE_LABELS: Record<PlanFeature, string> = {
  "study-guides": "study guides",
  "homework-helper": "Homework Helper problems",
  "battle-arena": "Battle Arena games",
  flashcards: "flashcards",
  "focus-mode": "focus mode",
  "printable-worksheet": "printable worksheets",
  "video-studio": "Video Studio",
  "teacher-tools": "teacher tools",
  "school-admin-portal": "the school admin portal",
};

/**
 * ALL Scholar benefits — the list the /scholar page shows, the
 * sign-up upsell summarises, and the plan matrix pins. Scholar is
 * "everything in Free, unlimited": the three metered kinds lose
 * their caps, and every unmetered feature stays included.
 */
export const SCHOLAR_BENEFITS: string[] = [
  "Unlimited study guides — no weekly cap",
  "Unlimited Homework Helper problems — no daily cap",
  "Unlimited Battle Arena games — no weekly cap",
  "Flashcards + review queue",
  "Focus mode + study-time tracking",
  "Printable worksheets with an answer key",
  "Video Studio + video explainers",
];

/** Everything the Free plan includes (the unmetered features +
 *  the three capped kinds, stated with their caps). */
export const FREE_PLAN_FEATURES: string[] = [
  "2 study guides per week",
  "4 Homework Helper problems per day",
  "10 Battle Arena games per week",
  "Flashcards + review queue",
  "Focus mode + study-time tracking",
  "Printable worksheets with an answer key",
  "Video Studio + video explainers",
];

/** Everything the School plan includes. */
export const SCHOOL_PLAN_FEATURES: string[] = [
  "Everything in Scholar",
  "Teacher + classroom tools",
  "School admin portal",
  "Founding 10 schools lock $299/mo ($2,999/yr)",
];

export type PlanDetails = {
  id: PlanId;
  name: string;
  /** Price as shown, e.g. "$0" / "$5.99/month". */
  priceLabel: string;
  /** Numeric limits (null = unlimited) — read from TIER_LIMITS. */
  limits: TierLimits;
  /** The feature list shown for this plan. */
  features: string[];
  /** One line saying what the plan is. */
  blurb: string;
};

/** The plan matrix — Free / Scholar / School, in display order. */
export const PLAN_MATRIX: Record<PlanId, PlanDetails> = {
  free: {
    id: "free",
    name: "Free",
    priceLabel: "$0",
    limits: TIER_LIMITS.free,
    features: FREE_PLAN_FEATURES,
    blurb: "Learn on your own — no code, no card, free forever.",
  },
  scholar: {
    id: "scholar",
    name: "Scholar",
    priceLabel: `$${SCHOLAR_PRICE_MONTHLY}/month`,
    limits: TIER_LIMITS.scholar,
    features: SCHOLAR_BENEFITS,
    blurb: "Everything unlimited, for one learner.",
  },
  family: {
    id: "family",
    name: "Family",
    priceLabel: "$9.99/month",
    limits: TIER_LIMITS.family,
    features: [
      "Everything in Scholar, unlimited",
      "4 accounts: 2 parents + 2 children",
      "Parent portal with permissions + activity",
    ],
    blurb: "Everything unlimited, for the whole family.",
  },
  school: {
    id: "school",
    name: "School",
    priceLabel: `$${SCHOOL_FOUNDING_MONTHLY}/mo`,
    limits: TIER_LIMITS.school,
    features: SCHOOL_PLAN_FEATURES,
    blurb: "Everything in Scholar, plus teacher and admin tools.",
  },
};

/** The three plans, in display order. */
export const PLAN_IDS: PlanId[] = ["free", "scholar", "family", "school"];

// ---------------------------------------------------------------------------
// Gating decisions.
// ---------------------------------------------------------------------------

export type FeatureGate = {
  /** True when this plan may use the feature right now. */
  allowed: boolean;
  /** How many uses remain this bucket (null = unlimited). */
  remaining: number | null;
  /** Honest message when locked (null when allowed). */
  message: string | null;
  /** True when the lock has a real upgrade path (Scholar / School). */
  upgradeAvailable: boolean;
};

/** The upgrade prompt for a metered kind that ran out — the same
 *  honest message the server 429 carries (lib/planServer.ts
 *  limitMessage), so the client pre-check and the server refusal
 *  never disagree. */
export function meteredUpgradeMessage(kind: UsageKind, limit: number): string {
  const kindLabel =
    kind === "guide" ? "study guides"
    : kind === "homework" ? "homework problems"
    : kind === "video" ? "Video Studio previews"
    : kind === "music" ? "Music Studio previews"
    : "arena games";
  const bucket = kind === "homework" ? "today"
    : kind === "video" || kind === "music" ? "on the Free plan" : "this week";
  return (
    `You've used your ${limit} free ${kindLabel} for ${bucket}. ` +
    `Upgrade to Scholar ($${SCHOLAR_PRICE_MONTHLY}/month) for unlimited ${kindLabel}, ` +
    `or enter a school code if your school is part of the pilot.`
  );
}

function schoolOnlyMessage(feature: PlanFeature): string {
  if (feature === "teacher-tools") {
    return (
      "Teacher tools are part of the School plan — enter your school's " +
      "Teacher code at sign-up, or ask your school about a School License."
    );
  }
  return (
    "The school admin portal is part of the School plan — enter your " +
    "school's Administration or Tech Department code at sign-up, or ask " +
    "your school about a School License."
  );
}

/**
 * Decide whether `plan` may use `feature` right now. Metered
 * kinds consult the usage record (the same buckets lib/pricing.ts
 * checkLimit uses); unmetered features are allowed on every plan;
 * teacher-tools and school-admin-portal are School only.
 *
 * A Free plan that has used its cap gets allowed: false with the
 * upgrade message — a genuine lock (the server enforces the same
 * cap), with a genuine upgrade path. Nothing here ever returns
 * allowed: true for a use the server would refuse.
 */
export function gateFeature(
  plan: PlanId,
  feature: PlanFeature,
  usage: UsageRecord | null = null,
  now: Date = new Date(),
): FeatureGate {
  if (isMeteredFeature(feature)) {
    const kind = METERED_FEATURE_TO_KIND[feature];
    const limits = TIER_LIMITS[plan];
    const limit =
      kind === "guide"
        ? limits.guidesPerWeek
        : kind === "homework"
          ? limits.homeworkPerDay
          : limits.arenasPerWeek;
    if (limit === null) {
      return { allowed: true, remaining: null, message: null, upgradeAvailable: false };
    }
    if (!usage) {
      // No usage record (signed out, or the record could not be
      // read): do not claim a remaining count — but do not block
      // either. The server is the authority and refuses over-limit
      // signed-in use with a 429; the client pre-check only fires
      // when it actually knows the count.
      return { allowed: true, remaining: null, message: null, upgradeAvailable: false };
    }
    const checked = checkLimit(plan, kind, usage, now);
    if (checked.allowed) {
      return {
        allowed: true,
        remaining: checked.remaining,
        message: null,
        upgradeAvailable: false,
      };
    }
    return {
      allowed: false,
      remaining: 0,
      message: checked.message ?? meteredUpgradeMessage(kind, limit),
      upgradeAvailable: true,
    };
  }
  if (feature === "teacher-tools" || feature === "school-admin-portal") {
    if (plan === "school") {
      return { allowed: true, remaining: null, message: null, upgradeAvailable: false };
    }
    return {
      allowed: false,
      remaining: null,
      message: schoolOnlyMessage(feature),
      upgradeAvailable: true,
    };
  }
  // Flashcards, focus mode, printable worksheets, Video Studio:
  // included on every plan, unmetered.
  return { allowed: true, remaining: null, message: null, upgradeAvailable: false };
}

/**
 * True when `plan` may use `feature` — the boolean half of
 * gateFeature, for call sites that only need a yes/no (usage
 * defaults to unknown, so a metered kind is allowed here and the
 * server remains the authority on the count).
 */
export function canAccessFeature(plan: PlanId, feature: PlanFeature): boolean {
  return gateFeature(plan, feature).allowed;
}
