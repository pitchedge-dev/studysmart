/**
 * Tests for Wave 32 Job C (Dec 10 2026) — the final test OVERWRITES
 * the checkpoint bucket and readiness falls (BLOCKER).
 *
 * The Dec 10 re-test (Water Cycle guide c1b2b8c1-f264-4c33-b55c-
 * 0e154137f70a): practice 11/12, checkpoint quiz 7/7, readiness
 * 0% → 39% pre-final-test (Section checkpoints 15/15pts,
 * Practice 24/35pts). Graded Final Test 16 questions: grade "A —
 * 15/16 correct (94%)". After it, Test Readiness 38% (DOWN from
 * 39%) and Section checkpoints 14/15pts (DOWN from 15/15).
 *
 * Root cause: Wave 31's checkpointTotals() counted the final test
 * in BOTH the passed count and the total of the one proportional
 * checkpoint part, so the final test's 15/16 ratio REPLACED the
 * module checkpoints' perfect 15/15 ratio in that part (the
 * `total:` line folded the test's 16 questions into the section
 * denominator). The fix: the section ratio is the modules' alone,
 * and the final test ADDS its own points on top (15/16 → 14.06
 * pts): 15 + 14.06 = 29.06 pts, readiness 39% → 53%.
 *
 * Second defect in this job: the final test's Q6 key was stale —
 * it said the correct runoff is 900 m³ while the worksheet answer
 * key says "1,800 m³" (Area = 60,000 m²; total volume = 60,000 ×
 * 0.060 = 3,600 m³; 50% runoff = 1,800 m³). The final test
 * sampled the guide's questions but carried the OLD
 * (pre-correction) key; the worksheet repair (Wave 26 Job D) only
 * ran in buildWorksheet. The fix: pickFinalTestQuestions runs the
 * SAME shared repair (lib/worksheet.ts checkWorksheetArithmetic)
 * on each sampled question, so the final test uses the corrected
 * key too.
 *
 * Run: npx tsx lib/w32-job-c.test.ts
 * (Plain node:assert, no network, no live database. localStorage
 * is faked on globalThis for the test only.)
 */
import assert from "node:assert";
import {
  checkpointTotals,
  finalTestCheckpointPoints,
  loadGuideProgress,
  recordFinalTestResult,
  type FinalTestResult,
} from "./guideProgress";
import { computeReadiness } from "./readiness";
import { pickFinalTestQuestions } from "./finalTest";
import { buildWorksheet } from "./worksheet";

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

const USER = "user-water-cycle";
const GUIDE = "guide:c1b2b8c1-f264-4c33-b55c-0e154137f70a";

function result(correct: number, total: number, takenAt: string): FinalTestResult {
  return { correct, total, passed: total > 0 && correct / total >= 0.7, takenAt };
}

function checkpointPart(r: ReturnType<typeof computeReadiness>) {
  return r.parts.find((p) => p.label === "Section checkpoints");
}

/**
 * The re-test's meter readings, reproduced exactly: modules and
 * Brain Dumps untouched (0 pts), Practice 24/35pts (24 of 35
 * practice questions answered, all correct — coverage 24/35 ×
 * 17.5 × 2 = 24.0), Section checkpoints 15/15pts (every section
 * checkpoint passed). Total pre-final-test: 0 + 24 + 0 + 15 = 39.
 */
function waterCycleReadiness(
  totals: { passed: number; total: number; finalTestBonus: number; finalTestMax: number }
) {
  return computeReadiness({
    totalModules: 3,
    modulesDone: 0,
    questionsAnswered: 24,
    questionsCorrect: 24,
    questionsTotal: 35,
    brainDumps: 0,
    checkpointsPassed: totals.passed,
    checkpointsTotal: totals.total,
    checkpointsBonus: totals.finalTestBonus,
    checkpointsBonusMax: totals.finalTestMax,
  });
}

// --- checkpointTotals: the final test adds, never replaces ---------------
check("finalTestCheckpointPoints scales the best result to the 15-pt bucket", () => {
  assert.equal(finalTestCheckpointPoints(null), 0);
  assert.equal(finalTestCheckpointPoints(result(5, 5, "t1")), 15);
  assert.equal(finalTestCheckpointPoints(result(15, 16, "t1")), 14.0625);
  assert.equal(finalTestCheckpointPoints(result(0, 5, "t1")), 0);
  assert.equal(finalTestCheckpointPoints(result(0, 0, "t1")), 0);
});

// --- The exact Water Cycle re-test shape ---------------------------------
check("Water Cycle pre-final-test: checkpoints 15/15, readiness 39%", () => {
  const totals = checkpointTotals({
    moduleCorrect: 15,
    moduleTotal: 15,
    finalReviewCorrect: 0,
    finalReviewTotal: 0,
    finalTestBest: null,
  });
  assert.deepEqual(totals, { passed: 15, total: 15, finalTestBonus: 0, finalTestMax: 0 });
  const r = waterCycleReadiness(totals);
  assert.equal(Math.round(checkpointPart(r)?.earned ?? -1), 15);
  assert.equal(checkpointPart(r)?.max, 15);
  assert.equal(r.score, 39);
});

