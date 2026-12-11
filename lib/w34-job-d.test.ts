/**
 * Tests for Wave 34 Job D (Dec 10 2026) — a test must actually be
 * a test.
 *
 * The user reported test generation was broken: a generated test
 * came back with 5 questions. Root cause: the Graded Final Test
 * sampled from its guide with a FIXED cap of 20 and no regard for
 * how many topics the guide covers — and when the guide held few
 * auto-gradeable questions it served the short test anyway, with
 * only a warning under 10 questions. No top-up, no minimum, no
 * per-topic scaling.
 *
 * The fix, pinned here:
 *  - the target SCALES with topics (guides): 10 * topics - 5
 *    for a cumulative test (2 -> 15, 3 -> 25, 7 -> 65,
 *    10+ -> 95; user correction Dec 11, Wave 36 Job A), while
 *    a single guide is a single topic at exactly 20 whatever
 *    its module count (Wave 37 Job A);
 *  - pickFinalTestQuestions defaults to that single-topic 20;
 *  - assessFinalTestShortfall measures the guide against its
 *    target, and the page refuses to start a test below the
 *    20-question minimum — never a silent 5-question "test".
 *
 * Run: npx tsx lib/w34-job-d.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import {
  assessFinalTestShortfall,
  countGuideTopics,
  finalTestTargetCount,
  MAX_CUMULATIVE_TOPICS,
  MAX_FINAL_TEST_QUESTIONS,
  MIN_FINAL_TEST_QUESTIONS,
  TEST_QUESTION_OFFSET,
  TEST_QUESTIONS_PER_TOPIC,
  cumulativeTestQuestionCount,
  pickFinalTestQuestions,
  testQuestionCountForTopics,
} from "./finalTest";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

/** A guide with `modules` modules, each carrying `perModule`
 *  auto-gradeable multiple-choice practice questions. */
function makeGuide(modules: number, perModule: number) {
  return {
    modules: Array.from({ length: modules }, (_, m) => ({
      title: `Topic ${m + 1}`,
      practice: [
        {
          problems: Array.from({ length: perModule }, (_, i) => ({
            question: `Topic ${m + 1} question ${i + 1}`,
            options: ["a", "b", "c", "d"],
            correctAnswer: "a",
          })),
        },
      ],
    })),
  };
}

check("scaling constants: 10 per topic minus 5, floor 20, cap 10 topics / 95", () => {
  assert.strictEqual(TEST_QUESTIONS_PER_TOPIC, 10);
  assert.strictEqual(TEST_QUESTION_OFFSET, 5);
  assert.strictEqual(MIN_FINAL_TEST_QUESTIONS, 20);
  assert.strictEqual(MAX_CUMULATIVE_TOPICS, 10);
  assert.strictEqual(MAX_FINAL_TEST_QUESTIONS, 95);
});

check("testQuestionCountForTopics: 1 topic 20, then 10 * topics - 5", () => {
  assert.strictEqual(testQuestionCountForTopics(0), 20);
  assert.strictEqual(testQuestionCountForTopics(1), 20);
  // Topics are guides: 2 topics is the cumulative 15 exactly
  // (Wave 37 Job A removed the old 20 floor here).
  assert.strictEqual(testQuestionCountForTopics(2), 15);
  assert.strictEqual(cumulativeTestQuestionCount(2), 15);
  assert.strictEqual(testQuestionCountForTopics(3), 25);
  assert.strictEqual(testQuestionCountForTopics(5), 45);
  assert.strictEqual(testQuestionCountForTopics(7), 65);
  assert.strictEqual(testQuestionCountForTopics(8), 75);
  assert.strictEqual(testQuestionCountForTopics(10), 95);
  assert.strictEqual(testQuestionCountForTopics(12), 95);
  assert.strictEqual(testQuestionCountForTopics(-3), 20);
});

