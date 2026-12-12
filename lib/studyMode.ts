/**
 * Activate Study Mode (Batch 4, B6) — pure logic.
 *
 * A teacher-started, time-boxed lock: while a session is active the
 * student's screen shows the lock badge, tab exits and fullscreen
 * exits are logged with timestamps for the teacher, the calculator is
 * blocked (or scientific-only), and the checked aids are hidden.
 *
 * HONEST SCOPING (shown in the UI wherever the lock appears):
 * full-screen / tab-lock enforcement is browser-limited — the
 * Fullscreen API plus visibilitychange detection. It is NOT OS-level
 * lockdown: a student can always close the tab or switch apps, and
 * the teacher sees that as a logged tab-exit, not as a blocked
 * action. Nothing here claims otherwise.
 */

export type StudyModeSettings = {
  blockHints: boolean;
  blockEli5: boolean;
  blockSimilar: boolean;
  blockPinned: boolean;
  blockCopyPaste: boolean;
  /** When true the calculator is scientific-only instead of fully blocked. */
  allowScientificCalculatorOnly: boolean;
};

export const DEFAULT_STUDY_MODE_SETTINGS: StudyModeSettings = {
  blockHints: true,
  blockEli5: true,
  blockSimilar: true,
  blockPinned: true,
  blockCopyPaste: true,
  allowScientificCalculatorOnly: false,
};

/** The locks a study-mode session imposes on the student UI. */
export type StudyModeLocks = {
  blockHints: boolean;
  blockRelevel: boolean;
  blockSimilar: boolean;
  blockPinned: boolean;
  blockCopyPaste: boolean;
};

export function locksFromSettings(settings: StudyModeSettings): StudyModeLocks {
  return {
    blockHints: settings.blockHints,
    blockRelevel: settings.blockEli5,
    blockSimilar: settings.blockSimilar,
    blockPinned: settings.blockPinned,
    blockCopyPaste: settings.blockCopyPaste,
  };
}

/** Calculator permission during a study-mode session: fully blocked
 *  by default, scientific-only when the teacher allows it. */
export function calculatorPermissionFor(settings: StudyModeSettings): "full" | "scientific" | "none" {
  return settings.allowScientificCalculatorOnly ? "scientific" : "none";
}

export type StudyModeSessionRow = {
  id: string;
  school_id: string;
  teacher_id: string | null;
  assignment_id: string | null;
  status: "active" | "ended";
  settings: Partial<StudyModeSettings>;
  started_at?: string;
  ends_at?: string | null;
  ended_at?: string | null;
};

/** Active = status active and (no end time, or the end time is still
 *  ahead). An expired session counts as ended even if the teacher
 *  never pressed End — the student unlocks instantly on expiry. */
export function isSessionActive(session: StudyModeSessionRow, now = new Date()): boolean {
  if (session.status !== "active") return false;
  if (!session.ends_at) return true;
  return new Date(session.ends_at).getTime() > now.getTime();
}

export function settingsWithDefaults(raw: Partial<StudyModeSettings>): StudyModeSettings {
  return { ...DEFAULT_STUDY_MODE_SETTINGS, ...raw };
}

export type StudyModeEventKind = "tab-exit" | "tab-return" | "fullscreen-exit" | "unlock";

export type StudyModeEventRow = {
  id: string;
  session_id: string;
  student_id: string | null;
  student_name: string;
  kind: StudyModeEventKind;
  created_at?: string;
};

/** Per-student lock status for the teacher dashboard: "left-tab"
 *  when their latest event is a tab-exit or fullscreen-exit with no
 *  return since; switch count = number of tab-exit events. */
export function studentLockStatus(
  events: StudyModeEventRow[],
  studentId: string
): { status: "locked-in" | "left-tab"; switches: number } {
  const mine = events
    .filter((e) => e.student_id === studentId)
    .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  const switches = mine.filter((e) => e.kind === "tab-exit").length;
  const last = mine[mine.length - 1];
  const status = last && (last.kind === "tab-exit" || last.kind === "fullscreen-exit") ? "left-tab" : "locked-in";
  return { status, switches };
}

/** Calculator permission for a teacher-assigned task / test
 *  (Batch 4, B7.4). Stored on the task; "full" is the default. */
