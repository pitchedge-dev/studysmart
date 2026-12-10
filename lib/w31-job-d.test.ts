/**
 * Wave 31 Job D — Matching duplicate cards differing only by a
 * leading article (standing regression FAIL from the Dec 10
 * combined re-test, deployment 935c6a0).
 *
 * In Thylakoid Rush matching, duplicate answer cards appeared:
 * "The thylakoid membrane" vs "Thylakoid membrane", and "Stroma"
 * vs "The stroma" (12 questions, 12 answers). Root cause:
 * dedupeArenaCards (and the other two matching-card dedupe paths)
 * compared cards by normalizeAnswer only, so a leading "The"
 * made two cards look different.
 *
 * Fix: normalizeCardText (lib/arenaQuestions.ts) — normalizeAnswer
 * plus a stripped leading article — is now the comparison in all
 * three matching-card dedupe sites: dedupeArenaCards,
 * deriveCardsFromQuestions, and matchingPairsFromCards
 * (lib/arenaGenerate.ts). Same-referent synonyms ("The Moon" vs
 * "Luna") are deliberately NOT deduped — out of scope.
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
// normalizeCardText — the comparison itself
// ---------------------------------------------------------------------------

assert.equal(
  normalizeCardText("The thylakoid membrane"),
  "thylakoid membrane",
  "leading 'The' must be stripped"
);
assert.equal(
  normalizeCardText("Thylakoid membrane"),
  "thylakoid membrane",
  "no-article form must normalize to the same key"
);
assert.equal(
  normalizeCardText("A thylakoid membrane"),
  "thylakoid membrane",
  "leading 'A' must be stripped"
);
assert.equal(
  normalizeCardText("An outer membrane."),
  "outer membrane",
  "leading 'An' must be stripped, with trailing punctuation ignored"
);
assert.equal(
  normalizeCardText("THE STROMA"),
  "stroma",
  "case must not matter"
);
assert.equal(
  normalizeCardText("The Great Gatsby"),
  "great gatsby",
  "an article stripped from BOTH sides still leaves a name matching itself"
);
assert.notEqual(
  normalizeCardText("The Moon"),
  normalizeCardText("Luna"),
  "same-referent synonyms are NOT the same card — out of scope, must stay distinct"
);
assert.notEqual(
  normalizeCardText("The thylakoid membrane"),
  normalizeCardText("The stroma"),
  "different answers must stay different"
);

// ---------------------------------------------------------------------------
// dedupeArenaCards — the exact Dec 10 re-test scenario
// ---------------------------------------------------------------------------

// 12 model-provided cards as the re-test saw them: 12 questions,
// 12 answers, but "The thylakoid membrane" / "Thylakoid membrane"
// and "Stroma" / "The stroma" are the same answer twice.
const RETEST_CARDS: ArenaGameCard[] = [
  { front: "Where do the light reactions happen?", back: "The thylakoid membrane" },
  { front: "Which membrane holds the photosystems?", back: "Thylakoid membrane" },
  { front: "What is the fluid inside the chloroplast?", back: "Stroma" },
  { front: "Where does the Calvin cycle run?", back: "The stroma" },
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
  "the re-test card set must dedupe 12 cards to 10 — the two article-only duplicate backs go"
);
assert.deepEqual(
  deduped.map((c) => c.back),
  [
    "The thylakoid membrane",
    "Stroma",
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
  "no two surviving backs may be equal once the article is ignored"
);

// Article-only duplicates whichever way round they arrive.
assert.deepEqual(
  dedupeArenaCards([
    { front: "Q1", back: "Thylakoid membrane" },
    { front: "Q2", back: "The thylakoid membrane" },
  ]).map((c) => c.back),
  ["Thylakoid membrane"],
  "article-first or article-second, the second card still drops"
);
assert.deepEqual(
  dedupeArenaCards([
    { front: "Q1", back: "An outer membrane" },
    { front: "Q2", back: "A outer membrane" },
    { front: "Q3", back: "Outer membrane" },
  ]).map((c) => c.back),
  ["An outer membrane"],
  "'a'/'an'/bare are all the same card"
);

// Fronts dedupe the same way — a front differing only by an
// article must not make a second card either.
assert.equal(
  dedupeArenaCards([
    { front: "The site of the light reactions", back: "Thylakoid membrane" },
    { front: "Site of the light reactions", back: "Stroma" },
  ]).length,
  1,
  "a front differing only by a leading article is the same card"
);

// Synonyms stay distinct — the fix is articles only.
assert.equal(
  dedupeArenaCards([
    { front: "Q1", back: "The Moon" },
    { front: "Q2", back: "Luna" },
  ]).length,
  2,
  "'The Moon' vs 'Luna' must NOT dedupe — synonym handling stays out of scope"
);

// ---------------------------------------------------------------------------
// matchingPairsFromCards — the pool Matching actually plays from
// ---------------------------------------------------------------------------

const pairs = matchingPairsFromCards(RETEST_CARDS);
assert.equal(
  pairs.length,
  10,
  "the Matching pool must also drop the two article-only duplicate answers"
);
assert.equal(
  new Set(pairs.map((c) => normalizeCardText(c.back))).size,
  pairs.length,
  "no answer may appear twice in the Matching pool once the article is ignored"
);
assert.equal(
  matchingPairsFromCards([
    { front: "Q1", back: "The Moon" },
    { front: "Q2", back: "Luna" },
  ]).length,
  2,
  "matching pool keeps 'The Moon' and 'Luna' as separate pairs"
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
  mkQ("Where do the light reactions happen?", "The thylakoid membrane"),
  mkQ("Which membrane holds the photosystems?", "Thylakoid membrane"),
  mkQ("What is the fluid inside the chloroplast?", "Stroma"),
  mkQ("Where does the Calvin cycle run?", "The stroma"),
  mkQ("What pigment captures light?", "Chlorophyll"),
]);
assert.equal(
  derived.length,
  3,
  "derived cards must dedupe answers differing only by a leading article"
);
assert.deepEqual(
  derived.map((c) => c.back),
  ["The thylakoid membrane", "Stroma", "Chlorophyll"],
  "derived cards keep the first spelling of each answer"
);
