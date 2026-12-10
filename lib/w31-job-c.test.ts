/**
 * Tests for Wave 31 Job C (Dec 10 2026) — the Graded Final Test
 * contributes to checkpoints / readiness.
 *
 * The Dec 10 combined re-test (deployment 935c6a0) came back NOT
 * ready to merge on this one standing regression: practice quiz
 * 5/5, modules 1–3 done, Graded Final Test 5/5 grade A (100%),
 * readiness 0% → 14% → 26% → 49% — but "Section checkpoints"
 * stayed 0/15pts and readiness stayed 49% after the final test.
 *
 * Root cause: the standalone test page (/final-test/[id]) computed
 * its score in-page only and recorded it nowhere — no
 * localStorage write, no Supabase write (git history shows the
 * write-back never existed). The readiness meter only reads
 * module checkpoints + the inline "Final review" SectionCheckpoint
 * (Wave 22 wired those in). Earlier re-tests passed because they
 * exercised the inline final review, not the standalone page.
 *
 * The fix: the test page records its best result into the guide's
 * progress snapshot (recordFinalTestResult) and both guide views
 * fold it into the checkpoint totals (checkpointTotals) that feed
 * computeReadiness. Pinned here end-to-end: record → snapshot →
 * totals → readiness, including the exact Dec 10 re-test shape.
 *
 * Wave 32 Job C supersedes the COMPOSITION below (not the
 * recording): mixing the final test into the section ratio let a
 * 15/16 final test drag a perfect 15/15 down to 14 pts, so the
 * final test now earns its own points ON TOP of the section
 * ratio — see the updated expectations in this file and the
 * Water Cycle re-test shape in lib/w32-job-c.test.ts. The
 * record/best-attempt half is unchanged.
 *
 * Run: npx tsx lib/w31-job-c.test.ts
 * (Plain node:assert, no network, no live database. localStorage
 * is faked on globalThis for the test only.)
 */
import assert from "node:assert";
import {
  bestFinalTestResult,
  checkpointTotals,
  loadGuideProgress,
  recordFinalTestResult,
  type FinalTestResult,
} from "./guideProgress";
import { computeReadiness } from "./readiness";

// --- Fake localStorage (node has no window) ------------------------------
const store = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
};

