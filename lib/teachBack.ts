/**
 * Teach-Back score store — the local record of a student's graded
 * "teach it back" explanations (Dec 5, Wave 1 gap closure).
 *
 * THE GAP: TeachBack grades an explanation /10 via AI, but the score
 * lived only in-session — the teacher tracker column "Teach-Back
 * /10" always read "not measured", and `recordStudentMetric(
 * "teach_back", …)` in lib/schoolSupabase.ts had no caller at all.
 * Now every grading is saved here (latest per concept, capped
 * history) and synced to Supabase, so the tracker shows a real
 * number as soon as the student teaches something back.
 *
 * HONESTY RULES:
 * - A score is only ever written after /api/teach-back really
 *   graded an explanation — nothing here invents a score.
 * - The store holds the latest score per concept; the tracker shows
 *   the latest graded score in the window, never an average dressed
 *   up as a single attempt.
 * - Pure functions in the top half (no browser APIs) so the logic
 *   test can pin every rule without a browser; the storage wrappers
 *   at the bottom are browser-only (localStorage) and follow the
 *   same per-account key pattern as lib/activity.ts /
 *   lib/musicStudio.ts.
 */

export type TeachBackScoreEntry = {
  conceptTitle: string;
  /** AI-graded score, 0–10. */
  score: number;
  recordedAt: string;
};

const STORAGE_KEY_PREFIX = "studysmart-teach-back:v1";

export function teachBackStorageKeyFor(userId: string | null): string {
  const safe = (userId ?? "anon").replace(/[^a-zA-Z0-9_-]/g, "");
  return `${STORAGE_KEY_PREFIX}:${safe}`;
}

export const MAX_TEACH_BACK_ENTRIES = 50;

/** Valid graded entry: a concept, an integer-ish score in 0–10, a time. */
export function isTeachBackScoreEntry(value: unknown): value is TeachBackScoreEntry {
  if (typeof value !== "object" || value === null) return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e.conceptTitle === "string" &&
    e.conceptTitle.trim().length > 0 &&
    typeof e.score === "number" &&
    Number.isFinite(e.score) &&
    e.score >= 0 &&
    e.score <= 10 &&
    typeof e.recordedAt === "string" &&
    e.recordedAt.length > 0
  );
}

/**
 * Add one graded entry to a stored list: newest first, one entry
 * per concept (a re-grade replaces the older score for that
 * concept), capped at MAX_TEACH_BACK_ENTRIES. Pure — no storage.
 */
export function appendTeachBackScore(
  entries: TeachBackScoreEntry[],
  entry: TeachBackScoreEntry
): TeachBackScoreEntry[] {
  if (!isTeachBackScoreEntry(entry)) return entries;
  const rest = entries.filter(
    (e) => e.conceptTitle.toLowerCase() !== entry.conceptTitle.toLowerCase()
  );
  return [entry, ...rest].slice(0, MAX_TEACH_BACK_ENTRIES);
}

/** The most recent graded Teach-Back score, or null when none exists. */
export function latestTeachBackScore(
  entries: TeachBackScoreEntry[]
): TeachBackScoreEntry | null {
  const valid = entries.filter(isTeachBackScoreEntry);
  if (valid.length === 0) return null;
  return valid.reduce((a, b) =>
    String(b.recordedAt) > String(a.recordedAt) ? b : a
  );
}

// ---------------------------------------------------------------------------
// Browser storage (localStorage) — thin wrappers over the pure helpers.
// ---------------------------------------------------------------------------

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadTeachBackScores(
  userId: string | null,
  storage?: StorageLike
): TeachBackScoreEntry[] {
  const store =
    storage ?? (typeof window === "undefined" ? null : window.localStorage);
  if (!store) return [];
  try {
    const raw = store.getItem(teachBackStorageKeyFor(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isTeachBackScoreEntry);
  } catch {
    return [];
  }
}

export function saveTeachBackScore(
  userId: string | null,
  entry: TeachBackScoreEntry,
  storage?: StorageLike
): TeachBackScoreEntry[] {
  const next = appendTeachBackScore(loadTeachBackScores(userId, storage), entry);
  const store =
    storage ?? (typeof window === "undefined" ? null : window.localStorage);
  if (store) {
    try {
      store.setItem(teachBackStorageKeyFor(userId), JSON.stringify(next));
    } catch {
      // Storage full/blocked — the in-memory list is still returned.
    }
  }
  return next;
}