export type CalculatorPermission = "full" | "scientific" | "none";

export const CALCULATOR_PERMISSION_LABELS: Record<CalculatorPermission, string> = {
  full: "Full Graphing + Scientific",
  scientific: "Scientific Only",
  none: "No Calculator",
};

export function isCalculatorPermission(value: unknown): value is CalculatorPermission {
  return value === "full" || value === "scientific" || value === "none";
}

// ---------------------------------------------------------------------------
// Esc recovery vs true tab switch (Wave 43 Job H) — pure state machine.
//
// The browser gives three different signals and they must NOT be
// treated the same:
//   - fullscreenchange to "off" while the tab is still visible and
//     focused is almost always the student pressing Esc (the one
//     key the Fullscreen API reserves). That gets a 3-second grace
//     window with a Re-Enter Full Screen button; re-entering in
//     time logs NOTHING — no alert reaches the teacher.
//   - visibilitychange to hidden is a true tab switch / minimise:
//     it flags the teacher IMMEDIATELY, grace or no grace.
//   - window blur while visible means focus left for another app /
//     window: also immediate. Blur nuances, honestly: the browser
//     cannot tell "switched to another app" from "clicked browser
//     chrome, a notification, or an OS dialog" — every blur is
//     treated as leaving, because that is the safe reading for a
//     locked test, and the return is logged too so the teacher
//     sees the full picture with timestamps. The one blur that is
//     NOT an exit is the blur/focus churn some browsers fire while
//     entering fullscreen, or focus moving into an embedded
//     iframe: the component marks those duringFullscreenTransition
//     and the machine ignores them (a real app switch in that
//     same beat still fires visibility-hidden and flags).
//   - Esc followed by hiding/blurring inside the grace window is a
//     true exit: the grace is cancelled and the tab-exit flags at
//     once, not at the grace deadline.
//   - Grace expiry with no re-entry logs the fullscreen-exit at
//     expiry; the exit timestamp the teacher sees is when the
//     grace ran out (the moment it became a real exit).
//   - Returning (visible again, focus back, or fullscreen
//     re-entered after a logged exit) logs one tab-return so the
//     dashboard flips back to Locked In. Repeated signals while
//     already away never double-log.
// ---------------------------------------------------------------------------

/** How long Esc gets before it counts as a real fullscreen exit. */
export const STUDY_MODE_ESC_GRACE_MS = 3000;

export type StudyModePresencePhase = "locked-in" | "esc-grace" | "away";

export type StudyModePresenceState = {
  phase: StudyModePresencePhase;
  /** True while the document is in fullscreen (last known). */
  fullscreen: boolean;
  /** Deadline (ms epoch) of the Esc grace window, when in grace. */
  graceDeadline: number | null;
  /** True once an exit has been logged and no return logged yet. */
  exitLogged: boolean;
};

export const INITIAL_STUDY_MODE_PRESENCE: StudyModePresenceState = {
  phase: "locked-in",
  fullscreen: false,
  graceDeadline: null,
  exitLogged: false,
};

export type StudyModePresenceEvent =
  | { type: "fullscreen-enter"; at: number }
  | { type: "fullscreen-exit"; at: number; visible: boolean; focused: boolean }
  | { type: "visibility-hidden"; at: number }
  | { type: "visibility-visible"; at: number }
  | {
      type: "window-blur";
      at: number;
      /** Blur churn some browsers fire while fullscreen is being
       *  entered (component: within a beat of fullscreenchange, or
       *  focus moving into an embedded iframe) — not an exit. A
       *  real app switch in that same beat still fires
       *  visibility-hidden, which flags immediately. */
      duringFullscreenTransition?: boolean;
    }
  | { type: "window-focus"; at: number }
  /** Timer tick from the component; only acts at/past the deadline. */
  | { type: "grace-tick"; at: number };

export type StudyModePresenceEffect =
  | { type: "start-grace"; deadline: number }
  | { type: "cancel-grace" }
  | { type: "log"; kind: "tab-exit" | "tab-return" | "fullscreen-exit"; at: number };

export type StudyModePresenceTransition = {
  state: StudyModePresenceState;
  effects: StudyModePresenceEffect[];
};

