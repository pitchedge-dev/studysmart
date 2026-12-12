/**
 * Study Mode answer autosave + Wi-Fi grace (Wave 43 Job T). Pure core.
 *
 * Two stability promises:
 *   1. Every keystroke is saved locally (debounced, per assignment +
 *      student) and restored after a crash / refresh / dead battery, then
 *      cleared on submit so a stale draft can never resurrect over a
 *      submitted answer.
 *   2. A Wi-Fi drop gets a 5-second grace buffer and is NEVER recorded as
 *      a tab-exit. Only a real visibility-hidden (tab switch / minimise)
 *      is a tab-exit, and it is classified instantly — the grace applies
 *      to connectivity, not to leaving. (Job H owns the fullscreen-Esc
 *      grace in StudyModeStudent; this module does not touch that surface.)
 *
 * Integration contract (answer surface owns the hook, e.g.
 * AssignmentStudentView / the Study Mode answer UI):
 *   - onChange(answer): store.scheduleSave({assignmentId, studentId, answers})
 *   - on mount: const local = store.restore(...); resolveRestore({local,
 *     server}) decides what to show; honour `discardLocal`.
 *   - on submit success: store.clearOnSubmit(...) — only after the server
 *     confirms, never optimistically.
 *   - window online/offline events -> grace.onOffline/onOnline + a 1s tick;
 *     visibilitychange -> classifyStudyModeExit("visibility-hidden").
 *     Log a disconnect event only on "disconnect-confirmed".
 *
 * Storage and timers are injected: localStorage in the browser, a Map and
 * fake timers in tests. Nothing here talks to the network or the DB.
 */

export type AutosaveStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
};

export type AutosavedAnswers = Record<string, string>;

export type AutosaveRecord = {
  v: 1;
  assignmentId: string;
  studentId: string;
  answers: AutosavedAnswers;
  /** Epoch ms of the last local save. */
  savedAt: number;
};

export function autosaveKey(assignmentId: string, studentId: string): string {
  return `studysmart:autosave:${encodeURIComponent(studentId)}:${encodeURIComponent(assignmentId)}`;
}

export type AutosaveStore = {
  /** Debounced save — call on every keystroke. */
  scheduleSave: (input: {
    assignmentId: string;
    studentId: string;
    answers: AutosavedAnswers;
  }) => void;
  /** Write any pending save immediately (blur, pagehide, submit attempt). */
  flush: () => void;
  /** Read a saved draft, or null. Corrupt/foreign records read as null. */
  restore: (assignmentId: string, studentId: string) => AutosaveRecord | null;
  /** Remove the draft. Call ONLY after the server confirms submission. */
  clearOnSubmit: (assignmentId: string, studentId: string) => void;
  /** True while a debounced save is waiting. */
  pending: () => boolean;
};

export function createAutosaveStore(
  storage: AutosaveStorage,
  opts: {
    debounceMs?: number;
    now?: () => number;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (handle: unknown) => void;
  } = {},
): AutosaveStore {
  const debounceMs = opts.debounceMs ?? 400;
  const now = opts.now ?? (() => Date.now());
  const setTimer =
    opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    opts.clearTimer ??
    ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let timer: unknown = null;
  let queued: { assignmentId: string; studentId: string; answers: AutosavedAnswers } | null =
    null;

  function writeQueued() {
    if (!queued) return;
    const record: AutosaveRecord = {
      v: 1,
      assignmentId: queued.assignmentId,
      studentId: queued.studentId,
      answers: { ...queued.answers },
      savedAt: now(),
    };
    queued = null;
    try {
      storage.setItem(autosaveKey(record.assignmentId, record.studentId), JSON.stringify(record));
    } catch {
      // Quota / private mode: autosave is best-effort and must never crash
      // the answer surface. The in-memory answers are untouched.
    }
  }

  return {
    scheduleSave(input) {
      queued = { ...input, answers: { ...input.answers } };
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => {
        timer = null;
        writeQueued();
      }, debounceMs);
    },
    flush() {
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      writeQueued();
    },
    restore(assignmentId, studentId) {
      let raw: string | null = null;
      try {
        raw = storage.getItem(autosaveKey(assignmentId, studentId));
      } catch {
        return null;
      }
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw) as Partial<AutosaveRecord>;
        if (
          parsed.v !== 1 ||
          parsed.assignmentId !== assignmentId ||
          parsed.studentId !== studentId ||
          typeof parsed.savedAt !== "number" ||
          !parsed.answers ||
          typeof parsed.answers !== "object"
        ) {
          return null;
        }
        const answers: AutosavedAnswers = {};
        for (const [k, v] of Object.entries(parsed.answers)) {
          if (typeof v === "string") answers[k] = v;
        }
        return { v: 1, assignmentId, studentId, answers, savedAt: parsed.savedAt };
      } catch {
        return null;
      }
    },
    clearOnSubmit(assignmentId, studentId) {
      if (queued && queued.assignmentId === assignmentId && queued.studentId === studentId) {
        queued = null;
      }
      if (timer !== null && !queued) {
        clearTimer(timer);
        timer = null;
      }
      try {
        storage.removeItem(autosaveKey(assignmentId, studentId));
      } catch {
        // Best-effort, as above.
      }
    },
    pending: () => queued !== null,
  };
}

