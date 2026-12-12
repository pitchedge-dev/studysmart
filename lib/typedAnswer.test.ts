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
  gradeTypedAnswerLocal,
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

// --- Wave 23 Job B — the Dec 9 re-test's three exact cases -----------
// The keys below are the EXACT key strings from the re-test report;
// the student answers are the EXACT answers that were marked
// "Not quite" live at bc93e13 (coverage 33% / 50% / 25% under the
// Wave 22 rule). All three must pass now: (ii) and (iii) pass
// locally (subset of a verbose key / bare matching number), (i) is
// undecided locally — word overlap cannot see that "holds nearly
// all the mass" means "accounts for about 99.86% of the total
// mass" — and is decided by the semantic AI grade (covered in
// lib/gradeAnswerClient.test.ts, where the AI says correct).
const RETEST_MASS_KEY = "Because it accounts for about 99.86% of the total mass.";
const RETEST_MASS_PARAPHRASE =
  "It holds nearly all the mass of the whole solar system, so its gravitational pull is far stronger than anything else and keeps the planets in orbit around it.";
const RETEST_STAR_KEY =
  "A G-type main-sequence star; it provides the light and heat that drive the entire system.";
const RETEST_STAR_PARAPHRASE = "G-type main-sequence star";
const RETEST_MOON_KEY = "One, the Moon.";
const RETEST_MOON_ANSWER = "One";

check("re-test (i): mass paraphrase in different words is undecided locally, not wrong", () => {
  const a = analyseTypedAnswer(RETEST_MASS_PARAPHRASE, RETEST_MASS_KEY);
  assert.equal(a.coverage < 0.6, true, `coverage ${a.coverage}`);
  assert.equal(a.verdict, "undecided");
  assert.equal(a.contradictoryNumber, false);
  assert.equal(a.negated, false);
});

check("re-test (ii): short subset of a verbose key passes locally", () => {
  assert.equal(gradeTypedAnswer(RETEST_STAR_PARAPHRASE, RETEST_STAR_KEY), true);
  const a = analyseTypedAnswer(RETEST_STAR_PARAPHRASE, RETEST_STAR_KEY);
  assert.equal(a.verdict, "correct");
  assert.equal(a.subsetPass, true);
});

check("re-test (iii): bare matching number passes locally", () => {
  assert.equal(gradeTypedAnswer(RETEST_MOON_ANSWER, RETEST_MOON_KEY), true);
  const a = analyseTypedAnswer(RETEST_MOON_ANSWER, RETEST_MOON_KEY);
  assert.equal(a.verdict, "correct");
  assert.equal(a.numberOnlyPass, true);
});

check("re-test wrong answers still fail: wrong number, red giant, unrelated, wrong percent", () => {
  // "10 times" vs "About 318 times" — a number the key does not
  // have is a hard fail, never sent to the AI.
  assert.equal(gradeTypedAnswer("10 times", "About 318 times"), false);
  assert.equal(
    gradeTypedAnswerLocal("10 times", "About 318 times").verdict,
    "incorrect"
  );
  // A red-giant answer shares "star" with the key but adds words
  // the key does not have — no subset pass, undecided locally,
  // and the synchronous grader counts it incorrect.
  assert.equal(
    gradeTypedAnswer("The Sun is a red giant star", RETEST_STAR_KEY),
    false
  );
  assert.equal(
    gradeTypedAnswerLocal("The Sun is a red giant star", RETEST_STAR_KEY).verdict,
    "undecided"
  );
  // An unrelated answer is undecided locally, incorrect synchronously.
  assert.equal(
    gradeTypedAnswer("Jupiter is the largest planet", RETEST_MASS_KEY),
    false
  );
  // 98.86% vs 99.86% — wrong number, hard fail.
  assert.equal(
    gradeTypedAnswer("It holds 98.86% of the total mass", RETEST_MASS_KEY),
    false
  );
  assert.equal(
    gradeTypedAnswerLocal("It holds 98.86% of the total mass", RETEST_MASS_KEY)
      .verdict,
    "incorrect"
  );
});