/**
 * One transition of the presence machine. Pure: the component feeds
 * DOM events in and performs the effects (timer, warning UI, the
 * timestamped logStudyModeEvent calls) it gets back.
 */
export function transitionStudyModePresence(
  state: StudyModePresenceState,
  event: StudyModePresenceEvent,
): StudyModePresenceTransition {
  switch (event.type) {
    case "fullscreen-enter": {
      // Re-entering inside the grace window: no alert was logged
      // and none is logged now — the Esc never happened as far as
      // the teacher is concerned.
      if (state.phase === "esc-grace") {
        return {
          state: { phase: "locked-in", fullscreen: true, graceDeadline: null, exitLogged: false },
          effects: [{ type: "cancel-grace" }],
        };
      }
      // Re-entering after a logged exit is a return.
      if (state.exitLogged) {
        return {
          state: { phase: "locked-in", fullscreen: true, graceDeadline: null, exitLogged: false },
          effects: [{ type: "log", kind: "tab-return", at: event.at }],
        };
      }
      return {
        state: { ...state, phase: "locked-in", fullscreen: true, graceDeadline: null },
        effects: [],
      };
    }
    case "fullscreen-exit": {
      // Not a change we track (was not fullscreen), or already
      // away (the tab-exit already flagged it): nothing new.
      if (!state.fullscreen || state.phase === "away") {
        return { state: { ...state, fullscreen: false }, effects: [] };
      }
      if (state.phase === "esc-grace") {
        // A second exit signal inside grace (some browsers fire
        // twice) keeps the original deadline.
        return { state: { ...state, fullscreen: false }, effects: [] };
      }
      // Esc while still looking at the tab: grace, no alert yet.
      if (event.visible && event.focused) {
        const deadline = event.at + STUDY_MODE_ESC_GRACE_MS;
        return {
          state: { phase: "esc-grace", fullscreen: false, graceDeadline: deadline, exitLogged: false },
          effects: [{ type: "start-grace", deadline }],
        };
      }
      // Fullscreen dropped because the tab went away: that is a
      // true exit and flags immediately, exactly like a tab switch.
      return {
        state: { phase: "away", fullscreen: false, graceDeadline: null, exitLogged: true },
        effects: [{ type: "log", kind: "tab-exit", at: event.at }],
      };
    }
    case "visibility-hidden":
    case "window-blur": {
      if (event.type === "window-blur" && event.duringFullscreenTransition) {
        return { state, effects: [] };
      }
      // True tab switch / focus to another app: immediate flag,
      // cancelling any Esc grace still running.
      if (state.phase === "away") return { state, effects: [] };
      const effects: StudyModePresenceEffect[] = [];
      if (state.phase === "esc-grace") effects.push({ type: "cancel-grace" });
      effects.push({ type: "log", kind: "tab-exit", at: event.at });
      return {
        state: { phase: "away", fullscreen: state.fullscreen, graceDeadline: null, exitLogged: true },
        effects,
      };
    }
    case "visibility-visible":
    case "window-focus": {
      if (state.phase !== "away" || !state.exitLogged) return { state, effects: [] };
      return {
        state: { phase: "locked-in", fullscreen: state.fullscreen, graceDeadline: null, exitLogged: false },
        effects: [{ type: "log", kind: "tab-return", at: event.at }],
      };
    }
    case "grace-tick": {
      if (
        state.phase !== "esc-grace" ||
        state.graceDeadline === null ||
        event.at < state.graceDeadline
      ) {
        return { state, effects: [] };
      }
      // Grace ran out with no re-entry: now it is a real
      // fullscreen exit and the teacher is alerted.
      return {
        state: { phase: "away", fullscreen: false, graceDeadline: null, exitLogged: true },
        effects: [{ type: "log", kind: "fullscreen-exit", at: event.at }],
      };
    }
  }
}

/** Seconds left in the grace window, for the warning countdown
 *  (ceil, so it reads 3 → 2 → 1 and never shows 0 while live). */
export function escGraceSecondsLeft(
  state: StudyModePresenceState,
  now: number,
): number | null {
  if (state.phase !== "esc-grace" || state.graceDeadline === null) return null;
  return Math.max(1, Math.ceil((state.graceDeadline - now) / 1000));
}
