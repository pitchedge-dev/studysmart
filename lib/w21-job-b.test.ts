/**
 * Tests for Wave 21 Job B (Dec 8 2026) — count consistency + compact-guide depth.
 *
 * The Wave 20 re-test's Solar System guide built 30 questions / 28
 * scored, not Wave 20's fixture of 25/23 — the count VARIES BY
 * TOPIC because the content is AI-generated, and the structure was
 * CORRECT (header, worksheet, "Your progress" and readiness all
 * agreed on the same total). So this file pins INTERNAL consistency
 * on an ARBITRARY 30-question fixture, never a literal count:
 *
 *  (1) Every display that counts questions reads the one canonical
 *      guideQuestionTotal() (30 here) and the "correct" denominator
 *      reads the scored total (28) — header, "Topics to master",
 *      "Your progress", worksheet header, and the readiness
 *      meter's question total are all the same number.
 *  (2) The readiness meter's accuracy divides by the SCORED
 *      questions answered, not by answered-including-curveballs:
 *      a perfect student (every scored question right, both
 *      curveballs tried) earns the full 35/35 practice points.
 *      The old denominator capped them at 33.83/35 forever.
 *  (3) A compact guide (1 module / 2 concepts, the
 *      Pollinations-served shape from the Dec 8 re-test's
 *      Earthquakes / Glaciers guides) reaches the 20-question
 *      floor through the top-up path — placement works on a
 *      1-module guide exactly as on a full one.
 *  (4) The "Compact guide" note is honest about what it means:
 *      with the question floor met it says fewer sections but a
 *      complete question set — never "below the depth". Below the
 *      floor it keeps the "below the depth" wording.
 *
 * Run: npx tsx lib/w21-job-b.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import {
  countGuideQuestions,
  curveballQuestionTotal,
  guideQuestionTotal,
  meetsQuestionFloor,
  questionFloorNote,
  scoredQuestionTotal,
} from "./questionCount";
import { appendTopUpQuestions } from "./questionTopUp";
import { computeReadiness } from "./readiness";
import { thinGuideNote } from "./studyTime";
import { buildWorksheet, collectWorksheetQuestions } from "./worksheet";

// ---------------------------------------------------------------------------
// A 30-question Solar System guide — a DIFFERENT shape from Wave 20's
// 25-question fixture, on purpose: the count varies by topic, so the
// tests must hold for an arbitrary total, never a pinned 25/23.
// 14 practice + 6 checkpoint + 3 quiz + 5 final-review + 2 curveball.
// ---------------------------------------------------------------------------

const q = (text: string) => ({ question: text });

const solarSystem30 = {
  modules: [
    {
      title: "The Sun",
      concepts: [{ title: "Sun" }, { title: "Solar wind" }, { title: "Fusion" }],
      practice: [
        { problems: [q("What powers the Sun?"), q("How hot is the Sun's core?"), q("What is a sunspot?")] },
        { problems: [q("What is a solar flare?"), q("How long does sunlight take to reach Earth?")] },
      ],
      checkpoint: {
        questions: [q("The Sun is a…?"), q("Fusion combines…?")],
      },
    },
    {
      title: "The Planets",
      concepts: [{ title: "Mercury" }, { title: "Venus" }, { title: "Earth" }],
      practice: [
        { problems: [q("Which planet is closest to the Sun?"), q("Which planet has the most moons?"), q("Why is Mars red?")] },
        { problems: [q("Which planet is the largest?"), q("Which planet spins backwards?")] },
      ],
      checkpoint: {
        questions: [q("Order the inner planets."), q("Which planet has the shortest year?")],
      },
    },
    {
      title: "Moons and Orbits",
      concepts: [{ title: "The Moon" }, { title: "Orbits" }, { title: "Eclipses" }],
      practice: [
        { problems: [q("What causes the Moon's phases?"), q("What is an eclipse?"), q("Why does the Moon stay in orbit?")] },
        { problems: [q("How long is a lunar month?")] },
      ],
      checkpoint: {
        questions: [q("What causes a solar eclipse?"), q("What is a lunar month?")],
      },
    },
  ],
  quiz: [
    { question: "Quiz: which planet is known as the Red Planet?", correctAnswer: "Mars", options: ["Mars", "Venus", "Jupiter", "Saturn"] },
    { question: "Quiz: what force keeps planets in orbit?", correctAnswer: "Gravity", options: ["Gravity", "Magnetism", "Friction", "Inertia"] },
    { question: "Quiz: how many planets orbit the Sun?", correctAnswer: "Eight", options: ["Seven", "Eight", "Nine", "Ten"] },
  ],
  finalReview: {
    questions: [
      q("Name the eight planets in order."),
      q("What powers the Sun, in one sentence?"),
      q("What causes day and night?"),
      q("Why do we see Moon phases?"),
      q("What is an orbit?"),
    ],
  },
  curveballQuestions: [
    { question: "A planet is found with no Sun — how could it stay warm?", answer: "Internal heat." },
    { question: "Design a sundial for the Moon.", answer: "It would tick very slowly." },
  ],
};

// ---------------------------------------------------------------------------
// (1) One canonical total, read by every display — on a 30-question
//     guide, not Wave 20's 25
// ---------------------------------------------------------------------------

assert.deepEqual(countGuideQuestions(solarSystem30), {
  practice: 14,
  moduleQuiz: 6,
  quiz: 3,
  finalReview: 5,
  curveball: 2,
  total: 30,
});
assert.equal(guideQuestionTotal(solarSystem30), 30);
assert.equal(scoredQuestionTotal(solarSystem30), 28);
assert.equal(curveballQuestionTotal(solarSystem30), 2);
assert.equal(
  guideQuestionTotal(solarSystem30) - scoredQuestionTotal(solarSystem30),
  curveballQuestionTotal(solarSystem30),
  "canonical and scored totals differ by exactly the curveballs"
);
assert.ok(
  meetsQuestionFloor(solarSystem30),
  "the 30-question guide meets the first-render >= 20 floor"
);
assert.equal(questionFloorNote(solarSystem30), null, "no thin-guide note at 30");

// Simulate every display's input from the same helpers, and require
// them to agree — this is what the Dec 8 re-test checked by hand
// (header 30, worksheet 30, progress 28/30) and what must never
// drift apart again. No display may pin a literal 25 or 23: the
// numbers below come from the fixture's own shape.
const headerTotal = guideQuestionTotal(solarSystem30);
const topicsMasterTotal = guideQuestionTotal(solarSystem30);
const progressAnsweredDenominator = guideQuestionTotal(solarSystem30);
const progressCorrectDenominator = scoredQuestionTotal(solarSystem30);
const worksheetGuideTotal = guideQuestionTotal(solarSystem30);
const readinessQuestionsTotal = guideQuestionTotal(solarSystem30);
for (const [name, value] of [
  ["header", headerTotal],
  ["Topics to master", topicsMasterTotal],
  ["Your progress (answered)", progressAnsweredDenominator],
  ["worksheet header", worksheetGuideTotal],
  ["readiness questionsTotal", readinessQuestionsTotal],
] as const) {
  assert.equal(value, 30, `${name} reads the canonical total 30`);
}
assert.equal(progressCorrectDenominator, 28, "'correct' reads the scored total 28");

// The worksheet is a length-capped SELECTION (Medium = 20), but its
// header names the guide total too — and both numbers come from the
// same canonical total, so they can only disagree when the guide
// really is shorter than the worksheet length.
const pool = collectWorksheetQuestions(solarSystem30);
assert.equal(pool.length, 30, "every question reaches the worksheet pool (all texts unique here)");
const sheet = buildWorksheet("Solar System", solarSystem30, "medium");
assert.equal(sheet.questions.length, 20, "Medium caps the worksheet at 20");
assert.equal(sheet.available, 30, "…while reporting all 30 available in the guide");
assert.equal(sheet.truncated, false);
assert.ok(
  sheet.questions.length < worksheetGuideTotal,
  "the worksheet shows fewer than the guide total — and says so, instead of looking like a second total"
);

// ---------------------------------------------------------------------------
// (2) Readiness accuracy divides by the SCORED questions answered
// ---------------------------------------------------------------------------

// A perfect student: every scored question right, both curveballs
// tried. Answered (30) includes the 2 curveball attempts; correct
// (28) and scored-answered (28) exclude them.
const perfect = computeReadiness({
  totalModules: 3,
  modulesDone: 3,
  questionsAnswered: 30,
  questionsCorrect: 28,
  questionsScoredAnswered: 28,
  questionsTotal: 30,
  brainDumps: 3,
  checkpointsPassed: 6,
  checkpointsTotal: 6,
});
assert.equal(
  perfect.parts.find((p) => p.label === "Practice questions")?.earned,
  35,
  "a perfect student earns the full 35/35 practice points — curveball attempts are not counted as wrong answers"
);
assert.equal(perfect.score, 100, "a perfect student reaches 100% readiness");
assert.equal(perfect.predictedGrade, "A+");

// The same inputs WITHOUT the scored-answered denominator cap the
// student below full marks — this is the bug the new field fixes,
// pinned so a future refactor cannot silently reintroduce it.
const perfectLegacy = computeReadiness({
  totalModules: 3,
  modulesDone: 3,
  questionsAnswered: 30,
  questionsCorrect: 28,
  questionsTotal: 30,
  brainDumps: 3,
  checkpointsPassed: 6,
  checkpointsTotal: 6,
});
assert.ok(
  (perfectLegacy.parts.find((p) => p.label === "Practice questions")?.earned ?? 35) < 35,
  "without the scored denominator the old correct/answered math caps a perfect student below 35"
);

// A guesser still caps low with the new denominator (accuracy is
// measured on scored questions only, so curveballs cannot inflate it).
const guesser = computeReadiness({
  totalModules: 3,
  modulesDone: 3,
  questionsAnswered: 30,
  questionsCorrect: 5,
  questionsScoredAnswered: 28,
  questionsTotal: 30,
  brainDumps: 0,
  checkpointsPassed: 0,
  checkpointsTotal: 6,
});
assert.ok(guesser.score < 70, `guessing must still cap the score, got ${guesser.score}`);

// ---------------------------------------------------------------------------
// (3) A compact guide reaches the 20-question floor via top-up
// ---------------------------------------------------------------------------

/** The Dec 8 re-test's shape: 1 module / 2 concepts, as served by
 *  the compact Pollinations prompt (and truncated to 1 module by
 *  its ~1,500-token cap) — 2 practice + 1 quiz + 2 curveballs = 5. */
