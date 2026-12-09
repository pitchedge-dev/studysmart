/**
 * Logic tests for the Arena question hygiene (lib/arenaQuestions.ts):
 * repair + exact dedupe (cleanQuestions) and — Wave 21 Job C — the
 * same-fact / contradiction scrub (scrubGameQuestions) that runs on
 * the built question bank before a game starts.
 *
 * Run: npx tsx lib/arenaQuestions.test.ts
 * (Plain node:assert, no network, no DB — the scrub is a local text
 * check over the bank the model already built.)
 */
import assert from "node:assert";
import {
  cleanQuestions,
  dedupeQuestions,
  findContradictoryQuestions,
  sameFactQuestion,
  scrubGameQuestions,
  type ArenaQuestionLike,
} from "./arenaQuestions";

function q(
  question: string,
  correctAnswer: string,
  options: string[] = ["Saturn", "Jupiter", "Mars", "Neptune"]
): ArenaQuestionLike {
  return {
    question,
    options,
    correctAnswer,
    explanation: `The answer is ${correctAnswer}.`,
  };
}

// --- sameFactQuestion: the overlap rule --------------------------------
// The Dec 8 re-test pair: two wordings of "most moons".
assert.equal(
  sameFactQuestion(
    "Which planet has the most moons?",
    "Which planet has the largest number of confirmed moons?"
  ),
  true,
  "the two 'most moons' wordings are the same fact"
);
assert.equal(
  sameFactQuestion(
    "Which planet has the most moons?",
    "Which planet has the second-most moons?"
  ),
  true,
  "'most moons' and 'second-most moons' share the same fact words"
);
// Genuinely different questions that share topic words stay apart.
assert.equal(
  sameFactQuestion(
    "Which planet has the most moons?",
    "Which planet is known as the Red Planet?"
  ),
  false,
  "Red Planet vs most moons share only 'planet' — different facts"
);
assert.equal(
  sameFactQuestion(
    "How many moons does Saturn have?",
    "How many moons does Jupiter have?"
  ),
  false,
  "moon counts for two different planets are different facts"
);
assert.equal(
  sameFactQuestion(
    "What is evaporation?",
    "Where does evaporation happen in the water cycle?"
  ),
  false,
  "one shared word is not enough to call two questions the same fact"
);
assert.equal(sameFactQuestion("", "Which planet has the most moons?"), false);
assert.equal(sameFactQuestion("Which planet has the most moons?", ""), false);

// --- findContradictoryQuestions: the Dec 8 re-test case ---------------
// Tile 12 accepted Saturn; tile 15 marked Saturn wrong with correct
// answer Jupiter. Saturn is correct (274 confirmed moons vs
// Jupiter's 95) — but the scrub does not need to know that: any two
// questions asking the same fact with different answers contradict.
const moonsGame = [
  q("Which planet has the most moons?", "Saturn"),
  q("What is the powerhouse of the cell?", "Mitochondria", [
    "Mitochondria",
    "Nucleus",
    "Ribosome",
    "Golgi body",
  ]),
  q("Which planet has the largest number of confirmed moons?", "Jupiter"),
];
assert.deepStrictEqual(
  findContradictoryQuestions(moonsGame),
  [{ first: 0, second: 2 }],
  "the two 'most moons' questions contradict — same fact, different answers"
);
assert.deepStrictEqual(
  findContradictoryQuestions([
    q("Which planet has the most moons?", "Saturn"),
    q("Which planet has the largest number of confirmed moons?", "Saturn"),
  ]),
  [],
  "same fact, SAME answer is a repeat, not a contradiction"
);
assert.deepStrictEqual(
  findContradictoryQuestions([
    q("Which planet has the most moons?", "Saturn"),
    q("Which planet is known as the Red Planet?", "Mars"),
  ]),
  [],
  "different facts never contradict, whatever the answers"
);

// --- scrubGameQuestions: the post-build scrub --------------------------
const scrubbed = scrubGameQuestions(moonsGame);
assert.equal(scrubbed.length, 2, "the contradictory paraphrase is dropped");
assert.equal(
  scrubbed[0].correctAnswer,
  "Saturn",
  "the FIRST occurrence wins — the game keeps Saturn for 'most moons'"
);
assert.equal(
  scrubbed[1].question,
  "What is the powerhouse of the cell?",
  "unrelated questions survive the scrub"
);

// A same-fact paraphrase with the SAME answer is still a repeat.
assert.equal(
  scrubGameQuestions([
    q("Which planet has the most moons?", "Saturn"),
    q("Which planet has the largest number of confirmed moons?", "Saturn"),
  ]).length,
  1,
  "a paraphrase repeat is dropped even when the answers agree"
);

// Exact duplicates with different answers: the first wins.
assert.equal(
  scrubGameQuestions([
    q("Which planet has the most moons?", "Saturn"),
    q("Which planet has the most moons?", "Jupiter"),
  ]).length,
  1,
  "an exact duplicate with a different answer is dropped"
);
assert.equal(
  scrubGameQuestions([
    q("Which planet has the most moons?", "Saturn"),
    q("Which planet has the most moons?", "Jupiter"),
  ])[0].correctAnswer,
  "Saturn",
  "the first answer wins on an exact duplicate too"
);

// Different facts about the same topic all survive.
const kept = scrubGameQuestions([
  q("Which planet has the most moons?", "Saturn"),
  q("Which planet is known as the Red Planet?", "Mars"),
  q("How many moons does Saturn have?", "274", ["274", "95", "82", "27"]),
  q("How many moons does Jupiter have?", "95", ["274", "95", "82", "27"]),
]);
assert.equal(kept.length, 4, "different facts survive the scrub");

// A clean bank comes back unchanged, in order.
const clean = [
  q("Which planet has the most moons?", "Saturn"),
  q("What is the powerhouse of the cell?", "Mitochondria", [
    "Mitochondria",
    "Nucleus",
    "Ribosome",
    "Golgi body",
  ]),
];
assert.deepStrictEqual(
  scrubGameQuestions(clean).map((x) => x.question),
  clean.map((x) => x.question),
  "a bank with no repeats is untouched"
);

// dedupeQuestions (the BattleArena client path) runs the scrub too:
// a loaded / saved / browsed game is scrubbed before play.
assert.equal(
  dedupeQuestions(moonsGame).length,
  2,
  "dedupeQuestions drops the contradictory paraphrase for loaded games"
);

// cleanQuestions alone still only dedupes exact text — the scrub is
// what catches paraphrases, which is why both layers exist.
assert.equal(
  cleanQuestions(moonsGame).length,
  3,
  "exact-text dedupe alone cannot see the paraphrase pair"
);

console.log("arenaQuestions.test.ts: all assertions passed");
