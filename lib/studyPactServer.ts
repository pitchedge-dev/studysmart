/**
 * Server-only helpers for the /api/study-pact/* routes
 * (Wave 43 Job B).
 *
 * Every route acts AS the caller (their access token), so the
 * migration-0063 RLS policies are the real gate: participants
 * only, friends-only insert, own-progress-only writes. No
 * service-role key is needed — or used — for this feature.
 * The caller id always comes from the verified token, never
 * from the request body.
 *
 * Do not import this from a client component.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseWithToken } from "./supabase";
import {
  computePactStreak,
  isMissingStudyPactTable,
  pactNotificationDedupeKey,
  shiftDateKey,
  shouldWarnStreakAtRisk,
  studyPactGoalLabel,
  type PactDayCompletion,
  type StudyPactNotificationType,
} from "./studyPact";

export const STUDY_PACTS_TABLE = "study_pacts";
export const STUDY_PACT_PROGRESS_TABLE = "study_pact_progress";
export const STUDY_PACT_NOTIFICATIONS_TABLE = "study_pact_notifications";

export type StudyPactRow = {
  id: string;
  requester_id: string;
  addressee_id: string;
  goal_kind: string;
  goal_count: number;
  status: string;
  created_at: string;
};

export type StudyPactProgressRow = {
  pact_id: string;
  user_id: string;
  progress_date: string;
  count: number;
  completed_at: string | null;
};

export type StudyPactNotificationRow = {
  id: string;
  pact_id: string;
  recipient_id: string;
  actor_id: string;
  type: StudyPactNotificationType;
  progress_date: string | null;
  created_at: string;
};

const PACT_COLUMNS =
  "id, requester_id, addressee_id, goal_kind, goal_count, status, created_at";
const PROGRESS_COLUMNS =
  "pact_id, user_id, progress_date, count, completed_at";
const NOTIFICATION_COLUMNS =
  "id, pact_id, recipient_id, actor_id, type, progress_date, created_at";

/** Resolve the caller from their session token. Null = not signed in. */
export async function authenticatePactCaller(
  accessToken: unknown
): Promise<{ userId: string; sb: SupabaseClient } | null> {
  const token =
    typeof accessToken === "string" && accessToken.trim()
      ? accessToken.trim()
      : null;
  if (!token) return null;
  const sb = getSupabaseWithToken(token);
  if (!sb) return null;
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return null;
  return { userId: data.user.id, sb };
}

export function otherParticipant(pact: StudyPactRow, userId: string): string {
  return pact.requester_id === userId
    ? pact.addressee_id
    : pact.requester_id;
}

export type PactProfile = {
  userId: string;
  displayName: string;
  username: string | null;
  avatarChoice: string | null;
};

/** Real profile names for banner/card copy. Best-effort: a
 *  missing profile reads as "Your friend", never an invented name. */
export async function loadPactProfiles(
  sb: SupabaseClient,
  userIds: string[]
): Promise<Map<string, PactProfile>> {
  const out = new Map<string, PactProfile>();
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return out;
  let { data, error }: {
    data: Array<Record<string, unknown>> | null;
    error: { code?: string; message?: string } | null;
  } = await sb
    .from("profiles")
    .select("user_id, username, display_name, avatar_choice")
    .in("user_id", ids);
  if (error && (error.code === "42703" || /avatar_choice/i.test(error.message ?? ""))) {
    // avatar_choice is migration 0034 — retry without it, same as
    // getProfilesByIds in lib/supabase.ts.
    const retry = await sb
      .from("profiles")
      .select("user_id, username, display_name")
      .in("user_id", ids);
    data = retry.data;
    error = retry.error;
  }
  if (error || !data) return out;
  for (const row of data as Array<Record<string, unknown>>) {
    const userId = String(row.user_id ?? "");
    if (!userId) continue;
    out.set(userId, {
      userId,
      displayName:
        typeof row.display_name === "string" && row.display_name.trim()
          ? row.display_name.trim()
          : "Your friend",
      username:
        typeof row.username === "string" && row.username.trim()
          ? row.username.trim()
          : null,
      avatarChoice:
        typeof row.avatar_choice === "string" ? row.avatar_choice : null,
    });
  }
  return out;
}

/**
 * Insert one banner notification. Duplicate dedupe_key (23505)
 * is success — the event was already notified. Returns false
 * only on a real failure (missing table included); callers treat
 * notification failure as non-fatal to the main action but the
 * list route will surface needsMigration on its own read.
 */
export async function insertPactNotification(
  sb: SupabaseClient,
  args: {
    pactId: string;
    recipientId: string;
    actorId: string;
    type: StudyPactNotificationType;
    progressDate?: string | null;
  }
): Promise<boolean> {
  const { error } = await sb.from(STUDY_PACT_NOTIFICATIONS_TABLE).insert({
    pact_id: args.pactId,
    recipient_id: args.recipientId,
    actor_id: args.actorId,
    type: args.type,
    progress_date: args.progressDate ?? null,
    dedupe_key: pactNotificationDedupeKey({
      type: args.type,
      pactId: args.pactId,
      recipientId: args.recipientId,
      progressDate: args.progressDate ?? null,
    }),
  });
  if (!error) return true;
  if (error.code === "23505") return true; // already notified
  console.error("[study-pact] notification insert failed:", error.message);
  return false;
}