check("countGuideTopics counts modules (not topics for sizing)", () => {
  assert.strictEqual(countGuideTopics(makeGuide(7, 1)), 7);
  assert.strictEqual(countGuideTopics(makeGuide(1, 1)), 1);
  assert.strictEqual(countGuideTopics({ modules: [] }), 0);
  assert.strictEqual(countGuideTopics(null), 0);
  assert.strictEqual(countGuideTopics(undefined), 0);
});

check("finalTestTargetCount: one guide is exactly 20, any module count", () => {
  assert.strictEqual(finalTestTargetCount(makeGuide(1, 1)), 20);
  assert.strictEqual(finalTestTargetCount(makeGuide(3, 1)), 20);
  assert.strictEqual(finalTestTargetCount(makeGuide(7, 1)), 20);
  assert.strictEqual(finalTestTargetCount(makeGuide(10, 1)), 20);
});

check("pickFinalTestQuestions defaults to the single-topic 20", () => {
  // 7 modules x 10 questions: one guide, one topic, exactly 20
  // (Wave 37 Job A — modules do not resize the test).
  assert.strictEqual(pickFinalTestQuestions(makeGuide(7, 10)).length, 20);
  // 1 module x 30: the floor holds at 20.
  assert.strictEqual(pickFinalTestQuestions(makeGuide(1, 30)).length, 20);
  // An explicit count still wins (existing callers, e.g. batch1).
  assert.strictEqual(pickFinalTestQuestions(makeGuide(7, 10), 20).length, 20);
  assert.strictEqual(pickFinalTestQuestions(makeGuide(7, 10), 5).length, 5);
});

check("pickFinalTestQuestions spreads its 20 across modules", () => {
  const picked = pickFinalTestQuestions(makeGuide(7, 10));
  const sources = new Set(picked.map((q) => q.source));
  assert.strictEqual(picked.length, 20);
  assert.strictEqual(sources.size, 7);
});

check("assessFinalTestShortfall: a full guide meets its 20 target", () => {
  const s = assessFinalTestShortfall(makeGuide(7, 10));
  assert.strictEqual(s.target, 20);
  assert.strictEqual(s.available, 20);
  assert.strictEqual(s.shortfall, 0);
  assert.strictEqual(s.meetsTarget, true);
  assert.strictEqual(s.meetsMinimum, true);
});

check("assessFinalTestShortfall: a thin guide is below the minimum, never a 5-question test", () => {
  // 1 topic, 5 auto-gradeable questions: the old code served a
  // 5-question "test" with only a warning. The assessment now
  // says plainly it is below the 20-question minimum.
  const s = assessFinalTestShortfall(makeGuide(1, 5));
  assert.strictEqual(s.target, 20);
  assert.strictEqual(s.available, 5);
  assert.strictEqual(s.shortfall, 15);
  assert.strictEqual(s.meetsMinimum, false);
  assert.strictEqual(s.meetsTarget, false);
});

check("assessFinalTestShortfall: explicit cumulative-style target", () => {
  // An explicit 65 target against 35 available: short of target
  // but above the 20 minimum, named exactly.
  const s = assessFinalTestShortfall(makeGuide(7, 5), 65);
  assert.strictEqual(s.target, 65);
  assert.strictEqual(s.available, 35);
  assert.strictEqual(s.shortfall, 30);
  assert.strictEqual(s.meetsMinimum, true);
  assert.strictEqual(s.meetsTarget, false);
});

check("assessFinalTestShortfall: an empty guide has nothing to test with", () => {
  const s = assessFinalTestShortfall({ modules: [] });
  assert.strictEqual(s.target, 20);
  assert.strictEqual(s.available, 0);
  assert.strictEqual(s.shortfall, 20);
  assert.strictEqual(s.meetsMinimum, false);
});

check("assessFinalTestShortfall honours an explicit target", () => {
  const s = assessFinalTestShortfall(makeGuide(3, 10), 25);
  assert.strictEqual(s.target, 25);
  assert.strictEqual(s.available, 25);
  assert.strictEqual(s.meetsTarget, true);
});

console.log(`\nw34-job-d: ${checks} checks passed`);
