/**
 * Infinite Practice run persistence (Wave 43 Job J).
 *
 * Signed in + migration 0067 applied: finished runs are rows in
 * public.infinite_practice_runs; Personal Best and the School &
 * Friends leaderboard read REAL rows only, scoped to self + accepted
 * friends + approved same-school members (RLS enforces the same
 * scope; the client scope below is belt-and-braces + keeps the query
 * small).
 *
 * Signed out, or 0067 not applied yet: everything degrades honestly —
 * the run still plays and banks coins, Personal Best lives in
 * localStorage on this device (labelled as such), and the
 * leaderboard reports needsMigration instead of inventing rows.
 */

import {
  getProfilesByIds,
  getSupabase,
  listFriendships,
} from "./supabase";
import { listSameSchoolUserIds } from "./friends";
import { safeDisplayName } from "./nameFilter";
import {
  mergeLocalBest,
  orderLeaderboard,
  personalBestFromRows,
  type EndlessRunRow,
  type LeaderboardEntry,
  type PersonalBest,
  type RunSummary,
} from "./infinitePractice";

const LOCAL_BEST_PREFIX = "studysmart-endless-best:v1";

function localBestKey(userId: string | null): string {
  return userId ? `${LOCAL_BEST_PREFIX}:${userId}` : `${LOCAL_BEST_PREFIX}:guest`;
}

export function loadLocalBest(userId: string | null): PersonalBest | null {
  try {
    const raw = window.localStorage.getItem(localBestKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersonalBest;
    if (
      typeof parsed?.bestStreak !== "number" ||
      typeof parsed?.mostQuestions !== "number"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveLocalBest(
  userId: string | null,
  summary: RunSummary
): PersonalBest {
  const merged = mergeLocalBest(loadLocalBest(userId), summary);
  try {
    window.localStorage.setItem(localBestKey(userId), JSON.stringify(merged));
  } catch {
    // Storage blocked: the summary still shows; the best just won't persist.
  }
  return merged;
}

function isMissingTableError(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /infinite_practice_runs/i.test(error.message ?? "") &&
      /(does not exist|schema cache|not find)/i.test(error.message ?? "")
  );
}

export type SaveRunResult =
  | { saved: true }
  | { saved: false; needsMigration: boolean; message: string };

/** Record one finished run for the signed-in player. */
export async function saveEndlessRun(args: {
  userId: string;
  displayName: string;
  topic: string;
  summary: RunSummary;
}): Promise<SaveRunResult> {
  const sb = getSupabase();
  if (!sb) {
    return {
      saved: false,
      needsMigration: false,
      message: "Accounts are not set up yet — this run's best is saved on this device only.",
    };
  }
  const { error } = await sb.from("infinite_practice_runs").insert({
    user_id: args.userId,
    display_name: safeDisplayName(args.displayName, ""),
    mode: args.summary.mode,
    topic: args.topic.slice(0, 300),
    questions_answered: args.summary.answered,
    questions_correct: args.summary.correct,
    best_streak: args.summary.bestStreak,
    xp_earned: args.summary.xp,
    tier_label: args.summary.tierLabel,
    end_reason: args.summary.endReason,
  });
  if (!error) return { saved: true };
  if (isMissingTableError(error)) {
    return {
      saved: false,
      needsMigration: true,
      message:
        "Leaderboard storage isn't switched on yet — this run's best is saved on this device only.",
    };
  }
  console.error("[infinite-practice] save run failed:", error.message);
  return {
    saved: false,
    needsMigration: false,
    message: "Couldn't save this run to your account — its best is saved on this device.",
  };
}

export type LeaderboardResult = {
  entries: LeaderboardEntry[];
  personalBest: PersonalBest | null;
  needsMigration: boolean;
  /** Plain-language scope note for the UI. */
  scopeNote: string;
};

/**
 * School & Friends leaderboard: self + accepted friends + approved
 * members of the player's school(s). A player with no school sees
 * self + friends; a player with neither sees just themselves (or the
 * honest empty state before their first finished run).
 */
export async function fetchEndlessLeaderboard(
  userId: string
): Promise<LeaderboardResult> {
  const scopeNote =
    "Most questions in one run — you, your accepted friends, and approved members of your school. Real finished runs only.";
  const sb = getSupabase();
  if (!sb) {
    return { entries: [], personalBest: null, needsMigration: false, scopeNote };
  }

  const [friendships, sameSchoolIds] = await Promise.all([
    listFriendships(userId).catch(() => []),
    listSameSchoolUserIds(userId).catch(() => null),
  ]);
  const scope = new Set<string>([userId]);
  for (const f of friendships) {
    if (f.status !== "accepted") continue;
    scope.add(f.requester_id === userId ? f.addressee_id : f.requester_id);
  }
  if (sameSchoolIds) {
    for (const id of sameSchoolIds) scope.add(id);
  }

  const { data, error } = await sb
    .from("infinite_practice_runs")
    .select(
      "id, user_id, display_name, mode, topic, questions_answered, questions_correct, best_streak, xp_earned, tier_label, end_reason, created_at"
    )
    .in("user_id", [...scope])
    .order("questions_answered", { ascending: false })
    .limit(300);
  if (error) {
    return {
      entries: [],
      personalBest: null,
      needsMigration: isMissingTableError(error),
      scopeNote,
    };
  }
  const rows = (data as EndlessRunRow[]) ?? [];

  // Fresh profile names where available (snapshot is the fallback);
  // every displayed name passes the name filter.
  const profiles = await getProfilesByIds([...new Set(rows.map((r) => r.user_id))]).catch(
    () => []
  );
  const nameById = new Map(
    profiles.map((p) => [p.user_id, p.display_name || p.username])
  );
  const named = rows.map((r) => ({
    ...r,
    display_name: nameById.get(r.user_id) ?? r.display_name,
  }));

  return {
    entries: orderLeaderboard(named, {
      selfUserId: userId,
      scopeUserIds: scope,
      nameFilter: (raw) => safeDisplayName(raw, "StudySMART student"),
      limit: 20,
    }),
    personalBest: personalBestFromRows(rows, userId),
    needsMigration: false,
    scopeNote,
  };
}
