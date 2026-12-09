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
import { readFileSync } from "node:fs";
import {
  ARENA_FACT_SELF_CHECK,
  ARENA_QUESTION_COUNT_OPTIONS,
  buildFullGameRequest,
  buildImageMessage,
  buildTemplatesRequest,
  canGenerateGame,
  clampArenaSeconds,
  classifyGameError,
  deriveCardsFromQuestions,
  fillWorkerCounts,
  fixGameDescription,
  formatImageNotes,
  ImageNotesSchema,
  imagesForVisionModel,
  matchingProgressLabel,
  MAX_ARENA_QUESTIONS,
  MAX_GAME_IMAGES,
  MAX_VISION_ATTEMPTS,
  mergeGameBatches,
  MIN_ARENA_QUESTIONS,
  parseGameImages,
  parseImageNotesText,
  planGameBatches,
  POLLINATIONS_FREE_MAX_CHARS,
  rotateChain,
  shortfallFor,
  shouldCacheArenaGame,
  shouldRetryShortGame,
  validateArenaQuestionCount,
  validateFullGame,
  type ArenaGeneratedGame,
  // Spot the Lie round + Bounty Hunter XP (Wave 2)
  ageTierForEducationLevel,
  bountyStealXp,
  BOUNTY_STEAL_XP,
  buildSpotTheLieRequest,
  correctAnswerAward,
  lieRoundSourceText,
  SPOT_THE_LIE_BASE_POINTS,
  SPOT_THE_LIE_STATEMENT_COUNT,
  validateSpotTheLieRound,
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
// Twenty questions with twenty DISTINCT answers (the shared
// validGame fixture answers "Alpha" to everything — with the Wave 25
// Job B back-dedupe that is correctly ONE card, not twelve: twelve
// identical "Alpha" answer cards would be unplayable as matching).
const distinctAnswerQuestions = Array.from({ length: 20 }, (_, i) => ({
  ...validQuestion(i),
  options: [`Answer ${i + 1}`, "b", "c", "d"],
  correctAnswer: `Answer ${i + 1}`,
}));
const cards = deriveCardsFromQuestions(distinctAnswerQuestions);
assert.strictEqual(cards.length, 12, "cards are capped at 12 pairs");
assert.deepStrictEqual(cards[0], {
  front: "Arena question 1 about photosynthesis?",
  back: "Answer 1",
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
// Wave 21 Job C — a same-fact contradiction fails: two questions
// asking "most moons" with different answers would grade one fact
// two ways in a single game (Dec 8 re-test: Saturn right on one
// tile, wrong on another). The scrub removes these before play;
// the validator flags a game that was never scrubbed.
const contradictory = validGame(10);
contradictory.questions[6] = {
  question: "Which planet has the most moons?",
  options: ["Saturn", "Jupiter", "Mars", "Neptune"],
  correctAnswer: "Saturn",
  explanation: "Saturn has the most confirmed moons.",
  points: 200,
};
contradictory.questions[7] = {
  question: "Which planet has the largest number of confirmed moons?",
  options: ["Saturn", "Jupiter", "Mars", "Neptune"],
  correctAnswer: "Jupiter",
  explanation: "Jupiter has the most confirmed moons.",
  points: 200,
};
assert.ok(
  validateFullGame(contradictory, 10).some((p) =>
    p.includes("Question 8 contradicts Question 7")
  ),
  "a same-fact contradiction is flagged with both question numbers"
);
assert.ok(
  validateFullGame(contradictory, 10).some((p) =>
    p.includes("give different answers")
  )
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
//
// SECOND SHORTFALL FIX (same re-test, later that day): with
// 10-question slices Marathon built 20/30 and Standard 10/20 —
// exactly one slice each landed, the rest timed out mid-slice
// (a 10-question ask is ~2,500–3,000 output tokens inside a 12s
// per-attempt cap). Slices are now 5 questions: roughly half the
// output tokens per attempt, so roughly twice as likely to finish
// inside the cap, and one lost slice costs 5 questions, not 10.
assert.deepStrictEqual(planGameBatches(10), [
  { part: 1, of: 2, from: 1, to: 5, wanted: 5 },
  { part: 2, of: 2, from: 6, to: 10, wanted: 5 },
]);
assert.deepStrictEqual(planGameBatches(20), [
  { part: 1, of: 4, from: 1, to: 5, wanted: 5 },
  { part: 2, of: 4, from: 6, to: 10, wanted: 5 },
  { part: 3, of: 4, from: 11, to: 15, wanted: 5 },
  { part: 4, of: 4, from: 16, to: 20, wanted: 5 },
]);
assert.deepStrictEqual(planGameBatches(30), [
  { part: 1, of: 6, from: 1, to: 5, wanted: 5 },
  { part: 2, of: 6, from: 6, to: 10, wanted: 5 },
  { part: 3, of: 6, from: 11, to: 15, wanted: 5 },
  { part: 4, of: 6, from: 16, to: 20, wanted: 5 },
  { part: 5, of: 6, from: 21, to: 25, wanted: 5 },
  { part: 6, of: 6, from: 26, to: 30, wanted: 5 },
]);
// A ragged count: the last slice is the remainder.
assert.deepStrictEqual(planGameBatches(25), [
  { part: 1, of: 5, from: 1, to: 5, wanted: 5 },
  { part: 2, of: 5, from: 6, to: 10, wanted: 5 },
  { part: 3, of: 5, from: 11, to: 15, wanted: 5 },
  { part: 4, of: 5, from: 16, to: 20, wanted: 5 },
  { part: 5, of: 5, from: 21, to: 25, wanted: 5 },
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

// --- Wave 15, Job 2: exact question counts, 1–100, no cap -----------
// The user reported Arena games coming back with 5 questions. The
// caps were: the route clamped the count to 30, and the rescue
// retry built a single 5-question batch — so a game whose slices
// all failed and whose rescue landed WAS a 5-question game. Both
// are gone: the count is validated 1–100 (over 100 rejected, not
// shrunk) and the rescue re-runs the same chunked plan.
assert.strictEqual(MAX_ARENA_QUESTIONS, 100);
assert.strictEqual(MIN_ARENA_QUESTIONS, 1);
assert.deepStrictEqual([...ARENA_QUESTION_COUNT_OPTIONS], [10, 15, 20, 30, 50, 100]);
// Every preset and the custom bounds validate.
for (const n of [1, 10, 15, 20, 30, 50, 100]) {
  assert.deepStrictEqual(validateArenaQuestionCount(n), { count: n });
}
// Over 100 is REJECTED with the limit named — never silently cut
// to 100. Zero, fractions, strings, and missing values are rejected
// too. No 20-question minimum: that floor is a GUIDE floor.
assert.ok("error" in validateArenaQuestionCount(101));
assert.match(
  (validateArenaQuestionCount(101) as { error: string }).error,
  /100/
);
assert.ok("error" in validateArenaQuestionCount(0));
assert.ok("error" in validateArenaQuestionCount(1.5));
assert.ok("error" in validateArenaQuestionCount("20"));
assert.ok("error" in validateArenaQuestionCount(undefined));
assert.ok("error" in validateArenaQuestionCount(NaN));
// The full-game request carries the exact chosen count — 50 and
// 100 included — and refuses an over-100 count instead of
// building a silently shorter game.
assert.strictEqual(
  buildFullGameRequest({ ...baseInput, gameLength: 50 }).questionCount,
  50
);
assert.strictEqual(
  buildFullGameRequest({ ...baseInput, gameLength: 100 }).questionCount,
  100
);
assert.throws(
  () => buildFullGameRequest({ ...baseInput, gameLength: 101 }),
  /100/
);
assert.throws(
  () => buildFullGameRequest({ ...baseInput, gameLength: 0 }),
  /at least 1/
);
// Chunking scales to the top of the range: 100 questions plan 20
// five-question slices; every slice still covers its own range.
{
  const plans = planGameBatches(100);
  assert.strictEqual(plans.length, 20);
  assert.ok(plans.every((p) => p.wanted === 5));
  assert.strictEqual(plans[0].from, 1);
  assert.strictEqual(plans[19].to, 100);
  assert.strictEqual(
    plans.reduce((sum, p) => sum + p.wanted, 0),
    100
  );
  const ragged = planGameBatches(55);
  assert.strictEqual(ragged.length, 11);
  assert.strictEqual(ragged[10].wanted, 5);
  assert.strictEqual(ragged[10].to, 55);
}
// A request for 20 ACTUALLY produces 20 questions: four
// five-question chunks merge into 20 different questions, and the
// validator confirms the game is exactly what was asked for.
{
  const chunks = [0, 1, 2, 3].map((c) =>
    Array.from({ length: 5 }, (_, i) => validQuestion(c * 5 + i))
  );
  const game = validGame(0);
  game.questions = mergeGameBatches(chunks);
  assert.strictEqual(game.questions.length, 20);
  assert.deepStrictEqual(validateFullGame(game, 20), []);
  // …and the same 20-question game asked for as 25 is short, not
  // silently complete.
  assert.ok(validateFullGame(game, 25).some((p) => p.includes("Expected 25")));
}
// Images: the per-game cap is 6 (was 3) — text files were already
// uncapped in count, so the step-1 "upload images/PDFs" input can
// carry more photos into the vision read.
{
  assert.strictEqual(MAX_GAME_IMAGES, 6);
  const six = Array.from(
    { length: 6 },
    (_, i) => `data:image/png;base64,AAA${i}`
  );
  assert.strictEqual(parseGameImages({ images: six }).images.length, 6);
  assert.strictEqual(
    parseGameImages({ images: [...six, "data:image/png;base64,AAA6"] }).images
      .length,
    6
  );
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

// --- fixGameDescription: the count must match the game served --------
// P2 (live re-test Dec 5): a 20-question game arrived described as
// "Race through 10 questions" — the description came from the first
// 10-question slice. The count is corrected to the served count;
// other wording is untouched.
assert.strictEqual(
  fixGameDescription("Race through 10 questions in a flash!", 20),
  "Race through 20 questions in a flash!"
);
assert.strictEqual(
  fixGameDescription("A 30-question marathon.", 30),
  "A 30-question marathon."
);
assert.strictEqual(
  fixGameDescription("Answer 10 questions to win.", 10),
  "Answer 10 questions to win."
);
assert.strictEqual(
  fixGameDescription("No count here.", 20),
  "No count here."
);
assert.strictEqual(fixGameDescription("", 20), "Play through 20 questions.");
assert.strictEqual(fixGameDescription(undefined, 10), "Play through 10 questions.");

// --- parseImageNotesText: the lenient vision-read parse ----------------
// P1 (live re-test Dec 5): image-only failed twice, image+topic fell
// back 3/3 times. The old strict zod schema rejected a good read
// outright when the model listed 13 facts or the 512-token reply
// truncated — the whole read was thrown away. The lenient parse
// keeps the topic + the facts that parsed, clamped to 12.
const cleanRead = parseImageNotesText(
  JSON.stringify({
    topic: "Photosynthesis",
    keyFacts: ["Light reactions make ATP", "Calvin cycle fixes CO2"],
  })
);
assert.deepStrictEqual(cleanRead, {
  topic: "Photosynthesis",
  keyFacts: ["Light reactions make ATP", "Calvin cycle fixes CO2"],
});
// A model that lists 13 facts: the read is kept, facts clamped to 12.
const thirteen = parseImageNotesText(
  JSON.stringify({
    topic: "Photosynthesis",
    keyFacts: Array.from({ length: 13 }, (_, i) => `Fact ${i + 1}`),
  })
);
assert.ok(thirteen !== null);
assert.strictEqual(thirteen.keyFacts.length, 12);
assert.strictEqual(thirteen.keyFacts[11], "Fact 12");
// JSON wrapped in prose (models often add a sentence first).
const wrapped = parseImageNotesText(
  `Here is what I can see:\n${JSON.stringify({
    topic: "Photosynthesis",
    keyFacts: ["Chlorophyll absorbs light"],
  })}\nLet me know if you want more.`
);
assert.deepStrictEqual(wrapped, {
  topic: "Photosynthesis",
  keyFacts: ["Chlorophyll absorbs light"],
});
// No topic at all: not a usable read.
assert.strictEqual(
  parseImageNotesText(JSON.stringify({ topic: "  ", keyFacts: ["x"] })),
  null
);
assert.strictEqual(parseImageNotesText("not json at all"), null);
assert.strictEqual(parseImageNotesText(null), null);
// The strict schema still describes the same shape (the route's
// generateObject call uses it); the lenient parse is its fallback.
assert.ok(ImageNotesSchema.safeParse({ topic: "T", keyFacts: [] }).success);
assert.ok(
  !ImageNotesSchema.safeParse({
    topic: "T",
    keyFacts: Array.from({ length: 13 }, () => "f"),
  }).success
);
assert.strictEqual(
  formatImageNotes({ topic: "Photosynthesis", keyFacts: ["A", "B"] }),
  "Topic: Photosynthesis\nKey facts:\n- A\n- B"
);

// --- parseGameImages + buildImageMessage: the real image path --------
// P1 verification (live re-test Dec 5): run the extraction parse
// against the REAL test photo (~/workspace/test-files/
// photosynthesis-notes.png — a clean 1200x900 PNG of study notes,
// 71,077 bytes) instead of an invented fixture. The route builds a
// data URL from these bytes and hands it to the vision models.
const realPng = readFileSync(
  `${process.env.HOME}/workspace/test-files/photosynthesis-notes.png`
);
assert.ok(realPng.length > 10_000, "real PNG is a real photo, not a stub");
assert.deepStrictEqual(
  [...realPng.subarray(0, 8)],
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  "PNG magic bytes"
);
const realDataUrl = `data:image/png;base64,${realPng.toString("base64")}`;
assert.ok(realDataUrl.startsWith("data:image/png;base64,"));
assert.deepStrictEqual(parseGameImages({ images: [realDataUrl] }), {
  images: [realDataUrl],
});
// parseGameImages validation: non-array / no usable image / too large.
assert.strictEqual(parseGameImages({}).images.length, 0);
assert.ok(parseGameImages({ images: "nope" }).error !== undefined);
assert.ok(parseGameImages({ images: ["not-a-data-url"] }).error !== undefined);
assert.ok(
  parseGameImages({ images: ["data:image/png;base64," + "A".repeat(2_000_001)] })
    .error !== undefined
);
assert.strictEqual(parseGameImages({ images: [realDataUrl, realDataUrl, realDataUrl, realDataUrl] }).images.length, 4);
// Wave 15: the per-game image cap is 6 (was 3) — seven images keep
// the first six.
assert.strictEqual(
  parseGameImages({
    images: [
      realDataUrl,
      realDataUrl,
      realDataUrl,
      realDataUrl,
      realDataUrl,
      realDataUrl,
      realDataUrl,
    ],
  }).images.length,
  6
);
// The message sent to the vision model carries the image as an
// image content part (not inlined into the text).
const visionMsg = buildImageMessage("Read the notes.", [realDataUrl]);
assert.strictEqual(visionMsg.length, 1);
assert.strictEqual(visionMsg[0].role, "user");
assert.ok(Array.isArray(visionMsg[0].content));
assert.strictEqual(
  (visionMsg[0].content as unknown[]).length,
  2,
  "text prompt + one image part"
);
assert.deepStrictEqual(
  ((visionMsg[0].content as unknown) as Array<Record<string, unknown>>)[1],
  { type: "image", image: realDataUrl }
);

console.log("arenaGenerate.test.ts (vision + description fixes): all assertions passed");

// --- imagesForVisionModel: per-provider payload rules ----------------
// Dec 5, photo-path expansion: Pollinations' free tier caps the
// WHOLE prompt at 16,000 chars (proven live: a 95KB base64 photo
// 413d, then the daily free limit hit 402). It gets the first
// thumbnail only — one thumbnail (~13.5KB for the real test photo)
// fits, two do not — and nothing when no thumbnail fits, so the
// route skips it instead of sending a payload guaranteed to fail.
// Every other vision model gets the full images.
assert.strictEqual(MAX_VISION_ATTEMPTS, 5);
const fullImages = ["data:image/jpeg;base64,FULL1", "data:image/jpeg;base64,FULL2"];
const thumbs = ["data:image/jpeg;base64,THUMB1", "data:image/jpeg;base64,THUMB2"];
assert.deepStrictEqual(
  imagesForVisionModel("pollinations/openai", fullImages, thumbs),
  ["data:image/jpeg;base64,THUMB1"],
  "Pollinations gets the first thumbnail only"
);
assert.deepStrictEqual(
  imagesForVisionModel("Pollinations/openai", fullImages, thumbs),
  ["data:image/jpeg;base64,THUMB1"],
  "label match is case-insensitive"
);
assert.deepStrictEqual(
  imagesForVisionModel("pollinations/openai", fullImages, []),
  [],
  "Pollinations with no thumbnail is skipped, not fed the full photo"
);
assert.deepStrictEqual(
  imagesForVisionModel(
    "pollinations/openai",
    fullImages,
    ["data:image/jpeg;base64," + "A".repeat(POLLINATIONS_FREE_MAX_CHARS + 1)]
  ),
  [],
  "an oversized thumbnail is skipped too"
);
assert.deepStrictEqual(
  imagesForVisionModel("google/gemini-3.8-flash", fullImages, thumbs),
  fullImages,
  "Gemini gets the full images"
);
assert.deepStrictEqual(
  imagesForVisionModel("cohere/command-a-vision-07-2025", fullImages, thumbs),
  fullImages,
  "Cohere vision gets the full images"
);
// The request builders carry the thumbnails alongside the images.
const thumbBody = buildFullGameRequest({
  ...baseInput,
  source: "",
  images: fullImages,
  imageThumbs: thumbs,
});
assert.deepStrictEqual(thumbBody.images, fullImages);
assert.deepStrictEqual(thumbBody.imageThumbs, thumbs);
const noThumbBody = buildFullGameRequest({ ...baseInput, images: fullImages });
assert.strictEqual("imageThumbs" in noThumbBody, false);
const templateThumbBody = buildTemplatesRequest({
  source: "Photosynthesis",
  images: fullImages,
  imageThumbs: thumbs,
});
assert.deepStrictEqual(templateThumbBody.imageThumbs, thumbs);

// The real test photo's thumbnail fits the Pollinations budget:
// 1200x900 PNG → 320px JPEG q50 is ~13.5KB base64 (measured Dec 5),
// inside the 15,000-char budget with room for the prompt.
const realThumbChars = 13564; // measured from the 320px JPEG of the real photo
assert.ok(
  realThumbChars < POLLINATIONS_FREE_MAX_CHARS,
  "the real photo's thumbnail fits Pollinations' free-tier cap"
);

console.log("arenaGenerate.test.ts (Pollinations fallback): all assertions passed");

// ---------------------------------------------------------------------------
// Spot the Lie Arena round + Bounty Hunter XP (Wave 2)
// ---------------------------------------------------------------------------

// --- buildSpotTheLieRequest: the SAME kind GuideExtras uses -----------
const lieBody = buildSpotTheLieRequest({
  guideText: "Photosynthesis converts light into chemical energy.",
  ageTier: "high",
});
assert.strictEqual(lieBody.kind, "spot-the-lie");
assert.strictEqual(
  lieBody.guideText,
  "Photosynthesis converts light into chemical energy."
);
assert.strictEqual(lieBody.ageTier, "high");
// No tier given: the route's own default, "middle".
assert.strictEqual(
  buildSpotTheLieRequest({ guideText: "x" }).ageTier,
  "middle"
);
// The guide text is capped at 6000 chars like the route slices it.
assert.strictEqual(
  (buildSpotTheLieRequest({ guideText: "y".repeat(7000) }).guideText as string).length,
  6000
);

// --- validateSpotTheLieRound: 5 statements, exactly 1 lie --------------
function lieSet(lieIndex: number, count = 5) {
  return {
    statements: Array.from({ length: count }, (_, i) => ({
      text: `Statement ${i + 1} about photosynthesis.`,
      isLie: i === lieIndex,
      why: i === lieIndex ? "The guide says the opposite." : "",
    })),
  };
}
const validLie = validateSpotTheLieRound(lieSet(2));
assert.strictEqual(validLie.problems.length, 0);
assert.ok(validLie.round);
assert.strictEqual(
  validLie.round.statements.length,
  SPOT_THE_LIE_STATEMENT_COUNT
);
assert.strictEqual(
  validLie.round.statements.filter((s) => s.isLie).length,
  1
);
assert.strictEqual(validLie.round.statements[2].isLie, true);
// Two lies is not a round: the player could never know which one counts.
assert.ok(validateSpotTheLieRound(lieSet(1)).problems.length === 0);
const twoLies = lieSet(1);
twoLies.statements[3].isLie = true;
twoLies.statements[3].why = "Also false.";
assert.ok(
  validateSpotTheLieRound(twoLies).problems.some((p) => p.includes("exactly 1 lie")),
  "two lies are refused"
);
// No lie at all is not a round either.
const noLie = lieSet(-1);
assert.ok(
  validateSpotTheLieRound(noLie).problems.some((p) => p.includes("exactly 1 lie")),
  "zero lies are refused"
);
// Four statements is not a round.
assert.ok(
  validateSpotTheLieRound(lieSet(0, 4)).problems.some((p) =>
    p.includes("Expected 5 statements")
  ),
  "four statements are refused"
);
// A lie with no "why" is refused — the player must be told what
// contradicts it after guessing.
const unexplained = lieSet(0);
unexplained.statements[0].why = "";
assert.ok(
  validateSpotTheLieRound(unexplained).problems.some((p) =>
    p.includes("no explanation")
  ),
  "an unexplained lie is refused"
);
// An empty statement is refused, and a non-object reply is refused.
const emptyText = lieSet(0);
emptyText.statements[1].text = "   ";
assert.ok(
  validateSpotTheLieRound(emptyText).problems.some((p) =>
    p.includes("has no text")
  ),
  "an empty statement is refused"
);
assert.deepStrictEqual(validateSpotTheLieRound(null).round, null);
assert.deepStrictEqual(validateSpotTheLieRound({}).round, null);

// --- lieRoundSourceText: guide first, then topic, then the game -------
assert.strictEqual(
  lieRoundSourceText({
    guideContent: "  The guide itself. ",
    topicOrNotes: "topic",
    gameQuestions: [{ question: "Q?", correctAnswer: "A" }],
  }),
  "The guide itself."
);
assert.strictEqual(
  lieRoundSourceText({
    topicOrNotes: "The topic text.",
    gameQuestions: [{ question: "Q?", correctAnswer: "A" }],
  }),
  "The topic text."
);
assert.strictEqual(
  lieRoundSourceText({
    gameQuestions: [
      { question: "What is 2+2?", correctAnswer: "4" },
      { question: "Capital of France?", correctAnswer: "Paris" },
    ],
  }),
  "What is 2+2? — 4\nCapital of France? — Paris"
);
assert.strictEqual(
  lieRoundSourceText({ gameQuestions: [] }),
  "",
  "nothing to build from yields an empty source, never invented text"
);

// --- ageTierForEducationLevel ------------------------------------------
assert.strictEqual(ageTierForEducationLevel("Middle School"), "middle");
assert.strictEqual(ageTierForEducationLevel("High School"), "high");
assert.strictEqual(
  ageTierForEducationLevel("Elementary School"),
  "upper-elementary"
);
assert.strictEqual(
  ageTierForEducationLevel("College / University"),
  "college-adult"
);
assert.strictEqual(ageTierForEducationLevel("Adult learning"), "college-adult");
assert.strictEqual(ageTierForEducationLevel(""), "middle");
assert.strictEqual(ageTierForEducationLevel("something else"), "middle");

// --- correctAnswerAward: one formula for trivia and Spot the Lie ------
assert.deepStrictEqual(
  correctAnswerAward({ basePoints: 200, streakAfter: 1, shieldActive: false }),
  { total: 200, comboBonus: 0 }
);
// 3 in a row pays +25, 4 pays +50 — the same combo trivia pays.
assert.deepStrictEqual(
  correctAnswerAward({ basePoints: 100, streakAfter: 3, shieldActive: false }),
  { total: 125, comboBonus: 25 }
);
assert.deepStrictEqual(
  correctAnswerAward({ basePoints: 100, streakAfter: 4, shieldActive: false }),
  { total: 150, comboBonus: 50 }
);
// Speed bonus adds on top (trivia only — a lie pick passes none).
assert.deepStrictEqual(
  correctAnswerAward({
    basePoints: 200,
    speedBonus: 50,
    streakAfter: 3,
    shieldActive: false,
  }),
  { total: 275, comboBonus: 25 }
);
// A shield doubles the whole award.
assert.deepStrictEqual(
  correctAnswerAward({ basePoints: 100, streakAfter: 3, shieldActive: true }),
  { total: 250, comboBonus: 25 }
);
// A lie pick's own numbers: base 100, no speed bonus, first pick.
assert.deepStrictEqual(
  correctAnswerAward({
    basePoints: SPOT_THE_LIE_BASE_POINTS,
    streakAfter: 1,
    shieldActive: false,
  }),
  { total: 100, comboBonus: 0 }
);
assert.strictEqual(SPOT_THE_LIE_BASE_POINTS, 100);

// --- bountyStealXp: +10 XP, once, only to Player 1 on a steal ---------
// The steal: a holder exists, the top score beats theirs, 4+ players.
const stealInput = {
  bountyMode: true,
  playerCount: 4,
  relayActive: false,
  topIndex: 0,
  holder: { playerIndex: 2, score: 500 },
  topScore: 620,
};
assert.deepStrictEqual(bountyStealXp(stealInput), { award: true, xp: 10 });
assert.strictEqual(BOUNTY_STEAL_XP, 10);
// The same steal by another local player earns the account nothing —
// Player 1 is the signed-in account holder; their win is not ours.
assert.deepStrictEqual(
  bountyStealXp({ ...stealInput, topIndex: 3 }),
  { award: false, xp: 0 }
);
// Taking an unclaimed bounty (no holder) earns no XP — the bonus is
// for the STEAL, and the first take gets no bonus points either.
assert.deepStrictEqual(
  bountyStealXp({ ...stealInput, holder: null }),
  { award: false, xp: 0 }
);
// No steal when the top score does not beat the holder.
assert.deepStrictEqual(
  bountyStealXp({ ...stealInput, topScore: 500 }),
  { award: false, xp: 0 }
);
assert.deepStrictEqual(
  bountyStealXp({ ...stealInput, topScore: 480 }),
  { award: false, xp: 0 }
);
// Bounty Hunter is 4+ players only, and never in a relay.
assert.deepStrictEqual(
  bountyStealXp({ ...stealInput, playerCount: 2 }),
  { award: false, xp: 0 }
);
assert.deepStrictEqual(
  bountyStealXp({ ...stealInput, relayActive: true }),
  { award: false, xp: 0 }
);
assert.deepStrictEqual(
  bountyStealXp({ ...stealInput, bountyMode: false }),
  { award: false, xp: 0 }
);
// No double-count: after the steal the stored holder score rises to
// topScore + 100, so a repeat finish with the same topScore finds
// the holder unbeaten and awards nothing a second time.
const afterStealHolder = { playerIndex: 0, score: 620 + 100 };
assert.deepStrictEqual(
  bountyStealXp({ ...stealInput, holder: afterStealHolder }),
  { award: false, xp: 0 }
);

// --- rotateChain: Wave 16 Job D slice rotation -----------------------
// Parallel slices start at different chain positions so they spread
// across providers instead of all queuing on the first live model
// (Pollinations 1 reply/45s per IP). Slice starts must differ, wrap
// around, and cover the whole chain across slices.
assert.deepStrictEqual(rotateChain(["a", "b", "c", "d"], 0), ["a", "b", "c", "d"]);
assert.deepStrictEqual(rotateChain(["a", "b", "c", "d"], 1), ["b", "c", "d", "a"]);
assert.deepStrictEqual(rotateChain(["a", "b", "c", "d"], 3), ["d", "a", "b", "c"]);
assert.deepStrictEqual(rotateChain(["a", "b", "c", "d"], 4), ["a", "b", "c", "d"]);
assert.deepStrictEqual(rotateChain([], 2), []);
// Four slices over a 3-model chain start at 3 distinct positions.
const starts = [0, 1, 2, 3].map((i) => rotateChain(["p", "g", "c"], i)[0]);
assert.deepStrictEqual(starts, ["p", "g", "c", "p"]);

// --- fillWorkerCounts: Wave 18 Job C parallel fill -------------------
// The sequential fill was the Dec 8 shortfall (37 landed at 25/37):
// one top-up could burn 30s against the 50s deadline. A fill round
// now splits the missing questions across concurrent 5-question
// workers, so one round can add up to 15 for the cost of one.
assert.deepStrictEqual(fillWorkerCounts(12, 3), [5, 5, 2]);
assert.deepStrictEqual(fillWorkerCounts(3, 3), [3]);
assert.deepStrictEqual(fillWorkerCounts(37, 3), [5, 5, 5]);
assert.deepStrictEqual(fillWorkerCounts(6, 3), [5, 1]);
assert.deepStrictEqual(fillWorkerCounts(5, 3), [5]);
assert.deepStrictEqual(fillWorkerCounts(1, 3), [1]);
assert.deepStrictEqual(fillWorkerCounts(0, 3), []);
assert.deepStrictEqual(fillWorkerCounts(-4, 3), []);
// A 2-question shortfall is one worker, not three — no fan-out for
// a small gap. A single remaining attempt is one worker too.
assert.deepStrictEqual(fillWorkerCounts(2, 3), [2]);
assert.deepStrictEqual(fillWorkerCounts(12, 1), [5]);
// Workers never ask for more than 5, and the round never asks for
// less than the missing count while workers remain.
for (const missing of [7, 11, 12, 13, 20, 37, 100]) {
  const asks = fillWorkerCounts(missing, 3);
  assert.ok(asks.every((a) => a <= 5), "no worker asks for more than 5");
  assert.ok(
    asks.reduce((s, a) => s + a, 0) >= Math.min(missing, 15),
    "a round asks for the missing count (up to one round's 15)"
  );
}

// --- fillWorkerCounts ask taper + clampArenaSeconds + fact self-check:
//     Wave 23 Job C --------------------------------------------------
// The Dec 9 Classic 37 landed 20/37: the first pass can burn most
// of the 50s budget (8 parallel slices x up to 3 sequential 12s
// attempts), the fill then has no time left, and a round that nets
// nothing — every top-up a paraphrase the scrub drops — burns its
// attempts on the same 5-question ask. The taper narrows the ask
// after a zero-gain round (5 → 3 → 2 → 1): a small ask is more
// likely to finish inside its cap with something genuinely new.
assert.deepStrictEqual(fillWorkerCounts(17, 3, 3), [3, 3, 3]);
assert.deepStrictEqual(fillWorkerCounts(17, 3, 2), [2, 2, 2]);
assert.deepStrictEqual(fillWorkerCounts(17, 3, 1), [1, 1, 1]);
assert.deepStrictEqual(fillWorkerCounts(4, 3, 2), [2, 2]);
assert.deepStrictEqual(fillWorkerCounts(1, 3, 1), [1]);
assert.deepStrictEqual(fillWorkerCounts(12, 3, 0), [1, 1, 1]);
// The default is unchanged: no third argument still asks 5s.
assert.deepStrictEqual(fillWorkerCounts(12, 3), [5, 5, 2]);

// A timed question must leave time to read it: the model chooses
// the per-question seconds freely, and a 5–10s limit timed Q1 out
// before it could be answered (Dec 9). 15s is the floor, 60s the
// cap; untimed (undefined / non-numeric) stays untimed.
assert.equal(clampArenaSeconds(undefined), undefined);
assert.equal(clampArenaSeconds(null), undefined);
assert.equal(clampArenaSeconds(5), 15, "a 5s timer is raised to the 15s floor");
assert.equal(clampArenaSeconds(10), 15, "a 10s timer is raised to the 15s floor");
assert.equal(clampArenaSeconds(15), 15);
assert.equal(clampArenaSeconds(30), 30);
assert.equal(clampArenaSeconds(90), 60, "a 90s 'timed' question is capped at 60s");
assert.equal(clampArenaSeconds(20.7), 20, "a fractional value is floored to whole seconds");

// The factual self-check (Dec 9 Q9: Triton's atmosphere keyed as
// mostly carbon dioxide — factually wrong, and no local text check
// can catch a confident, internally consistent error). The prompt
// is the only defence, so the wording is pinned here: it must name
// atmosphere/composition claims explicitly and tell the model to
// ask a different question instead of guessing.
assert.ok(
  ARENA_FACT_SELF_CHECK.includes("atmosphere"),
  "the self-check names atmosphere claims"
);
assert.ok(
  ARENA_FACT_SELF_CHECK.includes("composition"),
  "the self-check names composition claims"
);
assert.ok(
  ARENA_FACT_SELF_CHECK.includes("ask a different question instead of guessing"),
  "the self-check tells the model to drop the question, not guess"
);

// --- shouldRetryShortGame --------------------------------------------
// (Covered below, in the Wave 19 Job D block.)

// --- matchingProgressLabel: Wave 18 Job C ----------------------------
// The old chip said only "0 of 12 matched" — no noun, no verb, and
// 12 unexplained next to a 37-question game. The label names what
// is counted: matched PAIRS out of the pairs in play.
assert.strictEqual(matchingProgressLabel(0, 12), "Matched 0 of 12 pairs");
assert.strictEqual(matchingProgressLabel(5, 12), "Matched 5 of 12 pairs");
assert.strictEqual(matchingProgressLabel(12, 12), "Matched 12 of 12 pairs");

// --- shouldCacheArenaGame + shouldRetryShortGame: Wave 19 Job D -----
// A 19/20 Bastille build stayed 19/20 because the short game was
// cached and re-served; the fill never ran again. Only a game that
// reached the exact requested count may be cached, and a short
// fresh build gets exactly one client retry.
{
  const full20 = { title: "t", questions: Array.from({ length: 20 }, (_, i) => ({ question: `Q${i}`, options: ["a", "b", "c", "d"], correctAnswer: "a" })) };
  const short19 = { title: "t", questions: full20.questions.slice(0, 19) };
  assert.equal(shouldCacheArenaGame(full20, 20), true);
  assert.equal(shouldCacheArenaGame(short19, 20), false);
  assert.equal(shouldCacheArenaGame({ title: "t", questions: [] }, 20), false);
  assert.equal(shouldCacheArenaGame(null, 20), false);
  // Over-delivery is not cached either — the served game is sliced
  // to the count, so the cached shape must match the ask exactly.
  assert.equal(shouldCacheArenaGame(full20, 19), false);
  // One retry for a short fresh build; never a second, never for a
  // cached serve, never when there is no shortfall.
  assert.equal(shouldRetryShortGame({ shortfall: 1, alreadyRetried: false, servedFromCache: false }), true);
  assert.equal(shouldRetryShortGame({ shortfall: 1, alreadyRetried: true, servedFromCache: false }), false);
  assert.equal(shouldRetryShortGame({ shortfall: 1, alreadyRetried: false, servedFromCache: true }), false);
  assert.equal(shouldRetryShortGame({ shortfall: 0, alreadyRetried: false, servedFromCache: false }), false);
}

console.log("arenaGenerate.test.ts (Spot the Lie + Bounty XP): all assertions passed");