const compactEarthquakes = {
  modules: [
    {
      title: "What causes earthquakes",
      concepts: [{ title: "Tectonic plates" }, { title: "Seismic waves" }],
      practice: [
        { conceptTitle: "Tectonic plates", problems: [q("What moves tectonic plates?")] },
        { conceptTitle: "Seismic waves", problems: [q("What are seismic waves?")] },
      ],
    },
  ],
  quiz: [
    { question: "Quiz: where do most earthquakes start?", correctAnswer: "At plate boundaries", options: ["At plate boundaries", "At the equator", "Under oceans only", "At volcanoes only"] },
  ],
  finalReview: undefined,
  curveballQuestions: [
    { question: "Design a building that survives a big quake.", answer: "Flexible frame." },
    { question: "Why do some quakes cause tsunamis and others not?", answer: "Only seafloor movement displaces water." },
  ],
};

assert.equal(
  guideQuestionTotal(compactEarthquakes),
  5,
  "the compact guide really holds 5 questions before top-up"
);
assert.equal(meetsQuestionFloor(compactEarthquakes), false);
assert.ok(
  questionFloorNote(compactEarthquakes)?.includes("5 questions"),
  "the floor note names the real shortfall before top-up"
);

// 15 fresh top-up questions — the exact number the top-up pass asks
// for (20 - 5). Placement must absorb all of them on a 1-module
// guide: quiz to its 6 cap, practice groups to 3 each, a 5-question
// checkpoint on the module that has none, then extra groups.
const freshTopUp = Array.from({ length: 15 }, (_, i) => ({
  question: `Top-up question ${i + 1} about earthquakes?`,
  options: ["A", "B", "C", "D"],
  correctAnswer: "A",
  explanation: `Explanation ${i + 1}.`,
}));
const topped = appendTopUpQuestions(compactEarthquakes, freshTopUp, {
  includeQuiz: true,
});
assert.equal(topped.added, 15, "all 15 fresh questions land on the compact guide");
assert.deepEqual(
  topped.placed,
  { quiz: 5, practice: 4, checkpoint: 5, extraGroups: 1 },
  "placement fills the quiz, then practice groups, then a checkpoint, then extra groups — nothing dropped"
);
assert.equal(
  guideQuestionTotal(topped.guide),
  20,
  "the compact guide reaches the 20-question floor"
);
assert.ok(meetsQuestionFloor(topped.guide), "floor met after top-up");
assert.equal(questionFloorNote(topped.guide), null, "no floor note after top-up");