export type SerializedPact = {
  id: string;
  status: string;
  goalKind: string;
  goalCount: number;
  goalLabel: string;
  /** "outgoing" = I sent it, "incoming" = friend sent it to me. */
  direction: "outgoing" | "incoming";
  friend: PactProfile;
  createdAt: string;
  /** Active pacts only: today's real progress + the streak. */
  today: { mine: number; friend: number } | null;
  streak: number | null;
};

export type SerializedNotification = {
  id: string;
  pactId: string;
  type: StudyPactNotificationType;
  progressDate: string | null;
  createdAt: string;
  /** Name the banner copy talks about (the friend — for the
   *  streak-at-risk self-alert that is the pact partner, not me). */
  friendName: string;
  goalLabel: string;
  streak: number | null;
};

export type PactListResult =
  | { needsMigration: true }
  | {
      needsMigration: false;
      pacts: SerializedPact[];
      notifications: SerializedNotification[];
    };

/**
 * Everything the banner + card render, from server rows only:
 * my pending (in/out) + active pacts with friend profiles,
 * today's progress and streaks, plus my unseen notifications.
 *
 * Side effect (by design): streak-at-risk generation. When the
 * caller's local time is past 8pm, their own goal is incomplete,
 * and a streak is on the line, one at-risk notification for
 * TODAY is inserted for the caller (dedupe makes repeats no-ops)
 * and included in this same response — so the alert appears in
 * the top banner on the first poll after 8pm. In-app only:
 * nothing is generated while the app is closed, and the friend's
 * alert is generated by THEIR banner in THEIR timezone, never
 * guessed from the caller's clock.
 */
