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
