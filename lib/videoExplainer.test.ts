/**
 * Logic tests for the mini-video rules in lib/videoExplainer.ts:
 * auto-open fires exactly once on the 2nd miss in a module (never
 * twice, dismiss respected), and the 20–45s cap drops whole trailing
 * scenes until the video fits.
 *
 * Run: npx tsc lib/videoExplainer.test.ts --outDir /tmp/videoexplainer-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/videoexplainer-test/videoExplainer.test.js
 * (Plain node:assert, no network, no DB. lib/videoExplainer.ts has
 *  no imports, so no NODE_PATH is needed.)
 */
import assert from "node:assert";
import {
  capMiniVideoScenes,
  dismissMiniVideoAutoOpen,
  emptyMiniVideoAutoOpenState,
  markMiniVideoAutoOpened,
  MINI_VIDEO_AUTO_OPEN_MISSES,
  MINI_VIDEO_MAX_SECONDS,
  MINI_VIDEO_MIN_SECONDS,
  shouldAutoOpenMiniVideo,
  totalVideoSeconds,
  type ExplainerScene,
} from "./videoExplainer";

function scene(words: number): ExplainerScene {
  // ~150 wpm: `words` words speak for words * 0.4s, rounded up.
  return {
    title: "Scene",
    narration: Array(words).fill("word").join(" "),
    onScreenText: "Key phrase",
    visual: "A simple sketch.",
  };
}

// ---------------------------------------------------------------------------
// Auto-open — fires exactly once, on the 2nd miss, never twice,
// dismiss respected.
// ---------------------------------------------------------------------------

assert.strictEqual(
  MINI_VIDEO_AUTO_OPEN_MISSES,
  2,
  "the auto-open threshold is 2 misses in one module"
);

const fresh = emptyMiniVideoAutoOpenState();
assert.deepStrictEqual(
  fresh,
  { dismissed: [], autoOpened: [] },
  "a fresh auto-open state has nothing dismissed or opened"
);

// One miss never opens it.
assert.strictEqual(
  shouldAutoOpenMiniVideo(1, "Module 1", fresh),
  false,
  "one miss does not auto-open the mini-video"
);

// Zero misses never opens it.
assert.strictEqual(
  shouldAutoOpenMiniVideo(0, "Module 1", fresh),
  false,
  "zero misses does not auto-open the mini-video"
);

// The 2nd miss opens it — exactly once.
assert.strictEqual(
  shouldAutoOpenMiniVideo(2, "Module 1", fresh),
  true,
  "the 2nd miss in a module auto-opens the mini-video"
);
assert.strictEqual(
  shouldAutoOpenMiniVideo(3, "Module 1", fresh),
  true,
  "a 3rd miss also qualifies — until the module is marked opened"
);

// Once marked opened, it never fires again for that module, however
// many more misses follow — but other modules are unaffected.
const opened = markMiniVideoAutoOpened(fresh, "Module 1");
assert.strictEqual(
  shouldAutoOpenMiniVideo(5, "Module 1", opened),
  false,
  "after auto-opening once, the same module never auto-opens again"
);
assert.strictEqual(
  shouldAutoOpenMiniVideo(2, "Module 2", opened),
  true,
  "marking one module opened does not block another module"
);
// Marking twice is a no-op (no duplicate keys).
assert.deepStrictEqual(
  markMiniVideoAutoOpened(opened, "Module 1"),
  opened,
  "marking an already-opened module opened changes nothing"
);

// Dismiss: closing the auto-opened video means it never re-opens
// for that module, even on further misses — and again, other
// modules are unaffected.
const dismissed = dismissMiniVideoAutoOpen(fresh, "Module 1");
assert.strictEqual(
  shouldAutoOpenMiniVideo(4, "Module 1", dismissed),
  false,
  "a dismissed module never auto-opens again, however many misses follow"
);
assert.strictEqual(
  shouldAutoOpenMiniVideo(2, "Module 2", dismissed),
  true,
  "dismissing one module does not block another module"
);
assert.deepStrictEqual(
  dismissMiniVideoAutoOpen(dismissed, "Module 1"),
  dismissed,
  "dismissing an already-dismissed module changes nothing"
);

// An empty module key never opens — the key must identify a real
// module, never an empty string.
assert.strictEqual(
  shouldAutoOpenMiniVideo(2, "", fresh),
  false,
  "an empty module key never auto-opens"
);

