/**
 * Streaks + coins + daily goal (Duolingo pattern, honest version).
 *
 * Every number here comes from the user's REAL activity only — a new user
 * sees 0 everywhere. coins are awarded only for correct answers, completed
 * sections, and mastered concepts — never for clicks, page views, or
 * generating a guide. A "study day" (which builds the streak) is a day
 * with at least one answered question, one completed section, or one
 * generated guide. Daily goal: answer 5 questions a day.
 *
 * Storage: localStorage always (works signed out). When signed in, each
 * day's totals are ALSO upserted to the `study_activity` Supabase table
 * (migration 0004) — best effort only: if the table does not exist yet
 * (migration not applied live), the sync fails silently and local state
 * keeps working. Nothing here blocks the app.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabase } from "./supabase";
import { computeTabLockStreak, dateKeyOffset, todayKey } from "./activityDays";

// Pure day helpers live in lib/activityDays.ts (no React) so server
// code can use them too — re-exported here so existing imports
// (lib/activity.test.ts, lib/weeklyGoal.ts, app/page.tsx) keep working.
export { computeTabLockStreak, todayKey } from "./activityDays";

export const DAILY_GOAL_QUESTIONS = 5;
export const XP_PER_CORRECT = 10;
export const XP_PER_SECTION = 15;
export const XP_PER_MASTERY = 25;
/** A completed 25-minute focus session (Pomodoro pattern). */
/** Wave 118: focus pays 10 coins/minute (lib/focusCoins.ts);
 *  a default 25-minute session is 250 coins. */
export const XP_PER_FOCUS_SESSION = 250;
/** A focus session finished without leaving the tab (Tab-Lock):
 *  double coins — 50 instead of 25. The session still counts once. */
export const XP_PER_FOCUS_SESSION_TAB_LOCKED = 250;
export const STREAK_MILESTONES = [3, 7, 14, 30];

export type ActivityDay = {
  date: string; // YYYY-MM-DD, local date
  xp: number;
  questionsAnswered: number;
  questionsCorrect: number;
  guidesGenerated: number;
  sectionsCompleted: number;
  conceptsMastered: number;
  arenaGames: number;
  /** Finished Battle Arena games with accuracy >= 70% — the app's own
   *  win line (BattleArena plays the win fanfare and confetti at >= 0.7).
   *  Local only, like focusSessions (no column in study_activity). */
  arenaWins: number;
  /** Completed 25-minute focus sessions (Pomodoro). Local only — not a
   *  column in the study_activity table, so it is never sent to Supabase
   *  (see syncDayToSupabase). */
  focusSessions: number;
  /** Of those focus sessions, the ones finished without leaving the tab
   *  (Tab-Lock — the FocusTimer saw no `visibilitychange → hidden`
   *  during the session). Local only, like focusSessions (no column
   *  in study_activity), so the Tab-Lock streak is computed client-side
   *  from the local days, exactly like the study streak. Optional
   *  because days saved before this field existed have no value —
   *  every reader treats a missing value as 0. */
  tabLockedSessions?: number;
};

export type LastGuide = {
  title: string;
  guideId: string | null;
  guideKey: string | null;
  openedAt: string; // ISO timestamp
};

export type ActivityState = {
  days: Record<string, ActivityDay>;
  lastGuide: LastGuide | null;
  celebratedMilestones: number[];
};

/**
 * Storage keys are scoped per user: signed-out play uses the legacy
 * key, and every signed-in account gets its own key. A brand-new
 * account therefore starts at 0 streak / 0 coins instead of inheriting
 * the previous account's counters from this device — that leak was
 * the old behaviour, one shared key for everybody.
 *
 * NOTE: existing signed-in players' local history lives under the
 * legacy key and is NOT copied over (it cannot be attributed to one
 * account — that is exactly the leak). Their server-side days are
 * restored by the Supabase merge below; only the local-only counters
 * (arena wins, focus sessions, tab-locked sessions) restart.
 */