check("subset pass needs at least 2 covered key tokens", () => {
  // One shared word ("star") is too thin to call correct without
  // meaning — it stays undecided for the AI grade.
  const a = analyseTypedAnswer("star", RETEST_STAR_KEY);
  assert.equal(a.subsetPass, false);
  assert.equal(a.verdict, "undecided");
  assert.equal(gradeTypedAnswer("star", RETEST_STAR_KEY), false);
});

check("number-only pass needs the number to be in the key", () => {
  assert.equal(gradeTypedAnswer("2", RETEST_MOON_KEY), false);
  assert.equal(
    gradeTypedAnswerLocal("2", RETEST_MOON_KEY).verdict,
    "incorrect"
  );
  assert.equal(gradeTypedAnswer("1", RETEST_MOON_KEY), true);
});

check("subset pass does not rescue a wrong number", () => {
  // Words are a subset, but 98.86% contradicts the key's 99.86%:
  // the hard fail beats every pass rule.
  assert.equal(
    gradeTypedAnswer("98.86% of the total mass", RETEST_MASS_KEY),
    false
  );
  assert.equal(
    gradeTypedAnswerLocal("98.86% of the total mass", RETEST_MASS_KEY).verdict,
    "incorrect"
  );
});

// --- Wave 43 Job H — symbol-keyboard equivalence -----------------------
check("fraction / decimal / vulgar fraction are the same answer", () => {
  assert.equal(gradeTypedAnswer("1/2", "0.5"), true);
  assert.equal(gradeTypedAnswer("½", "0.5"), true);
  assert.equal(gradeTypedAnswer("0.5", "1/2"), true);
  assert.equal(gradeTypedAnswerLocal("1/2", "1/3").verdict, "incorrect");
});

check("exponent and subscript formatting never marks a right answer wrong", () => {
  assert.equal(gradeTypedAnswer("x²", "x^2"), true);
  assert.equal(gradeTypedAnswer("x^2", "x²"), true);
  assert.equal(gradeTypedAnswerLocal("x^2", "x^3").verdict, "incorrect");
  assert.equal(gradeTypedAnswerLocal("x²", "x³").verdict, "incorrect");
});

check("chemical subscripts grade equal, different formula hard-fails", () => {
  assert.equal(gradeTypedAnswer("H₂O", "H2O"), true);
  assert.equal(gradeTypedAnswer("H2O", "H₂O"), true);
  assert.equal(gradeTypedAnswerLocal("H2O", "H2O2").verdict, "incorrect");
});

check("units convert and may be omitted; wrong unit hard-fails", () => {
  assert.equal(gradeTypedAnswer("500 cm", "5 m"), true);
  assert.equal(gradeTypedAnswer("5 meters", "5 m"), true);
  assert.equal(gradeTypedAnswer("5", "5 m"), true);
  assert.equal(gradeTypedAnswerLocal("5 cm", "5 m").verdict, "incorrect");
  // Inside a sentence too: bare numbers match, the unit does not.
  assert.equal(
    gradeTypedAnswerLocal("The length is 5 cm", "The length is 5 m").verdict,
    "incorrect",
  );
  assert.equal(
    gradeTypedAnswer("The length is 500 cm", "The length is 5 m"),
    true,
  );
});

check("sig-fig rounding passes, a different number still hard-fails", () => {
  assert.equal(gradeTypedAnswer("3.1", "3.14"), true);
  assert.equal(gradeTypedAnswerLocal("3.2", "3.14").verdict, "incorrect");
  assert.equal(gradeTypedAnswerLocal("8.4", "8").verdict, "incorrect");
});

check("accents tolerant by default, strict when the assignment requires them", () => {
  assert.equal(gradeTypedAnswer("cafe", "café"), true);
  assert.equal(
    gradeTypedAnswer("cafe", "café", { accentInsensitive: false }),
    false,
  );
  assert.equal(
    gradeTypedAnswerLocal("si", "sí", { accentInsensitive: false }).verdict,
    "incorrect",
  );
});

check("equivalence is reported in the analysis", () => {
  assert.equal(analyseTypedAnswer("x²", "x^2").equivalence, true);
  assert.equal(analyseTypedAnswer("x^2", "x^3").equivalence, false);
  assert.equal(
    analyseTypedAnswer("Jupiter is the largest planet", SUN_MASS_KEY).equivalence,
    null,
  );
});

console.log(`\n${checks} checks passed.`);