// The helpers never mutate the state they are given.
const before = emptyMiniVideoAutoOpenState();
markMiniVideoAutoOpened(before, "Module 1");
dismissMiniVideoAutoOpen(before, "Module 2");
assert.deepStrictEqual(
  before,
  { dismissed: [], autoOpened: [] },
  "mark/dismiss return a new state and never mutate the old one"
);

// ---------------------------------------------------------------------------
// 20–45s cap — trailing scenes are dropped whole until it fits.
// ---------------------------------------------------------------------------

assert.strictEqual(MINI_VIDEO_MIN_SECONDS, 20, "mini-video floor is 20s");
assert.strictEqual(MINI_VIDEO_MAX_SECONDS, 45, "mini-video ceiling is 45s");

// A "quick" script at the route's word budget: 3 scenes × 60 words
// = 72s — over the ceiling, so the last scene drops (48s), then
// the next (24s, within range). Two scenes are dropped in total.
const long = [scene(60), scene(60), scene(60)];
assert.strictEqual(totalVideoSeconds(long), 72, "3 × 60-word scenes speak for 72s");
const cappedLong = capMiniVideoScenes(long);
assert.strictEqual(
  cappedLong.totalSeconds,
  24,
  "a 72s mini-video is capped to one 24s scene"
);
assert.strictEqual(cappedLong.dropped, 2, "two trailing scenes were dropped");
assert.strictEqual(
  cappedLong.scenes.length,
  1,
  "only the first scene survives a 72s script"
);

// A video already within 20–45s comes back untouched.
const inRange = [scene(25), scene(25)]; // 10s + 10s = 20s
assert.strictEqual(totalVideoSeconds(inRange), 20, "2 × 25-word scenes speak for 20s");
const cappedInRange = capMiniVideoScenes(inRange);
assert.deepStrictEqual(
  cappedInRange,
  { scenes: inRange, totalSeconds: 20, dropped: 0 },
  "a 20s mini-video is returned unchanged"
);

// Exactly 45s is within range — the ceiling is inclusive.
const exactly45 = [scene(60), scene(52)]; // 24s + 21s = 45s
assert.strictEqual(totalVideoSeconds(exactly45), 45, "24s + 21s is exactly 45s");
assert.strictEqual(
  capMiniVideoScenes(exactly45).dropped,
  0,
  "a 45s mini-video is within range and unchanged"
);

// One scene over the ceiling on its own: sceneDurationSeconds
// already caps a single scene at 45s, so the cap keeps it.
const oneHuge = [scene(200)]; // 200 words → capped at 45s per scene
assert.strictEqual(totalVideoSeconds(oneHuge), 45, "one huge scene is capped at 45s by sceneDurationSeconds");
assert.strictEqual(
  capMiniVideoScenes(oneHuge).scenes.length,
  1,
  "a single over-long scene is kept, never dropped to zero scenes"
);

// A short video is NOT lengthened — there is nothing honest to pad
// it with, so it stays short and the UI shows its real length.
const short = [scene(25)]; // 10s
const cappedShort = capMiniVideoScenes(short);
assert.strictEqual(
  cappedShort.totalSeconds,
  10,
  "a 10s mini-video is not padded up to 20s"
);
assert.strictEqual(cappedShort.dropped, 0, "nothing is dropped from a short video");

// An empty scene list stays empty.
assert.deepStrictEqual(
  capMiniVideoScenes([]),
  { scenes: [], totalSeconds: 0, dropped: 0 },
  "no scenes in means no scenes out"
);

console.log("videoExplainer.test.ts: all assertions passed");

// ---------------------------------------------------------------------------
// Practice problems — one small check after EVERY concept scene
// (Wave 11 Job 3, user Dec 6). A practice scene is tied to its
// concept by conceptId, never appears before the first concept,
// and durations still sum correctly (practice = spoken words +
// answer time).
// ---------------------------------------------------------------------------

import {
  conceptScenes,
  ensurePracticeAfterEachConcept,
  fallbackPracticeForConcept,
  isConceptScene,
  isPracticeScene,
  PRACTICE_ANSWER_SECONDS,
  practiceScenes,
  sceneDurationSeconds,
  validatePracticePlacement,
  visualKindForScene,
  visualStepsForScene,
} from "./videoExplainer";

