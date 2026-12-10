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
 *  - the target SCALES with topics: clamp(topics * 8, 20, 60)
 *    (1 topic -> 20, 3 -> 24, 7 -> 56, 8+ -> 60);
 *  - pickFinalTestQuestions defaults to that scaled target;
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
  MAX_FINAL_TEST_QUESTIONS,
  MIN_FINAL_TEST_QUESTIONS,
  FINAL_TEST_QUESTIONS_PER_TOPIC,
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

check("scaling constants: 8 per topic, floor 20, cap 60", () => {
  assert.strictEqual(FINAL_TEST_QUESTIONS_PER_TOPIC, 8);
  assert.strictEqual(MIN_FINAL_TEST_QUESTIONS, 20);
  assert.strictEqual(MAX_FINAL_TEST_QUESTIONS, 60);
});

check("testQuestionCountForTopics scales with topics and clamps", () => {
  assert.strictEqual(testQuestionCountForTopics(0), 20);
  assert.strictEqual(testQuestionCountForTopics(1), 20);
  assert.strictEqual(testQuestionCountForTopics(2), 20);
  assert.strictEqual(testQuestionCountForTopics(3), 24);
  assert.strictEqual(testQuestionCountForTopics(5), 40);
  assert.strictEqual(testQuestionCountForTopics(7), 56);
  assert.strictEqual(testQuestionCountForTopics(8), 60);
  assert.strictEqual(testQuestionCountForTopics(12), 60);
  assert.strictEqual(testQuestionCountForTopics(-3), 20);
});

check("countGuideTopics counts one topic per module", () => {
  assert.strictEqual(countGuideTopics(makeGuide(7, 1)), 7);
  assert.strictEqual(countGuideTopics(makeGuide(1, 1)), 1);
  assert.strictEqual(countGuideTopics({ modules: [] }), 0);
  assert.strictEqual(countGuideTopics(null), 0);
  assert.strictEqual(countGuideTopics(undefined), 0);
});

check("finalTestTargetCount: 1 topic -> 20, 3 -> 24, 7 -> 56", () => {
  assert.strictEqual(finalTestTargetCount(makeGuide(1, 1)), 20);
  assert.strictEqual(finalTestTargetCount(makeGuide(3, 1)), 24);
  assert.strictEqual(finalTestTargetCount(makeGuide(7, 1)), 56);
  assert.strictEqual(finalTestTargetCount(makeGuide(10, 1)), 60);
});

check("pickFinalTestQuestions defaults to the scaled target", () => {
  // 7 modules x 10 questions: the default is 56, not the old fixed 20.
  assert.strictEqual(pickFinalTestQuestions(makeGuide(7, 10)).length, 56);
  // 1 module x 30: the floor holds at 20.
  assert.strictEqual(pickFinalTestQuestions(makeGuide(1, 30)).length, 20);
  // An explicit count still wins (existing callers, e.g. batch1).
  assert.strictEqual(pickFinalTestQuestions(makeGuide(7, 10), 20).length, 20);
  assert.strictEqual(pickFinalTestQuestions(makeGuide(7, 10), 5).length, 5);
});

check("pickFinalTestQuestions spreads across modules for a 7-topic test", () => {
  const picked = pickFinalTestQuestions(makeGuide(7, 10));
  const sources = new Set(picked.map((q) => q.source));
  assert.strictEqual(picked.length, 56);
  assert.strictEqual(sources.size, 7);
});

check("assessFinalTestShortfall: a full 7-topic guide meets its target", () => {
  const s = assessFinalTestShortfall(makeGuide(7, 10));
  assert.strictEqual(s.target, 56);
  assert.strictEqual(s.available, 56);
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

check("assessFinalTestShortfall: short of target but at/above the minimum", () => {
  // 7 topics, 5 questions each = 35 available of the 56 target:
  // short, but a real test (above the floor) — the page names the
  // shortfall on the intro screen instead of hiding it.
  const s = assessFinalTestShortfall(makeGuide(7, 5));
  assert.strictEqual(s.target, 56);
  assert.strictEqual(s.available, 35);
  assert.strictEqual(s.shortfall, 21);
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
  const s = assessFinalTestShortfall(makeGuide(3, 10), 24);
  assert.strictEqual(s.target, 24);
  assert.strictEqual(s.available, 24);
  assert.strictEqual(s.meetsTarget, true);
});

console.log(`\nw34-job-d: ${checks} checks passed`);
