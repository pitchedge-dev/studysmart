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
  questionFloorNote,
} from "./questionCount";
import {
  TOP_UP_BATCH_SIZE,
  TOP_UP_CHECKPOINT_SIZE,
  appendTopUpQuestions,
  collectExistingQuestionTexts,
  filterTopUpQuestions,
  isTautologicalGlossaryEntry,
  isTautologicalQuestion,
  normalizeQuestionText,
  questionAsksForTopicItself,
  rotateTopUpCandidates,
  selectTopUpModels,
  topUpBatchSizes,
  topUpPrompt,
  topicFromGuideTitle,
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
assert.strictEqual(filterTopUpQuestions(liveCompactGuide, mixedBatch).length, 3); // legacy MC + broken-option + short-answer all convert to open-ended; dupes dropped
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
// REGRESSION (Dec 5 live bug): the checkpoint must land on
// `mod.checkpoint` — the field GuideView renders — NOT on
// `mod.quiz`, a field no view reads. The f0cd857 top-up wrote it
// to `quiz`, so its checkpoint questions counted in the header
// but never showed in the guide.
const checkpoints = checkpointGuide.guide.modules
  .map((m) => (m as { checkpoint?: { questions?: unknown[] } }).checkpoint?.questions?.length ?? 0)
  .filter((n) => n > 0);
assert.deepStrictEqual(checkpoints, [TOP_UP_CHECKPOINT_SIZE]);
assert.strictEqual(
  (checkpointGuide.guide.modules[0] as { quiz?: unknown }).quiz,
  undefined
);
// The placed checkpoint questions are counted by the same counter
// the header and the note both use.
assert.strictEqual(
  countGuideQuestions(checkpointGuide.guide).moduleQuiz,
  TOP_UP_CHECKPOINT_SIZE
);

// --- Dec 5 live re-test shape: header 13, note said 7 --------------------
// The fresh Photosynthesis guide that failed live (Dec 5 08:29 EST):
// Practice Quiz 1, Targeted practice 4, checkpoint 6 (3 per module),
// Curveball 2 — 13 questions in the guide — but the guide itself
// said "This guide has 7 questions". The 7 came from the
// server-attached note, computed BEFORE the enrichment pass and
// from a counter that never counted `mod.checkpoint` (6 questions
// invisible to it). The header (13) and the note (7) disagreed
// because they were computed at different times by different
// counters. After the fix, every count shown comes from
// countGuideQuestions on the guide on screen, so they agree.
function checkpointQs(n: number, start: number) {
  return Array.from({ length: n }, (_, i) => ({
    question: `Checkpoint question ${start + i} about photosynthesis?`,
    options: ["Alpha", "Beta", "Gamma", "Delta"],
    correctAnswer: "Alpha",
    explanation: `Checkpoint explanation ${start + i}.`,
  }));
}
const liveRetestGuide = {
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
      // The module checkpoint — the field the old counter missed.
      checkpoint: { questions: checkpointQs(3, 1) },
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
      checkpoint: { questions: checkpointQs(3, 4) },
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
  curveballQuestions: [
    { question: "A plant is kept in green light only. Why does it grow poorly?", correctAnswer: "Chlorophyll absorbs green light poorly.", explanation: "Green light is mostly reflected." },
    { question: "A farmer adds extra CO2 to a greenhouse. What happens to the Calvin cycle rate?", correctAnswer: "It increases, up to a limit.", explanation: "More CO2 speeds carbon fixation." },
  ],
};
assert.deepStrictEqual(countGuideQuestions(liveRetestGuide), {
  practice: 4,
  moduleQuiz: 6,
  quiz: 1,
  finalReview: 0,
  curveball: 2,
  total: 13,
});
// The note now says 13 — the same number the header shows — never 7.
assert.strictEqual(
  questionFloorNote(liveRetestGuide),
  `This guide has 13 questions — below the 20-question floor for a complete study guide. Use "Generate more practice" on any concept to add questions.`
);
// The pre-test (3 questions sampled from the guide itself) is NOT
// a separate bucket — it adds no distinct questions.
assert.strictEqual(missingQuestionCount(liveRetestGuide), 7);
// After the enrichment pass lands the final review (5), the same
// live counter says 18 — the note follows the guide, it is not
// frozen at generate time.
const enrichedRetest = {
  ...liveRetestGuide,
  finalReview: {
    questions: Array.from({ length: 5 }, (_, i) => ({
      question: `Final review question ${i + 1}?`,
      options: ["Alpha", "Beta", "Gamma", "Delta"],
      correctAnswer: "Alpha",
      explanation: `Final review explanation ${i + 1}.`,
    })),
  },
};
assert.strictEqual(countGuideQuestions(enrichedRetest).total, 18);
assert.ok(questionFloorNote(enrichedRetest)!.includes("18 questions"));
// Topping the enriched guide up by the missing 2 reaches the
// floor, and the note disappears — the floor holds.
const retestTopped = appendTopUpQuestions(enrichedRetest, freshQuestions(2), { includeQuiz: true });
assert.strictEqual(countGuideQuestions(retestTopped.guide).total, 20);
assert.strictEqual(questionFloorNote(retestTopped.guide), null);

// --- topUpPrompt -----------------------------------------------------------
const prompt = topUpPrompt(
  { ...liveCompactGuide, guideTitle: "Photosynthesis Study Guide", summary: "How plants make food from light." },
  15
);
assert.ok(prompt.system.includes("exactly 15 NEW"));
assert.ok(prompt.system.includes("NO options"));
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
// Dec 20 round 2: Pollinations/Cohere are last resort, not
// excluded — production showed the ~3 eligible candidates flaking
// together, cooling in the breaker, and the next call 502ing
// instantly with Pollinations untried.
assert.deepStrictEqual(
  selectTopUpModels([gemini, pollinations, cohere, sarvam], pollinations),
  [gemini, sarvam, pollinations, cohere]
);
assert.deepStrictEqual(
  selectTopUpModels([gemini, pollinations, sarvam], gemini),
  [gemini, sarvam, pollinations]
);
assert.deepStrictEqual(selectTopUpModels([pollinations, cohere], pollinations), [
  pollinations,
  cohere,
]);
assert.deepStrictEqual(selectTopUpModels([gemini, sarvam], null), [gemini, sarvam]);
assert.deepStrictEqual(selectTopUpModels([], null), []);
// Rotation moves the eligible head, never the last-resort tail.
assert.deepStrictEqual(
  rotateTopUpCandidates([gemini, sarvam, pollinations, cohere], 1),
  [sarvam, gemini, pollinations, cohere]
);
assert.deepStrictEqual(
  rotateTopUpCandidates([gemini, sarvam, pollinations], 2),
  [gemini, sarvam, pollinations]
);
assert.deepStrictEqual(rotateTopUpCandidates([pollinations], 3), [pollinations]);

// --- resolveBlitzPlayMode --------------------------------------------------
assert.strictEqual(resolveBlitzPlayMode(true, 10), "blitz");
assert.strictEqual(resolveBlitzPlayMode(false, 10), "trivia");
assert.strictEqual(resolveBlitzPlayMode(true, 0), "flashcards");
assert.strictEqual(resolveBlitzPlayMode(false, 0), "flashcards");

// --- Wave 13 Fix 5: a file-upload guide must reach the floor --------
// The Dec 7 live re-test shape: a Water Cycle guide generated from
// an uploaded .txt file stopped at 17 questions — quiz full (6),
// practice groups full (3 each), final review 5 from /api/enrich,
// no checkpoint, and modules carrying no `concepts` array. The
// top-up asked for the missing 3, the model answered, and
// appendTopUpQuestions dropped all three: the quiz was full, the
// groups were full, 3 is fewer than the 5 a checkpoint needs, and
// extra groups needed concept titles that were not there. The
// in-route loop and the client loop both retried the identical call
// and hit the same wall, so the guide stalled at 17 with the floor
// note standing. After the fix the extra groups take their labels
// from the titles the guide already carries, so fresh questions
// always land somewhere countable.
function waterCycleFileGuide() {
  const practiceQs = (n: number, start: number) =>
    Array.from({ length: n }, (_, i) => ({
      question: `Water cycle practice question ${start + i}?`,
      options: ["Alpha", "Beta", "Gamma", "Delta"],
      correctAnswer: "Alpha",
      explanation: `Water cycle explanation ${start + i}.`,
    }));
  const quizQs = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      question: `Water cycle quiz question ${i + 1}?`,
      options: ["Alpha", "Beta", "Gamma", "Delta"],
      correctAnswer: "Alpha",
      explanation: `Water cycle quiz explanation ${i + 1}.`,
    }));
  const finalReviewQs = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      question: `Water cycle final review question ${i + 1}?`,
      options: ["Alpha", "Beta", "Gamma", "Delta"],
      correctAnswer: "Alpha",
      explanation: `Water cycle final review explanation ${i + 1}.`,
    }));
  return {
    guideTitle: "Water Cycle Study Guide",
    summary:
      "How water moves through evaporation, condensation and precipitation.",
    modules: [
      {
        moduleNumber: 1,
        title: "Evaporation and condensation",
        concepts: [],
        practice: [{ conceptTitle: "Evaporation", problems: practiceQs(3, 1) }],
      },
      {
        moduleNumber: 2,
        title: "Precipitation and collection",
        concepts: [],
        practice: [{ conceptTitle: "Precipitation", problems: practiceQs(3, 4) }],
      },
    ],
    quiz: quizQs(6),
    finalReview: { questions: finalReviewQs(5) },
    curveballQuestions: [],
  };
}

