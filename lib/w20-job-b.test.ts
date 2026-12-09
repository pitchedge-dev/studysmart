/**
 * Tests for Wave 20 Job B (Dec 8 2026) — the count audit.
 *
 * The Dec 8 re-test showed five numbers on one fresh Solar System
 * guide that looked like they should agree and did not:
 *
 *   "Topics to master" 9 · header "3 modules · 25 practice
 *   questions" · "Your progress 0/18" · readiness "Practice
 *   questions 0/35, Study modules 0/35, Brain Dump 0/15, Section
 *   checkpoints 0/15" · worksheet 20 questions.
 *
 * The fixture below reproduces that guide's shape (12 practice +
 * 6 checkpoint + 5 final-review + 2 curveball = 25 questions,
 * 9 concepts), and pins the audit's rules:
 *
 *  (1) Every question-count display reads the one canonical
 *      guideQuestionTotal() — 25 here — and the "correct"
 *      denominator reads the scored total (25 minus the 2
 *      unscored curveballs = 23), never a local formula.
 *  (2) Displays that count something else carry their unit:
 *      readiness parts are points ("pts"), never bare numbers.
 *  (3) The worksheet pool includes module checkpoint questions
 *      (the old collector only read the legacy `quiz` field, so
 *      checkpoints never reached the worksheet).
 *  (4) Post-first-render growth is named: a top-up that adds
 *      practice questions after the guide opened produces a
 *      "+N practice questions" growth description.
 *
 * Run: npx tsx lib/w20-job-b.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import {
  countGuideQuestions,
  curveballQuestionTotal,
  describeQuestionGrowth,
  guideQuestionTotal,
  scoredQuestionTotal,
} from "./questionCount";
import { computeReadiness } from "./readiness";
import { buildWorksheet, collectWorksheetQuestions } from "./worksheet";

// ---------------------------------------------------------------------------
// The Dec 8 Solar System guide, reproduced at data level
// ---------------------------------------------------------------------------

/** 3 modules, 9 concepts, 12 practice + 6 checkpoint + 5 final-review + 2 curveball. */
const solarSystem = {
  modules: [
    {
      title: "The Sun",
      concepts: [{ title: "Sun" }, { title: "Solar wind" }, { title: "Fusion" }],
      practice: [
        { problems: [{ question: "What powers the Sun?" }, { question: "How hot is the Sun's core?" }] },
        { problems: [{ question: "What is a solar flare?" }, { question: "How long does sunlight take to reach Earth?" }] },
      ],
      checkpoint: {
        questions: [{ question: "The Sun is a…?" }, { question: "Fusion combines…?" }],
      },
    },
    {
      title: "The Planets",
      concepts: [{ title: "Mercury" }, { title: "Venus" }, { title: "Earth" }],
      practice: [
        { problems: [{ question: "Which planet is closest to the Sun?" }, { question: "Which planet has the most moons?" }] },
        { problems: [{ question: "Why is Mars red?" }, { question: "Which planet is the largest?" }] },
      ],
      checkpoint: {
        questions: [{ question: "Order the inner planets." }, { question: "Which planet spins backwards?" }],
      },
    },
    {
      title: "Moons and Orbits",
      concepts: [{ title: "The Moon" }, { title: "Orbits" }, { title: "Eclipses" }],
      practice: [
        { problems: [{ question: "What causes the Moon's phases?" }, { question: "What is an eclipse?" }] },
        { problems: [{ question: "Why does the Moon stay in orbit?" }, { question: "How long is a lunar month?" }] },
      ],
      checkpoint: {
        questions: [{ question: "What causes a solar eclipse?" }, { question: "What is a lunar month?" }],
      },
    },
  ],
  quiz: [],
  finalReview: {
    questions: [
      { question: "Name the eight planets in order." },
      { question: "What powers the Sun?" },
      { question: "What causes day and night?" },
      { question: "Why do we see Moon phases?" },
      { question: "What is an orbit?" },
    ],
  },
  curveballQuestions: [
    { question: "A planet is found with no Sun — how could it stay warm?", answer: "Internal heat." },
    { question: "Design a sundial for the Moon.", answer: "It would tick very slowly." },
  ],
};

// ---------------------------------------------------------------------------
// (1) One canonical total; "correct" reads the scored total
// ---------------------------------------------------------------------------

assert.equal(guideQuestionTotal(solarSystem), 25, "header total is 25");
assert.deepEqual(countGuideQuestions(solarSystem), {
  practice: 12,
  moduleQuiz: 6,
  quiz: 0,
  finalReview: 5,
  curveball: 2,
  total: 25,
});
assert.equal(
  curveballQuestionTotal(solarSystem),
  2,
  "the 2 curveballs are counted in the total, and named separately"
);
assert.equal(
  scoredQuestionTotal(solarSystem),
  23,
  "the 'correct' denominator is the total minus the unscored curveballs — " +
    "a student who answers every scored question right sees 23/23, never a permanent 23/25"
);
assert.equal(
  guideQuestionTotal(solarSystem) - scoredQuestionTotal(solarSystem),
  curveballQuestionTotal(solarSystem),
  "canonical total and scored total differ by exactly the curveballs"
);

