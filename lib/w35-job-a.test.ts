/**
 * Tests for Wave 35 Job A (Dec 11 2026) — test generation must
 * actually produce a test.
 *
 * Re-test findings pinned here:
 *  - three guides refused a final test with pools of 19/11/15
 *    auto-gradeable questions, and no guide could produce 20;
 *  - "Try generating more questions" was a no-op;
 *  - a 7-topic Mega-Merge drew from only 3 of 7 topics, inline.
 *
 * Root causes: (1) pickFinalTestQuestions ignored checkpoint
 * questions; (2) every top-up path stopped at 20 TOTAL questions
 * (short-answer/curveballs counted) instead of 20 auto-gradeable
 * MCQs, and /api/final-test-topup returned the guide unchanged
 * with reachedTarget: true — so the retry button changed nothing;
 * (3) mergeGuides filled guide-by-guide to its cap.
 *
 * Run: npx tsx lib/w35-job-a.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import {
  assessFinalTestShortfall,
  buildCumulativeTest,
  countAutoGradeableQuestions,
  missingAutoGradeableQuestions,
  missingGuideQuestionsForTest,
  pickCumulativeFinalTestQuestions,
  pickFinalTestQuestions,
} from "./finalTest";
import { countGuideQuestions } from "./questionCount";
import { mergeGuides } from "./panic";
import { appendTopUpQuestions } from "./questionTopUp";
import { shouldAutoTopUpOnOpen, topUpMissing } from "./questionTopUpClient";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

function mcq(question: string) {
  return { question, options: ["a", "b", "c", "d"], correctAnswer: "a", explanation: "why" };
}
function shortAnswer(question: string) {
  return { question, answer: "word", explanation: "why" };
}

/** One module ("single topic") with the given practice/checkpoint mix. */
function singleTopicGuide(practiceMcq: number, practiceShort: number, checkpointMcq: number) {
  return {
    guideTitle: "Volcanoes Study Guide",
    modules: [
      {
        title: "Volcanoes",
        practice: [
          {
            conceptTitle: "Eruptions",
            problems: [
              ...Array.from({ length: practiceMcq }, (_, i) => mcq(`Practice MCQ ${i + 1}`)),
              ...Array.from({ length: practiceShort }, (_, i) => shortAnswer(`Short answer ${i + 1}`)),
            ],
          },
        ],
        checkpoint: {
          questions: Array.from({ length: checkpointMcq }, (_, i) => mcq(`Checkpoint MCQ ${i + 1}`)),
        },
      },
    ],
    curveballQuestions: [shortAnswer("Curveball 1"), shortAnswer("Curveball 2")],
  };
}

check("checkpoint questions are in the final-test pool", () => {
  // 10 practice MCQs + 5 checkpoint MCQs: the old sampler saw 10.
  const guide = singleTopicGuide(10, 0, 5);
  assert.strictEqual(countAutoGradeableQuestions(guide), 17); // +2 curveball free-response
  assert.strictEqual(pickFinalTestQuestions(guide, 20).length, 17);
});

check("1 topic -> 20 questions when the guide holds 20 MCQs", () => {
  const guide = singleTopicGuide(15, 3, 5);
  const picked = pickFinalTestQuestions(guide);
  assert.strictEqual(picked.length, 20);
  assert.strictEqual(assessFinalTestShortfall(guide).meetsMinimum, true);
});

check("20 total open-ended is rubric-gradeable (1.2x rule)", () => {
  // 11 legacy MC stems + 7 short-answer + 2 curveballs: all convert
  // to open-ended rubric-graded questions, options stripped.
  const guide = singleTopicGuide(11, 7, 0);
  assert.strictEqual(countGuideQuestions(guide).total, 20);
  assert.strictEqual(countAutoGradeableQuestions(guide), 20);
  assert.strictEqual(missingAutoGradeableQuestions(guide), 0);
  assert.strictEqual(missingGuideQuestionsForTest(guide), 0);
  assert.strictEqual(topUpMissing(guide), 0);
  assert.strictEqual(assessFinalTestShortfall(guide).meetsMinimum, true);
});

check("missingGuideQuestionsForTest is the larger gap, not the sum", () => {
  // 5 total, all MCQ: total gap 15, auto gap 15 -> 15 (each top-up
  // MCQ raises both counts).
  assert.strictEqual(missingGuideQuestionsForTest(singleTopicGuide(5, 0, 0)), 13); // 5 + 2 curveballs gradeable
  // Complete guide: 0.
  assert.strictEqual(missingGuideQuestionsForTest(singleTopicGuide(20, 0, 0)), 0);
  assert.strictEqual(missingGuideQuestionsForTest(null), 20);
});

check("top-up MCQs land in the pool and close the gap to 20", () => {
  const guide = singleTopicGuide(11, 7, 0);
  const fresh = Array.from({ length: 9 }, (_, i) => ({
    question: `Fresh top-up question ${i + 1} about eruptions?`,
    options: ["Alpha", "Beta", "Gamma", "Delta"],
    correctAnswer: "Alpha",
    explanation: "Because Alpha.",
  }));
  const placed = appendTopUpQuestions(guide, fresh, { includeQuiz: true });
  assert.strictEqual(placed.added, 9);
  assert.strictEqual(countAutoGradeableQuestions(placed.guide), 29);
  assert.strictEqual(missingGuideQuestionsForTest(placed.guide), 0);
  assert.strictEqual(pickFinalTestQuestions(placed.guide).length, 20);
});

