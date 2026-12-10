/**
 * Wave 32 Job D — Matching duplicate cards differing only by a
 * leading preposition (BLOCKER from the Dec 10 re-test).
 *
 * A 20-question classic game ("Photosynthesis Speed Drill") in
 * Matching mode (12 pairs) showed BOTH "In the thylakoid
 * membrane" AND "Thylakoid membrane" as separate cards, and
 * BOTH "In the stroma" AND "Stroma". Root cause: the Wave 31
 * fix (normalizeCardText stripping a leading article a/an/the)
 * did not catch these — the difference is the leading
 * preposition "In" / "In the", not just the article.
 *
 * Fix: normalizeCardText (lib/arenaQuestions.ts) now also strips
 * a leading prepositional phrase (in/on/at/of/for/to/with/by/
 * from, plus an optional following article), before the existing
 * article strip. All three matching-card dedupe sites
 * (dedupeArenaCards, deriveCardsFromQuestions,
 * matchingPairsFromCards in lib/arenaGenerate.ts) compare by
 * normalizeCardText, so the one-function change fixes all three.
 * True synonyms ("Glucose" vs "Sugar") are deliberately NOT
 * deduped — out of scope, pinned below.
 *
 * Plain node:assert, no network, no DB, no browser — the same
 * convention as the other lib tests.
 */
import assert from "node:assert";
import {
  dedupeArenaCards,
  deriveCardsFromQuestions,
  matchingPairsFromCards,
  type ArenaGameCard,
  type ArenaGameQuestion,
} from "@/lib/arenaGenerate";
import { normalizeCardText } from "@/lib/arenaQuestions";

// ---------------------------------------------------------------------------
// normalizeCardText — the exact re-test pairs
// ---------------------------------------------------------------------------

assert.equal(
  normalizeCardText("In the thylakoid membrane"),
  "thylakoid membrane",
  "'In the thylakoid membrane' must normalize to the bare answer"
);
assert.equal(
  normalizeCardText("Thylakoid membrane"),
  "thylakoid membrane",
  "the bare form must normalize to the same key"
);
assert.equal(
  normalizeCardText("In the stroma"),
  "stroma",
  "'In the stroma' must normalize to 'stroma'"
);
assert.equal(
  normalizeCardText("Stroma"),
  "stroma",
  "the bare form must normalize to the same key"
);

// Every listed preposition, with and without a following article.
assert.equal(normalizeCardText("On the chloroplast"), "chloroplast");
assert.equal(normalizeCardText("On chloroplast"), "chloroplast");
assert.equal(normalizeCardText("At the nucleus"), "nucleus");
assert.equal(normalizeCardText("At nucleus"), "nucleus");
assert.equal(normalizeCardText("Of the cell"), "cell");
assert.equal(normalizeCardText("Of cell"), "cell");
assert.equal(normalizeCardText("For the Calvin cycle"), "calvin cycle");
assert.equal(normalizeCardText("For Calvin cycle"), "calvin cycle");
assert.equal(normalizeCardText("To the stroma"), "stroma");
assert.equal(normalizeCardText("To stroma"), "stroma");
assert.equal(normalizeCardText("With the pigment"), "pigment");
assert.equal(normalizeCardText("With pigment"), "pigment");
assert.equal(normalizeCardText("By the enzyme"), "enzyme");
assert.equal(normalizeCardText("By enzyme"), "enzyme");
assert.equal(normalizeCardText("From the soil"), "soil");
assert.equal(normalizeCardText("From soil"), "soil");
assert.equal(
  normalizeCardText("In a chloroplast"),
  "chloroplast",
  "'In a …' (indefinite article after the preposition) must strip too"
);
assert.equal(
  normalizeCardText("IN THE STROMA"),
  "stroma",
  "case must not matter for the preposition strip either"
);

// The Wave 31 article strip still works on its own.
assert.equal(normalizeCardText("The thylakoid membrane"), "thylakoid membrane");
assert.equal(normalizeCardText("A thylakoid membrane"), "thylakoid membrane");
assert.equal(normalizeCardText("An outer membrane."), "outer membrane");

// Only a LEADING preposition is stripped — one mid-text survives.
assert.equal(
  normalizeCardText("The Calvin cycle in the stroma"),
  "calvin cycle in the stroma",
  "a preposition mid-text must not be stripped"
);

// Degenerate input: a lone preposition has no trailing word, so
// the key is never emptied.
assert.equal(normalizeCardText("In"), "in", "a lone preposition must survive");

// Different answers stay different, even with the same preposition.
assert.notEqual(
  normalizeCardText("In the stroma"),
  normalizeCardText("In the thylakoid membrane"),
  "different answers must stay different"
);

// True synonyms stay distinct — deliberately out of scope.
assert.notEqual(
  normalizeCardText("Glucose"),
  normalizeCardText("Sugar"),
  "'Glucose' vs 'Sugar' is a TRUE synonym: no synonym handling, must stay distinct"
);

// ---------------------------------------------------------------------------
// dedupeArenaCards — the exact Dec 10 re-test scenario
// ---------------------------------------------------------------------------