const LEGACY_STORAGE_KEY = "studysmart-activity:v1";

/**
 * Remove the shared signed-out activity bucket (Wave 19 Job C).
 * Called ONLY on a real sign-out transition (the SIGNED_OUT event
 * in app/page.tsx) — never on a plain page load while signed out,
 * or a guest's own pre-sign-in progress would vanish on every
 * reload. The bucket is unattributed: it holds whatever the last
 * signed-out session earned, including activity from before
 * per-user keys existed, so after a sign-out the next viewer is
 * an unknown guest and the signed-out home must read neutral
 * (0 coins, no streak, checklist unchecked) rather than the previous
 * account's numbers. Signed-in activity lives under the per-user
 * key and is untouched by this.
 */
export function clearGuestActivity(): void {
  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // Private mode / unavailable storage: nothing to clear, and
    // the hook re-reads on the next account change anyway.
  }
}

export function storageKeyFor(userId: string | null): string {
  if (!userId) return LEGACY_STORAGE_KEY;
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  return `${LEGACY_STORAGE_KEY}:${safe}`;
}

export function emptyDay(date: string): ActivityDay {
  return {
    date,
    xp: 0,
    questionsAnswered: 0,
    questionsCorrect: 0,
    guidesGenerated: 0,
    sectionsCompleted: 0,
    conceptsMastered: 0,
    arenaGames: 0,
    arenaWins: 0,
    focusSessions: 0,
    tabLockedSessions: 0,
  };
}

function loadLocal(key: string): ActivityState {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return { days: {}, lastGuide: null, celebratedMilestones: [] };
    const parsed = JSON.parse(raw) as Partial<ActivityState>;
    return {
      days: parsed.days ?? {},
      lastGuide: parsed.lastGuide ?? null,
      celebratedMilestones: parsed.celebratedMilestones ?? [],
    };
  } catch {
    return { days: {}, lastGuide: null, celebratedMilestones: [] };
  }
}

function saveLocal(state: ActivityState, key: string): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Storage unavailable — activity stays in memory for this session.
  }
}

export function isStudyDay(day: ActivityDay | undefined): boolean {
  if (!day) return false;
  return (
    day.questionsAnswered > 0 ||
    day.sectionsCompleted > 0 ||
    day.guidesGenerated > 0 ||
    (day.focusSessions ?? 0) > 0
  );
}

/** Consecutive study days ending today (or yesterday, if today has no activity yet). */
export function computeStreak(days: Record<string, ActivityDay>): number {
  let streak = 0;
  // If today has no activity yet, the streak is measured from yesterday.
  const startOffset = isStudyDay(days[todayKey()]) ? 0 : 1;
  for (let i = startOffset; ; i++) {
    if (isStudyDay(days[dateKeyOffset(i)])) streak += 1;
    else break;
  }
  return streak;
}

// computeTabLockStreak lives in lib/activityDays.ts (pure, no React)
// and is re-exported at the top of this file.

export function totalXp(days: Record<string, ActivityDay>): number {
  return Object.values(days).reduce((n, d) => n + d.xp, 0);
}

export function totalQuestions(days: Record<string, ActivityDay>): number {
  return Object.values(days).reduce((n, d) => n + d.questionsAnswered, 0);
}

/** All completed 25-minute focus sessions, across all days — the
 *  same total the Achievements section reads (see
 *  computeAchievementStats in lib/achievements.ts). A fresh account
 *  has none, so this is 0 until a session is actually finished. */
export function totalFocusSessions(days: Record<string, ActivityDay>): number {
  return Object.values(days).reduce((n, d) => n + (d.focusSessions ?? 0), 0);
}

/** All Tab-Lock focus sessions (finished without leaving the tab),
 *  across all days — the companion total to the Tab-Lock streak
 *  (computeTabLockStreak). A fresh account has none, so this is 0
 *  until a locked session is actually finished. */