function conceptScene(title: string, words = 30): ExplainerScene {
  return {
    title,
    narration: Array(words).fill("word").join(" "),
    onScreenText: `Key idea of ${title}`,
    visual: "A simple sketch showing the idea step by step.",
  };
}

function practiceFor(conceptId: string): ExplainerScene {
  return {
    title: "Quick check",
    narration: "Quick check. Which one is right?",
    onScreenText: "Quick check",
    visual: "A question card.",
    kind: "practice",
    conceptId,
    question: "Which one is right?",
    options: ["A", "B", "C"],
    correctAnswer: "B",
    explanation: "B is right because it is the key idea.",
  };
}

// A script with a practice after every concept passes validation.
const goodScript = ensurePracticeAfterEachConcept([
  conceptScene("Photosynthesis"),
  practiceFor("concept-1"),
  conceptScene("Respiration"),
  practiceFor("concept-2"),
]);
assert.deepStrictEqual(
  validatePracticePlacement(goodScript),
  [],
  "a practice after every concept, tied by conceptId, is valid"
);
assert.strictEqual(conceptScenes(goodScript).length, 2, "two concept scenes survive");
assert.strictEqual(practiceScenes(goodScript).length, 2, "two practice scenes survive");
// No practice before the first concept.
assert.strictEqual(
  isConceptScene(goodScript[0]),
  true,
  "the first scene is a concept, never a practice"
);
assert.strictEqual(
  goodScript[1].conceptId,
  goodScript[0].conceptId,
  "the practice after a concept carries that concept's id"
);
assert.strictEqual(
  goodScript[3].conceptId,
  goodScript[2].conceptId,
  "the second practice carries the second concept's id"
);

// A script with NO practice scenes gets one after each concept —
// built only from the concept's own words, never invented.
const bare = ensurePracticeAfterEachConcept([
  conceptScene("Photosynthesis"),
  conceptScene("Respiration"),
]);
assert.strictEqual(bare.length, 4, "two concepts become four scenes: concept, practice, concept, practice");
assert.strictEqual(isPracticeScene(bare[1]), true, "a practice follows the first concept");
assert.strictEqual(isPracticeScene(bare[3]), true, "a practice follows the second concept");
assert.deepStrictEqual(
  validatePracticePlacement(bare),
  [],
  "the filled-in script passes validation"
);
assert.strictEqual(
  bare[1].correctAnswer,
  "Key idea of Photosynthesis",
  "the fallback practice's answer IS the concept's own on-screen text — nothing invented"
);
assert.strictEqual(
  bare[1].options,
  undefined,
  "the fallback is a recall check (no options) — the student answers in their head"
);
assert.strictEqual(
  bare[1].conceptId,
  bare[0].conceptId,
  "the fallback practice is tied to its concept"
);

// A practice tied to the WRONG concept is replaced, never shown.
const wrongTie = ensurePracticeAfterEachConcept([
  conceptScene("Photosynthesis"),
  practiceFor("concept-2"),
]);
assert.strictEqual(
  wrongTie[1].conceptId,
  wrongTie[0].conceptId,
  "a wrong-concept practice is replaced by one tied to the concept just taught"
);
assert.strictEqual(
  wrongTie[1].correctAnswer,
  "Key idea of Photosynthesis",
  "the replacement asks about the concept just taught, not the other one"
);

// A practice before the first concept is dropped.
const leadingPractice = ensurePracticeAfterEachConcept([
  practiceFor("concept-1"),
  conceptScene("Photosynthesis"),
]);
assert.strictEqual(leadingPractice.length, 2, "a leading practice is dropped, the concept keeps its own practice");
assert.strictEqual(isConceptScene(leadingPractice[0]), true, "the script still starts with a concept");
assert.deepStrictEqual(
  validatePracticePlacement(leadingPractice),
  [],
  "the repaired script passes validation"
);

