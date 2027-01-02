"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Coffee, Pause, Play, RotateCcw, Timer, Zap } from "lucide-react";
import FocusSoundMixer from "@/components/FocusSoundMixer";
import { FOCUS_PRESET_MINUTES, clampFocusMinutes, focusCoinsEarnedSoFar, focusCoinsForMinutes } from "@/lib/focusCoins";
import { Coins } from "lucide-react";

/**
 * Focus timer (Pomodoro pattern): 25 minutes of full focus, 5-minute
 * break, long 15-minute break after every 4 focus sessions. Attention
 * fades after roughly 25–50 minutes of continuous work, so short fixed
 * blocks with breaks keep focus up and make starting easier.
 *
 * A completed 25-minute focus session earns coins through onFocusComplete
 * (the parent records it — coins only for real completed work). The timer
 * survives a page reload: the end time is stored in localStorage and
 * the countdown resumes from it.
 */

const FOCUS_MS = 25 * 60 * 1000;
const BREAK_MS = 5 * 60 * 1000;
const LONG_BREAK_MS = 15 * 60 * 1000;
/** Base storage key. The live key is per account — see
 *  focusTimerKeyForUser. Sign-out no longer deletes a signed-in
 *  account's timer: the Wave 16 sign-out clearing removed this one
 *  global key, so a paused timer reset to 25:00 Ready on the next
 *  sign-in (Dec 8 re-test). Per-account keys survive sign-out; a
 *  different account reads its own (missing) key and starts fresh,
 *  which is what Wave 16 was protecting. */
export const FOCUS_TIMER_STORAGE_KEY = "studysmart-focus-timer:v1";

/**
 * The storage key for one account's timer. Signed-out (no user id)
 * keeps the legacy global key, exactly as before. Two accounts never
 * share a key, so one's paused timer can never leak into the other's
 * view — and deleting nothing on sign-out means the same account
 * finds its paused timer waiting when it signs back in.
 */
export function focusTimerKeyForUser(
  userId: string | null | undefined
): string {
  if (!userId) return FOCUS_TIMER_STORAGE_KEY;
  return `${FOCUS_TIMER_STORAGE_KEY}:${userId}`;
}

type Mode = "focus" | "break" | "long-break";

/** Timer transition report for the Silent Mascot Study Room host
 *  (Wave 43 Job N integration). Emitted on every state change and
 *  each 500ms tick while running/paused, so the host can feed
 *  reduceSelfSession + presence heartbeats. "done" fires once when
 *  a focus block completes, before the break auto-starts. */
export type FocusTimerStateChange = {
  mode: Mode;
  state: "idle" | "running" | "paused" | "done";
  remainingMs: number;
  plannedMs: number;
};

const MODE_MS: Record<Mode, number> = {
  focus: FOCUS_MS,
  break: BREAK_MS,
  "long-break": LONG_BREAK_MS,
};

const MODE_LABEL: Record<Mode, string> = {
  focus: "Focus",
  break: "Break",
  "long-break": "Long break",
};

/** Stored timer state: a running timer has an endAt, a paused one
 *  has pausedMs (the milliseconds left when Pause was hit), an idle
 *  one has neither and is not stored at all. Exported pure so the
 *  pause/resume round-trip is unit-testable (lib/focusTimer.test.ts):
 *  pausing must keep the remaining time, never reset it to the full
 *  25 minutes. */
export type FocusTimerStoredState = {
  mode: Mode;
  endAt: number | null;
  rounds: number;
  pausedMs: number | null;
  /** Wave 118: chosen session length (custom durations). */
  plannedMs?: number;
  /** Wave 118: award claim id — section + clock modal instances
   *  share storage; only the first to claim pays coins. */
  sessionId?: string;
};

/** Parse one stored timer value. Null when there is nothing to
 *  resume (no value, bad JSON, no mode, a running timer whose end
 *  already passed, or a paused value of 0 or less). */