const fileGuide = waterCycleFileGuide();
assert.deepStrictEqual(countGuideQuestions(fileGuide), {
  practice: 6,
  moduleQuiz: 0,
  quiz: 6,
  finalReview: 5,
  curveball: 0,
  total: 17,
});
assert.strictEqual(missingQuestionCount(fileGuide), 3);
assert.ok(questionFloorNote(fileGuide)!.includes("17 questions"));
const fileTopped = appendTopUpQuestions(fileGuide, freshQuestions(3), {
  includeQuiz: true,
});
assert.strictEqual(fileTopped.added, 3);
assert.strictEqual(countGuideQuestions(fileTopped.guide).total, 20);
assert.strictEqual(questionFloorNote(fileTopped.guide), null);
// The 3 fresh questions landed in an extra practice group labelled
// from the guide's own practice-group concept titles — not dropped.
assert.strictEqual(fileTopped.placed.extraGroups, 3);
assert.strictEqual(fileTopped.guide.modules[0]!.practice.length, 2);
assert.strictEqual(
  fileTopped.guide.modules[0]!.practice[1]!.conceptTitle,
  "Evaporation"
);
// The input guide is never mutated.
assert.strictEqual(countGuideQuestions(fileGuide).total, 17);

// Modules with titles but no practice groups and no concepts at
// all: the 5-question checkpoint still lands, and the remainder
// lands in extra groups labelled from the module title.
const noPracticeFileGuide = {
  guideTitle: "Water Cycle Study Guide",
  summary: "How water moves through evaporation, condensation and precipitation.",
  modules: [
    { moduleNumber: 1, title: "Evaporation", concepts: [], practice: [] },
  ],
  quiz: Array.from({ length: 6 }, (_, i) => ({
    question: `Water cycle quiz question ${i + 1}?`,
    options: ["Alpha", "Beta", "Gamma", "Delta"],
    correctAnswer: "Alpha",
    explanation: `Water cycle quiz explanation ${i + 1}.`,
  })),
  finalReview: {
    questions: Array.from({ length: 5 }, (_, i) => ({
      question: `Water cycle final review question ${i + 1}?`,
      options: ["Alpha", "Beta", "Gamma", "Delta"],
      correctAnswer: "Alpha",
      explanation: `Water cycle final review explanation ${i + 1}.`,
    })),
  },
  curveballQuestions: [],
};
assert.strictEqual(countGuideQuestions(noPracticeFileGuide).total, 11);
const noPracticeTopped = appendTopUpQuestions(noPracticeFileGuide, freshQuestions(9), {
  includeQuiz: true,
});
assert.strictEqual(noPracticeTopped.added, 9);
assert.strictEqual(countGuideQuestions(noPracticeTopped.guide).total, 20);
assert.deepStrictEqual(noPracticeTopped.placed, {
  quiz: 0,
  practice: 0,
  checkpoint: 5,
  extraGroups: 4,
});
assert.strictEqual(
  (
    noPracticeTopped.guide.modules[0]!.practice[0] as {
      conceptTitle?: string;
    }
  ).conceptTitle,
  "Evaporation"
);