// The raw validator catches each failure mode on unrepaired input.
assert.deepStrictEqual(
  validatePracticePlacement([practiceFor("concept-1"), conceptScene("Photosynthesis")]),
  [
    "a practice scene appears before the first concept scene",
    'concept "Photosynthesis" has no practice scene after it',
  ],
  "the validator flags a practice before the first concept (and the concept left without one)"
);
assert.deepStrictEqual(
  validatePracticePlacement([conceptScene("Photosynthesis")]),
  ['concept "Photosynthesis" has no practice scene after it'],
  "the validator flags a concept with no practice after it"
);
assert.deepStrictEqual(
  validatePracticePlacement([
    { ...conceptScene("Photosynthesis"), conceptId: "concept-1" },
    practiceFor("concept-2"),
  ]),
  ['practice after "Photosynthesis" belongs to "concept-2", not "concept-1"'],
  "the validator flags a practice tied to the wrong concept"
);

// Durations still sum correctly: a practice scene speaks its
// question, then adds the answer time.
const practice = practiceFor("concept-1");
// 7-word narration ("Quick check. Which one is right?") = 3s spoken + 20s to answer.
assert.strictEqual(PRACTICE_ANSWER_SECONDS, 20, "a student gets 20 seconds to answer a practice problem");
assert.strictEqual(
  sceneDurationSeconds(practice.narration, practice),
  3 + PRACTICE_ANSWER_SECONDS,
  "a practice scene lasts its spoken question plus the answer time"
);
assert.strictEqual(
  totalVideoSeconds(goodScript),
  totalVideoSeconds(conceptScenes(goodScript)) + practiceScenes(goodScript).reduce((n, s) => n + sceneDurationSeconds(s.narration, s), 0),
  "the total is still the sum of every scene's duration"
);
// A concept scene's duration is unchanged by the new second argument.
assert.strictEqual(
  sceneDurationSeconds("one two three", { kind: "concept" }),
  3,
  "concept scenes keep the old 3s floor"
);

// The mini-video cap never orphans a practice: dropping from the
// end removes a practice before its concept.
const cappedMixed = capMiniVideoScenes(goodScript);
assert.deepStrictEqual(
  validatePracticePlacement(cappedMixed.scenes),
  [],
  "a capped script still has a practice after every concept it kept"
);

// ---------------------------------------------------------------------------
// Visual representations — every concept scene shows a visual, with
// steps revealed one at a time (Wave 11 Job 3).
// ---------------------------------------------------------------------------

assert.strictEqual(
  visualKindForScene({ ...conceptScene("Water cycle"), visual: "A cycle diagram with arrows going round." }),
  "cycle",
  "a cycle direction draws a cycle visual"
);
assert.strictEqual(
  visualKindForScene({ ...conceptScene("Fractions"), visual: "A worked example: solve 1/2 + 1/4 on the whiteboard." }),
  "formula",
  "a worked example draws the formula layout"
);
assert.strictEqual(
  visualKindForScene({ ...conceptScene("Cats vs dogs"), visual: "Compare the two animals side by side." }),
  "compare",
  "a comparison direction draws the compare layout"
);
assert.strictEqual(
  visualKindForScene(conceptScene("Photosynthesis")),
  "steps",
  "a plain direction falls back to the step chain"
);

const threeSentence = {
  ...conceptScene("Steps"),
  narration: "First the plant takes in sunlight. Then it splits water. Finally it makes sugar.",
};
assert.deepStrictEqual(
  visualStepsForScene(threeSentence),
  [
    "First the plant takes in sunlight.",
    "Then it splits water.",
    "Finally it makes sugar.",
  ],
  "narration splits into one step per sentence, in order, never cut mid-sentence"
);
assert.strictEqual(
  visualStepsForScene(threeSentence).length <= 3,
  true,
  "at most 3 steps — one idea at a time"
);
const oneSentence = { ...conceptScene("One"), narration: "Plants make food from sunlight." };
assert.deepStrictEqual(
  visualStepsForScene(oneSentence),
  ["Plants make food from sunlight."],
  "a one-sentence narration yields one step"
);

console.log("videoExplainer.test.ts: practice + visual assertions passed");

// ---------------------------------------------------------------------------
// Human narration — the script sounds spoken, not read (Wave 17
// Job 2, user Dec 8: "much more human"). Contractions, no stiff
// openers, facts untouched, idempotent.
// ---------------------------------------------------------------------------

import {
  HUMAN_NARRATION_TONE_INSTRUCTION,
  humanizeExplainerScenes,
  humanizeNarration,
} from "./videoExplainer";