export async function loadPactList(
  sb: SupabaseClient,
  userId: string,
  localDate: string,
  localHour: number
): Promise<PactListResult> {
  const { data: pactData, error: pactError } = await sb
    .from(STUDY_PACTS_TABLE)
    .select(PACT_COLUMNS)
    .or(`requester_id.eq.${userId},addressee_id.eq.${userId}`)
    .in("status", ["pending", "active"])
    .order("created_at", { ascending: false });
  if (pactError) {
    if (isMissingStudyPactTable(pactError)) return { needsMigration: true };
    console.error("[study-pact] list pacts failed:", pactError.message);
    throw new Error("list pacts failed");
  }
  const pacts = (pactData ?? []) as StudyPactRow[];
  const activePacts = pacts.filter((p) => p.status === "active");

  // Progress history for active pacts (streak window: last 120
  // days is far beyond any streak the UI needs to prove; older
  // rows stay in the table as the audit trail).
  let progressRows: StudyPactProgressRow[] = [];
  if (activePacts.length > 0) {
    const since = shiftDateKey(localDate, -120);
    const { data, error } = await sb
      .from(STUDY_PACT_PROGRESS_TABLE)
      .select(PROGRESS_COLUMNS)
      .in(
        "pact_id",
        activePacts.map((p) => p.id)
      )
      .gte("progress_date", since)
      .order("progress_date", { ascending: false })
      .limit(2000);
    if (error) {
      if (isMissingStudyPactTable(error)) return { needsMigration: true };
      console.error("[study-pact] list progress failed:", error.message);
      throw new Error("list progress failed");
    }
    progressRows = (data ?? []) as StudyPactProgressRow[];
  }

  const progressByPact = new Map<string, StudyPactProgressRow[]>();
  for (const row of progressRows) {
    const list = progressByPact.get(row.pact_id) ?? [];
    list.push(row);
    progressByPact.set(row.pact_id, list);
  }

  const streakByPact = new Map<string, number>();
  const todayByPact = new Map<string, { mine: number; friend: number }>();
  for (const pact of activePacts) {
    const friendId = otherParticipant(pact, userId);
    const rows = progressByPact.get(pact.id) ?? [];
    const byDate = new Map<string, PactDayCompletion>();
    let mineToday = 0;
    let friendToday = 0;
    for (const row of rows) {
      const entry =
        byDate.get(row.progress_date) ??
        { date: row.progress_date, mineDone: false, friendDone: false };
      const done = row.completed_at !== null || row.count >= pact.goal_count;
      if (row.user_id === userId) {
        entry.mineDone = done;
        if (row.progress_date === localDate) mineToday = row.count;
      } else if (row.user_id === friendId) {
        entry.friendDone = done;
        if (row.progress_date === localDate) friendToday = row.count;
      }
      byDate.set(row.progress_date, entry);
    }
    streakByPact.set(
      pact.id,
      computePactStreak([...byDate.values()], localDate)
    );
    todayByPact.set(pact.id, { mine: mineToday, friend: friendToday });
  }

  // Streak-at-risk: generate today's alert for the caller when
  // due (see the doc comment above). Insert BEFORE reading
  // notifications so it renders in this same response.
  for (const pact of activePacts) {
    const today = todayByPact.get(pact.id) ?? { mine: 0, friend: 0 };
    if (
      shouldWarnStreakAtRisk({
        localHour,
        myCountToday: today.mine,
        goalCount: pact.goal_count,
        streak: streakByPact.get(pact.id) ?? 0,
      })
    ) {
      await insertPactNotification(sb, {
        pactId: pact.id,
        recipientId: userId,
        actorId: userId,
        type: "streak_at_risk",
        progressDate: localDate,
      });
    }
  }

  const { data: notifData, error: notifError } = await sb
    .from(STUDY_PACT_NOTIFICATIONS_TABLE)
    .select(NOTIFICATION_COLUMNS)
    .eq("recipient_id", userId)
    .is("seen_at", null)
    .order("created_at", { ascending: false })
    .limit(20);
  if (notifError) {
    if (isMissingStudyPactTable(notifError)) return { needsMigration: true };
    console.error("[study-pact] list notifications failed:", notifError.message);
    throw new Error("list notifications failed");
  }
  const notifications = (notifData ?? []) as StudyPactNotificationRow[];

  // Notifications can reference declined/ended pacts that are not
  // in the open-pact list — load those rows for goal labels.
  const knownPactIds = new Set(pacts.map((p) => p.id));
  const extraPactIds = [
    ...new Set(
      notifications.map((n) => n.pact_id).filter((id) => !knownPactIds.has(id))
    ),
  ];
  const pactById = new Map(pacts.map((p) => [p.id, p]));
  if (extraPactIds.length > 0) {
    const { data } = await sb
      .from(STUDY_PACTS_TABLE)
      .select(PACT_COLUMNS)
      .in("id", extraPactIds);
    for (const row of (data ?? []) as StudyPactRow[]) {
      pactById.set(row.id, row);
    }
  }

  const profiles = await loadPactProfiles(sb, [
    ...pacts.map((p) => otherParticipant(p, userId)),
    ...notifications.map((n) => n.actor_id),
    ...[...pactById.values()].map((p) => otherParticipant(p, userId)),
  ]);
  const profileFor = (id: string): PactProfile =>
    profiles.get(id) ?? {
      userId: id,
      displayName: "Your friend",
      username: null,
      avatarChoice: null,
    };

  return {
    needsMigration: false,
    pacts: pacts.map((pact) => ({
      id: pact.id,
      status: pact.status,
      goalKind: pact.goal_kind,
      goalCount: pact.goal_count,
      goalLabel: studyPactGoalLabel(pact.goal_kind, pact.goal_count),
      direction:
        pact.requester_id === userId
          ? ("outgoing" as const)
          : ("incoming" as const),
      friend: profileFor(otherParticipant(pact, userId)),
      createdAt: pact.created_at,
      today:
        pact.status === "active"
          ? todayByPact.get(pact.id) ?? { mine: 0, friend: 0 }
          : null,
      streak:
        pact.status === "active" ? streakByPact.get(pact.id) ?? 0 : null,
    })),
    notifications: notifications
      .filter((n) => {
        // An at-risk alert for a goal since completed (or a past
        // day) is moot — never nag about a saved streak.
        if (n.type !== "streak_at_risk") return true;
        if (n.progress_date !== localDate) return false;
        const pact = pactById.get(n.pact_id);
        const today = todayByPact.get(n.pact_id);
        if (!pact || !today) return false;
        return today.mine < pact.goal_count;
      })
      .map((n) => {
        const pact = pactById.get(n.pact_id);
        const friendId = pact
          ? otherParticipant(pact, userId)
          : n.actor_id;
        return {
          id: n.id,
          pactId: n.pact_id,
          type: n.type,
          progressDate: n.progress_date,
          createdAt: n.created_at,
          friendName: profileFor(friendId).displayName,
          goalLabel: pact
            ? studyPactGoalLabel(pact.goal_kind, pact.goal_count)
            : "your daily goal",
          streak: streakByPact.get(n.pact_id) ?? null,
        };
      }),
  };
}

/** One pact by id, as the caller (RLS: participants only — anyone
 *  else gets null, which routes report as "no longer exists"). */
export async function loadPactById(
  sb: SupabaseClient,
  pactId: string
): Promise<
  | { pact: StudyPactRow }
  | { pact: null; needsMigration: boolean }
> {
  const { data, error } = await sb
    .from(STUDY_PACTS_TABLE)
    .select(PACT_COLUMNS)
    .eq("id", pactId)
    .maybeSingle();
  if (error) {
    if (isMissingStudyPactTable(error))
      return { pact: null, needsMigration: true };
    console.error("[study-pact] load pact failed:", error.message);
    return { pact: null, needsMigration: false };
  }
  if (!data) return { pact: null, needsMigration: false };
  return { pact: data as StudyPactRow };
}
