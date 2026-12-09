/**
 * Per-guide progress persistence (Wave 22 Job B).
 *
 * The Dec 9 re-test caught this: after answering everything on a
 * guide (26 of 28 scored correct, 30 of 30 answered, readiness
 * 68%), a page reload reset "Your progress" to "0 of 28 scored ·
 * 0 of 30 answered" and readiness to 35%. Only the module
 * check-offs survived — because GuideExtras stores those in
 * localStorage, while every practice / checkpoint / quiz /
 * curveball answer lived only in React state (useState in
 * app/page.tsx and components/GuideView.tsx, plus the answer maps
 * inside TargetedPractice and SectionCheckpoint). Reloading the
 * page rebuilt all of it empty.
 *
 * This module is the storage contract both views share:
 *
 *   - One snapshot per (account, guide copy), in localStorage —
 *     the same pattern as the Brain-Saver opt-in (lib/review.ts)
 *     and the per-account feedback cap (lib/feedbackPrompt.ts).
 *     The key carries the signed-in user id, so one account's
 *     answers never leak to the next account on a shared device;
 *     signed-out guests get the shared "guest" key, exactly like
 *     the feedback cap.
 *   - The snapshot holds the raw answer maps (quiz picks,
 *     TargetedPractice answers, per-checkpoint answers,
 *     curveball attempts, best scores) AND the parent aggregates
 *     derived from them (practice / checkpoint / final-review
 *     progress). Both are stored so a reload restores the exact
 *     numbers on screen, and the next answer recomputes the
 *     aggregates from the restored maps — the two can never drift
 *     apart for the guide's own questions.
 *   - Checkpoint maps are keyed `module-<n>` and `final` in both
 *     views (the inline view used bare numbers before this wave;
 *     GuideView already used `module-<n>`). One canonical shape
 *     keeps a guide opened inline and on /guide/[id] reading the
 *     same snapshot.
 *   - Writes are read-modify-write through updateGuideProgress:
 *     each component owns its slice, loads the current snapshot,
 *     merges its slice and saves — synchronous localStorage, so
 *     the parent and the child components can never clobber each
 *     other's slices.
 *   - Loads are defensive: a missing key, bad JSON, a wrong
 *     version or a wrong-typed field all read as "no stored
 *     progress", never a crash and never a half-restored state.
 *
 * Deliberately NOT stored here: TargetedPractice's generated
 * extra problems (they are session-only AI extras, not part of
 * the guide) and typed drafts (unsubmitted text). On reload, an
 * answer to an extra problem drops out of the recomputed
 * aggregates the next time the student answers — the guide's own
 * questions are unaffected.
 *
 * No migration, no Supabase: this is per-device UI progress, the
 * same tier the module check-offs already use. The per-concept
 * mastery/error records already live in Supabase (guide_errors)
 * and are untouched by this module.
 *
 * Pure helpers + localStorage access only; unit tested in
 * lib/guideProgress.test.ts. Run: npx tsx lib/guideProgress.test.ts
 */

export type PracticeAnswer = { picked: string; correct: boolean };

export type GuideProgressSnapshot = {
  version: 1;
  /** Standalone practice-quiz picks, by question index. */
  quizAnswers: Record<number, string>;
  /** TargetedPractice answers, keyed `${moduleIdx}-${groupIdx}-${problemIdx}`. */
  practiceAnswers: Record<string, PracticeAnswer>;
  /** SectionCheckpoint answers, keyed `module-<n>` or `final`, each by question index. */
  checkpointAnswers: Record<string, Record<number, string>>;
  /** Curveball attempts, by curveball index (revealing counts as attempting). */
  curveballAttempted: Record<number, boolean>;
  /** Best checkpoint score per module, by module number. */
  bestScores: Record<number, number>;
  /** Aggregates, as reported by the children via onProgress. */
  practiceProgress: { answered: number; correct: number };
  checkpointProgress: Record<string, { answered: number; correct: number }>;
  finalReviewProgress: { answered: number; correct: number };
};

export function emptyGuideProgress(): GuideProgressSnapshot {
  return {
    version: 1,
    quizAnswers: {},
    practiceAnswers: {},
    checkpointAnswers: {},
    curveballAttempted: {},
    bestScores: {},
    practiceProgress: { answered: 0, correct: 0 },
    checkpointProgress: {},
    finalReviewProgress: { answered: 0, correct: 0 },
  };
}

/** Checkpoint storage id for a module checkpoint. */
export function checkpointKeyForModule(moduleNumber: number): string {
  return `module-${moduleNumber}`;
}

/** Checkpoint storage id for the final review. */
export const FINAL_REVIEW_CHECKPOINT_KEY = "final";