let checks = 0;
function check(name: string, fn: () => void) {
  store.clear();
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

const USER = "user-final-test";
const GUIDE = "guide:final-test-guide";

function result(correct: number, total: number, takenAt: string): FinalTestResult {
  return { correct, total, passed: total > 0 && correct / total >= 0.7, takenAt };
}

/** Readiness inputs for a guide, with the checkpoint part fed by
 *  checkpointTotals — the same composition both guide views use.
 *  Wave 32: the totals carry the final test's bonus points and
 *  max separately from the section ratio. */
function readinessWith(
  totals: { passed: number; total: number; finalTestBonus: number; finalTestMax: number },
  practice: { questionsAnswered?: number; questionsCorrect?: number } = {}
) {
  return computeReadiness({
    totalModules: 3,
    modulesDone: 3,
    questionsAnswered: practice.questionsAnswered ?? 5,
    questionsCorrect: practice.questionsCorrect ?? 5,
    questionsTotal: 30,
    brainDumps: 0,
    checkpointsPassed: totals.passed,
    checkpointsTotal: totals.total,
    checkpointsBonus: totals.finalTestBonus,
    checkpointsBonusMax: totals.finalTestMax,
  });
}

function checkpointPart(r: ReturnType<typeof computeReadiness>) {
  return r.parts.find((p) => p.label === "Section checkpoints");
}

// --- recordFinalTestResult -----------------------------------------------
check("recording a 5/5 final test lands in the guide snapshot", () => {
  const best = recordFinalTestResult(USER, GUIDE, { correct: 5, total: 5, passed: true });
  assert.notEqual(best, null);
  assert.equal(best?.correct, 5);
  assert.equal(best?.total, 5);
  assert.equal(best?.passed, true);
  const loaded = loadGuideProgress(USER, GUIDE);
  assert.deepEqual(loaded?.finalTestBest, best);
});

check("a worse retake never replaces the best", () => {
  recordFinalTestResult(USER, GUIDE, { correct: 5, total: 5, passed: true });
  const best = recordFinalTestResult(USER, GUIDE, { correct: 2, total: 5, passed: false });
  assert.equal(best?.correct, 5);
  assert.equal(best?.total, 5);
  assert.equal(loadGuideProgress(USER, GUIDE)?.finalTestBest?.correct, 5);
});

check("a better retake replaces the best", () => {
  recordFinalTestResult(USER, GUIDE, { correct: 3, total: 5, passed: false });
  const best = recordFinalTestResult(USER, GUIDE, { correct: 5, total: 5, passed: true });
  assert.equal(best?.correct, 5);
  assert.equal(loadGuideProgress(USER, GUIDE)?.finalTestBest?.correct, 5);
});

check("a failed final test still records (0/5 counts as attempted)", () => {
  const best = recordFinalTestResult(USER, GUIDE, { correct: 0, total: 5, passed: false });
  assert.equal(best?.correct, 0);
  assert.equal(best?.total, 5);
  assert.equal(best?.passed, false);
});

check("a test with no auto-graded questions records nothing", () => {
  assert.equal(recordFinalTestResult(USER, GUIDE, { correct: 0, total: 0, passed: false }), null);
  assert.equal(loadGuideProgress(USER, GUIDE), null);
});

check("one account's final-test result never leaks to another account", () => {
  recordFinalTestResult(USER, GUIDE, { correct: 5, total: 5, passed: true });
  assert.equal(loadGuideProgress("another-user", GUIDE), null);
  assert.equal(loadGuideProgress(null, GUIDE), null);
});

// --- bestFinalTestResult tie-breaking ------------------------------------
check("best keeps the higher percentage; ties go to the longer, then newer, test", () => {
  assert.deepEqual(bestFinalTestResult(null, result(4, 5, "2026-12-10T09:00:00.000Z")), result(4, 5, "2026-12-10T09:00:00.000Z"));
  // 4/5 (80%) beats 3/5 (60%).
  assert.equal(bestFinalTestResult(result(4, 5, "t1"), result(3, 5, "t2")).correct, 4);
  assert.equal(bestFinalTestResult(result(3, 5, "t1"), result(4, 5, "t2")).correct, 4);
  // 8/10 is the same 80% as 4/5 but more evidence — it wins.
  assert.equal(bestFinalTestResult(result(4, 5, "t1"), result(8, 10, "t2")).total, 10);
  // Same percentage and length: the newer attempt wins.
  assert.equal(bestFinalTestResult(result(4, 5, "t1"), result(4, 5, "t2")).takenAt, "t2");
  assert.equal(bestFinalTestResult(result(4, 5, "t2"), result(4, 5, "t1")).takenAt, "t2");
});

// --- checkpointTotals ------------------------------------------------------
// Wave 32 Job C: the final test is NO LONGER mixed into the section
// ratio — it earns its own points on top (finalTestBonus, max 15)
// and widens the part's max (finalTestMax). Mixing it in let a
// 15/16 final test drag a perfect 15/15 down to 14 pts.
check("checkpoint totals compose module + final review, final test adds on top", () => {
  assert.deepEqual(
    checkpointTotals({
      moduleCorrect: 10,
      moduleTotal: 15,
      finalReviewCorrect: 5,
      finalReviewTotal: 5,
      finalTestBest: result(5, 5, "t1"),
    }),
    { passed: 15, total: 20, finalTestBonus: 15, finalTestMax: 15 }
  );
  // No final test taken yet: the totals are exactly the Wave 22 shape.
  assert.deepEqual(
    checkpointTotals({
      moduleCorrect: 0,
      moduleTotal: 15,
      finalReviewCorrect: 0,
      finalReviewTotal: 5,
      finalTestBest: null,
    }),
    { passed: 0, total: 20, finalTestBonus: 0, finalTestMax: 0 }
  );
  // An imperfect final test still adds its points (15/16 -> 14.06),
  // and never touches the section ratio.
  assert.deepEqual(
    checkpointTotals({
      moduleCorrect: 15,
      moduleTotal: 15,
      finalReviewCorrect: 0,
      finalReviewTotal: 0,
      finalTestBest: result(15, 16, "t1"),
    }),
    { passed: 15, total: 15, finalTestBonus: 14.0625, finalTestMax: 15 }
  );
});

// --- Readiness: the Dec 10 re-test shape ----------------------------------
// 3 modules done, practice quiz 5/5, module checkpoints untouched
// (15 questions), final review untouched (5 questions).
// Wave 32 Job C: the 5/5 final test now ADDS its full 15 points on
// top of the 0-point section ratio (was 3 pts under the Wave 31
// proportional mix: 5/25 * 15).
check("Dec 10 re-test shape: 5/5 final test lifts checkpoints 0 -> 15 pts, readiness 41 -> 56", () => {
  const beforeTotals = checkpointTotals({
    moduleCorrect: 0,
    moduleTotal: 15,
    finalReviewCorrect: 0,
    finalReviewTotal: 5,
    finalTestBest: null,
  });
  const before = readinessWith(beforeTotals);
  assert.equal(Math.round(checkpointPart(before)?.earned ?? -1), 0);
  assert.equal(before.score, 41);

  // The student takes the standalone Graded Final Test and aces it.
  recordFinalTestResult(USER, GUIDE, { correct: 5, total: 5, passed: true });
  const best = loadGuideProgress(USER, GUIDE)?.finalTestBest ?? null;
  const afterTotals = checkpointTotals({
    moduleCorrect: 0,
    moduleTotal: 15,
    finalReviewCorrect: 0,
    finalReviewTotal: 5,
    finalTestBest: best,
  });
  const after = readinessWith(afterTotals);
  assert.equal(Math.round(checkpointPart(after)?.earned ?? -1), 15); // 0 + 5/5 * 15
  assert.equal(checkpointPart(after)?.max, 30); // 15 section + 15 final test
  assert.ok(checkpointPart(after)?.earned ?? 0 > 0, "a 5/5 final test must award checkpoint points");
  assert.ok(after.score > before.score, `readiness must rise after the final test (${before.score} -> ${after.score})`);
  assert.equal(after.score, 56);
});

// --- Readiness: full completion -------------------------------------------
// Practice done, module checkpoints 10/15, final review 5/5 — then
// the final test 5/5. The checkpoint part rises 11 -> 26 pts and
// readiness rises with it; it can no longer stay flat at 0/15.
// (Wave 32: was 11 -> 12 pts under the Wave 31 proportional mix.)
check("full guide + 5/5 final test: checkpoints 11 -> 26 pts, readiness rises", () => {
  const beforeTotals = checkpointTotals({
    moduleCorrect: 10,
    moduleTotal: 15,
    finalReviewCorrect: 5,
    finalReviewTotal: 5,
    finalTestBest: null,
  });
  const before = readinessWith(beforeTotals, { questionsAnswered: 10, questionsCorrect: 10 });
  assert.equal(Math.round(checkpointPart(before)?.earned ?? -1), 11); // 15/20 * 15
  assert.equal(before.score, 58);

  const afterTotals = checkpointTotals({
    moduleCorrect: 10,
    moduleTotal: 15,
    finalReviewCorrect: 5,
    finalReviewTotal: 5,
    finalTestBest: result(5, 5, "t1"),
  });
  const after = readinessWith(afterTotals, { questionsAnswered: 10, questionsCorrect: 10 });
  assert.equal(Math.round(checkpointPart(after)?.earned ?? -1), 26); // 15/20 * 15 + 15
  assert.equal(checkpointPart(after)?.max, 30);
  assert.ok(after.score > before.score, `readiness must rise after the final test (${before.score} -> ${after.score})`);
  assert.equal(after.score, 73);
});

check("acing every checkpoint (module + final review + final test) earns 30/30", () => {
  const totals = checkpointTotals({
    moduleCorrect: 15,
    moduleTotal: 15,
    finalReviewCorrect: 5,
    finalReviewTotal: 5,
    finalTestBest: result(5, 5, "t1"),
  });
  assert.deepEqual(totals, { passed: 20, total: 20, finalTestBonus: 15, finalTestMax: 15 });
  const r = readinessWith(totals, { questionsAnswered: 0, questionsCorrect: 0 });
  assert.equal(Math.round(checkpointPart(r)?.earned ?? -1), 30);
  assert.equal(checkpointPart(r)?.max, 30);
});

check("5/5 final test as the guide's only checkpoint earns the full 15 pts", () => {
  const totals = checkpointTotals({
    moduleCorrect: 0,
    moduleTotal: 0,
    finalReviewCorrect: 0,
    finalReviewTotal: 0,
    finalTestBest: result(5, 5, "t1"),
  });
  assert.deepEqual(totals, { passed: 0, total: 0, finalTestBonus: 15, finalTestMax: 15 });
  const r = readinessWith(totals, { questionsAnswered: 0, questionsCorrect: 0 });
  assert.equal(Math.round(checkpointPart(r)?.earned ?? -1), 15);
  assert.equal(r.score, 50); // 35 modules + 15 checkpoints
});

console.log(`\n${checks} checks passed.`);