check("Water Cycle after a 15/16 final test: checkpoints 29 pts (MORE than 15), readiness 53%", () => {
  // The student takes the Graded Final Test and scores 15/16 (94%, grade A).
  const best = recordFinalTestResult(USER, GUIDE, { correct: 15, total: 16, passed: true });
  assert.notEqual(best, null);
  assert.deepEqual(loadGuideProgress(USER, GUIDE)?.finalTestBest, best);

  const totals = checkpointTotals({
    moduleCorrect: 15,
    moduleTotal: 15,
    finalReviewCorrect: 0,
    finalReviewTotal: 0,
    finalTestBest: loadGuideProgress(USER, GUIDE)?.finalTestBest ?? null,
  });
  // The section ratio is untouched (15/15) — the final test's
  // points sit on top, they do not replace or dilute it.
  assert.deepEqual(totals, { passed: 15, total: 15, finalTestBonus: 14.0625, finalTestMax: 15 });
  const r = waterCycleReadiness(totals);
  const part = checkpointPart(r);
  assert.ok((part?.earned ?? 0) > 15, `checkpoints must be MORE than 15 after the final test (got ${part?.earned})`);
  assert.equal(Math.round(part?.earned ?? -1), 29); // 15 + 14.06
  assert.equal(part?.max, 30); // 15 section + 15 final test
  assert.ok(r.score > 39, `readiness must rise above the pre-final-test 39% (got ${r.score}%)`);
  assert.equal(r.score, 53);
});

check("Water Cycle after a 5/5 final test: checkpoints 30 pts, readiness 54%", () => {
  recordFinalTestResult(USER, GUIDE, { correct: 5, total: 5, passed: true });
  const totals = checkpointTotals({
    moduleCorrect: 15,
    moduleTotal: 15,
    finalReviewCorrect: 0,
    finalReviewTotal: 0,
    finalTestBest: loadGuideProgress(USER, GUIDE)?.finalTestBest ?? null,
  });
  assert.deepEqual(totals, { passed: 15, total: 15, finalTestBonus: 15, finalTestMax: 15 });
  const r = waterCycleReadiness(totals);
  assert.equal(Math.round(checkpointPart(r)?.earned ?? -1), 30);
  assert.equal(r.score, 54);
});

check("a failed final test (0/5) never lowers the meter: checkpoints stay 15, readiness stays 39%", () => {
  recordFinalTestResult(USER, GUIDE, { correct: 0, total: 5, passed: false });
  const totals = checkpointTotals({
    moduleCorrect: 15,
    moduleTotal: 15,
    finalReviewCorrect: 0,
    finalReviewTotal: 0,
    finalTestBest: loadGuideProgress(USER, GUIDE)?.finalTestBest ?? null,
  });
  assert.deepEqual(totals, { passed: 15, total: 15, finalTestBonus: 0, finalTestMax: 15 });
  const r = waterCycleReadiness(totals);
  assert.equal(Math.round(checkpointPart(r)?.earned ?? -1), 15);
  assert.equal(r.score, 39);
});

// --- Final test Q6: the stale 900 m³ key ---------------------------------
// The Water Cycle runoff question, verbatim working from the
// Wave 26 Job D fixture: 60,000 m² × 0.060 = 3,600 m³; 50%
// runoff = 1,800 m³. The guide's key says 900 m³.
const Q6_WORKING =
  "The field covers 60,000 m² and the rainfall is 0.060 m, so " +
  "60,000 m² × 0.060 = 3,600 m³. 50% runoff = 1,800 m³.";
const Q6_QUESTION =
  "A field of 60,000 m² gets 0.060 m of rain and half runs off. How much water runs off?";
const Q6_OPTIONS = ["900 m³", "1,800 m³", "3,600 m³", "450 m³"];

function q6Guide(options: string[], correctAnswer: string, explanation?: string) {
  return {
    modules: [
      {
        title: "Water",
        practice: [
          {
            problems: [
              {
                question: Q6_QUESTION,
                options,
                correctAnswer,
                explanation,
              },
            ],
          },
        ],
      },
    ],
  };
}

check("final test Q6 key reads 1,800 m³ (not 900 m³) — same repair as the worksheet", () => {
  const picked = pickFinalTestQuestions(q6Guide(Q6_OPTIONS, "900 m³", Q6_WORKING), 20);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].correctAnswer, "1,800 m³");
  // Parity: the worksheet serves the same corrected key.
  const sheet = buildWorksheet("Water Cycle", q6Guide(Q6_OPTIONS, "900 m³", Q6_WORKING), "short");
  assert.equal(sheet.questions[0].answer, "1,800 m³");
  assert.equal(sheet.questions[0].keyNote, "repaired");
});

check("final test Q6 with no explanation keeps its key (nothing to repair against)", () => {
  const picked = pickFinalTestQuestions(q6Guide(Q6_OPTIONS, "900 m³"), 20);
  assert.equal(picked.length, 1);
  assert.equal(picked[0].correctAnswer, "900 m³");
});

check("a repaired key that matches no option is skipped, never graded wrong", () => {
  const picked = pickFinalTestQuestions(
    q6Guide(["900 m³", "3,600 m³", "450 m³", "100 m³"], "900 m³", Q6_WORKING),
    20
  );
  assert.equal(picked.length, 0);
});

check("a non-numeric question is untouched by the repair", () => {
  const picked = pickFinalTestQuestions(
    {
      modules: [
        {
          title: "Water",
          practice: [
            {
              problems: [
                {
                  question: "What is it called when water vapour cools and becomes liquid?",
                  options: ["Evaporation", "Condensation", "Precipitation", "Runoff"],
                  correctAnswer: "Condensation",
                  explanation: "Cooling vapour forms droplets — that is condensation.",
                },
              ],
            },
          ],
        },
      ],
    },
    20
  );
  assert.equal(picked.length, 1);
  assert.equal(picked[0].correctAnswer, "Condensation");
});

console.log(`\n${checks} checks passed.`);
