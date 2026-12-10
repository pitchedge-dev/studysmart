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
 * Wave 31 Job C — the Graded Final Test's best result
 * (`finalTestBest`) lives here too. The standalone test page
 * (/final-test/[id]) used to compute its score in-page only and
 * record it nowhere, so a 5/5 final test awarded 0/15 "Section
 * checkpoints" and 0 readiness — the Dec 10 re-test's standing
 * regression. The test page now records its best result into
 * this snapshot (recordFinalTestResult) and both guide views
 * fold it into the checkpoint totals (checkpointTotals). Only
 * the test page writes this slice — the guide views read it, so
 * a stale open guide tab can never clobber a just-recorded
 * result. Best-attempt semantics, like bestScores: retaking and
 * doing worse never lowers the meter.
 *
 * Wave 32 Job C — the checkpoint COMPOSITION changed (see
 * checkpointTotals): the final test used to be mixed into the
 * section ratio, which let a 15/16 final test drag a perfect
 * 15/15 down to 14 pts. It now earns its own points on top.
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

/**
 * Best Graded Final Test result for this guide copy (Wave 31
 * Job C). The standalone test page records it; both guide views
 * read it into the readiness meter's "Section checkpoints" part.
 * `passed` is the 70% bar from lib/finalTest.ts gradeFinalTest.
 */
export type FinalTestResult = {
  /** Auto-graded questions answered correctly. */
  correct: number;
  /** Auto-graded questions on the test. */
  total: number;
  /** True when the score met the 70% pass mark. */
  passed: boolean;
  /** ISO timestamp of the attempt that set this best. */
  takenAt: string;
};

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
  /** Best Graded Final Test result for this guide copy, or null
   *  when the test has never been taken. */
  finalTestBest: FinalTestResult | null;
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
    finalTestBest: null,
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

function asFinalTestResult(value: unknown): FinalTestResult | null {
  if (!isRecord(value)) return null;
  const { total, correct, passed, takenAt } = value;
  if (typeof total !== "number" || !Number.isFinite(total) || total <= 0) return null;
  if (typeof correct !== "number" || !Number.isFinite(correct)) return null;
  if (typeof passed !== "boolean") return null;
  if (typeof takenAt !== "string" || !takenAt) return null;
  const wholeTotal = Math.floor(total);
  return {
    correct: Math.max(0, Math.min(wholeTotal, Math.floor(correct))),
    total: wholeTotal,
    passed,
    takenAt,
  };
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
    finalTestBest: asFinalTestResult(value.finalTestBest),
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

/**
 * Best of two Graded Final Test results (Wave 31 Job C). The
 * higher percentage wins; on a tie the longer test wins (more
 * evidence); on a full tie the newer attempt wins. Pure, so the
 * tie-breaking is unit-testable without storage.
 */
export function bestFinalTestResult(
  prev: FinalTestResult | null,
  next: FinalTestResult
): FinalTestResult {
  if (!prev) return next;
  const prevPct = prev.total > 0 ? prev.correct / prev.total : 0;
  const nextPct = next.total > 0 ? next.correct / next.total : 0;
  if (nextPct !== prevPct) return nextPct > prevPct ? next : prev;
  if (next.total !== prev.total) return next.total > prev.total ? next : prev;
  return next.takenAt >= prev.takenAt ? next : prev;
}

/**
 * Record one Graded Final Test attempt for a guide copy (Wave 31
 * Job C) — the write half of the Dec 10 re-test fix. The test
 * page calls this on submit; only the best attempt is kept, so a
 * retake that goes worse never lowers the readiness meter. A
 * test with no auto-graded questions has no score to record and
 * is ignored (returns null). Best-effort by design: storage
 * errors are swallowed inside load/save, never thrown.
 */
export function recordFinalTestResult(
  userId: string | null,
  guideKey: string,
  attempt: { correct: number; total: number; passed: boolean }
): FinalTestResult | null {
  if (!Number.isFinite(attempt.total) || attempt.total <= 0) return null;
  const total = Math.floor(attempt.total);
  const next: FinalTestResult = {
    correct: Math.max(0, Math.min(total, Math.floor(attempt.correct))),
    total,
    passed: attempt.passed === true,
    takenAt: new Date().toISOString(),
  };
  const current = loadGuideProgress(userId, guideKey) ?? emptyGuideProgress();
  const best = bestFinalTestResult(current.finalTestBest ?? null, next);
  updateGuideProgress(userId, guideKey, { finalTestBest: best });
  return best;
}

/**
 * Points the Graded Final Test is worth in the readiness meter's
 * "Section checkpoints" part (Wave 31 Job C scale, kept by Wave
 * 32): a perfect final test earns a full 15 — the same as acing
 * every section checkpoint — so a 5/5 final test on its own still
 * earns the full 15 pts. Wave 31 got this scale right; the mixing
 * was what was wrong.
 */
export const FINAL_TEST_CHECKPOINT_POINTS = 15;

/**
 * The final test's earned points in the checkpoint bucket: its
 * best-result ratio scaled to FINAL_TEST_CHECKPOINT_POINTS. Pure,
 * so the scaling is unit-testable. 0 when no final test has been
 * taken, or the result has no auto-graded questions.
 */
export function finalTestCheckpointPoints(
  finalTestBest: FinalTestResult | null
): number {
  if (!finalTestBest || !(finalTestBest.total > 0)) return 0;
  const ratio = Math.max(
    0,
    Math.min(1, finalTestBest.correct / finalTestBest.total)
  );
  return ratio * FINAL_TEST_CHECKPOINT_POINTS;
}

/**
 * The ONE checkpoint composition both guide views pass to the
 * readiness meter (Wave 31 Job C, fixed Wave 32 Job C). Module
 * checkpoints + the inline final review (Wave 22) form the
 * section-checkpoint ratio (passed/total); the Graded Final
 * Test's best result is NO LONGER folded into that ratio — it
 * earns its own points ON TOP (finalTestBonus) and widens the
 * part's max by the same amount (finalTestMax).
 *
 * WHY (Dec 10 re-test, Water Cycle guide c1b2b8c1-f264-4c33-b55c-
 * 0e154137f70a): Wave 31 counted the final test in BOTH the
 * passed count and the total of the one proportional part, so a
 * 15/16 final test (94%, grade A) REPLACED the module
 * checkpoints' perfect 15/15 ratio with a 30/31 blend — the
 * part fell 15 → 14 pts and readiness fell 39% → 38% for doing
 * well on the final test. The exact line was the `total:` sum
 * below: adding the final test's total to the section
 * denominator let the test's ratio displace the modules' ratio
 * in the single proportional part. Now the section ratio is the
 * modules' alone, and the final test ADDS its points on top:
 * 15 + (15/16 × 15) = 29.06 pts, readiness 39% → 53%. A worse
 * retake still never lowers the meter — recordFinalTestResult
 * keeps only the best attempt, so finalTestBonus never falls.
 */
export function checkpointTotals(args: {
  moduleCorrect: number;
  moduleTotal: number;
  finalReviewCorrect: number;
  finalReviewTotal: number;
  finalTestBest: FinalTestResult | null;
}): {
  passed: number;
  total: number;
  finalTestBonus: number;
  finalTestMax: number;
} {
  return {
    passed: args.moduleCorrect + args.finalReviewCorrect,
    total: args.moduleTotal + args.finalReviewTotal,
    finalTestBonus: finalTestCheckpointPoints(args.finalTestBest),
    finalTestMax: args.finalTestBest ? FINAL_TEST_CHECKPOINT_POINTS : 0,
  };
}
