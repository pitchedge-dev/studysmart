/**
 * Wave 45 Part 5 — server-side family helpers for app/api/family/*.
 *
 * Auth: the caller's Supabase access token (Authorization: Bearer),
 * resolved with auth.getUser — never a client-supplied user id.
 * Reads/writes prefer the service-role client (a parent must read a
 * child's study_activity / student_metrics rows, which RLS scopes to
 * the child themself); every route validates family membership
 * BEFORE touching another member's data, so the service client never
 * widens access beyond the caller's own family. Without a service
 * key the token client is used and cross-member reads may come back
 * empty under RLS — routes say so honestly instead of faking rows.
 *
 * Pre-migration (0076 not applied): family_groups queries fail with
 * a missing-table error; routes return { live: false } and the UI
 * shows a plain "family tables not live yet" state. No fake data.
 */

import type { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getSupabaseServiceRole,
  getSupabaseWithToken,
  isSupabaseConfigured,
} from "./supabase";
import {
  parseFamilyGroup,
  parseChildPermissions,
  summarizeWeek,
  streakFromRows,
  isFamilyTableMissing,
  type ActivityDayRow,
  type ChildPermissions,
  type FamilyGroup,
} from "./familyPortal";

export function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}

export type FamilyAuth =
  | { ok: true; userId: string; email: string | null; db: SupabaseClient; serviceRole: boolean }
  | { ok: false; status: number; message: string };

export async function requireFamilyAuth(req: NextRequest): Promise<FamilyAuth> {
  const token = bearerToken(req);
  if (!token || !isSupabaseConfigured()) {
    return { ok: false, status: 401, message: "Sign in first — family features need your account." };
  }
  const tokenClient = getSupabaseWithToken(token);
  if (!tokenClient) {
    return { ok: false, status: 401, message: "Sign in first — family features need your account." };
  }
  const { data, error } = await tokenClient.auth.getUser(token);
  if (error || !data?.user) {
    return { ok: false, status: 401, message: "Your sign-in expired — sign in again and retry." };
  }
  const service = getSupabaseServiceRole();
  return {
    ok: true,
    userId: data.user.id,
    email: data.user.email ?? null,
    db: service ?? tokenClient,
    serviceRole: Boolean(service),
  };
}

export type FamilyLookup =
  | { live: true; family: FamilyGroup | null }
  | { live: false; family: null };

/**
 * The family group this user belongs to (any seat, or owner).
 * live:false = migration 0076 not applied yet.
 */
export async function loadFamilyForUser(
  db: SupabaseClient,
  userId: string
): Promise<FamilyLookup> {
  // One query per possible seat column spelling set; the first that
  // does not error on an unknown column wins. PostgREST .or() with a
  // missing column errors the whole query, so spellings are tried
  // in turn.
  const ors = [
    `owner_user_id.eq.${userId},parent_user_id_1.eq.${userId},parent_user_id_2.eq.${userId},child_user_id_1.eq.${userId},child_user_id_2.eq.${userId}`,
    `owner_user_id.eq.${userId},parent_1_user_id.eq.${userId},parent_2_user_id.eq.${userId},child_1_user_id.eq.${userId},child_2_user_id.eq.${userId}`,
  ];
  for (const or of ors) {
    const { data, error } = await db
      .from("family_groups")
      .select("*")
      .or(or)
      .limit(1);
    if (!error) {
      const row = (data ?? [])[0] as Record<string, unknown> | undefined;
      return { live: true, family: row ? parseFamilyGroup(row) : null };
    }
    if (isFamilyTableMissing(error)) return { live: false, family: null };
    // Unknown-column error → try the other spelling; anything else
    // is a real failure, surfaced as not-live rather than fake data.
    const m = (error.message ?? "").toLowerCase();
    if (!m.includes("column")) return { live: false, family: null };
  }
  return { live: false, family: null };
}

export async function loadChildPermissions(
  db: SupabaseClient,
  childUserId: string
): Promise<ChildPermissions> {
  const { data, error } = await db
    .from("child_permissions")
    .select("*")
    .eq("child_user_id", childUserId)
    .limit(1);
  if (error || !data?.length) return parseChildPermissions(null);
  return parseChildPermissions(data[0] as Record<string, unknown>);
}