// No modules at all (a truncated core pass): the remainder lands in
// the standalone quiz — the only countable list left — even past its
// 6 cap, so the floor still holds.
const noModulesGuide = {
  guideTitle: "Water Cycle Study Guide",
  summary: "How water moves through evaporation, condensation and precipitation.",
  modules: [],
  quiz: Array.from({ length: 6 }, (_, i) => ({
    question: `Water cycle quiz question ${i + 1}?`,
    options: ["Alpha", "Beta", "Gamma", "Delta"],
    correctAnswer: "Alpha",
    explanation: `Water cycle quiz explanation ${i + 1}.`,
  })),
  finalReview: {
    questions: Array.from({ length: 5 }, (_, i) => ({
      question: `Water cycle final review question ${i + 1}?`,
      options: ["Alpha", "Beta", "Gamma", "Delta"],
      correctAnswer: "Alpha",
      explanation: `Water cycle final review explanation ${i + 1}.`,
    })),
  },
  curveballQuestions: [],
};
assert.strictEqual(countGuideQuestions(noModulesGuide).total, 11);
const noModulesTopped = appendTopUpQuestions(noModulesGuide, freshQuestions(9), {
  includeQuiz: true,
});
assert.strictEqual(noModulesTopped.added, 9);
assert.strictEqual(countGuideQuestions(noModulesTopped.guide).total, 20);
assert.strictEqual(noModulesTopped.guide.quiz!.length, 15);
assert.strictEqual(questionFloorNote(noModulesTopped.guide), null);