check("honest refusal stays below 20 after genuine top-up attempts", () => {
  const guide = singleTopicGuide(5, 2, 0); // 5 + 2 short + 2 curveball = 9
  const s = assessFinalTestShortfall(guide);
  assert.strictEqual(s.available, 9);
  assert.strictEqual(s.meetsMinimum, false);
});

check("auto top-up on open fires at 20 total / 11 auto-gradeable", () => {
  const base = { isOwner: true, guideId: "g1", alreadyAttemptedFor: null };
  assert.strictEqual(shouldAutoTopUpOnOpen({ ...base, total: 20, autoGradeable: 11 }), true);
  assert.strictEqual(shouldAutoTopUpOnOpen({ ...base, total: 22, autoGradeable: 20 }), false);
  assert.strictEqual(shouldAutoTopUpOnOpen({ ...base, total: 13 }), true);
});

// --- Cumulative / Mega-Merge ---------------------------------------------

function topicGuide(title: string, mcqs: number) {
  return {
    title,
    guide: {
      guideTitle: `${title} Study Guide`,
      modules: [
        {
          title,
          practice: [
            {
              problems: Array.from({ length: mcqs }, (_, i) => mcq(`${title} question ${i + 1}`)),
            },
          ],
          checkpoint: { questions: [] as ReturnType<typeof mcq>[] },
        },
      ],
    },
  };
}

check("7 topics -> 65 questions, every topic represented", () => {
  // Wave 36 Job A formula: 10 * 7 - 5 = 65, drawn round-robin
  // so counts differ by at most one (65 = 10+10+9+9+9+9+9).
  const titles = ["Volcanoes", "Water Cycle", "Solar System", "Cells", "Fractions", "Maps", "Poetry"];
  const payload = buildCumulativeTest(titles.map((t) => topicGuide(t, 18)));
  assert.strictEqual(payload.target, 65);
  assert.strictEqual(payload.questions.length, 65);
  const perTopic = new Map<string, number>();
  for (const q of payload.questions) perTopic.set(q.source, (perTopic.get(q.source) ?? 0) + 1);
  assert.strictEqual(perTopic.size, 7);
  const counts = titles.map((t) => perTopic.get(t) ?? 0);
  assert.strictEqual(Math.max(...counts) - Math.min(...counts), 1, "round-robin evenness");
  assert.deepStrictEqual(counts, [10, 10, 9, 9, 9, 9, 9]);
});

check("cumulative draw is round-robin, not front-loaded", () => {
  const titles = ["A", "B", "C", "D", "E", "F", "G"];
  const picked = pickCumulativeFinalTestQuestions(titles.map((t) => topicGuide(t, 18)));
  // First 7 questions are one per topic, in pick order.
  assert.deepStrictEqual(picked.slice(0, 7).map((q) => q.source), titles);
  assert.deepStrictEqual(picked.slice(7, 14).map((q) => q.source), titles);
});

check("2 topics -> 15 questions; thin guides drop out, others fill", () => {
  // Wave 36 Job A formula: 10 * 2 - 5 = 15.
  const picked = pickCumulativeFinalTestQuestions([topicGuide("Thin", 3), topicGuide("Rich", 30)]);
  assert.strictEqual(picked.length, 15);
  assert.strictEqual(picked.filter((q) => q.source === "Thin").length, 3);
  assert.strictEqual(picked.filter((q) => q.source === "Rich").length, 12);
});

check("cumulative de-duplicates identical questions across guides", () => {
  const a = topicGuide("A", 15);
  const b = topicGuide("B", 15);
  b.guide.modules[0].practice[0].problems[0] = mcq("A question 1");
  const picked = pickCumulativeFinalTestQuestions([a, b], 20);
  const texts = picked.map((q) => q.question.toLowerCase());
  assert.strictEqual(new Set(texts).size, texts.length);
});

check("mergeGuides pools round-robin across all guides", () => {
  const guides = ["A", "B", "C", "D", "E", "F", "G"].map((t) => ({
    title: t,
    accuracy: null,
    questions: Array.from({ length: 18 }, (_, i) => `${t} q${i + 1}`),
  }));
  // Default size is the formula: 10 * 7 - 5 = 65.
  const merged = mergeGuides(guides);
  assert.strictEqual(merged.length, 65);
  assert.deepStrictEqual(merged.slice(0, 7), ["A q1", "B q1", "C q1", "D q1", "E q1", "F q1", "G q1"]);
  const counts = ["A", "B", "C", "D", "E", "F", "G"].map(
    (t) => merged.filter((q) => q.startsWith(`${t} `)).length
  );
  assert.deepStrictEqual(counts, [10, 10, 9, 9, 9, 9, 9]);
});

console.log(`\nw35-job-a: ${checks} checks passed`);