/**
 * Storage key for one guide copy's progress. Signed-in accounts
 * get their own key; guests share the "guest" key. The guide key
 * is `guide:<id>` for a saved guide or the content-hash local key
 * for an unsaved one — the same identity the error tracker and
 * GuideExtras already use, so the progress follows the guide
 * between the inline view and /guide/[id].
 */
export function guideProgressKey(userId: string | null, guideKey: string): string {
  return `studysmart-guide-progress:${userId ?? "guest"}:${guideKey}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asStringRecord(value: unknown): Record<number, string> {
  if (!isRecord(value)) return {};
  const out: Record<number, string> = {};
  for (const [k, v] of Object.entries(value)) {
    const n = Number(k);
    if (typeof v === "string" && Number.isInteger(n)) out[n] = v;
  }
  return out;
}

function asBooleanRecord(value: unknown): Record<number, boolean> {
  if (!isRecord(value)) return {};
  const out: Record<number, boolean> = {};
  for (const [k, v] of Object.entries(value)) {
    const n = Number(k);
    if (typeof v === "boolean" && Number.isInteger(n)) out[n] = v;
  }
  return out;
}

function asNumberRecord(value: unknown): Record<number, number> {
  if (!isRecord(value)) return {};
  const out: Record<number, number> = {};
  for (const [k, v] of Object.entries(value)) {
    const n = Number(k);
    if (typeof v === "number" && Number.isFinite(v) && Number.isInteger(n)) out[n] = v;
  }
  return out;
}

function asPracticeAnswers(value: unknown): Record<string, PracticeAnswer> {
  if (!isRecord(value)) return {};
  const out: Record<string, PracticeAnswer> = {};
  for (const [k, v] of Object.entries(value)) {
    if (isRecord(v) && typeof v.picked === "string" && typeof v.correct === "boolean") {
      out[k] = { picked: v.picked, correct: v.correct };
    }
  }
  return out;
}

function asCheckpointAnswers(value: unknown): Record<string, Record<number, string>> {
  if (!isRecord(value)) return {};
  const out: Record<string, Record<number, string>> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = asStringRecord(v);
  }
  return out;
}

function asProgressPair(value: unknown): { answered: number; correct: number } {
  if (isRecord(value)) {
    const answered = typeof value.answered === "number" ? value.answered : 0;
    const correct = typeof value.correct === "number" ? value.correct : 0;
    return { answered: Math.max(0, answered), correct: Math.max(0, correct) };
  }
  return { answered: 0, correct: 0 };
}

function asCheckpointProgress(value: unknown): Record<string, { answered: number; correct: number }> {
  if (!isRecord(value)) return {};
  const out: Record<string, { answered: number; correct: number }> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = asProgressPair(v);
  }
  return out;
}

/** Validate + coerce an unknown parsed value into a snapshot. */
export function coerceGuideProgress(value: unknown): GuideProgressSnapshot | null {
  if (!isRecord(value)) return null;
  if (value.version !== 1) return null;
  return {
    version: 1,
    quizAnswers: asStringRecord(value.quizAnswers),
    practiceAnswers: asPracticeAnswers(value.practiceAnswers),
    checkpointAnswers: asCheckpointAnswers(value.checkpointAnswers),
    curveballAttempted: asBooleanRecord(value.curveballAttempted),
    bestScores: asNumberRecord(value.bestScores),
    practiceProgress: asProgressPair(value.practiceProgress),
    checkpointProgress: asCheckpointProgress(value.checkpointProgress),
    finalReviewProgress: asProgressPair(value.finalReviewProgress),
  };
}

export function loadGuideProgress(
  userId: string | null,
  guideKey: string
): GuideProgressSnapshot | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(guideProgressKey(userId, guideKey));
    if (!raw) return null;
    return coerceGuideProgress(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveGuideProgress(
  userId: string | null,
  guideKey: string,
  snapshot: GuideProgressSnapshot
): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      guideProgressKey(userId, guideKey),
      JSON.stringify(snapshot)
    );
  } catch {
    // Storage unavailable — the state just won't persist.
  }
}

/**
 * Merge one component's slice into the stored snapshot. Every
 * writer reads the current snapshot first, so the parent (quiz +
 * aggregates) and the children (practice / checkpoint maps) never
 * clobber each other's slices.
 */
export function updateGuideProgress(
  userId: string | null,
  guideKey: string,
  patch: Partial<GuideProgressSnapshot>
): void {
  const current = loadGuideProgress(userId, guideKey) ?? emptyGuideProgress();
  saveGuideProgress(userId, guideKey, { ...current, ...patch, version: 1 });
}

export function clearGuideProgress(userId: string | null, guideKey: string): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(guideProgressKey(userId, guideKey));
  } catch {
    // Ignore storage errors.
  }
}
