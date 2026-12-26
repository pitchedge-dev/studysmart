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
  // video/music are LIFETIME previews (Wave 45): counted across all
  // time in countUsageInWindow; the bucket value is unused for them.
  return { column: "week_key", value: weekKeyUTC(now) };
}
export const isLifetimePreviewKind = (kind: UsageKind) => kind === "video" || kind === "music";

/** The Free limit for one kind (null = unlimited on this plan). */
export function limitForKind(plan: PlanId, kind: UsageKind): number | null {
  const limits = TIER_LIMITS[plan];
  if (kind === "guide") return limits.guidesPerWeek;
  if (kind === "homework") return limits.homeworkPerDay;
  if (kind === "video") return limits.videoPreviews;
  if (kind === "music") return limits.musicPreviews;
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
  if (kind === "video") return "Video Studio previews";
  if (kind === "music") return "Music Studio previews";
  return "arena games";
}

/** Honest limit message: what ran out, when it resets, and the
 *  upgrade path. Never claims a payment went through. */
export function limitMessage(kind: UsageKind, limit: number): string {
  const bucket = kind === "homework" ? "today" : isLifetimePreviewKind(kind) ? "on the Free plan" : "this week";
  return (
    `You've used your ${limit} free ${kindLabel(kind)} for ${bucket}. ` +
    `Upgrade to Scholar ($${SCHOLAR_PRICE_MONTHLY}/month) for unlimited ${kindLabel(kind)}, ` +
    `or enter a school code if your school is part of the pilot.`
  );
}

// ---------------------------------------------------------------------------
// Plan resolution (pure part — testable without a database).
// ---------------------------------------------------------------------------

export type SubscriptionRowLike = {
  plan: string;
  status: string;
  /** Wave 62 referral weeks: a trialing row past ends_at grants
   *  nothing (the week is over; account reverts to Free). Paid
   *  rows keep ends_at in the future while active. */
  endsAt?: string | null;
} | null;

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
export type FamilyRowLike = {
  /** profiles.plan (migration 0076), null pre-migration/unknown. */
  profilePlan?: string | null;
  /** True when the user holds a seat in an active/trialing family group. */
  familyGroupActive?: boolean;
} | null;