// --- Wave 22 Job C: tautological questions ---------------------------
// The Dec 9 re-test caught bare-topic guides padding with questions
// whose answer is just the topic name — "What topic does the
// supplied material name?" answered "Cell Division". That tests
// nothing: reading the guide's title is enough. The top-up filter
// drops them, so the next top-up round refills the slot with a
// real question instead.
assert.equal(
  topicFromGuideTitle("Cell Division Study Guide"),
  "Cell Division",
  "the guide title's 'Study Guide' suffix is stripped to get the topic"
);
assert.equal(
  topicFromGuideTitle("Cell Division"),
  "Cell Division",
  "a title with no suffix is used as-is"
);
assert.equal(topicFromGuideTitle(undefined), "", "no title means no topic");
assert.equal(
  questionAsksForTopicItself("What topic does the supplied material name?"),
  true,
  "the Dec 9 Cell Division question asks for the topic itself"
);
assert.equal(
  questionAsksForTopicItself("What is the topic of this guide?"),
  true,
  "'what is the topic of this guide?' asks for the topic itself"
);
assert.equal(
  questionAsksForTopicItself("What is the name of the process that splits a cell?"),
  false,
  "'what is the name of the process…' is a real question, not a topic ask"
);
assert.equal(
  isTautologicalQuestion(
    "What topic does the supplied material name?",
    "Cell Division",
    "Cell Division"
  ),
  true,
  "the Dec 9 tautology is dropped"
);
assert.equal(
  isTautologicalQuestion("What is cell division?", "Cell Division", "Cell Division"),
  true,
  "a question and answer that are both just the topic are dropped"
);
assert.equal(
  isTautologicalQuestion("What is mitosis?", "Cell division", "Cell Division"),
  true,
  // Wave 26 Job A — the old carve-out is GONE on purpose: the Dec
  // 9 re-test proved the question side cannot tell "What is
  // mitosis?" (real) from a scenario question whose answer is
  // just the topic (padding), so ANY question whose answer equals
  // the topic is tautological now, regardless of phrasing. The
  // top-up refills the slot with a question whose answer is a
  // real sub-concept.
  "'what is mitosis?' answered 'cell division' is tautological now — its answer is just the topic"
);
assert.equal(
  isTautologicalQuestion(
    "Which process produces two identical daughter cells?",
    "Mitosis",
    "Cell Division"
  ),
  false,
  "a real concept question survives even on a bare-topic guide"
);
assert.equal(
  isTautologicalQuestion(
    "What topic does the supplied material name?",
    "Cell Division",
    ""
  ),
  true,
  "the topic-ask pattern drops even with no topic to compare against"
);