export type ServerAnswerState = {
  answers: AutosavedAnswers;
  /** Epoch ms the server copy was last updated, if known. */
  updatedAt?: number | null;
  submitted?: boolean;
};

export type RestoreDecision = {
  source: "local" | "server" | "none";
  answers: AutosavedAnswers;
  /** Caller must clear the local draft (submitted, or server is newer). */
  discardLocal: boolean;
  reason:
    | "server-submitted"
    | "no-local-draft"
    | "no-server-copy"
    | "local-newer"
    | "server-newer-or-equal";
};

/**
 * Conflict rule, in order:
 *   1. Submitted on the server always wins; the local draft is discarded
 *      (a crash after submit must not resurrect editable answers).
 *   2. No local draft -> server copy (or empty).
 *   3. No server copy -> local draft (the crash-restore case).
 *   4. Both exist: newer timestamp wins; ties go to the server (it is the
 *      copy the teacher can see). A server copy with no timestamp is
 *      treated as older than any local draft only when it is empty.
 */
export function resolveRestore(input: {
  local: AutosaveRecord | null;
  server: ServerAnswerState | null;
}): RestoreDecision {
  const { local, server } = input;
  if (server?.submitted) {
    return {
      source: "server",
      answers: { ...server.answers },
      discardLocal: local !== null,
      reason: "server-submitted",
    };
  }
  if (!local) {
    return server
      ? { source: "server", answers: { ...server.answers }, discardLocal: false, reason: "no-local-draft" }
      : { source: "none", answers: {}, discardLocal: false, reason: "no-local-draft" };
  }
  if (!server) {
    return { source: "local", answers: { ...local.answers }, discardLocal: false, reason: "no-server-copy" };
  }
  const serverAt = typeof server.updatedAt === "number" ? server.updatedAt : null;
  if (serverAt === null) {
    const serverEmpty = Object.values(server.answers).every((v) => !v.trim());
    return serverEmpty
      ? { source: "local", answers: { ...local.answers }, discardLocal: false, reason: "local-newer" }
      : { source: "server", answers: { ...server.answers }, discardLocal: true, reason: "server-newer-or-equal" };
  }
  return local.savedAt > serverAt
    ? { source: "local", answers: { ...local.answers }, discardLocal: false, reason: "local-newer" }
    : { source: "server", answers: { ...server.answers }, discardLocal: true, reason: "server-newer-or-equal" };
}

/* ---------------- Wi-Fi grace vs tab-exit ---------------- */

export const WIFI_GRACE_MS = 5000;

export type ExitSignal = "visibility-hidden" | "fullscreen-exit" | "offline" | "online";

export type ExitClassification =
  | { kind: "tab-exit"; immediate: true }
  | { kind: "fullscreen-exit"; immediate: true }
  | { kind: "connectivity"; immediate: false };

/**
 * The distinction that prevents false accusations: leaving the tab is an
 * immediate tab-exit; losing Wi-Fi is connectivity and gets the grace
 * buffer. They are never the same event.
 */
export function classifyStudyModeExit(signal: ExitSignal): ExitClassification {
  switch (signal) {
    case "visibility-hidden":
      return { kind: "tab-exit", immediate: true };
    case "fullscreen-exit":
      return { kind: "fullscreen-exit", immediate: true };
    default:
      return { kind: "connectivity", immediate: false };
  }
}

export type ConnectivityEvent =
  | "none"
  | "grace-started"
  | "reconnected-within-grace"
  | "disconnect-confirmed"
  | "reconnected-after-disconnect";

export type ConnectivityGrace = {
  onOffline: (nowMs: number) => ConnectivityEvent;
  onOnline: (nowMs: number) => ConnectivityEvent;
  /** Call on a timer while offline; confirms the disconnect after grace. */
  tick: (nowMs: number) => ConnectivityEvent;
  state: () => "online" | "grace" | "disconnected";
  /** Ms of grace left, or null when not in grace. */
  graceRemainingMs: (nowMs: number) => number | null;
};

export function createConnectivityGrace(opts: { graceMs?: number } = {}): ConnectivityGrace {
  const graceMs = opts.graceMs ?? WIFI_GRACE_MS;
  let offlineSince: number | null = null;
  let confirmed = false;

  return {
    onOffline(nowMs) {
      if (offlineSince !== null) return "none"; // already counting
      offlineSince = nowMs;
      confirmed = false;
      return "grace-started";
    },
    onOnline(nowMs) {
      if (offlineSince === null) return "none";
      const wasConfirmed = confirmed || nowMs - offlineSince >= graceMs;
      offlineSince = null;
      confirmed = false;
      return wasConfirmed ? "reconnected-after-disconnect" : "reconnected-within-grace";
    },
    tick(nowMs) {
      if (offlineSince === null || confirmed) return "none";
      if (nowMs - offlineSince >= graceMs) {
        confirmed = true;
        return "disconnect-confirmed";
      }
      return "none";
    },
    state: () => (offlineSince === null ? "online" : confirmed ? "disconnected" : "grace"),
    graceRemainingMs(nowMs) {
      if (offlineSince === null || confirmed) return null;
      return Math.max(0, graceMs - (nowMs - offlineSince));
    },
  };
}
