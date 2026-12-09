/**
 * Tests for the tolerant typed-answer grader (Wave 22 Job B).
 *
 * The Dec 9 re-test's two Sun paraphrases are the anchor cases:
 * both must pass against their (plausible, per-question) answer
 * keys, while a genuinely wrong answer and a wrong number must
 * still fail. The exact key strings from the live guide are not
 * recorded, so the keys below are the natural per-question keys
 * those paraphrases answer — one fact each, as practice keys are
 * written. A bundled multi-fact key is also pinned: a paraphrase
 * covering one of its facts passes only when it covers >=60% of
 * the key's content tokens.
 *
 * Run: npx tsx lib/typedAnswer.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import {
  analyseTypedAnswer,
  gradeTypedAnswer,
} from "./typedAnswer";

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`ok - ${name}`);
}

// --- The Dec 9 re-test cases -------------------------------------------
// Q1: what the Sun is. Q2: how much of the Solar System's mass it holds.
const SUN_TYPE_KEY =
  "The Sun is a G-type main-sequence star whose gravity holds the Solar System together.";
const SUN_TYPE_PARAPHRASE =
  "G-type main-sequence star; its gravity holds the Solar System together";
const SUN_MASS_KEY = "The Sun contains 99.86% of the Solar System's mass.";
const SUN_MASS_PARAPHRASE = "It contains 99.86% of the Solar System's mass";

check("Sun paraphrase 1 (G-type star) passes", () => {
  assert.equal(gradeTypedAnswer(SUN_TYPE_PARAPHRASE, SUN_TYPE_KEY), true);
});

check("Sun paraphrase 2 (99.86% of mass) passes", () => {
  assert.equal(gradeTypedAnswer(SUN_MASS_PARAPHRASE, SUN_MASS_KEY), true);
});

check("Sun paraphrase 1 covers most key facts", () => {
  const a = analyseTypedAnswer(SUN_TYPE_PARAPHRASE, SUN_TYPE_KEY);
  assert.ok(a.coverage >= 0.8, `coverage ${a.coverage}`);
  assert.equal(a.contradictoryNumber, false);
  assert.equal(a.negated, false);
});

// --- The old behaviour is kept -----------------------------------------
check("exact answer-key strings still pass", () => {
  assert.equal(gradeTypedAnswer(SUN_TYPE_KEY, SUN_TYPE_KEY), true);
  assert.equal(gradeTypedAnswer(SUN_MASS_KEY, SUN_MASS_KEY), true);
});

check("case / punctuation / whitespace variants still pass", () => {
  assert.equal(gradeTypedAnswer("  g-type main-sequence star ", "G-type main-sequence star."), true);
  assert.equal(gradeTypedAnswer("PARIS", "Paris"), true);
});

// --- Genuinely wrong answers still fail ---------------------------------
check("wrong type (red giant) fails", () => {
  assert.equal(gradeTypedAnswer("The Sun is a red giant star", SUN_TYPE_KEY), false);
});

check("unrelated answer fails", () => {
  assert.equal(gradeTypedAnswer("Jupiter is the largest planet", SUN_MASS_KEY), false);
});

check("one-word wrong answer fails", () => {
  assert.equal(gradeTypedAnswer("The Moon", SUN_MASS_KEY), false);
});

check("empty answer fails", () => {
  assert.equal(gradeTypedAnswer("   ", SUN_MASS_KEY), false);
  assert.equal(gradeTypedAnswer("The Sun", ""), false);
});

// --- Numbers are hard facts ---------------------------------------------
check("wrong number fails even when the words match", () => {
  assert.equal(
    gradeTypedAnswer("It contains 98.86% of the Solar System's mass", SUN_MASS_KEY),
    false
  );
  const a = analyseTypedAnswer("It contains 98.86% of the Solar System's mass", SUN_MASS_KEY);
  assert.equal(a.contradictoryNumber, true);
});

check("same number written as 'percent' passes", () => {
  assert.equal(
    gradeTypedAnswer("It contains 99.86 percent of the Solar System's mass", SUN_MASS_KEY),
    true
  );
});

check("number written out in words passes", () => {
  assert.equal(
    gradeTypedAnswer("Jupiter has eight moons", "Jupiter has 8 moons."),
    true
  );
  assert.equal(
    gradeTypedAnswer("Saturn has ninety nine moons", "Saturn has 99 moons."),
    true
  );
});

check("a paraphrase with no number is not penalised for it", () => {
  // Multi-fact key; the student covers the star-type fact fully
  // and never mentions the mass figure.
  const bundled =
    "The Sun is a G-type main-sequence star that contains 99.86% of the Solar System's mass.";
  assert.equal(gradeTypedAnswer(SUN_TYPE_PARAPHRASE, bundled), true);
});

// --- Negation ------------------------------------------------------------
check("flipping the claim with 'not' fails", () => {
  assert.equal(
    gradeTypedAnswer("The Sun is not a G-type main-sequence star", SUN_TYPE_KEY),
    false
  );
  const a = analyseTypedAnswer("The Sun is not a G-type main-sequence star", SUN_TYPE_KEY);
  assert.equal(a.negated, true);
});

check("dropping the key's negation fails", () => {
  assert.equal(
    gradeTypedAnswer("The answer is zero", "The answer is not zero."),
    false
  );
});

check("a leading 'No,' does not veto a correct answer", () => {
  assert.equal(
    gradeTypedAnswer("No, the Sun is a G-type main-sequence star", "The Sun is a G-type main-sequence star."),
    true
  );
});

check("'has no atmosphere' negates the key's claim", () => {
  assert.equal(
    gradeTypedAnswer("Mars has no atmosphere", "Mars has a thin atmosphere."),
    false
  );
});

// --- Paraphrase shape -----------------------------------------------------
check("reworded sentence with the same facts passes", () => {
  assert.equal(
    gradeTypedAnswer(
      "Plants use sunlight, water and carbon dioxide to make glucose and oxygen",
      "Photosynthesis is the process by which plants convert sunlight, water, and carbon dioxide into glucose and oxygen."
    ),
    true
  );
});

check("answer covering only a small part of the key fails", () => {
  assert.equal(
    gradeTypedAnswer(
      "ATP is made in the mitochondria",
      "Mitochondria produce ATP through cellular respiration."
    ),
    false
  );
});

check("plurals and possessives match", () => {
  assert.equal(
    gradeTypedAnswer("The planets orbit the Sun", "The planet orbits the Sun."),
    true
  );
  assert.equal(
    gradeTypedAnswer("The Solar System's mass", "The Solar Systems mass"),
    true
  );
});

console.log(`\n${checks} checks passed.`);