// The filter drops tautologies from a top-up batch and keeps the
// real questions; appendTopUpQuestions places only the survivors.
const cellDivisionGuide = {
  guideTitle: "Cell Division Study Guide",
  summary: "How cells divide by mitosis.",
  modules: [],
  quiz: [],
  curveballQuestions: [],
};
const mixedTopUp = filterTopUpQuestions(cellDivisionGuide, [
  {
    question: "What topic does the supplied material name?",
    options: ["Cell Division", "Photosynthesis", "Mitosis", "Respiration"],
    correctAnswer: "Cell Division",
    explanation: "The material is about cell division.",
  },
  {
    question: "What is cell division?",
    options: ["Cell Division", "Photosynthesis", "Mitosis", "Respiration"],
    correctAnswer: "Cell Division",
    explanation: "Cell division is the topic.",
  },
  {
    question: "What is mitosis?",
    options: ["Cell division", "Photosynthesis", "Respiration", "Fermentation"],
    correctAnswer: "Cell division",
    explanation: "Mitosis is the division of a cell's nucleus.",
  },
  {
    question: "Which phase of mitosis separates sister chromatids?",
    options: ["Anaphase", "Prophase", "Metaphase", "Telophase"],
    correctAnswer: "Anaphase",
    explanation: "Sister chromatids separate during anaphase.",
  },
]);
assert.deepEqual(
  mixedTopUp.map((q) => q.question),
  [
    // Wave 26 Job A — "What is mitosis?" is dropped too now: its
    // answer is just the topic (see above). Only the real
    // sub-concept question survives.
    "Which phase of mitosis separates sister chromatids?",
  ],
  "the filter drops all three tautologies and keeps the real question"
);
const cellTopped = appendTopUpQuestions(cellDivisionGuide, [
  {
    question: "What topic does the supplied material name?",
    options: ["Cell Division", "Photosynthesis", "Mitosis", "Respiration"],
    correctAnswer: "Cell Division",
    explanation: "The material is about cell division.",
  },
  {
    question: "Which phase of mitosis separates sister chromatids?",
    options: ["Anaphase", "Prophase", "Metaphase", "Telophase"],
    correctAnswer: "Anaphase",
    explanation: "Sister chromatids separate during anaphase.",
  },
]);
assert.equal(cellTopped.added, 1, "only the real question is placed");
assert.equal(
  countGuideQuestions(cellTopped.guide).total,
  1,
  "the tautology never counts toward the floor"
);
// The top-up prompt tells the model the same rule, so the padding
// is prevented at the source as well as filtered.
assert.ok(
  topUpPrompt(cellDivisionGuide, 2).system.includes("naming the topic"),
  "the top-up prompt forbids topic-naming questions"
);

// --- Wave 23 Job B — top-up batching ------------------------------------
// The Dec 9 re-test's "Generate more questions" stalled at 3/20 for
// ~60s: one call asked for all 17 missing questions with maxTokens
// 3072, which truncates (~180-250 tokens per MCQ). Batches of at
// most 6 fit; a batch that places nothing stops the loop instead of
// retrying the identical call.
assert.deepEqual(
  topUpBatchSizes(17),
  [6, 6, 5],
  "17 missing splits into 6 + 6 + 5"
);
assert.deepEqual(topUpBatchSizes(3), [3], "3 missing is one batch");
assert.deepEqual(topUpBatchSizes(6), [6], "exactly one full batch");
assert.deepEqual(topUpBatchSizes(0), [], "nothing missing is no batches");
assert.deepEqual(topUpBatchSizes(-4), [], "negative missing is no batches");
assert.deepEqual(topUpBatchSizes(12), [6, 6], "12 missing splits evenly");
assert.equal(TOP_UP_BATCH_SIZE, 6, "batch size is 6");

// --- Wave 23 Job B — tautological glossary entries ----------------------
// The Dec 9 re-test's "Cell Division" guide carried this exact
// glossary entry: a term defined by saying it is the topic.
assert.equal(
  isTautologicalGlossaryEntry(
    "Cell division",
    "The topic supplied for this guide; no further definition was included.",
    "Cell Division"
  ),
  true,
  "the Dec 9 glossary entry is dropped"
);
assert.equal(
  isTautologicalGlossaryEntry(
    "Cell division",
    "Cell division.",
    "Cell Division"
  ),
  true,
  "a definition that only restates the topic is dropped"
);
assert.equal(
  isTautologicalGlossaryEntry(
    "Mitosis",
    "The topic supplied for this guide.",
    "Cell Division"
  ),
  true,
  "a meta definition drops even when the term is not the topic"
);
assert.equal(
  isTautologicalGlossaryEntry(
    "Cell division",
    "The process by which one cell splits into two identical daughter cells.",
    "Cell Division"
  ),
  false,
  "a real definition of the topic survives — it adds words outside the topic"
);
assert.equal(
  isTautologicalGlossaryEntry(
    "Mitosis",
    "Cell division",
    "Cell Division"
  ),
  false,
  "'Mitosis: Cell division' defines mitosis by the topic — a real definition"
);
assert.equal(
  isTautologicalGlossaryEntry(
    "Daughter cells",
    "The two identical cells produced when one cell divides.",
    "Cell Division"
  ),
  false,
  "a definition of a sub-topic survives"
);

console.log("questionTopUp.test.ts: all assertions passed");
