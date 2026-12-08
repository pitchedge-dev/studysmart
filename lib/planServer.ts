/**
 * Server-side Free-plan enforcement (Dec 5, plans job).
 *
 * The Free limits (2 guides/week, 4 homework problems/day, 10 arena
 * games/week — see lib/pricing.ts TIER_LIMITS) used to be enforced
 * only in the browser, from localStorage. This module enforces them
 * on the server, for signed-in users, against the `usage_events`
 * table (migration 0027):
 *
 *   - resolvePlan: subscriptions first (an active Scholar row wins),
 *     then an approved school_memberships row on a school whose
 *     subscription_status is active or on an ACTIVE pilot (Wave 15
 *     Job 1: an expired pilot reverts the account to Free limits —
 *     pilot_redeemed_at + 30 days), else free.
 *   - enforcePlanLimit: before a route serves a guide / homework
 *     reply / arena game, count this user's usage in the current
 *     window and refuse with HTTP 429 + an honest limit message when
 *     the limit is hit. Nothing is ever served over the limit, and
 *     nothing is ever faked.
 *   - recordUsageEvent: after a route successfully serves, insert one
 *     usage_events row (week/day bucket keys included). Usage starts
 *     at zero for everyone — no history is ever invented.
 *
 * FALLBACK, stated plainly: when NO Authorization token is sent
 * (signed-out user), the route serves exactly as before and the
 * client-side localStorage limits keep applying — a signed-out user
 * has no server identity to count. When the usage_events table is
 * unavailable (migration 0027 not applied live yet), the route also
 * serves and the localStorage limits keep applying — enforcement is
 * NOT pretended in that case (serverEnforced is false). The same
 * applies when Supabase itself is not configured.
 *
 * This module has NO runtime import of next/server (the limit refusal
 * is a plain web Response, which a Next.js route may return), so its
 * pure helpers are unit-testable in plain node — see
 * lib/planServer.test.ts.
 */

import type { SupabaseClient, User } from "@supabase/supabase-js";
import { getSupabaseWithToken, isSupabaseConfigured } from "./supabase";
import { isPilotActive } from "./school";
import {
  SCHOLAR_PRICE_MONTHLY,
  TIER_LIMITS,
  isoWeekKey,
  type PlanId,
  type UsageKind,
} from "./pricing";

/** HTTP status for a refused over-limit request — one status, everywhere. */
export const PLAN_LIMIT_STATUS = 429;

