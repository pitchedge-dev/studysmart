/**
 * Tests for Wave 22 Job B (Dec 9 2026) — completion fixes.
 *
 * The Dec 9 re-test's Solar System guide (30 questions / 28
 * scored) failed completion three ways, plus Mastery showed an
 * impossible "111% · 10 of 9 concepts mastered":
 *
 *  (1) Tolerant grader — the two Sun paraphrases are pinned in
 *      lib/typedAnswer.test.ts (both pass; a wrong answer and a
 *      wrong number still fail). The TargetedPractice wiring is
 *      one call to gradeTypedAnswer.
 *  (2) Section-checkpoint points — the readiness meter's
 *      "Section checkpoints" part counted module checkpoints
 *      only, so the 5/5 final review (the same SectionCheckpoint
 *      component) awarded 0/15. Both views now pass
 *      passed = module correct + final-review correct and
 *      total = module checkpoint questions + final-review
 *      questions. Pinned here through computeReadiness with the
 *      composed inputs: a 5/5 final review as the guide's only
 *      checkpoint earns the full 15 points, and a 5/11 split
 *      earns its proportional share — never 0 for work done.
 *  (3) Progress persistence — the storage contract (one snapshot
 *      per account + guide, defensive loads, slice-wise writes)
 *      is pinned in lib/guideProgress.test.ts. The React wiring
 *      (restore on mount, save on change, child sync) is
 *      exercised by the live re-test: answer everything, reload,
 *      "Your progress" and readiness must be unchanged.
 *  (4) Mastery denominator — records are keyed by free-text
 *      conceptTitle and arrive under many titles for one guide
 *      (real concepts, module titles, "Final review", "Practice
 *      Quiz"), so mastered records can outnumber the guide's
 *      concepts. masterySummary now clamps mastered to the total
 *      and the share to 100%.
 *
 * Run: npx tsx lib/w22-job-b.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import { computeReadiness } from "./readiness";
import { masterySummary } from "./mastery";
import type { GuideErrorRecord } from "./errorTracking";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

// --- (2) Section-checkpoint points ---------------------------------------
// A guide with no module checkpoints whose only checkpoint is the
// 5-question final review: a 5/5 earns the full 15 points.
check("5/5 final review as the only checkpoint earns 15 pts", () => {
  const r = computeReadiness({
    totalModules: 3,
    modulesDone: 3,
    questionsAnswered: 0,
    questionsCorrect: 0,
    questionsTotal: 30,
    brainDumps: 0,
    checkpointsPassed: 5,
    checkpointsTotal: 5,
  });
  const part = r.parts.find((p) => p.label === "Section checkpoints");
  assert.equal(Math.round(part?.earned ?? -1), 15);
  assert.equal(r.score, 50); // 35 modules + 15 checkpoints
});

// The Dec 9 shape: 6 module-checkpoint questions + a 5-question
// final review = 11 checkpoint questions; the student aced the
// final review only. The part is proportional — 5/11, not 0/15.
check("5/5 final review with 0/6 module checkpoints earns its share", () => {
  const r = computeReadiness({
    totalModules: 3,
    modulesDone: 3,
    questionsAnswered: 0,
    questionsCorrect: 0,
    questionsTotal: 30,
    brainDumps: 0,
    checkpointsPassed: 5,
    checkpointsTotal: 11,
  });
  const part = r.parts.find((p) => p.label === "Section checkpoints");
  assert.equal(Math.round(part?.earned ?? -1), 7); // 5/11 * 15 = 6.82
  assert.ok((part?.earned ?? 0) > 0, "a completed checkpoint must award points");
});

// Acing every checkpoint (module + final) earns the full 15.
check("11/11 checkpoints earns 15 pts", () => {
  const r = computeReadiness({
    totalModules: 3,
    modulesDone: 3,
    questionsAnswered: 0,
    questionsCorrect: 0,
    questionsTotal: 30,
    brainDumps: 0,
    checkpointsPassed: 11,
    checkpointsTotal: 11,
  });
  const part = r.parts.find((p) => p.label === "Section checkpoints");
  assert.equal(Math.round(part?.earned ?? -1), 15);
});

// The Dec 9 re-test's full picture, with the fix: modules 35/35,
// 26 of 28 scored correct (30 of 30 answered, both curveballs
// tried), no dumps, final review 5/5 with module checkpoints
// untouched. Before the fix the meter read 68–69 with 0/15
// checkpoints; with the fix the same work reads 76 with 7/15.
check("Dec 9 re-test shape reads 76 with the fix (was ~69)", () => {
  const fixed = computeReadiness({
    totalModules: 3,
    modulesDone: 3,
    questionsAnswered: 30,
    questionsCorrect: 26,
    questionsScoredAnswered: 28,
    questionsTotal: 30,
    brainDumps: 0,
    checkpointsPassed: 5,
    checkpointsTotal: 11,
  });
  assert.equal(fixed.score, 76);
  const part = fixed.parts.find((p) => p.label === "Section checkpoints");
  assert.equal(Math.round(part?.earned ?? -1), 7);

  const before = computeReadiness({
    totalModules: 3,
    modulesDone: 3,
    questionsAnswered: 30,
    questionsCorrect: 26,
    questionsScoredAnswered: 28,
    questionsTotal: 30,
    brainDumps: 0,
    checkpointsPassed: 0,
    checkpointsTotal: 6,
  });
  assert.equal(before.score, 69);
  const beforePart = before.parts.find((p) => p.label === "Section checkpoints");
  assert.equal(Math.round(beforePart?.earned ?? -1), 0);
});

// --- (4) Mastery denominator ---------------------------------------------
function masteredRecord(conceptTitle: string): GuideErrorRecord {
  return {
    conceptTitle,
    moduleTitle: "Module 1",
    misses: 1,
    correctStreak: 2,
    totalAttempts: 3,
  };
}

check("10 mastered records on a 9-concept guide reads 9 of 9, 100%", () => {
  // The Dec 9 shape: 9 real concepts plus the "Practice Quiz"
  // pseudo-concept bucket, every one of them mastered.
  const records = [
    "The Sun", "Solar wind", "Fusion", "Mercury", "Venus", "Earth",
    "Mars", "Jupiter", "Saturn", "Practice Quiz",
  ].map(masteredRecord);
  const s = masterySummary(records, 9);
  assert.equal(s.total, 9);
  assert.equal(s.mastered, 9);
  assert.equal(s.masteredShare, 1);
  assert.equal(Math.round(s.masteredShare * 100), 100);
});

check("mastered never exceeds total when buckets outnumber concepts", () => {
  const records = [
    "The Sun", "Module 1: The Sun", "Final review", "Practice Quiz",
  ].map(masteredRecord);
  const s = masterySummary(records, 2);
  assert.equal(s.mastered, 2);
  assert.ok(s.masteredShare <= 1);
});

check("normal mastery is unchanged by the clamp", () => {
  const records = [
    masteredRecord("The Sun"),
    masteredRecord("Fusion"),
    { ...masteredRecord("Mars"), correctStreak: 1, totalAttempts: 2 },
    { ...masteredRecord("Earth"), correctStreak: 0, totalAttempts: 1 },
  ];
  const s = masterySummary(records, 9);
  assert.equal(s.total, 9);
  assert.equal(s.mastered, 2);
  assert.equal(s.familiar, 1);
  assert.equal(s.attempted, 1);
  assert.ok(Math.abs(s.masteredShare - 2 / 9) < 1e-9);
});

check("no total given still totals the attempted concepts", () => {
  const records = [masteredRecord("The Sun"), masteredRecord("Fusion")];
  const s = masterySummary(records);
  assert.equal(s.total, 2);
  assert.equal(s.mastered, 2);
  assert.equal(s.masteredShare, 1);
});

check("no attempts reads 0 of N, 0%", () => {
  const s = masterySummary([], 9);
  assert.equal(s.total, 9);
  assert.equal(s.mastered, 0);
  assert.equal(s.masteredShare, 0);
});

console.log(`\n${checks} checks passed.`);