// The old inline "Your progress" denominator — practice + checkpoints
// only — was 18 on this guide. No display may use it any more: the
// scored total (23) and the canonical total (25) are the only two
// question denominators, and both are labelled where they render.
assert.notEqual(
  scoredQuestionTotal(solarSystem),
  18,
  "the scored total is not the old 18"
);
assert.notEqual(
  guideQuestionTotal(solarSystem),
  18,
  "the canonical total is not the old 18"
);

// A guide with no curveballs: scored and canonical totals agree.
const noCurveballs = { ...solarSystem, curveballQuestions: [] };
assert.equal(
  scoredQuestionTotal(noCurveballs),
  guideQuestionTotal(noCurveballs),
  "with no curveballs the scored total equals the canonical total"
);
assert.equal(guideQuestionTotal(noCurveballs), 23);
assert.equal(guideQuestionTotal(null), 0, "null guide totals 0");
assert.equal(scoredQuestionTotal(null), 0, "null guide scores 0");

// ---------------------------------------------------------------------------
// (2) Readiness parts are points, not counts
// ---------------------------------------------------------------------------

const fresh = computeReadiness({
  totalModules: 3,
  modulesDone: 0,
  questionsAnswered: 0,
  questionsCorrect: 0,
  questionsTotal: 25,
  brainDumps: 0,
  checkpointsPassed: 0,
  checkpointsTotal: 6,
});
assert.equal(fresh.score, 0);
assert.deepEqual(
  fresh.parts.map((p) => ({ label: p.label, max: p.max, unit: p.unit })),
  [
    { label: "Study modules", max: 35, unit: "pts" },
    { label: "Practice questions", max: 35, unit: "pts" },
    { label: "Brain Dump recall", max: 15, unit: "pts" },
    { label: "Section checkpoints", max: 15, unit: "pts" },
  ],
  "every readiness part carries its 'pts' unit, so 'Practice questions 0/35' can never render bare again"
);
assert.equal(
  fresh.parts.reduce((s, p) => s + p.max, 0),
  100,
  "the parts are points out of 100"
);
assert.ok(
  fresh.parts.every((p) => p.unit === "pts"),
  "no part is unit-less"
);

// ---------------------------------------------------------------------------
// (3) The worksheet pool includes checkpoint questions
// ---------------------------------------------------------------------------

const pool = collectWorksheetQuestions(solarSystem);
assert.equal(
  pool.length,
  24,
  "the worksheet pool holds every question in the guide — including the 6 checkpoint questions the old collector missed " +
    "(25 questions, but 'What powers the Sun?' is both a practice problem and a final-review question, so the dedupe keeps 24)"
);
assert.ok(
  pool.some((q) => q.prompt === "The Sun is a…?"),
  "a checkpoint question reaches the worksheet"
);
assert.ok(
  pool.some((q) => q.prompt === "A planet is found with no Sun — how could it stay warm?"),
  "a curveball question reaches the worksheet"
);
const sheet = buildWorksheet("Solar System", solarSystem, "medium");
assert.equal(sheet.questions.length, 20, "Medium caps the worksheet at 20");
assert.equal(sheet.available, 24, "…while reporting all 24 available in the guide");
assert.equal(sheet.truncated, false, "24 available is not a truncation");

// A guide with checkpoint questions only in the legacy `quiz` field
// still works (older saved guides).
const legacy = {
  modules: [
    {
      title: "Old",
      practice: [{ problems: [{ question: "Old practice?" }] }],
      quiz: { questions: [{ question: "Old quiz?" }] },
    },
  ],
  quiz: [],
};
assert.equal(collectWorksheetQuestions(legacy).length, 2, "legacy mod.quiz still counts");

// ---------------------------------------------------------------------------
// (4) Post-first-render growth is named
// ---------------------------------------------------------------------------

const before = countGuideQuestions(solarSystem);
const afterTopUp = {
  ...solarSystem,
  modules: solarSystem.modules.map((m, i) =>
    i === 0
      ? {
          ...m,
          practice: [
            ...m.practice,
            { problems: [{ question: "What is a sunspot?" }, { question: "What is the solar cycle?" }, { question: "What is a coronal mass ejection?" }] },
          ],
        }
      : m
  ),
};
const after = countGuideQuestions(afterTopUp);
assert.equal(guideQuestionTotal(afterTopUp), 28);
assert.equal(
  describeQuestionGrowth(before, after),
  "+3 practice questions",
  "a top-up landing after first render is named exactly, for the emerald growth note"
);
assert.equal(
  describeQuestionGrowth(before, before),
  null,
  "no growth, no note — a guide that did not grow says nothing"
);

console.log("w20-job-b: all assertions passed");
