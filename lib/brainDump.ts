/**
 * Brain Dump grade store — the local record of a student's AI-graded
 * 60-second brain dumps (Dec 5, Wave 2, Worker A).
 *
 * THE GAP: Brain dumps are free text saved per guide in localStorage,
 * but nothing ever measured how much of the guide a dump actually
 * covered — so the teacher tracker column "Brain Dump" always read
 * "not measured", and `recordStudentMetric("brain_dump_accuracy", …)`
 * in lib/schoolSupabase.ts had no caller at all. Now an opt-in
 * "Check my dump (AI)" grade (see BrainDump in components/GuideSlots.tsx
 * and POST /api/brain-dump-grade) is saved here (latest per guide,
 * capped history) and synced to Supabase, so the tracker shows a real
 * number as soon as the student checks a dump.
 *
 * HONESTY RULES:
 * - A score is only ever written after /api/brain-dump-grade really
 *   graded a dump against the guide's own concepts — nothing here
 *   invents a score. On ANY grading failure the UI shows
 *   "not measured" and writes nothing.
 * - The store holds the latest grade per guide; the tracker shows the
 *   latest graded score in the window, never an average dressed up
 *   as a single attempt.
 * - Pure functions in the top half (no browser APIs) so the logic
 *   test can pin every rule without a browser; the storage wrappers
 *   at the bottom are browser-only (localStorage) and follow the
 *   same per-account key pattern as lib/teachBack.ts / lib/activity.ts.
 */

export type BrainDumpGradeEntry = {
  guideKey: string;
  guideTitle?: string;
  /** AI-graded score, 0–100 (% of the guide's key concepts covered). */
  score: number;
  recordedAt: string;
};

const STORAGE_KEY_PREFIX = "studysmart-brain-dump:v1";

export function brainDumpStorageKeyFor(userId: string | null): string {
  const safe = (userId ?? "anon").replace(/[^a-zA-Z0-9_-]/g, "");
  return `${STORAGE_KEY_PREFIX}:${safe}`;
}

export const MAX_BRAIN_DUMP_ENTRIES = 50;

/** Valid graded entry: a guide, an integer score in 0–100, a time. */
export function isBrainDumpGradeEntry(value: unknown): value is BrainDumpGradeEntry {
  if (typeof value !== "object" || value === null) return false;
  const e = value as Record<string, unknown>;
  return (
    typeof e.guideKey === "string" &&
    e.guideKey.trim().length > 0 &&
    (e.guideTitle === undefined || typeof e.guideTitle === "string") &&
    typeof e.score === "number" &&
    Number.isInteger(e.score) &&
    e.score >= 0 &&
    e.score <= 100 &&
    typeof e.recordedAt === "string" &&
    e.recordedAt.length > 0
  );
}

/**
 * Add one graded entry to a stored list: newest first, one entry
 * per guide (a re-grade replaces the older score for that guide),
 * capped at MAX_BRAIN_DUMP_ENTRIES. Pure — no storage.
 */
export function appendBrainDumpGrade(
  entries: BrainDumpGradeEntry[],
  entry: BrainDumpGradeEntry
): BrainDumpGradeEntry[] {
  if (!isBrainDumpGradeEntry(entry)) return entries;
  const rest = entries.filter((e) => e.guideKey !== entry.guideKey);
  return [entry, ...rest].slice(0, MAX_BRAIN_DUMP_ENTRIES);
}

/** The most recent graded Brain Dump score, or null when none exists. */
export function latestBrainDumpGrade(
  entries: BrainDumpGradeEntry[]
): BrainDumpGradeEntry | null {
  const valid = entries.filter(isBrainDumpGradeEntry);
  if (valid.length === 0) return null;
  return valid.reduce((a, b) =>
    String(b.recordedAt) > String(a.recordedAt) ? b : a
  );
}

// ---------------------------------------------------------------------------
// Browser storage (localStorage) — thin wrappers over the pure helpers.
// ---------------------------------------------------------------------------

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadBrainDumpGrades(
  userId: string | null,
  storage?: StorageLike
): BrainDumpGradeEntry[] {
  const store =
    storage ?? (typeof window === "undefined" ? null : window.localStorage);
  if (!store) return [];
  try {
    const raw = store.getItem(brainDumpStorageKeyFor(userId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isBrainDumpGradeEntry);
  } catch {
    return [];
  }
}

export function saveBrainDumpGrade(
  userId: string | null,
  entry: BrainDumpGradeEntry,
  storage?: StorageLike
): BrainDumpGradeEntry[] {
  const next = appendBrainDumpGrade(loadBrainDumpGrades(userId, storage), entry);
  const store =
    storage ?? (typeof window === "undefined" ? null : window.localStorage);
  if (store) {
    try {
      store.setItem(brainDumpStorageKeyFor(userId), JSON.stringify(next));
    } catch {
      // Storage full/blocked — the in-memory list is still returned.
    }
  }
  return next;
}
