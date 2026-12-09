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
  claimedKnownForTrait,
  cleanQuestions,
  dedupeQuestions,
  explanationClaimsAnotherOption,
  findContradictoryQuestions,
  hasUnsupportedKnownForClaim,
  isBareMembershipQuestion,
  repairQuestion,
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

// --- Wave 22 Job C: multiple-correct, ambiguous, wrong "known
// for" ---------------------------------------------------------------
// The Dec 9 re-test found all three in ONE classic game. The scrub
// cannot fact-check the world, so it listens to what the question
// itself says: a "known for" claim its own explanation never
// justifies, and a bare membership question whose explanation
// admits another option is also right. Where the scrub cannot
// verify a fact from the question alone, it drops the question —
// the server refills dropped slots in its top-up loop.

// A question with a custom explanation (the shared q() helper
// writes "The answer is X." — these cases turn on what the
// explanation says).
function qe(
  question: string,
  correctAnswer: string,
  options: string[],
  explanation: string
): ArenaQuestionLike {
  return { question, options, correctAnswer, explanation };
}

// Q10 (Dec 9): "Which of these is a moon of Jupiter?" keyed
// Ganymede while Europa and Callisto — also options — are moons of
// Jupiter too. The explanation concedes it.
const threeMoons = qe(
  "Which of these is a moon of Jupiter?",
  "Ganymede",
  ["Ganymede", "Europa", "Callisto", "Titan"],
  "Ganymede is a moon of Jupiter. Europa and Callisto are also moons of Jupiter."
);
assert.equal(
  isBareMembershipQuestion(threeMoons.question),
  true,
  "'which of these is a moon of Jupiter?' asks for one member with no distinguisher"
);
assert.equal(
  explanationClaimsAnotherOption(threeMoons),
  true,
  "the explanation admits Europa is also a moon of Jupiter"
);
assert.equal(
  repairQuestion(threeMoons),
  null,
  "a question with more than one correct option is dropped, not repaired"
);
assert.equal(
  scrubGameQuestions([threeMoons]).length,
  0,
  "the multiple-correct question never reaches a game"
);

// Q26 (Dec 9): "dwarf planet in the Kuiper Belt" — Pluto, Eris and
// Makemake all qualify, and the explanation says so.
const kuiperDwarf = qe(
  "Which dwarf planet is located in the Kuiper Belt?",
  "Pluto",
  ["Pluto", "Eris", "Makemake", "Ceres"],
  "Pluto is one of several dwarf planets in the Kuiper Belt, including Eris and Makemake."
);
assert.equal(
  explanationClaimsAnotherOption(kuiperDwarf),
  true,
  "the explanation admits Eris and Makemake also qualify"
);
assert.equal(
  repairQuestion(kuiperDwarf),
  null,
  "an ambiguous question with several valid answers is dropped"
);

// Q12 (Dec 9): "Which moon of Saturn is known for its unique ring
// system?" keyed Titan — factually wrong (Titan has no ring
// system) — while its explanation talks about Titan's thick
// atmosphere and never mentions rings.
const titanRings = qe(
  "Which moon of Saturn is known for its unique ring system?",
  "Titan",
  ["Titan", "Rhea", "Iapetus", "Enceladus"],
  "Titan is Saturn's largest moon and is known for its thick orange atmosphere."
);
assert.deepEqual(
  claimedKnownForTrait(titanRings.question),
  ["unique", "ring", "system"],
  "the claimed trait is extracted from the 'known for' wording"
);
assert.equal(
  hasUnsupportedKnownForClaim(titanRings),
  true,
  "the explanation attributes a different 'known for' trait (thick atmosphere) than the question claims (ring system)"
);
assert.equal(
  repairQuestion(titanRings),
  null,
  "a factually wrong 'known for' key is dropped"
);

// Negatives — good questions survive all three checks.
// A "known for" claim its explanation DOES support.
const redPlanet = qe(
  "Which planet is known as the Red Planet?",
  "Mars",
  ["Mars", "Venus", "Jupiter", "Saturn"],
  "Mars is called the Red Planet because iron oxide dust covers its surface."
);
assert.equal(
  hasUnsupportedKnownForClaim(redPlanet),
  false,
  "a supported 'known for' claim survives"
);
assert.equal(
  isBareMembershipQuestion(redPlanet.question),
  false,
  "a 'known as' question is not bare membership — its criterion is the trait"
);
assert.equal(
  scrubGameQuestions([redPlanet]).length,
  1,
  "the Red Planet question survives the scrub"
);
// A superlative question stays fair even when its explanation
// mentions that another option is also a member of the category:
// "largest" singles Ganymede out, so Europa being a moon too is
// not also correct.
const largestMoon = qe(
  "Which is the largest moon of Jupiter?",
  "Ganymede",
  ["Ganymede", "Europa", "Callisto", "Titan"],
  "Ganymede is the largest moon of Jupiter. Europa is also a moon of Jupiter, but it is smaller."
);
assert.equal(
  isBareMembershipQuestion(largestMoon.question),
  false,
  "'largest' is a distinguisher — the question is not bare membership"
);
assert.equal(
  explanationClaimsAnotherOption(largestMoon),
  false,
  "the also-moon mention does not disqualify a superlative question"
);
assert.equal(
  scrubGameQuestions([largestMoon]).length,
  1,
  "the largest-moon question survives"
);
// A well-formed "which of these" whose explanation says the other
// options are NOT members survives: no concession, no drop. (This
// is also the honest limit: a multiple-correct question whose
// explanation never concedes it cannot be caught by a local text
// check — the generation prompt is the defence there.)
const oneMoon = qe(
  "Which of these is a moon of Jupiter?",
  "Ganymede",
  ["Ganymede", "Titan", "Mars", "Venus"],
  "Ganymede is a moon of Jupiter. Titan orbits Saturn, and Mars and Venus are planets, not moons."
);
assert.equal(
  explanationClaimsAnotherOption(oneMoon),
  false,
  "an explanation that rules the other options out is not a concession"
);
assert.equal(
  scrubGameQuestions([oneMoon]).length,
  1,
  "a well-formed 'which of these' survives"
);
// A mixed bank: the three flawed questions drop, the good ones stay.
// (oneMoon is not in this bank: "largest moon of Jupiter" and "a moon
// of Jupiter" share {moon, jupiter} at Jaccard 0.67, so the
// same-fact scrub would drop the second as a near-duplicate — the
// documented conservative direction. Its standalone test above
// proves it survives on its own merits.)
assert.deepEqual(
  scrubGameQuestions([
    threeMoons,
    redPlanet,
    kuiperDwarf,
    largestMoon,
    titanRings,
  ]).map((x) => x.question),
  [
    "Which planet is known as the Red Planet?",
    "Which is the largest moon of Jupiter?",
  ],
  "a mixed bank keeps only the playable questions, in order"
);

console.log("arenaQuestions.test.ts: all assertions passed");