export function totalTabLockedSessions(days: Record<string, ActivityDay>): number {
  return Object.values(days).reduce((n, d) => n + (d.tabLockedSessions ?? 0), 0);
}

/** Pure day-mutation for one finished focus session — exported for
 *  tests (the hook itself is not unit-testable without a renderer).
 *  focusSessions increments once either way; tabLockedSessions
 *  increments only when the session stayed on the tab; coins are +50
 *  locked / +25 unlocked. */
export function applyFocusSession(day: ActivityDay, tabLocked: boolean, minutes: number = 25): ActivityDay {
  const mins = Math.min(180, Math.max(1, Math.round(minutes) || 25));
  return {
    ...day,
    focusSessions: (day.focusSessions ?? 0) + 1,
    tabLockedSessions: (day.tabLockedSessions ?? 0) + (tabLocked ? 1 : 0),
    // Wave 118: flat 10 coins per minute set (60 min = 600).
    xp: day.xp + mins * 10,
  };
}

/**
 * Pure day-mutation for one banked Infinite Practice Endless run
 * (Wave 43 Job J) — exported for tests. The run's whole coins pool
 * (base + streak multipliers + booster + boss bonus + drops, computed
 * by lib/infinitePractice.ts) lands in the day's real coins in ONE
 * credit at Cash Out / hearts-out; questions answered/correct and
 * the arena-game count land with it, so daily goal, streak, and
 * Achievements all see the run exactly once. Callers must go through
 * the once-only bankRun gate in lib/infinitePractice.ts — this
 * function itself just applies the numbers it is given.
 */
/** Pure day-mutation for a verified bonus-coins award (Wave 43 Job N
 *  mascot study room +25%): coins only, no session/question counts —
 *  the underlying focus session was already recorded. Callers must
 *  only call this after the award ledger insert succeeds
 *  (migration 0070), never optimistically. */
export function applyBonusXp(day: ActivityDay, bonusXp: number): ActivityDay {
  const xp = Math.max(0, Math.floor(bonusXp));
  if (xp === 0) return day;
  return { ...day, xp: day.xp + xp };
}

export function applyEndlessBank(
  day: ActivityDay,
  run: { xp: number; answered: number; correct: number }
): ActivityDay {
  const answered = Math.max(0, Math.floor(run.answered));
  const correct = Math.min(answered, Math.max(0, Math.floor(run.correct)));
  return {
    ...day,
    xp: day.xp + Math.max(0, Math.floor(run.xp)),
    questionsAnswered: day.questionsAnswered + answered,
    questionsCorrect: day.questionsCorrect + correct,
    arenaGames: day.arenaGames + 1,
  };
}

/** Best-effort sync of one day to Supabase. Silently no-ops when the
 *  study_activity table does not exist yet or the user is signed out. */