export function parseStoredFocusTimer(
  raw: string | null,
  now: number = Date.now()
): FocusTimerStoredState | null {
  if (!raw) return null;
  let parsed: {
    mode?: unknown;
    endAt?: unknown;
    rounds?: unknown;
    pausedMs?: unknown;
    plannedMs?: unknown;
    sessionId?: unknown;
  };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    return null;
  }
  if (
    parsed.mode !== "focus" &&
    parsed.mode !== "break" &&
    parsed.mode !== "long-break"
  ) {
    return null;
  }
  // Paused timer: no end time, but the remaining time is stored.
  const plannedMs = typeof parsed.plannedMs === "number" && parsed.plannedMs > 0 ? parsed.plannedMs : undefined;
  const sessionId = typeof parsed.sessionId === "string" ? parsed.sessionId : undefined;
  if (typeof parsed.pausedMs === "number" && parsed.pausedMs > 0) {
    return {
      mode: parsed.mode,
      endAt: null,
      rounds: typeof parsed.rounds === "number" ? parsed.rounds : 0,
      pausedMs: parsed.pausedMs,
      ...(plannedMs ? { plannedMs } : {}),
      ...(sessionId ? { sessionId } : {}),
    };
  }
  if (typeof parsed.endAt !== "number" || parsed.endAt <= now) return null;
  return {
    mode: parsed.mode,
    endAt: parsed.endAt,
    rounds: typeof parsed.rounds === "number" ? parsed.rounds : 0,
    pausedMs: null,
    ...(plannedMs ? { plannedMs } : {}),
    ...(sessionId ? { sessionId } : {}),
  };
}

/** Serialise a timer state for storage. Null when idle (nothing to
 *  store — the key is removed instead). */
export function serializeFocusTimer(
  state: FocusTimerStoredState | null
): string | null {
  if (!state) return null;
  if (state.endAt === null && state.pausedMs === null) return null;
  return JSON.stringify({
    mode: state.mode,
    endAt: state.endAt,
    rounds: state.rounds,
    pausedMs: state.pausedMs,
    plannedMs: state.plannedMs,
    sessionId: state.sessionId,
  });
}

function loadStored(storageKey: string): FocusTimerStoredState | null {
  try {
    return parseStoredFocusTimer(
      window.localStorage.getItem(storageKey),
      Date.now()
    );
  } catch {
    return null;
  }
}