// 12 model-provided cards as the re-test saw them: 12 questions,
// 12 answers, but "In the thylakoid membrane" / "Thylakoid
// membrane" and "In the stroma" / "Stroma" are the same answer
// twice.
const RETEST_CARDS: ArenaGameCard[] = [
  { front: "Where do the light reactions happen?", back: "In the thylakoid membrane" },
  { front: "Which membrane holds the photosystems?", back: "Thylakoid membrane" },
  { front: "What is the fluid inside the chloroplast?", back: "In the stroma" },
  { front: "Where does the Calvin cycle run?", back: "Stroma" },
  { front: "What pigment captures light?", back: "Chlorophyll" },
  { front: "What gas is taken in?", back: "Carbon dioxide" },
  { front: "What gas is released?", back: "Oxygen" },
  { front: "What molecule stores the energy?", back: "ATP" },
  { front: "What carries electrons?", back: "NADPH" },
  { front: "What organelle does photosynthesis?", back: "Chloroplast" },
  { front: "What splits water?", back: "Photosystem II" },
  { front: "What makes sugar?", back: "The Calvin cycle" },
];

const deduped = dedupeArenaCards(RETEST_CARDS);
assert.equal(
  deduped.length,
  10,
  "the re-test card set must dedupe 12 cards to 10 — the two preposition-only duplicate backs go"
);
assert.deepEqual(
  deduped.map((c) => c.back),
  [
    "In the thylakoid membrane",
    "In the stroma",
    "Chlorophyll",
    "Carbon dioxide",
    "Oxygen",
    "ATP",
    "NADPH",
    "Chloroplast",
    "Photosystem II",
    "The Calvin cycle",
  ],
  "keep-first order: the first spelling of each answer survives"
);
assert.equal(
  new Set(deduped.map((c) => normalizeCardText(c.back))).size,
  deduped.length,
  "no two surviving backs may be equal once the preposition/article is ignored"
);

// Preposition-only duplicates whichever way round they arrive.
assert.deepEqual(
  dedupeArenaCards([
    { front: "Q1", back: "Thylakoid membrane" },
    { front: "Q2", back: "In the thylakoid membrane" },
  ]).map((c) => c.back),
  ["Thylakoid membrane"],
  "bare-first or preposition-first, the second card still drops"
);
assert.deepEqual(
  dedupeArenaCards([
    { front: "Q1", back: "In the stroma" },
    { front: "Q2", back: "On the stroma" },
    { front: "Q3", back: "Stroma" },
  ]).map((c) => c.back),
  ["In the stroma"],
  "different leading prepositions are all the same card"
);

// Fronts dedupe the same way — a front differing only by a
// leading preposition must not make a second card either.
assert.equal(
  dedupeArenaCards([
    { front: "In the site of the light reactions", back: "Thylakoid membrane" },
    { front: "Site of the light reactions", back: "Stroma" },
  ]).length,
  1,
  "a front differing only by a leading preposition is the same card"
);

// Synonyms stay distinct — the fix is prepositions/articles only.
assert.equal(
  dedupeArenaCards([
    { front: "Q1", back: "Glucose" },
    { front: "Q2", back: "Sugar" },
  ]).length,
  2,
  "'Glucose' vs 'Sugar' must NOT dedupe — synonym handling stays out of scope"
);

// ---------------------------------------------------------------------------
// matchingPairsFromCards — the pool Matching actually plays from
// ---------------------------------------------------------------------------

const pairs = matchingPairsFromCards(RETEST_CARDS);
assert.equal(
  pairs.length,
  10,
  "the Matching pool must also drop the two preposition-only duplicate answers"
);
assert.equal(
  new Set(pairs.map((c) => normalizeCardText(c.back))).size,
  pairs.length,
  "no answer may appear twice in the Matching pool once the preposition/article is ignored"
);
assert.equal(
  matchingPairsFromCards([
    { front: "Q1", back: "Glucose" },
    { front: "Q2", back: "Sugar" },
  ]).length,
  2,
  "matching pool keeps 'Glucose' and 'Sugar' as separate pairs"
);

// ---------------------------------------------------------------------------
// deriveCardsFromQuestions — cards derived from a question set
// ---------------------------------------------------------------------------

const mkQ = (question: string, correctAnswer: string): ArenaGameQuestion => ({
  question,
  options: [correctAnswer, "Wrong A", "Wrong B", "Wrong C"],
  correctAnswer,
  explanation: "Test question.",
  points: 100,
});

const derived = deriveCardsFromQuestions([
  mkQ("Where do the light reactions happen?", "In the thylakoid membrane"),
  mkQ("Which membrane holds the photosystems?", "Thylakoid membrane"),
  mkQ("What is the fluid inside the chloroplast?", "In the stroma"),
  mkQ("Where does the Calvin cycle run?", "Stroma"),
  mkQ("What pigment captures light?", "Chlorophyll"),
]);
assert.equal(
  derived.length,
  3,
  "derived cards must dedupe answers differing only by a leading preposition"
);
assert.deepEqual(
  derived.map((c) => c.back),
  ["In the thylakoid membrane", "In the stroma", "Chlorophyll"],
  "derived cards keep the first spelling of each answer"
);