async function syncDayToSupabase(
  userId: string | null,
  day: ActivityDay
): Promise<void> {
  if (!userId) return;
  const sb = getSupabase();
  if (!sb) return;
  try {
    const { error } = await sb.from("study_activity").upsert(
      {
        user_id: userId,
        activity_date: day.date,
        xp: day.xp,
        questions_answered: day.questionsAnswered,
        questions_correct: day.questionsCorrect,
        guides_generated: day.guidesGenerated,
        sections_completed: day.sectionsCompleted,
        concepts_mastered: day.conceptsMastered,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,activity_date" }
    );
    if (error) throw error;
  } catch {
    // Table missing / RLS / offline — local state is the source of truth.
  }
}

/** Best-effort load of the user's days from Supabase, merged over local
 *  state (per-day, per-field max — never lowers a real number). */
async function loadDaysFromSupabase(
  userId: string
): Promise<Record<string, ActivityDay>> {
  const sb = getSupabase();
  if (!sb) return {};
  try {
    const { data, error } = await sb
      .from("study_activity")
      .select("*")
      .eq("user_id", userId);
    if (error || !data) return {};
    const out: Record<string, ActivityDay> = {};
    for (const row of data as Array<Record<string, unknown>>) {
      const date = String(row.activity_date ?? "");
      if (!date) continue;
      out[date] = {
        date,
        xp: Number(row.xp ?? 0),
        questionsAnswered: Number(row.questions_answered ?? 0),
        questionsCorrect: Number(row.questions_correct ?? 0),
        guidesGenerated: Number(row.guides_generated ?? 0),
        sectionsCompleted: Number(row.sections_completed ?? 0),
        conceptsMastered: Number(row.concepts_mastered ?? 0),
        arenaGames: Number(row.arena_games ?? 0),
        // arenaWins + focusSessions + tabLockedSessions are local-only;
        // the table has no such columns.
        arenaWins: 0,
        focusSessions: 0,
        tabLockedSessions: 0,
      };
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Standalone recorder for screens that do not mount the useActivity hook
 * (e.g. the dedicated /guide/[id] page). Loads the stored state, applies
 * one event, saves, and best-effort syncs to Supabase. The home page's
 * hook picks the new totals up on its next mount.
 */
export function recordActivityNow(
  kind: "question" | "section" | "mastery",
  opts?: { correct?: boolean; userId?: string | null }
): void {
  try {
    // Scoped to the signed-in user (or the shared signed-out key) —
    // a question answered on one account must never land in another
    // account's streak/coins.
    const storageKey = storageKeyFor(opts?.userId ?? null);
    const state = loadLocal(storageKey);
    const key = todayKey();
    const day = { ...(state.days[key] ?? emptyDay(key)) };
    if (kind === "question") {
      day.questionsAnswered += 1;
      if (opts?.correct) {
        day.questionsCorrect += 1;
        day.xp += XP_PER_CORRECT;
      }
    } else if (kind === "section") {
      day.sectionsCompleted += 1;
      day.xp += XP_PER_SECTION;
    } else {
      day.conceptsMastered += 1;
      day.xp += XP_PER_MASTERY;
    }
    const next = { ...state, days: { ...state.days, [key]: day } };
    saveLocal(next, storageKey);
    void syncDayToSupabase(opts?.userId ?? null, day);
  } catch {
    // Activity recording must never break studying.
  }
}

/**
 * Bank one finished Infinite Practice Endless run into the real coins
 * system (Wave 43 Job J): loads the stored state for this user,
 * applies applyEndlessBank to today, saves, and best-effort syncs to
 * Supabase study_activity — the same path recordActivityNow uses, so
 * the home header, streak, daily goal, and Achievements all pick the
 * run up. Call EXACTLY once per run (the bankRun gate in
 * lib/infinitePractice.ts enforces that); a run with 0 answered
 * questions banks nothing and does not count as an arena game.
 */
export function bankEndlessRunXp(
  run: { xp: number; answered: number; correct: number },
  opts?: { userId?: string | null }
): boolean {
  try {
    if (!run || run.answered <= 0) return false;
    const storageKey = storageKeyFor(opts?.userId ?? null);
    const state = loadLocal(storageKey);
    const key = todayKey();
    const day = applyEndlessBank(state.days[key] ?? emptyDay(key), run);
    const next = { ...state, days: { ...state.days, [key]: day } };
    saveLocal(next, storageKey);
    void syncDayToSupabase(opts?.userId ?? null, day);
    return true;
  } catch {
    // Banking must never break the summary screen.
    return false;
  }
}

export type ActivityApi = {
  state: ActivityState;
  streak: number;
  xp: number;
  /**
   * True once local state is loaded AND the server-days merge has
   * settled, failed, or timed out (5s) — i.e. the numbers above are
   * the user's real totals, not local-only zeros. Until then the
   * header and Achievements show "…" instead of 0: the Home header
   * and Achievements read the same activity object, so they can only
   * disagree when one is observed before the async merge lands and
   * the other after (the live "0 coins" vs "2,000 coins" disagreement).
   * A slow or offline Supabase never blocks the UI — the timeout
   * settles it on local state, which is the source of truth then.
   */
  ready: boolean;
  today: ActivityDay;
  todayGoalDone: boolean;
  totalQuestionsAnswered: number;
  /** All completed 25-minute focus sessions, across all days — the
   *  same total the Achievements section shows. The home Focus card
   *  reads this, never a component-local count, so the two can never
   *  disagree (a local count reset to 0 every time the card
   *  remounted — that was the 2026-11-25 "0 focus sessions done"
   *  vs "1 focus session" bug). */
  totalFocusSessions: number;
  /** Consecutive days with at least one Tab-Lock focus session, ending
   *  today (or yesterday, if today has none yet) — the teacher
   *  tracker's "Tab-Lock streak" column reads this. Local-only, like
   *  the study streak: computed from the local days, never from
   *  Supabase (focus sessions have no table column). */
  tabLockStreak: number;
  /** All Tab-Lock focus sessions, across all days (see
   *  totalTabLockedSessions) — the raw count behind the streak. */
  totalTabLockedSessions: number;
  /** Milestone just crossed (3/7/14/30) that has not been celebrated yet. */
  milestone: number | null;
  dismissMilestone: () => void;
  recordQuestion: (correct: boolean) => void;
  recordGuideGenerated: (title: string, guideId?: string | null, guideKey?: string | null) => void;
  recordSectionCompleted: () => void;
  recordConceptMastered: () => void;
  recordArenaGame: (correct: number, total: number) => void;
  /** Mark one finished Battle Arena game (no question counts — those
   *  are recorded per answer, so this never double-counts). */
  recordArenaPlayed: () => void;
  /** Mark one finished Battle Arena game won at >= 70% accuracy (the
   *  app's own win line — see BattleArena's win fanfare / confetti). */
  recordArenaWin: () => void;
  /** A completed focus session (10 coins/minute set, counts as a study day). */
  recordFocusSession: (tabLocked?: boolean, minutes?: number) => void;
  /** Credit verified bonus coins (mascot study room). Only after the
   *  durable award insert succeeds — see applyBonusXp. */
  recordBonusXp: (bonusXp: number) => void;
  saveLastGuide: (guide: LastGuide) => void;
  /** Clear the "continue where you left off" entry (guide unopenable). */
  clearLastGuide: () => void;
  checklist: { generatedGuide: boolean; answeredFive: boolean; triedArena: boolean };
};

export function useActivity(userId: string | null): ActivityApi {
  const [state, setState] = useState<ActivityState>(() => ({
    days: {},
    lastGuide: null,
    celebratedMilestones: [],
  }));
  const [loaded, setLoaded] = useState(false);
  // Remote-settled flag for `ready` (see ActivityApi): starts true
  // for signed-out play (nothing remote to wait for) and is reset by
  // the merge effect below whenever a merge is attempted.
  const [remoteReady, setRemoteReady] = useState(true);
  const stateRef = useRef(state);
  stateRef.current = state;
  const userRef = useRef(userId);
  userRef.current = userId;
  // The storage key for whoever is signed in right now. Refs (not
  // state) so the callbacks below always write to the current user's
  // key, even if the user changed between render and callback.
  const keyRef = useRef(storageKeyFor(userId));
  keyRef.current = storageKeyFor(userId);

  // Load local state on mount AND whenever the signed-in user changes
  // (sign-in, sign-out, account switch): each account sees only its
  // own days, streak, coins, and "continue where you left off" entry. A
  // brand-new account loads an empty state — 0 streak, 0 coins.
  useEffect(() => {
    setState(loadLocal(keyRef.current));
    setLoaded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    // Every (re)load starts unsettled until the remote merge is
    // attempted — otherwise the header and Achievements show
    // local-only zeros as if they were the user's real totals, then
    // jump when the server days land (that was the live "0 coins" on
    // Home vs "2,000 coins" on Achievements disagreement: same activity
    // object, observed before vs after the async merge).
    setRemoteReady(false);
    if (!userId || !loaded) {
      // Signed out, or local state not loaded yet: nothing remote to
      // wait for — settle once local is loaded so `ready` can gate
      // on both.
      if (loaded) setRemoteReady(true);
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      setRemoteReady(true);
    };
    // A slow or failed Supabase must never block the UI: local
    // state is the source of truth then, so settle after 5s.
    const timer = window.setTimeout(finish, 5000);
    let cancelled = false;
    loadDaysFromSupabase(userId)
      .then((remote) => {
        if (cancelled) return;
        if (Object.keys(remote).length !== 0) {
          setState((prev) => {
            const days = { ...prev.days };
            for (const [date, r] of Object.entries(remote)) {
              const l = days[date];
              days[date] = l
                ? {
                    date,
                    xp: Math.max(l.xp, r.xp),
                    questionsAnswered: Math.max(l.questionsAnswered, r.questionsAnswered),
                    questionsCorrect: Math.max(l.questionsCorrect, r.questionsCorrect),
                    guidesGenerated: Math.max(l.guidesGenerated, r.guidesGenerated),
                    sectionsCompleted: Math.max(l.sectionsCompleted, r.sectionsCompleted),
                    conceptsMastered: Math.max(l.conceptsMastered, r.conceptsMastered),
                    arenaGames: Math.max(l.arenaGames, r.arenaGames),
                    arenaWins: Math.max(l.arenaWins ?? 0, r.arenaWins ?? 0),
                    focusSessions: Math.max(l.focusSessions ?? 0, r.focusSessions ?? 0),
                    tabLockedSessions: Math.max(l.tabLockedSessions ?? 0, r.tabLockedSessions ?? 0),
                  }
                : r;
            }
            const next = { ...prev, days };
            saveLocal(next, keyRef.current);
            return next;
          });
        }
        finish();
      })
      .catch(() => {
        if (!cancelled) finish();
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [userId, loaded]);

  const mutate = useCallback(
    (fn: (day: ActivityDay, prev: ActivityState) => ActivityDay) => {
      setState((prev) => {
        const key = todayKey();
        const day = fn({ ...(prev.days[key] ?? emptyDay(key)) }, prev);
        const next: ActivityState = {
          ...prev,
          days: { ...prev.days, [key]: day },
        };
        saveLocal(next, keyRef.current);
        void syncDayToSupabase(userRef.current, day);
        return next;
      });
    },
    []
  );

  const recordQuestion = useCallback(
    (correct: boolean) => {
      mutate((day) => ({
        ...day,
        questionsAnswered: day.questionsAnswered + 1,
        questionsCorrect: day.questionsCorrect + (correct ? 1 : 0),
        xp: day.xp + (correct ? XP_PER_CORRECT : 0),
      }));
    },
    [mutate]
  );

  const recordGuideGenerated = useCallback(
    (title: string, guideId?: string | null, guideKey?: string | null) => {
      const openedAt = new Date().toISOString();
      mutate((day) => ({
        ...day,
        guidesGenerated: day.guidesGenerated + 1,
      }));
      setState((prev) => {
        const next = {
          ...prev,
          lastGuide: { title, guideId: guideId ?? null, guideKey: guideKey ?? null, openedAt },
        };
        saveLocal(next, keyRef.current);
        return next;
      });
    },
    [mutate]
  );

  const recordSectionCompleted = useCallback(() => {
    mutate((day) => ({
      ...day,
      sectionsCompleted: day.sectionsCompleted + 1,
      xp: day.xp + XP_PER_SECTION,
    }));
  }, [mutate]);

  const recordConceptMastered = useCallback(() => {
    mutate((day) => ({
      ...day,
      conceptsMastered: day.conceptsMastered + 1,
      xp: day.xp + XP_PER_MASTERY,
    }));
  }, [mutate]);

  const recordArenaGame = useCallback(
    (correct: number, total: number) => {
      mutate((day) => ({
        ...day,
        arenaGames: day.arenaGames + 1,
        questionsAnswered: day.questionsAnswered + total,
        questionsCorrect: day.questionsCorrect + correct,
        xp: day.xp + correct * XP_PER_CORRECT,
      }));
    },
    [mutate]
  );

  const recordArenaPlayed = useCallback(() => {
    mutate((day) => ({ ...day, arenaGames: day.arenaGames + 1 }));
  }, [mutate]);

  const recordArenaWin = useCallback(() => {
    mutate((day) => ({ ...day, arenaWins: (day.arenaWins ?? 0) + 1 }));
  }, [mutate]);

  const saveLastGuide = useCallback((guide: LastGuide) => {
    setState((prev) => {
      const next = { ...prev, lastGuide: guide };
      saveLocal(next, keyRef.current);
      return next;
    });
  }, []);

  /**
   * Clear the "continue where you left off" entry — used when the saved
   * guide can no longer be opened by this session (deleted, or private
   * to another account while signed out), so the home page never points
   * at a dead guide.
   */
  const clearLastGuide = useCallback(() => {
    setState((prev) => {
      if (!prev.lastGuide) return prev;
      const next = { ...prev, lastGuide: null };
      saveLocal(next, keyRef.current);
      return next;
    });
  }, []);

  /** A completed 25-minute focus session: +25 coins, counts as a study day.
   *  focusSessions + tabLockedSessions are local-only (see ActivityDay)
   *  — the Supabase sync only sends the table's own columns, so it
   *  never breaks. Tab-Lock: when the student stayed on this tab for
   *  the whole session (no tab switch, measured by the FocusTimer),
   *  the session is worth double coins (+50) AND counts toward the
   *  Tab-Lock streak — it still counts as one focus session. */
  const recordFocusSession = useCallback((tabLocked = false, minutes = 25) => {
    mutate((day) => applyFocusSession(day, tabLocked, minutes));
  }, [mutate]);

  const recordBonusXp = useCallback((bonusXp: number) => {
    mutate((day) => applyBonusXp(day, bonusXp));
  }, [mutate]);

  const streak = computeStreak(state.days);
  const xp = totalXp(state.days);
  const today = state.days[todayKey()] ?? emptyDay(todayKey());
  const totalQuestionsAnswered = totalQuestions(state.days);
  const totalFocusSessionsCount = totalFocusSessions(state.days);
  const tabLockStreak = computeTabLockStreak(state.days);
  const totalTabLockedSessionsCount = totalTabLockedSessions(state.days);

  // First uncelebrated milestone the current streak has reached.
  const milestone =
    STREAK_MILESTONES.find(
      (m) => streak >= m && !state.celebratedMilestones.includes(m)
    ) ?? null;

  const dismissMilestone = useCallback(() => {
    if (milestone === null) return;
    setState((prev) => {
      const next = {
        ...prev,
        celebratedMilestones: [...prev.celebratedMilestones, milestone],
      };
      saveLocal(next, keyRef.current);
      return next;
    });
  }, [milestone]);

  return {
    state,
    streak,
    xp,
    ready: loaded && remoteReady,
    today,
    todayGoalDone: today.questionsAnswered >= DAILY_GOAL_QUESTIONS,
    totalQuestionsAnswered,
    totalFocusSessions: totalFocusSessionsCount,
    tabLockStreak,
    totalTabLockedSessions: totalTabLockedSessionsCount,
    milestone,
    dismissMilestone,
    recordQuestion,
    recordGuideGenerated,
    recordSectionCompleted,
    recordConceptMastered,
    recordArenaGame,
    recordArenaPlayed,
    recordArenaWin,
    recordFocusSession,
    recordBonusXp,
    saveLastGuide,
    clearLastGuide,
    checklist: {
      generatedGuide:
        Object.values(state.days).some((d) => d.guidesGenerated > 0) ||
        Boolean(state.lastGuide),
      answeredFive: totalQuestionsAnswered >= 5,
      triedArena: Object.values(state.days).some((d) => d.arenaGames > 0),
    },
  };
}