assert.ok(
  HUMAN_NARRATION_TONE_INSTRUCTION.includes("contraction"),
  "the tone instruction tells the model to use contractions"
);
assert.ok(
  HUMAN_NARRATION_TONE_INSTRUCTION.includes("'you'"),
  "the tone instruction tells the model to talk to the student directly"
);
assert.ok(
  HUMAN_NARRATION_TONE_INSTRUCTION.includes("age tier"),
  "the tone instruction keeps the age-tier vocabulary — human, not simpler"
);
assert.ok(
  HUMAN_NARRATION_TONE_INSTRUCTION.includes("It is important to note that"),
  "the tone instruction names the stiff opener it forbids"
);

assert.strictEqual(
  humanizeNarration("It is a big idea. You are going to love it. Do not worry."),
  "It's a big idea. You're going to love it. Don't worry.",
  "expansions become contractions — the single biggest 'sounds human' change"
);
assert.strictEqual(
  humanizeNarration("It is important to note that plants do not make food without light. Furthermore, they cannot grow in the dark."),
  "Here's the thing — plants don't make food without light. And they can't grow in the dark.",
  "stiff openers become spoken phrasing, and the contractions follow"
);
assert.strictEqual(
  humanizeNarration("In conclusion, photosynthesis is essential. Therefore, plants need sunlight."),
  "So, to wrap it up, photosynthesis is essential. So plants need sunlight.",
  "a stiff closer and a textbook 'therefore' become spoken transitions"
);
assert.strictEqual(
  humanizeNarration("Plants utilize sunlight. This demonstrates how they grow."),
  "Plants use sunlight. This shows how they grow.",
  "'utilize' and 'demonstrates' become the words a person would say"
);
assert.strictEqual(
  humanizeNarration("Photosynthesis uses 6 water molecules and 6 carbon dioxide molecules to make glucose."),
  "Photosynthesis uses 6 water molecules and 6 carbon dioxide molecules to make glucose.",
  "facts and numbers are never reworded — only the tone changes"
);
assert.strictEqual(
  humanizeNarration(""),
  "",
  "empty narration humanises to empty narration, not a crash"
);
assert.strictEqual(
  humanizeNarration("Let us look at what will happen next."),
  "Let's look at what'll happen next.",
  "'let us' and 'what will' contract too"
);

const flatScript =
  "It is important to note that you will not understand this until you see it. It is not hard, and we are here to help.";
assert.strictEqual(
  humanizeNarration(humanizeNarration(flatScript)),
  humanizeNarration(flatScript),
  "humanising is idempotent — running it over an already-human script changes nothing, so cached scripts can be re-humanised safely"
);

// Only the narration changes — title, on-screen text, visual
// direction, question and answers come back exactly as written.
const scriptScenes = humanizeExplainerScenes([
  {
    title: "Photosynthesis",
    narration: "It is important to note that plants do not eat.",
    onScreenText: "Plants do not eat",
    visual: "A sketch.",
    kind: "concept",
    conceptId: "concept-1",
  },
  {
    title: "Quick check: Photosynthesis",
    narration: "Quick check. What is the key idea?",
    onScreenText: "Quick check",
    visual: "A question card.",
    kind: "practice",
    conceptId: "concept-1",
    question: "What is the key idea?",
    correctAnswer: "Plants do not eat",
    explanation: "Plants do not eat — they make food from sunlight.",
  },
]);
assert.strictEqual(
  scriptScenes[0].narration,
  "Here's the thing — plants don't eat.",
  "a concept scene's narration is humanised"
);
assert.strictEqual(
  scriptScenes[0].onScreenText,
  "Plants do not eat",
  "the on-screen text is NOT contracted — it is the key phrase, not spoken text"
);
assert.strictEqual(
  scriptScenes[0].title,
  "Photosynthesis",
  "the title is untouched"
);
assert.strictEqual(
  scriptScenes[1].narration,
  "Quick check. What's the key idea?",
  "a practice scene's question narration is humanised too — it is spoken aloud"
);
assert.strictEqual(
  scriptScenes[1].question,
  "What is the key idea?",
  "the written question is untouched — only the spoken narration changes"
);
assert.strictEqual(
  scriptScenes[1].correctAnswer,
  "Plants do not eat",
  "the answer is untouched"
);
assert.strictEqual(
  scriptScenes[1].explanation,
  "Plants do not eat — they make food from sunlight.",
  "the explanation is untouched — it is shown, not spoken"
);

console.log("videoExplainer.test.ts: human-narration assertions passed");