/** Day bucket key in UTC, e.g. "2026-12-05". */
export function dayKeyUTC(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** ISO week bucket key (Monday-start, UTC) — reuses lib/pricing's
 *  UTC-based isoWeekKey so server and client buckets agree. */
export function weekKeyUTC(date: Date): string {
  return isoWeekKey(date);
}

export type UsageBucket = {
  /** usage_events column the window is counted on. */
  column: "week_key" | "day_key";
  value: string;
};

/** Which bucket a usage kind is counted in: guides and arenas reset
 *  weekly, homework resets daily. */
export function bucketFor(kind: UsageKind, now: Date = new Date()): UsageBucket {
  if (kind === "homework") return { column: "day_key", value: dayKeyUTC(now) };
  return { column: "week_key", value: weekKeyUTC(now) };
}

/** The Free limit for one kind (null = unlimited on this plan). */
export function limitForKind(plan: PlanId, kind: UsageKind): number | null {
  const limits = TIER_LIMITS[plan];
  if (kind === "guide") return limits.guidesPerWeek;
  if (kind === "homework") return limits.homeworkPerDay;
  return limits.arenasPerWeek;
}

/** Pure check: is one more use of `kind` allowed at `used` uses? */
export function usageAllowed(plan: PlanId, kind: UsageKind, used: number): boolean {
  const limit = limitForKind(plan, kind);
  if (limit === null) return true;
  return used < limit;
}

function kindLabel(kind: UsageKind): string {
  if (kind === "guide") return "study guides";
  if (kind === "homework") return "homework problems";
  return "arena games";
}

/** Honest limit message: what ran out, when it resets, and the
 *  upgrade path. Never claims a payment went through. */
export function limitMessage(kind: UsageKind, limit: number): string {
  const bucket = kind === "homework" ? "today" : "this week";
  return (
    `You've used your ${limit} free ${kindLabel(kind)} for ${bucket}. ` +
    `Upgrade to Scholar ($${SCHOLAR_PRICE_MONTHLY}/month) for unlimited ${kindLabel(kind)}, ` +
    `or enter a school code if your school is part of the pilot.`
  );
}

// ---------------------------------------------------------------------------
// Plan resolution (pure part — testable without a database).
// ---------------------------------------------------------------------------

export type SubscriptionRowLike = { plan: string; status: string } | null;

export type SchoolMembershipRowLike = {
  /** The school's subscription_status, or null when unknown. */
  schoolSubscriptionStatus: string | null;
  /** The school's pilot_redeemed_at (Wave 15 Job 1): a pilot
   *  membership only exempts while the 30-day clock is still
   *  running. Null = the pilot was never activated, so no clock
   *  is running yet and the membership still counts. */
  pilotRedeemedAt?: string | null;
};

/**
 * Effective plan from the rows a route read: an active subscription
 * wins — Scholar when its plan is scholar, School when its plan is
 * school; otherwise an approved membership on a school whose
 * subscription is active or on an ACTIVE pilot (pilot schools are
 * included, not charged) exempts the user from Free limits; anything
 * else — cancelled/past_due subscription, past_due/cancelled school,
 * EXPIRED pilot (Wave 15 Job 1: pilot expiry reverts the account
 * to standard Free limits), pending membership, no rows at all — is
 * free. A cancelled subscription therefore reverts the user cleanly
 * to Free limits.
 */
export function resolvePlanFromRows(
  subscription: SubscriptionRowLike,
  memberships: SchoolMembershipRowLike[],
  now: Date = new Date()
): PlanId {
  // "active" and "trialing" both grant: a trialing subscription is a
  // Stripe trial with access (the webhook maps Stripe "trialing" to
  // our "trialing"); only a stopped-paying row (past_due, cancelled)
  // falls back to free or a school membership.
  if (subscription && (subscription.status === "active" || subscription.status === "trialing")) {
    if (subscription.plan === "scholar") return "scholar";
    if (subscription.plan === "school") return "school";
  }
  const schoolMember = (memberships ?? []).some((m) => {
    if (m.schoolSubscriptionStatus === "active") return true;
    if (m.schoolSubscriptionStatus !== "pilot") return false;
    // Pilot: live only while the 30-day clock runs. A null redeemed
    // date means the pilot was never activated — no clock yet, so
    // the membership still counts (same rule as the role-code
    // expiry check and isSchoolPlanActive in lib/school.ts).
    if (!m.pilotRedeemedAt) return true;
    return isPilotActive(m.pilotRedeemedAt, now);
  });
  if (schoolMember) return "school";
  return "free";
}

// ---------------------------------------------------------------------------
// Plan resolution + usage counting (server part).
// ---------------------------------------------------------------------------

export type PlanContext = {
  user: User | null;
  plan: PlanId;
  sb: SupabaseClient | null;
  /**
   * True only when the server could actually resolve the plan AND
   * count usage against the tables. False means "fall back to the
   * localStorage limits and serve" — enforcement is never pretended.
   */
  serverEnforced: boolean;
};

const NOT_ENFORCED: PlanContext = {
  user: null,
  plan: "free",
  sb: null,
  serverEnforced: false,
};

function bearerToken(headers: { get(name: string): string | null }): string | null {
  const raw = headers.get("authorization") ?? headers.get("Authorization");
  if (!raw) return null;
  const match = raw.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

/**
 * Resolve the signed-in user's plan from the Authorization header.
 * Returns NOT_ENFORCED (plan free, no user) when there is no token,
 * Supabase is not configured, or the token does not identify a user —
 * the route then serves as before.
 */
export async function getPlanContext(
  headers: { get(name: string): string | null }
): Promise<PlanContext> {
  const token = bearerToken(headers);
  if (!token || !isSupabaseConfigured()) return NOT_ENFORCED;
  const sb = getSupabaseWithToken(token);
  if (!sb) return NOT_ENFORCED;
  let user: User | null = null;
  try {
    const { data, error } = await sb.auth.getUser(token);
    if (error || !data?.user) return NOT_ENFORCED;
    user = data.user;
  } catch {
    return NOT_ENFORCED;
  }
  // Plan resolution. Any failure here (tables not applied yet, RLS
  // denial) falls back to free WITHOUT enforcement — a Scholar or
  // school user is never wrongly blocked, and a free user is never
  // wrongly told the server enforced anything.
  let planResolved = true;
  let subscription: SubscriptionRowLike = null;
  try {
    const { data, error } = await sb
      .from("subscriptions")
      .select("plan, status")
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();
    if (error) {
      planResolved = false;
    } else {
      subscription = (data as SubscriptionRowLike) ?? null;
    }
  } catch {
    planResolved = false;
  }
  let memberships: SchoolMembershipRowLike[] = [];
  try {
    const { data, error } = await sb
      .from("school_memberships")
      .select("school_id")
      .eq("user_id", user.id)
      .eq("status", "approved");
    if (error) {
      planResolved = false;
    } else {
      const rows = (data as Array<{ school_id: string }>) ?? [];
      if (rows.length > 0) {
        const ids = rows.map((r) => r.school_id);
        const { data: schools, error: schoolsError } = await sb
          .from("schools")
          .select("id, subscription_status, pilot_redeemed_at")
          .in("id", ids);
        if (schoolsError) {
          planResolved = false;
        } else {
          memberships = ((schools ?? []) as Array<{
            subscription_status: string | null;
            pilot_redeemed_at: string | null;
          }>).map((s) => ({
            schoolSubscriptionStatus: s.subscription_status,
            pilotRedeemedAt: s.pilot_redeemed_at,
          }));
        }
      }
    }
  } catch {
    planResolved = false;
  }
  const plan = planResolved
    ? resolvePlanFromRows(subscription, memberships)
    : "free";
  return { user, plan, sb, serverEnforced: planResolved };
}

/**
 * Count this user's usage of `kind` in the current window.
 * Returns null when the usage_events table is unavailable (migration
 * 0027 not applied yet, or the read was refused) — the caller serves
 * and falls back to the localStorage limits instead of pretending
 * the server counted anything.
 */
export async function countUsageInWindow(
  sb: SupabaseClient,
  userId: string,
  kind: UsageKind,
  now: Date = new Date()
): Promise<number | null> {
  const bucket = bucketFor(kind, now);
  try {
    const { count, error } = await sb
      .from("usage_events")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("kind", kind)
      .eq(bucket.column, bucket.value);
    if (error) {
      console.error("[planServer] usage count failed:", error.message);
      return null;
    }
    return count ?? 0;
  } catch (err) {
    console.error("[planServer] usage count threw:", err);
    return null;
  }
}

export type PlanGate =
  | { allowed: true; ctx: PlanContext }
  | { allowed: false; response: Response };

function limitResponse(kind: UsageKind, limit: number): Response {
  return new Response(
    JSON.stringify({
      error: limitMessage(kind, limit),
      limit,
      remaining: 0,
      plan: "free" as PlanId,
      kind,
      upgrade: "scholar" as PlanId,
    }),
    {
      status: PLAN_LIMIT_STATUS,
      headers: { "Content-Type": "application/json" },
    }
  );
}

/**
 * The gate every metered route calls BEFORE serving. Returns
 * { allowed: true, ctx } to serve (ctx tells the route whether to
 * record usage afterwards), or { allowed: false, response } — a 429
 * JSON refusal the route returns at once, without serving.
 *
 * Serve-without-counting cases (all honest, all documented):
 *   - no signed-in user (no token) — client localStorage limits apply;
 *   - plan is Scholar or School — unlimited, nothing to count;
 *   - the usage table is unavailable — localStorage limits apply.
 */
export async function enforcePlanLimit(
  headers: { get(name: string): string | null },
  kind: UsageKind,
  now: Date = new Date()
): Promise<PlanGate> {
  const ctx = await getPlanContext(headers);
  if (!ctx.user || !ctx.sb) return { allowed: true, ctx };
  if (ctx.plan !== "free") return { allowed: true, ctx };
  if (!ctx.serverEnforced) return { allowed: true, ctx };
  const used = await countUsageInWindow(ctx.sb, ctx.user.id, kind, now);
  if (used === null) {
    // Table unavailable mid-flight: serve, do not pretend.
    return { allowed: true, ctx: { ...ctx, serverEnforced: false } };
  }
  const limit = limitForKind("free", kind);
  if (limit === null || used < limit) {
    return { allowed: true, ctx };
  }
  return { allowed: false, response: limitResponse(kind, limit) };
}

/**
 * Record one served use. Call AFTER the route successfully served —
 * never before, so a failed generation does not eat quota — and only
 * when ctx.serverEnforced is true. A failed insert is logged, never
 * thrown: it must not fail a response that was already served.
 */
export async function recordUsageEvent(
  sb: SupabaseClient,
  userId: string,
  kind: UsageKind,
  now: Date = new Date()
): Promise<boolean> {
  try {
    const { error } = await sb.from("usage_events").insert({
      user_id: userId,
      kind,
      week_key: weekKeyUTC(now),
      day_key: dayKeyUTC(now),
    });
    if (error) {
      console.error("[planServer] usage record failed:", error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[planServer] usage record threw:", err);
    return false;
  }
}
