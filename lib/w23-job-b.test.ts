/**
 * Wave 23 Job B tests: the tolerant grader's semantic fallback
 * wiring (local verdicts live in lib/typedAnswer.test.ts, the
 * client path in lib/gradeAnswerClient.test.ts) and the tautology
 * scrub + batched top-up that make the 20-question floor hold for
 * a bare-topic guide.
 *
 * The anchor is the Dec 9 re-test's "Cell Division" guide, rebuilt
 * here in its live shape: Practice Q1 "What topic does the supplied
 * material name?", BOTH curveballs asking what topic the note
 * names, and the glossary entry "Cell division: The topic supplied
 * for this guide; no further definition was included." — 3 counted
 * questions, below the floor, and "Generate more questions" stalled
 * at 3/20 for ~60s.
 *
 * Run: npx tsx lib/w23-job-b.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import { countGuideQuestions, missingQuestionCount, questionFloorNote } from "./questionCount";
import { countTautologicalItems, sanitizeGuide } from "./guideQuality";
import {
  appendTopUpQuestions,
  topUpBatchSizes,
} from "./questionTopUp";
import { ShortAnswerGradeSchema } from "./routeSchemas";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

// --- The Dec 9 re-test's "Cell Division" guide, live shape -----------
const cellDivisionRaw = {
  guideTitle: "Cell Division Study Guide",
  summary: "How cells divide by mitosis.",
  studyGuide: "Cell division is how one cell becomes two.",
  modules: [
    {
      moduleNumber: 1,
      title: "Cell division basics",
      concepts: [
        {
          title: "Mitosis",
          formulaOrDefinition: "Division producing two identical cells.",
          example: "One skin cell divides into two skin cells.",
          explanation: "Mitosis copies the cell and splits it in two.",
        },
      ],
      practice: [
        {
          conceptTitle: "Mitosis",
          problems: [
            {
              question: "What topic does the supplied material name?",
              correctAnswer: "Cell Division",
              explanation: "The material names cell division.",
            },
            {
              question: "Which process produces two identical daughter cells?",
              correctAnswer: "Mitosis",
              options: ["Mitosis", "Meiosis", "Fertilization", "Photosynthesis"],
              explanation: "Mitosis produces two identical daughter cells.",
            },
          ],
        },
      ],
    },
  ],
  quiz: [],
  curveballQuestions: [
    {
      question: "What topic does the supplied material name?",
      skill: "recall",
      answer: "Cell Division",
      explanation: "The material names cell division.",
    },
    {
      question: "What does the supplied material cover?",
      skill: "recall",
      answer: "Cell division",
      explanation: "It covers cell division.",
    },
  ],
  keyTerms: [
    {
      term: "Cell division",
      definition: "The topic supplied for this guide; no further definition was included.",
    },
    {
      term: "Mitosis",
      definition: "The process by which one cell splits into two identical daughter cells.",
    },
  ],
  faq: [
    {
      question: "What topic does the supplied material name?",
      answer: "Cell division.",
    },
    {
      question: "How many daughter cells does mitosis produce?",
      answer: "Two identical daughter cells.",
    },
  ],
  objectives: [],
  realWorldApplications: [],
  keyConcepts: [],
};

check("the raw re-test guide carries 5 tautological items", () => {
  // Practice Q1 + 2 curveballs + 1 glossary entry + 1 FAQ entry.
  assert.strictEqual(countTautologicalItems(cellDivisionRaw as never), 5);
});

check("sanitizeGuide drops every tautological item from the core", () => {
  const cleaned = sanitizeGuide(
    JSON.parse(JSON.stringify(cellDivisionRaw)) as never
  ) as unknown as typeof cellDivisionRaw;
  assert.strictEqual(countTautologicalItems(cleaned as never), 0);
  // Practice Q1 is gone; the real mitosis question survives.
  assert.strictEqual(cleaned.modules[0].practice[0].problems.length, 1);
  assert.strictEqual(
    cleaned.modules[0].practice[0].problems[0].question,
    "Which process produces two identical daughter cells?"
  );
  // Both curveballs asked for the topic — the section is empty.
  assert.strictEqual(cleaned.curveballQuestions.length, 0);
  // The tautological glossary entry is gone; the real one survives.
  assert.strictEqual(cleaned.keyTerms.length, 1);
  assert.strictEqual(cleaned.keyTerms[0].term, "Mitosis");
  // The topic-asking FAQ entry is gone; the real one survives.
  assert.strictEqual(cleaned.faq.length, 1);
  assert.strictEqual(
    cleaned.faq[0].question,
    "How many daughter cells does mitosis produce?"
  );
});

check("the scrub lowers the count honestly, so the top-up sees the true shortfall", () => {
  const cleaned = sanitizeGuide(
    JSON.parse(JSON.stringify(cellDivisionRaw)) as never
  ) as unknown as typeof cellDivisionRaw;
  // Raw: 2 practice + 2 curveballs = 4 counted. Cleaned: the one
  // real practice question = 1 counted.
  assert.strictEqual(countGuideQuestions(cellDivisionRaw as never).total, 4);
  assert.strictEqual(countGuideQuestions(cleaned as never).total, 1);
  assert.strictEqual(missingQuestionCount(cleaned as never), 19);
});

// --- The floor holds for the bare-topic guide, in batches -------------
// Simulate what the batched top-up calls do server-side: ask for at
// most 6 fresh questions per call, place them, repeat until the
// floor is reached. Fresh questions are generated in a loop (never
// hand-written product content) so the test proves placement, not
// any particular question text.
function freshBatch(start: number, count: number) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const n = start + i;
    out.push({
      question: `Top-up practice question ${n} about the phases of mitosis`,
      options: [`Option A${n}`, `Option B${n}`, `Option C${n}`, `Option D${n}`],
      correctAnswer: `Option A${n}`,
      explanation: `Explanation ${n}: the phases of mitosis.`,
    });
  }
  return out;
}

check("batched top-up fills a scrubbed bare-topic guide to the 20-question floor", () => {
  let guide = sanitizeGuide(
    JSON.parse(JSON.stringify(cellDivisionRaw)) as never
  ) as unknown as Parameters<typeof appendTopUpQuestions>[0];
  let nextNum = 1;
  for (const batchSize of topUpBatchSizes(missingQuestionCount(guide))) {
    const placed = appendTopUpQuestions(
      guide,
      freshBatch(nextNum, batchSize),
      { includeQuiz: true }
    );
    assert.ok(
      placed.added > 0,
      `batch of ${batchSize} must place questions (placed ${placed.added})`
    );
    nextNum += batchSize;
    guide = placed.guide;
  }
  const total = countGuideQuestions(guide).total;
  assert.ok(total >= 20, `total ${total} meets the floor`);
  assert.strictEqual(questionFloorNote(guide), null);
  assert.strictEqual(countTautologicalItems(guide as never), 0);
});

// --- The grade route's schema -------------------------------------------
check("ShortAnswerGradeSchema parses the grade shape", () => {
  const parsed = ShortAnswerGradeSchema.parse({
    correct: true,
    reason: "The student states the same mass fact in different words.",
  });
  assert.equal(parsed.correct, true);
  assert.throws(() =>
    ShortAnswerGradeSchema.parse({ correct: "yes", reason: "x" })
  );
});

console.log(`\n${checks} checks passed.`);
