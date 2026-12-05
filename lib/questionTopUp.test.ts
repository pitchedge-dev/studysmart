/**
 * Regression tests for the Dec 5 live-verification fixes:
 *  - lib/questionTopUp.ts — the 20-question floor is ENFORCED by
 *    appending real questions (the live Photosynthesis guide shipped
 *    with 4 practice questions / max distinct 13 because the repair
 *    never ran on the Pollinations path and nothing ever appended).
 *  - lib/blitz.ts — resolveBlitzPlayMode, the decision the new
 *    Battle Arena "60-Second Blitz" setup option uses to jump a
 *    freshly generated game straight into the Blitz round.
 * Run: npx tsc lib/questionTopUp.test.ts --outDir /tmp/questionTopUp-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/questionTopUp-test/questionTopUp.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  MIN_GUIDE_QUESTIONS,
  countGuideQuestions,
  missingQuestionCount,
} from "./questionCount";
import {
  TOP_UP_CHECKPOINT_SIZE,
  appendTopUpQuestions,
  collectExistingQuestionTexts,
  filterTopUpQuestions,
  normalizeQuestionText,
  selectTopUpModels,
  topUpPrompt,
} from "./questionTopUp";
import { resolveBlitzPlayMode } from "./blitz";

// --- The live shape that failed ------------------------------------------
// The Dec 5 live test's Photosynthesis guide (High School, 1 hour):
// 2 modules x 2 concepts, 1 short-answer problem per concept, 1 quiz
// question, no curveballs; the final-review quiz (5) arrives later
// via /api/enrich, so the generate-time total is 5 — not 20.
const liveCompactGuide = {
  modules: [
    {
      moduleNumber: 1,
      title: "Photosynthesis basics",
      concepts: [
        { title: "Chlorophyll", formulaOrDefinition: "The pigment that captures light energy." },
        { title: "Light reactions", formulaOrDefinition: "Light energy splits water and makes ATP." },
      ],
      practice: [
        { conceptTitle: "Chlorophyll", problems: [{ question: "What pigment captures light in a leaf?", correctAnswer: "Chlorophyll", explanation: "Chlorophyll absorbs light energy." }] },
        { conceptTitle: "Light reactions", problems: [{ question: "What do the light reactions produce?", correctAnswer: "ATP", explanation: "Light energy makes ATP and NADPH." }] },
      ],
    },
    {
      moduleNumber: 2,
      title: "The Calvin cycle",
      concepts: [
        { title: "Carbon fixation", formulaOrDefinition: "CO2 is fixed into sugar." },
        { title: "Stomata", formulaOrDefinition: "Pores that let CO2 in." },
      ],
      practice: [
        { conceptTitle: "Carbon fixation", problems: [{ question: "What gas is fixed in the Calvin cycle?", correctAnswer: "CO2", explanation: "CO2 is fixed into sugar." }] },
        { conceptTitle: "Stomata", problems: [{ question: "What do stomata let into the leaf?", correctAnswer: "CO2", explanation: "Stomata are pores for gas exchange." }] },
      ],
    },
  ],
  quiz: [
    {
      question: "Where do the light reactions happen?",
      options: ["Thylakoid membrane", "Stroma", "Nucleus", "Mitochondrion"],
      correctAnswer: "Thylakoid membrane",
      explanation: "The thylakoids hold the light-reaction machinery.",
    },
  ],
  curveballQuestions: [],
};

assert.strictEqual(MIN_GUIDE_QUESTIONS, 20);
assert.deepStrictEqual(countGuideQuestions(liveCompactGuide), {
  practice: 4,
  moduleQuiz: 0,
  quiz: 1,
  finalReview: 0,
  curveball: 0,
  total: 5,
});
assert.strictEqual(missingQuestionCount(liveCompactGuide), 15);

// --- normalizeQuestionText / dedupe --------------------------------------
assert.strictEqual(
  normalizeQuestionText("  What IS chlorophyll? "),
  "what is chlorophyll"
);
assert.strictEqual(
  normalizeQuestionText("What is chlorophyll?"),
  normalizeQuestionText("WHAT  IS  chlorophyll!")
);
assert.strictEqual(collectExistingQuestionTexts(liveCompactGuide).size, 5);
assert.strictEqual(collectExistingQuestionTexts(null).size, 0);

// A batch containing a duplicate of an existing question, a broken
// MCQ (answer not among options), and a short-answer problem with no
// options is filtered down to the usable fresh MCQs only.
const mixedBatch = [
  { question: "What pigment captures light in a leaf?", options: ["Chlorophyll", "Carotene", "Xanthophyll", "Anthocyanin"], correctAnswer: "Chlorophyll", explanation: "Dup." },
  { question: "Which organelle runs photosynthesis?", options: ["Chloroplast", "Nucleus", "Ribosome", "Vacuole"], correctAnswer: "Chloroplast", explanation: "It holds the thylakoids." },
  { question: "Broken question", options: ["A", "B", "C", "D"], correctAnswer: "Not listed", explanation: "No match." },
  { question: "Short answer only", correctAnswer: "x", explanation: "No options." },
  { question: "Which organelle runs photosynthesis?", options: ["Chloroplast", "Nucleus", "Ribosome", "Vacuole"], correctAnswer: "Chloroplast", explanation: "Same question twice in one batch." },
];
assert.strictEqual(filterTopUpQuestions(liveCompactGuide, mixedBatch).length, 1);
assert.strictEqual(filterTopUpQuestions(liveCompactGuide, "not an array").length, 0);

// --- appendTopUpQuestions: the live shape reaches 20 ----------------------
function freshQuestions(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    question: `Fresh question ${i + 1} about photosynthesis?`,
    options: ["Alpha", "Beta", "Gamma", "Delta"],
    correctAnswer: "Alpha",
    explanation: `Explanation ${i + 1}.`,
  }));
}

const topped = appendTopUpQuestions(liveCompactGuide, freshQuestions(15), { includeQuiz: true });
assert.strictEqual(topped.added, 15);
assert.strictEqual(countGuideQuestions(topped.guide).total, 20);
// Quiz fills first (1 -> 6), then practice groups (4 -> 12),
// leaving 2 — fewer than the 5 a checkpoint needs — so they go
// to an extra practice group on the first concept.
assert.deepStrictEqual(topped.placed, { quiz: 5, practice: 8, checkpoint: 0, extraGroups: 2 });
// The last 2 went to an extra practice group on the first module.
assert.strictEqual(topped.guide.modules[0]!.practice.length, 3);
assert.strictEqual(topped.guide.modules[0]!.practice[2]!.conceptTitle, "Chlorophyll");
assert.strictEqual(topped.guide.quiz!.length, 6);
// The input guide is never mutated.
assert.strictEqual(countGuideQuestions(liveCompactGuide).total, 5);
assert.strictEqual(liveCompactGuide.quiz.length, 1);

// When the quiz is not requested (the response drops it), the
// questions go to practice + checkpoint instead — nothing vanishes.
const noQuiz = appendTopUpQuestions(liveCompactGuide, freshQuestions(15), { includeQuiz: false });
assert.strictEqual(noQuiz.placed.quiz, 0);
assert.strictEqual(noQuiz.added, 15);
assert.strictEqual(countGuideQuestions(noQuiz.guide).total, 20);
// The existing quiz is left untouched (the route drops it from the
// response when no quiz was requested) — nothing is added to it.
assert.strictEqual(noQuiz.guide.quiz!.length, 1);

// A checkpoint is added only when at least 5 questions are left
// unplaced — a 4-question remainder goes to extra groups, never a
// short checkpoint (the schema needs at least 5).
const checkpointGuide = appendTopUpQuestions(liveCompactGuide, freshQuestions(20), { includeQuiz: true });
assert.strictEqual(checkpointGuide.added, 20);
assert.strictEqual(countGuideQuestions(checkpointGuide.guide).total, 25);
const checkpoints = checkpointGuide.guide.modules
  .map((m) => (m as { quiz?: { questions?: unknown[] } }).quiz?.questions?.length ?? 0)
  .filter((n) => n > 0);
assert.deepStrictEqual(checkpoints, [TOP_UP_CHECKPOINT_SIZE]);

// --- topUpPrompt -----------------------------------------------------------
const prompt = topUpPrompt(
  { ...liveCompactGuide, guideTitle: "Photosynthesis Study Guide", summary: "How plants make food from light." },
  15
);
assert.ok(prompt.system.includes("exactly 15 NEW"));
assert.ok(prompt.system.includes("4 short options"));
assert.ok(prompt.user.includes("Chlorophyll"));
assert.ok(prompt.user.includes("What pigment captures light in a leaf?"));
assert.ok(!prompt.user.includes("invent") || prompt.user.includes("Never repeat"));

// --- selectTopUpModels -----------------------------------------------------
// Fake models carry only what the selector reads (modelLabel splits
// on "/"; isPollinationsModel checks the provider key). They are
// cast, not constructed — the selector is pure label logic.
const fake = (label: string) => ({ provider: label.split("/")[0], modelId: label }) as never;
const gemini = fake("google/gemini-3.8-flash");
const pollinations = fake("pollinations/openai");
const cohere = fake("cohere/command-a-03-2025");
const sarvam = fake("sarvam/sarvam-105b");
assert.deepStrictEqual(
  selectTopUpModels([gemini, pollinations, cohere, sarvam], pollinations),
  [gemini, sarvam]
);
assert.deepStrictEqual(
  selectTopUpModels([gemini, pollinations, sarvam], gemini),
  [gemini, sarvam]
);
assert.deepStrictEqual(selectTopUpModels([pollinations, cohere], pollinations), []);
assert.deepStrictEqual(selectTopUpModels([gemini, sarvam], null), [gemini, sarvam]);

// --- resolveBlitzPlayMode --------------------------------------------------
assert.strictEqual(resolveBlitzPlayMode(true, 10), "blitz");
assert.strictEqual(resolveBlitzPlayMode(false, 10), "trivia");
assert.strictEqual(resolveBlitzPlayMode(true, 0), "flashcards");
assert.strictEqual(resolveBlitzPlayMode(false, 0), "flashcards");

console.log("questionTopUp.test.ts: all assertions passed");