function formatMs(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function FocusTimer({
  onFocusComplete,
  completedSessions,
  userId,
  onTimerStateChange,
}: {
  /** Called once when a 25-minute focus block finishes. Receives
   *  true when the student stayed on this tab for the whole session
   *  (Tab-Lock — no tab switch, no reload): the parent awards
   *  double coins for a locked session. */
  onFocusComplete: (tabLocked: boolean, minutes: number) => void;
  /** All completed 25-minute focus sessions, across all days, from
   *  the recorded activity state (the same total the Achievements
   *  section shows). The card must never keep its own count: a
   *  component-local count reset to 0 every time the card remounted
   *  (switching sections unmounts it), which is how the home card
   *  showed "0 focus sessions done" right after a session the
   *  Achievements section counted as 1 (2026-11-25). */
  completedSessions: number;
  /** The signed-in account, or null when signed out. The timer
   *  state is stored under this account's own key
   *  (focusTimerKeyForUser), so a paused timer survives sign-out
   *  and sign-in for the same account, and a different account
   *  never inherits it. */
  userId?: string | null;
  /** Optional transition listener (mascot study room). Must be
   *  stable (useCallback) — it is called from effects/ticks. */
  onTimerStateChange?: (change: FocusTimerStateChange) => void;
}) {
  /** Per-account storage key — the whole fix for the Dec 8 re-test
   *  (paused timer resetting to 25:00 after sign-out/sign-in):
   *  the key is namespaced per account and sign-out never deletes
   *  it, so the same account resumes exactly where it paused. */
  const storageKey = useMemo(() => focusTimerKeyForUser(userId), [userId]);
  const [mode, setMode] = useState<Mode>("focus");
  const [endAt, setEndAt] = useState<number | null>(null);
  const [remaining, setRemaining] = useState<number>(FOCUS_MS);
  const [rounds, setRounds] = useState(0);
  /** Paused mid-session: the milliseconds left when Pause was hit.
   *  Null when the timer is running or idle — Resume restarts the
   *  countdown from exactly this value, so pausing never throws
   *  away the minutes already focused. */
  const [pausedMs, setPausedMs] = useState<number | null>(null);
  /** Wave 118: chosen focus length in minutes (10 coins/minute). */
  const [durationMin, setDurationMin] = useState(25);
  const durationRef = useRef(25);
  durationRef.current = durationMin;
  const sessionIdRef = useRef<string | null>(null);
  const completedRef = useRef(false);
  const onFocusCompleteRef = useRef(onFocusComplete);
  onFocusCompleteRef.current = onFocusComplete;
  const onTimerStateChangeRef = useRef(onTimerStateChange);
  onTimerStateChangeRef.current = onTimerStateChange;
  /** Tab-Lock (Dec 3 nav restructure): true once the student leaves
   *  this tab (visibilitychange → hidden) during a running focus
   *  session. Reset when a session starts. A reload mid-session
   *  also breaks the lock — the timer resumes, but the lock only
   *  counts this page load's session. */
  const tabLeftRef = useRef(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const endAtRef = useRef(endAt);
  endAtRef.current = endAt;

  useEffect(() => {
    const onVisibility = () => {
      if (
        document.hidden &&
        modeRef.current === "focus" &&
        endAtRef.current !== null
      ) {
        tabLeftRef.current = true;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // Resume a running timer after reload — or a paused one, from
  // exactly where it was paused. The state lives under this
  // account's key, so a sign-out/sign-in round-trip resumes it too
  // (the key is never deleted on sign-out — Wave 18 Job D).
  // One-time migration: a timer paused before the per-account keys
  // existed lives under the legacy global key. The first account to
  // sign in after this change adopts it into its own key and the
  // legacy key is removed, so it can only ever be adopted once.
  useEffect(() => {
    let stored = loadStored(storageKey);
    if (!stored && userId) {
      const legacy = loadStored(FOCUS_TIMER_STORAGE_KEY);
      if (legacy) {
        try {
          window.localStorage.setItem(
            storageKey,
            JSON.stringify(legacy)
          );
          window.localStorage.removeItem(FOCUS_TIMER_STORAGE_KEY);
        } catch {
          // Timer still works in memory.
        }
        stored = legacy;
      }
    }
    if (!stored) return;
    setMode(stored.mode);
    setRounds(stored.rounds);
    if (stored.plannedMs) setDurationMin(clampFocusMinutes(stored.plannedMs / 60000));
    sessionIdRef.current = stored.sessionId ?? null;
    if (stored.pausedMs !== null) {
      setEndAt(null);
      setRemaining(stored.pausedMs);
      setPausedMs(stored.pausedMs);
      return;
    }
    if (stored.endAt !== null) {
      setEndAt(stored.endAt);
      setRemaining(stored.endAt - Date.now());
      // Reloading mid-session breaks the Tab-Lock.
      if (stored.mode === "focus") tabLeftRef.current = true;
    }
  }, [storageKey, userId]);

  const persist = useCallback(
    (m: Mode, end: number | null, r: number, paused: number | null = null) => {
      try {
        const serialised = serializeFocusTimer({
          mode: m,
          endAt: end,
          rounds: r,
          pausedMs: paused,
          plannedMs: m === "focus" ? durationRef.current * 60000 : MODE_MS[m],
          sessionId: sessionIdRef.current ?? undefined,
        });
        if (serialised === null) window.localStorage.removeItem(storageKey);
        else window.localStorage.setItem(storageKey, serialised);
      } catch {
        // Timer still works in memory.
      }
    },
    [storageKey]
  );

  const start = useCallback(
    (m: Mode, r: number, fromMs?: number, resetTabLock: boolean = true) => {
      const duration = fromMs ?? (m === "focus" ? durationRef.current * 60000 : MODE_MS[m]);
      if (fromMs === undefined) sessionIdRef.current = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const end = Date.now() + duration;
      setMode(m);
      setEndAt(end);
      setRemaining(duration);
      setPausedMs(null);
      setRounds(r);
      completedRef.current = false;
      // Resuming from a pause keeps the Tab-Lock state from before
      // the pause — a tab-leave during the running portion is not
      // erased by pausing. A fresh start resets it.
      if (resetTabLock) tabLeftRef.current = false;
      persist(m, end, r);
    },
    [persist]
  );

  /** True pause: freeze the countdown where it is. The old Pause
   *  button called stop(), which reset `remaining` to the full
   *  25 minutes — pausing 24 minutes into a session threw all of
   *  it away. Pause now stores the remaining time (persisted, so a
   *  reload resumes it too) and Resume restarts from it. */
  const pause = useCallback(() => {
    const left = Math.max(0, endAtRef.current !== null ? endAtRef.current - Date.now() : remaining);
    setPausedMs(left);
    setRemaining(left);
    setEndAt(null);
    persist(modeRef.current, null, rounds, left);
  }, [remaining, rounds, persist]);

  const resume = useCallback(() => {
    if (pausedMs === null) return;
    start(mode, rounds, pausedMs, false);
  }, [pausedMs, mode, rounds, start]);

  // Tick + finish handling.
  useEffect(() => {
    if (endAt === null) return;
    const tick = () => {
      const left = endAt - Date.now();
      if (left <= 0) {
        setRemaining(0);
        setEndAt(null);
        persist(mode, null, rounds);
        if (mode === "focus" && !completedRef.current) {
          completedRef.current = true;
          onTimerStateChangeRef.current?.({
            mode: "focus",
            state: "done",
            remainingMs: 0,
            plannedMs: durationRef.current * 60000,
          });
          const nextRounds = rounds + 1;
          setRounds(nextRounds);
          // Wave 118 award claim: section + clock-modal instances
          // share storage; only the first claim pays (10/min).
          let claimed = true;
          try {
            const claimKey = `${storageKey}:claimed:${sessionIdRef.current ?? "legacy"}`;
            if (window.localStorage.getItem(claimKey)) claimed = false;
            else window.localStorage.setItem(claimKey, "1");
          } catch { /* in-memory guard above still applies */ }
          if (claimed) onFocusCompleteRef.current(!tabLeftRef.current, durationRef.current);
          // Auto-start the break so the rhythm keeps going.
          const nextMode: Mode =
            nextRounds % 4 === 0 ? "long-break" : "break";
          start(nextMode, nextRounds);
        } else if (mode !== "focus") {
          start("focus", rounds);
        }
        return;
      }
      setRemaining(left);
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [endAt, mode, rounds, persist, start, storageKey]);

  const running = endAt !== null;
  const paused = endAt === null && pausedMs !== null;

  // Report transitions (+ ticking remaining) to the study-room host.
  useEffect(() => {
    onTimerStateChangeRef.current?.({
      mode,
      state: running ? "running" : paused ? "paused" : "idle",
      remainingMs: remaining,
      plannedMs: mode === "focus" ? durationMin * 60000 : MODE_MS[mode],
    });
  }, [mode, running, paused, remaining, durationMin]);
  const plannedMs = mode === "focus" ? durationMin * 60000 : MODE_MS[mode];
  const progress = Math.min(1, Math.max(0, 1 - remaining / plannedMs));
  const elapsedMs = Math.max(0, plannedMs - remaining);
  const coinsTotal = focusCoinsForMinutes(durationMin);
  const coinsEarned = mode === "focus" ? focusCoinsEarnedSoFar(elapsedMs, durationMin) : 0;

  return (
    <div className="card p-4 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-extrabold tracking-tight text-ink-900">
          <Timer className="h-4 w-4 text-brand-600" /> Focus timer
        </p>
        <span className="chip">
          <Zap className="h-3.5 w-3.5" /> {completedSessions} focus{" "}
          {completedSessions === 1 ? "session" : "sessions"} done
        </span>
      </div>

      {/* Wave 118: big centered circle. Coins for the chosen length
          at the top of the circle — 10 per minute, 60 min = 600. */}
      <div className="mt-4 flex flex-col items-center">
        <p className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-4 py-1.5 text-base font-black text-amber-800 ring-1 ring-inset ring-amber-200" aria-live="polite">
          <Coins className="h-5 w-5" aria-hidden />
          {mode === "focus"
            ? running || paused
              ? `${coinsEarned} of ${coinsTotal} coins earned`
              : `${coinsTotal} coins for ${durationMin} minutes`
            : "Break time"}
        </p>
        <div className="relative mt-3 flex items-center justify-center" style={{ width: "min(78vw, 320px)", height: "min(78vw, 320px)" }}>
          <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden>
            <circle cx="50" cy="50" r="45" fill="none" strokeWidth="5" className="stroke-ink-100" />
            <circle
              cx="50" cy="50" r="45" fill="none" strokeWidth="5" strokeLinecap="round"
              className={mode === "focus" ? "stroke-brand-500" : "stroke-emerald-500"}
              strokeDasharray={2 * Math.PI * 45}
              strokeDashoffset={2 * Math.PI * 45 * (1 - progress)}
              style={{ transition: "stroke-dashoffset 0.5s linear" }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-6xl font-black tabular-nums tracking-tight text-ink-900 sm:text-7xl">
              {formatMs(remaining)}
            </span>
            <span className="mt-1 px-6 text-sm font-bold text-ink-500">
              {running
                ? mode === "focus" ? "Focusing — you've got this." : "Break — stretch, drink some water."
                : paused
                  ? "Paused — your time is saved."
                  : mode === "focus" ? "Pick a length, then start." : "Break over — back to focus."}
            </span>
            <span className="mt-1 text-xs font-semibold text-ink-400">
              {MODE_LABEL[mode]} · round {(rounds % 4) + 1} of 4 · 10 coins per minute
            </span>
          </div>
        </div>

        {!running && !paused && mode === "focus" && (
          <div className="mt-4 w-full max-w-md">
            <div className="flex flex-wrap justify-center gap-2" role="group" aria-label="Focus length in minutes">
              {FOCUS_PRESET_MINUTES.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={durationMin === m}
                  onClick={() => { setDurationMin(m); setRemaining(m * 60000); }}
                  className={`min-h-11 rounded-full px-4 py-2 text-sm font-extrabold ring-1 ring-inset transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${durationMin === m ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-700 ring-ink-200 hover:ring-brand-300"}`}
                >
                  {m} min
                </button>
              ))}
            </div>
            <label className="mt-4 block text-center text-sm font-bold text-ink-700">
              {durationMin} minutes = {coinsTotal} coins
              <input
                type="range" min={5} max={120} step={5} value={Math.min(120, durationMin)}
                aria-label="Focus length in minutes"
                onChange={(e) => { const m = clampFocusMinutes(Number(e.target.value)); setDurationMin(m); setRemaining(m * 60000); }}
                className="mt-2 w-full accent-brand-600"
              />
            </label>
          </div>
        )}

        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {running ? (
            <button type="button" onClick={pause} className="btn-secondary">
              <Pause className="h-4 w-4" /> Pause
            </button>
          ) : paused ? (
            <button type="button" onClick={resume} className="btn-primary">
              <Play className="h-4 w-4" /> Resume {mode === "focus" ? "focus" : "break"}
            </button>
          ) : (
            <button type="button" onClick={() => start(mode, rounds)} className="btn-primary">
              <Play className="h-4 w-4" /> {mode === "focus" ? `Start ${durationMin}-min focus` : "Start break"}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setMode("focus"); setRounds(0); setEndAt(null); setPausedMs(null);
              setRemaining(durationMin * 60000); sessionIdRef.current = null;
              persist("focus", null, 0);
            }}
            className="btn-secondary"
          >
            <RotateCcw className="h-4 w-4" /> Reset
          </button>
          {!running && mode !== "focus" && (
            <button type="button" onClick={() => start("focus", rounds)} className="btn-secondary">
              <Coffee className="h-4 w-4" /> Skip break
            </button>
          )}
        </div>
      </div>
      <FocusSoundMixer />
    </div>
  );
}
