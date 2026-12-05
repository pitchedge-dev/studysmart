/**
 * Regression tests for the Dec 5 Battle Arena full-generation fix:
 *  - lib/arenaGenerate.ts — "Generate Game" asks /api/generate-game
 *    for the FULL game (step=full, exact question count for the
 *    chosen length), not just template ideas; a generated game is
 *    checked against what was requested (exact count, 4 distinct
 *    options, correct answer among them, explanation, points, no
 *    repeats); cards are derived from the generated questions so
 *    matching/flashcards always play.
 * Run: npx tsc lib/arenaGenerate.test.ts --outDir /tmp/arenaGenerate-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/arenaGenerate-test/arenaGenerate.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  buildFullGameRequest,
  buildTemplatesRequest,
  canGenerateGame,
  classifyGameError,
  deriveCardsFromQuestions,
  mergeGameBatches,
  planGameBatches,
  shortfallFor,
  validateFullGame,
  type ArenaGeneratedGame,
} from "./arenaGenerate";

// --- buildFullGameRequest: the setup flow asks for a FULL game --------
const baseInput = {
  source: "Photosynthesis",
  gameLength: 20 as const,
  playerCount: 1,
  topicType: "Biology",
  educationLevel: "High School",
  testTiming: "In a week",
  studyHours: "1 hour",
  includeQuiz: true,
  includeConcepts: true,
};
const fullBody = buildFullGameRequest(baseInput);
// The request is step=full — NOT templates — with the exact count
// for the chosen length. This is the test the Dec 5 re-test failed:
// "Generate Game" only ever asked for ideas.
assert.strictEqual(fullBody.step, "full");
assert.strictEqual(fullBody.questionCount, 20);
assert.strictEqual(fullBody.topicOrNotes, "Photosynthesis");
assert.strictEqual(fullBody.playerCount, 1);
assert.strictEqual(fullBody.educationLevel, "High School");
// No template is sent when the student did not pick one.
assert.strictEqual("chosenTemplate" in fullBody, false);
// Blitz is a play mode, not a different game — it is never sent.
assert.strictEqual("blitz" in buildFullGameRequest({ ...baseInput, blitz: true }), false);
// The count follows the length chosen: Quick 10, Standard 20,
// Marathon 30 — never a fixed short set.
assert.strictEqual(
  buildFullGameRequest({ ...baseInput, gameLength: 10 }).questionCount,
  10
);
assert.strictEqual(
  buildFullGameRequest({ ...baseInput, gameLength: 30 }).questionCount,
  30
);
// Images ride along when attached (Batch 1 upload path).
assert.deepStrictEqual(
  buildFullGameRequest({ ...baseInput, images: ["data:image/png;base64,AAA"] }).images,
  ["data:image/png;base64,AAA"]
);
assert.strictEqual("images" in buildFullGameRequest(baseInput), false);
// The secondary path still asks for templates — and only templates.
const templatesBody = buildTemplatesRequest({
  source: "Photosynthesis",
  educationLevel: "High School",
  includeQuiz: true,
  includeConcepts: true,
});
assert.strictEqual(templatesBody.step, "templates");
assert.strictEqual("questionCount" in templatesBody, false);
// A picked template is carried through on the full-game request.
assert.deepStrictEqual(
  buildFullGameRequest({
    ...baseInput,
    chosenTemplate: { title: "Photosynthesis Pair-Up", gameType: "matching" },
  }).chosenTemplate,
  { title: "Photosynthesis Pair-Up", gameType: "matching" }
);

// --- mergeGameBatches: chunked batches make one game, no repeats -----
function validQuestion(i: number) {
  return {
    question: `Arena question ${i + 1} about photosynthesis?`,
    options: ["Alpha", "Beta", "Gamma", "Delta"],
    correctAnswer: "Alpha",
    explanation: `Explanation ${i + 1}.`,
    points: 200,
  };
}
function validGame(n: number): ArenaGeneratedGame {
  return {
    title: "Photosynthesis Race",
    gameType: "quiz race",
    questions: Array.from({ length: n }, (_, i) => validQuestion(i)),
  };
}
const batch1 = Array.from({ length: 10 }, (_, i) => validQuestion(i));
const batch2 = [
  ...Array.from({ length: 10 }, (_, i) => validQuestion(10 + i)),
  validQuestion(3), // a repeat of a batch-1 question, rephrased identically
];
const merged = mergeGameBatches([batch1, batch2]);
assert.strictEqual(merged.length, 20);
assert.strictEqual(
  new Set(merged.map((q) => q.question)).size,
  20,
  "no repeated question survives the merge"
);

// --- deriveCardsFromQuestions: every mode plays from the set --------
const cards = deriveCardsFromQuestions(validGame(20).questions);
assert.strictEqual(cards.length, 12, "cards are capped at 12 pairs");
assert.deepStrictEqual(cards[0], {
  front: "Arena question 1 about photosynthesis?",
  back: "Alpha",
});
assert.strictEqual(deriveCardsFromQuestions([]).length, 0);
assert.strictEqual(
  deriveCardsFromQuestions([
    validQuestion(0),
    { ...validQuestion(0), correctAnswer: "Beta" },
  ]).length,
  1,
  "a repeated question never makes a duplicate card"
);

// --- validateFullGame: the exact-count / 4-option / answer checks ----
// A full, valid game passes with no problems — for every length.
for (const n of [10, 20, 30] as const) {
  assert.deepStrictEqual(validateFullGame(validGame(n), n), []);
}
// Short: a 17-question game for a Marathon 30 is a problem, and the
// shortfall says exactly how many are missing.
const shortGame = validGame(17);
assert.deepStrictEqual(validateFullGame(shortGame, 30), [
  "Expected 30 questions, got 17.",
]);
assert.strictEqual(shortfallFor(shortGame, 30), 13);
assert.strictEqual(shortfallFor(validGame(30), 30), 0);
// A question with only 3 options fails.
const threeOptions = validGame(10);
threeOptions.questions[0] = {
  ...threeOptions.questions[0],
  options: ["Alpha", "Beta", "Gamma"],
};
assert.ok(
  validateFullGame(threeOptions, 10).some((p) =>
    p.includes("has 3 options, not 4")
  )
);
// Duplicate options fail.
const dupOptions = validGame(10);
dupOptions.questions[1] = {
  ...dupOptions.questions[1],
  options: ["Alpha", "Alpha", "Gamma", "Delta"],
};
assert.ok(
  validateFullGame(dupOptions, 10).some((p) =>
    p.includes("has duplicate options")
  )
);
// A correct answer that is not one of the options fails.
const badAnswer = validGame(10);
badAnswer.questions[2] = {
  ...badAnswer.questions[2],
  correctAnswer: "Not listed",
};
assert.ok(
  validateFullGame(badAnswer, 10).some((p) =>
    p.includes("is not one of its options")
  )
);
// A repeated question fails.
const repeated = validGame(10);
repeated.questions[3] = { ...repeated.questions[0] };
assert.ok(
  validateFullGame(repeated, 10).some((p) =>
    p.includes("repeats an earlier question")
  )
);
// No explanation / no points fail.
const noExplain = validGame(10);
delete (noExplain.questions[4] as { explanation?: string }).explanation;
assert.ok(
  validateFullGame(noExplain, 10).some((p) => p.includes("no explanation"))
);
const noPoints = validGame(10);
delete (noPoints.questions[5] as { points?: number }).points;
assert.ok(
  validateFullGame(noPoints, 10).some((p) => p.includes("no points value"))
);
// No game at all fails.
assert.deepStrictEqual(validateFullGame(null, 20), ["No game was returned."]);

// --- planGameBatches: the Marathon 30 fix ------------------------------
// The Dec 5 live re-test failed Marathon 30 twice: the route built
// 3 sequential 10-question batches, each trying up to 5 models at
// 15s apiece — far past Vercel's 60s function limit — so the
// function died and the student got a generic error and no game.
// The route now builds these slices IN PARALLEL (Promise.allSettled)
// behind one shared deadline and merges them in part order.
assert.deepStrictEqual(planGameBatches(10), [
  { part: 1, of: 1, from: 1, to: 10, wanted: 10 },
]);
assert.deepStrictEqual(planGameBatches(20), [
  { part: 1, of: 2, from: 1, to: 10, wanted: 10 },
  { part: 2, of: 2, from: 11, to: 20, wanted: 10 },
]);
assert.deepStrictEqual(planGameBatches(30), [
  { part: 1, of: 3, from: 1, to: 10, wanted: 10 },
  { part: 2, of: 3, from: 11, to: 20, wanted: 10 },
  { part: 3, of: 3, from: 21, to: 30, wanted: 10 },
]);
// A ragged count: the last slice is the remainder.
assert.deepStrictEqual(planGameBatches(25), [
  { part: 1, of: 3, from: 1, to: 10, wanted: 10 },
  { part: 2, of: 3, from: 11, to: 20, wanted: 10 },
  { part: 3, of: 3, from: 21, to: 25, wanted: 5 },
]);
// Every slice covers its own range, none overlap, none are empty.
for (const n of [1, 7, 10, 11, 19, 20, 21, 29, 30]) {
  const plans = planGameBatches(n);
  assert.strictEqual(
    plans.reduce((sum, p) => sum + p.wanted, 0),
    n,
    `slices cover all ${n} questions`
  );
  assert.ok(plans.every((p) => p.wanted > 0 && p.from <= p.to));
  assert.strictEqual(plans[plans.length - 1].to, n);
}

// --- canGenerateGame: the image-only failure ---------------------------
// The Dec 5 live re-test: clearing the topic textbox disabled
// Generate Game, 60-Second Blitz and Browse ideas, so a photo of
// notes on its own could never drive a game. A topic OR at least one
// attached image is enough.
assert.strictEqual(
  canGenerateGame({ topic: "Photosynthesis", imageCount: 0 }),
  true,
  "topic only"
);
assert.strictEqual(
  canGenerateGame({ topic: "", imageCount: 1 }),
  true,
  "photo alone is enough"
);
assert.strictEqual(
  canGenerateGame({ topic: "   ", imageCount: 2 }),
  true,
  "whitespace topic + photos"
);
assert.strictEqual(
  canGenerateGame({ topic: "", imageCount: 0 }),
  false,
  "neither topic nor photo"
);
assert.strictEqual(
  canGenerateGame({ topic: "   ", imageCount: 0 }),
  false,
  "whitespace topic alone is not a topic"
);

// --- classifyGameError: specific errors, not one generic line ----------
// A timeout is a timeout (and the route's own "deadline reached"
// marker counts as one); a 429/overload is overloaded; anything else
// is a provider failure.
assert.strictEqual(
  classifyGameError(Object.assign(new Error("The operation timed out"), { name: "TimeoutError" })),
  "timeout"
);
assert.strictEqual(
  classifyGameError(new Error("Game build deadline reached")),
  "timeout"
);
assert.strictEqual(
  classifyGameError(new Error("aborted")),
  "timeout"
);
assert.strictEqual(
  classifyGameError(new Error("429 Too Many Requests")),
  "overloaded"
);
assert.strictEqual(
  classifyGameError(new Error("The model is overloaded. Please try again later.")),
  "overloaded"
);
assert.strictEqual(
  classifyGameError(new Error("Something unexpected happened")),
  "provider"
);
assert.strictEqual(classifyGameError(null), "provider");

// --- buildFullGameRequest: an image-only game is well-formed ----------
// The route accepts images-only (topic falls back to the attached
// images); the request body must carry the images and the step=full
// marker even when the topic is empty.
const imageOnlyBody = buildFullGameRequest({
  ...baseInput,
  source: "",
  images: ["data:image/jpeg;base64,/9j/4AAQSkZJRg=="],
});
assert.strictEqual(imageOnlyBody.step, "full");
assert.strictEqual(imageOnlyBody.questionCount, 20);
assert.deepStrictEqual(imageOnlyBody.images, [
  "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
]);

console.log("arenaGenerate.test.ts: all assertions passed");