export function resolvePlanFromRows(
  subscription: SubscriptionRowLike,
  memberships: SchoolMembershipRowLike[],
  now: Date = new Date(),
  family: FamilyRowLike = null
): PlanId {
  // Wave 45 Family: unlimited. A profiles.plan='family' stamp or an
  // active family-group seat wins (the stamp is written by
  // redeem_family_code / checkout; the seat check covers a stamp
  // that has not landed yet).
  if (family && (family.profilePlan === "family" || family.familyGroupActive)) {
    return "family";
  }
  // "active" and "trialing" both grant: a trialing subscription is a
  // Stripe trial with access (the webhook maps Stripe "trialing" to
  // our "trialing"); only a stopped-paying row (past_due, cancelled)
  // falls back to free or a school membership.
  const subscriptionLive =
    subscription &&
    (subscription.status === "active" || subscription.status === "trialing") &&
    !(subscription.endsAt && new Date(subscription.endsAt).getTime() <= now.getTime());
  if (subscription && subscriptionLive) {
    if (subscription.plan === "scholar") return "scholar";
    if (subscription.plan === "school") return "school";
    if (subscription.plan === "family") return "family";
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
      .select("plan, status, ends_at")
      .eq("user_id", user.id)
      .in("status", ["active", "trialing"])
      .maybeSingle();
    if (error) {
      planResolved = false;
    } else {
      const row = data as { plan: string; status: string; ends_at?: string | null } | null;
      subscription = row ? { plan: row.plan, status: row.status, endsAt: row.ends_at ?? null } : null;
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
  // Wave 45 family check — best-effort and NON-fatal: pre-0076 the
  // profiles.plan column / family_groups table do not exist, the
  // queries error, and the user simply resolves as before (never
  // wrongly blocked, never pretended family).
  let family: FamilyRowLike = null;
  try {
    const { data: profile } = await sb
      .from("profiles").select("plan, family_group_id")
      .eq("user_id", user.id).maybeSingle();
    const profilePlan = (profile as { plan?: string } | null)?.plan ?? null;
    let familyGroupActive = false;
    const groupId = (profile as { family_group_id?: string } | null)?.family_group_id;
    if (groupId) {
      const { data: group } = await sb
        .from("family_groups").select("status")
        .eq("id", groupId).maybeSingle();
      const status = (group as { status?: string } | null)?.status;
      familyGroupActive = status === "active" || status === "trialing";
      // A cancelled group revokes the stamp's effect.
      if (group && !familyGroupActive) {
        family = { profilePlan: null, familyGroupActive: false };
      }
    }
    if (!family) family = { profilePlan, familyGroupActive };
  } catch { /* pre-migration: family stays null */ }
  const plan = planResolved
    ? resolvePlanFromRows(subscription, memberships, new Date(), family)
    : family && (family.profilePlan === "family" || family.familyGroupActive)
      ? "family"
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
    let query = sb
      .from("usage_events")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("kind", kind);
    if (!isLifetimePreviewKind(kind)) query = query.eq(bucket.column, bucket.value);
    const { count, error } = await query;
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
      // Pre-0076 the kind check rejects video/music rows: logged,
      // never thrown, and enforcement already counted what exists.
      console.error("[planServer] usage record failed:", error.message);
      return false;
    }
    await syncUserUsage(sb, userId, kind, now);
    return true;
  } catch (err) {
    console.error("[planServer] usage record threw:", err);
    return false;
  }
}

/**
 * Best-effort user_usage snapshot sync (migration 0076): the
 * counter row the header pill / pricing card read. usage_events
 * stays the enforcement ledger; a failed sync (pre-migration
 * table missing, RLS) is logged and swallowed. Weekly counters
 * reset when week_reset_timestamp has passed; lifetime preview
 * flags never reset. Read-modify-write: a rare concurrent race
 * can undercount the SNAPSHOT by one — enforcement is unaffected.
 */
export async function syncUserUsage(
  sb: SupabaseClient, userId: string, kind: UsageKind, now: Date = new Date()
): Promise<boolean> {
  try {
    const { data } = await sb.from("user_usage").select("*")
      .eq("user_id", userId).maybeSingle();
    const row = (data ?? {}) as Record<string, unknown>;
    const resetAt = typeof row.week_reset_timestamp === "string"
      ? new Date(row.week_reset_timestamp) : null;
    const stale = !resetAt || resetAt.getTime() <= now.getTime();
    const num = (v: unknown) => (typeof v === "number" && !stale ? v : 0);
    const next = {
      user_id: userId,
      guides_count: num(row.guides_count) + (kind === "guide" ? 1 : 0),
      homework_count: num(row.homework_count) + (kind === "homework" ? 1 : 0),
      arena_count: num(row.arena_count) + (kind === "arena" ? 1 : 0),
      video_preview_used: row.video_preview_used === true || kind === "video",
      music_preview_used: row.music_preview_used === true || kind === "music",
      week_reset_timestamp: stale
        ? nextMondayResetUTC(now).toISOString()
        : (row.week_reset_timestamp as string),
      updated_at: now.toISOString(),
    };
    const { error } = await sb.from("user_usage").upsert(next, { onConflict: "user_id" });
    if (error) { console.error("[planServer] user_usage sync failed:", error.message); return false; }
    return true;
  } catch (err) {
    console.error("[planServer] user_usage sync threw:", err);
    return false;
  }
}

/** Next Monday 00:00 UTC (weekly reset; mirrors lib/familyPlan). */
export function nextMondayResetUTC(now: Date = new Date()): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + (8 - dow));
  return d;
}