export async function loadProfileNames(
  db: SupabaseClient,
  userIds: string[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!userIds.length) return out;
  const { data } = await db
    .from("profiles")
    .select("user_id, display_name, username")
    .in("user_id", userIds);
  for (const r of (data ?? []) as Array<Record<string, unknown>>) {
    const name =
      (typeof r.display_name === "string" && r.display_name.trim()) ||
      (typeof r.username === "string" && r.username.trim()) ||
      "";
    if (name) out.set(String(r.user_id), name);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Real child activity (study_activity / student_metrics / study_guides /
// arena_scores — the tables that actually exist; see report for sources)
// ---------------------------------------------------------------------------

export type ChildActivity = {
  userId: string;
  name: string;
  /** student_metrics pomodoro_minutes (last-7-days focus minutes,
   *  synced from the child's device); null = never synced (—). */
  focusMinutesWeek: number | null;
  focusRecordedAt: string | null;
  /** student_metrics music_overall latest synced /100; null = none. */
  musicScore: number | null;
  musicRecordedAt: string | null;
  week: ReturnType<typeof summarizeWeek>;
  streak: number;
  guidesThisWeek: number;
  feed: Array<{ at: string; text: string }>;
};

export async function loadChildActivity(
  db: SupabaseClient,
  childUserId: string,
  name: string,
  now: Date
): Promise<ChildActivity> {
  const since60 = new Date(now.getTime() - 60 * 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
  const [activityRes, metricsRes, guidesRes, arenaRes] = await Promise.all([
    db
      .from("study_activity")
      .select(
        "activity_date, xp, questions_answered, questions_correct, guides_generated, sections_completed, concepts_mastered, arena_games"
      )
      .eq("user_id", childUserId)
      .gte("activity_date", since60)
      .order("activity_date", { ascending: false }),
    db
      .from("student_metrics")
      .select("metric, value, recorded_at")
      .eq("student_id", childUserId)
      .in("metric", ["pomodoro_minutes", "music_overall"]),
    db
      .from("study_guides")
      .select("topic, kind, created_at")
      .eq("user_id", childUserId)
      .order("created_at", { ascending: false })
      .limit(20),
    db
      .from("arena_scores")
      .select("game_title, topic, score, accuracy, correct, answered, played_at")
      .eq("user_id", childUserId)
      .order("played_at", { ascending: false })
      .limit(10),
  ]);

  const rows = (activityRes.data ?? []) as ActivityDayRow[];
  const week = summarizeWeek(rows, now);
  const streak = streakFromRows(rows, now);

  let focusMinutesWeek: number | null = null;
  let focusRecordedAt: string | null = null;
  let musicScore: number | null = null;
  let musicRecordedAt: string | null = null;
  for (const r of (metricsRes.data ?? []) as Array<Record<string, unknown>>) {
    if (r.metric === "pomodoro_minutes") {
      focusMinutesWeek = Number(r.value);
      focusRecordedAt = String(r.recorded_at ?? "") || null;
    }
    if (r.metric === "music_overall") {
      musicScore = Number(r.value);
      musicRecordedAt = String(r.recorded_at ?? "") || null;
    }
  }

  const guides = (guidesRes.data ?? []) as Array<Record<string, unknown>>;
  const weekAgo = now.getTime() - 7 * 24 * 3600 * 1000;
  const guidesThisWeek = guides.filter(
    (g) => new Date(String(g.created_at)).getTime() >= weekAgo
  ).length;

  // Recent activity feed — real rows only, newest first.
  const feed: Array<{ at: string; text: string }> = [];
  for (const g of guides.slice(0, 8)) {
    feed.push({
      at: String(g.created_at),
      text: `Made a ${g.kind === "game" ? "game" : "study guide"}: ${String(g.topic ?? "Untitled")}`,
    });
  }
  for (const a of (arenaRes.data ?? []) as Array<Record<string, unknown>>) {
    feed.push({
      at: String(a.played_at),
      text: `Played Battle Arena (${String(a.topic ?? a.game_title ?? "game")}) — ${Number(a.correct ?? 0)}/${Number(a.answered ?? 0)} correct`,
    });
  }
  for (const r of rows.slice(0, 8)) {
    const q = Number(r.questions_answered) || 0;
    const s = Number(r.sections_completed) || 0;
    if (!q && !s) continue;
    const parts: string[] = [];
    if (q) parts.push(`answered ${q} question${q === 1 ? "" : "s"} (${Number(r.questions_correct) || 0} right)`);
    if (s) parts.push(`finished ${s} guide section${s === 1 ? "" : "s"}`);
    feed.push({ at: `${r.activity_date}T12:00:00`, text: parts.join(" and ") });
  }
  feed.sort((a, b) => (a.at < b.at ? 1 : -1));

  return {
    userId: childUserId,
    name,
    focusMinutesWeek,
    focusRecordedAt,
    musicScore,
    musicRecordedAt,
    week,
    streak,
    guidesThisWeek,
    feed: feed.slice(0, 15),
  };
}