// The top-up never invents the module/concept depth — the guide is
// still compact on sections, and the note (4) must say that
// honestly instead of pretending the top-up deepened it.
assert.equal(
  countGuideQuestions(topped.guide).total,
  20,
  "the topped-up guide's total is 20 — the question floor, not a depth claim"
);

// ---------------------------------------------------------------------------
// (4) The "Compact guide" note: honest about sections vs questions
// ---------------------------------------------------------------------------

// Below the question floor: the old wording stands — the guide
// really is thin on both axes, and the floor note covers questions.
const compactThin = thinGuideNote(1, 2, undefined, 5);
assert.ok(compactThin, "a compact guide below the floor still gets a note");
assert.ok(
  compactThin.includes("below the 3-module / 6-concept depth for this session"),
  `below-floor wording kept: ${compactThin}`
);
// Same guide, total unknown (old callers): same wording — the new
// parameter is optional and never weakens the note.
assert.equal(
  thinGuideNote(1, 2, undefined),
  compactThin,
  "omitting the question total keeps the old wording"
);

// Floor met: no "below the depth" alarm — fewer sections than the
// session depth, but a complete question set, with the real count.
const compactComplete = thinGuideNote(1, 2, undefined, 30);
assert.ok(compactComplete, "a compact guide at the floor still gets a note (it IS shorter)");
assert.ok(
  !compactComplete.includes("below the"),
  `no "below the depth" alarm when the question set is complete: ${compactComplete}`
);
assert.ok(
  compactComplete.includes("Fewer sections than the 3-module / 6-concept depth for this session"),
  `the note names the section shortfall: ${compactComplete}`
);
assert.ok(
  compactComplete.includes("the question set is complete (30 questions)"),
  `the note states the complete question set with its real count: ${compactComplete}`
);
// The re-test's exact shape, topped up to the floor:
assert.ok(
  (thinGuideNote(1, 2, undefined, guideQuestionTotal(topped.guide)) ?? "").includes(
    "the question set is complete (20 questions)"
  ),
  "the topped-up Earthquakes guide reads as complete on questions"
);
// A full-depth guide gets no note at all, whatever its total.
assert.equal(thinGuideNote(3, 9, undefined, 30), null);
assert.equal(thinGuideNote(3, 6, "2 hours", 25), null);
// A short session's own floor is lower — a 1-module / 3-concept
// guide meets the 30-minute floor (1 module / 3 concepts).
assert.equal(thinGuideNote(1, 3, "30 minutes", 30), null);

console.log("w21-job-b: all assertions passed");
