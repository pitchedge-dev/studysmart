/**
 * Logic tests for the realistic-voice ranking in lib/explainerVoice.ts
 * (Wave 11 Job 3): a natural/neural voice beats the browser default,
 * Google US English beats a generic voice, and the honest label never
 * claims a human voice the device does not have.
 *
 * Run: npx tsx lib/explainerVoice.test.ts
 * (Plain node:assert, no network, no DB, no browser — the voices
 * here are plain objects in the VoiceLike shape.)
 */
import assert from "node:assert";
import {
  describeVoiceChoice,
  isNaturalVoice,
  naturalVoiceSettings,
  pickBestVoice,
  rankVoices,
  scoreVoice,
  SPEECH_PAUSE_BETWEEN_SENTENCES_MS,
  splitNarrationForSpeech,
  voiceRowState,
  type VoiceLike,
} from "./explainerVoice";

function voice(partial: Partial<VoiceLike> & { name: string }): VoiceLike {
  return { lang: "en-US", localService: true, default: false, ...partial };
}

const googleUS = voice({ name: "Google US English" });
const microsoftNatural = voice({
  name: "Microsoft Aria Online (Natural) - English (United States)",
});
const genericDefault = voice({ name: "English", default: true });
const compactRobot = voice({ name: "Compact English Robot", default: false });
const frenchNatural = voice({ name: "Thomas Natural", lang: "fr-FR" });

// ---------------------------------------------------------------------------
// Ranking — natural/neural beats default, Google US English beats generic.
// ---------------------------------------------------------------------------

assert.ok(
  scoreVoice(microsoftNatural) > scoreVoice(genericDefault),
  "a Microsoft natural voice outranks the browser default"
);
assert.ok(
  scoreVoice(googleUS) > scoreVoice(genericDefault),
  "Google US English outranks the browser default"
);
assert.ok(
  scoreVoice(googleUS) > scoreVoice(compactRobot),
  "Google US English outranks a compact voice"
);
assert.ok(
  scoreVoice(frenchNatural) < scoreVoice(genericDefault),
  "a French voice, however natural, loses to an English voice for English narration"
);

assert.strictEqual(
  pickBestVoice([genericDefault, microsoftNatural, googleUS]),
  microsoftNatural,
  "the best voice wins no matter what order the browser lists them in"
);
assert.strictEqual(
  pickBestVoice([genericDefault, googleUS]),
  googleUS,
  "Google US English wins when no natural-named voice exists"
);
assert.strictEqual(
  pickBestVoice([genericDefault]),
  genericDefault,
  "with only the default voice, it is picked — honestly, not faked"
);
assert.strictEqual(pickBestVoice([]), null, "no voices means no voice, not a crash");

// Ranking is stable and never mutates the input.
const input = [genericDefault, googleUS, microsoftNatural];
const ranked = rankVoices(input);
assert.deepStrictEqual(
  ranked,
  [microsoftNatural, googleUS, genericDefault],
  "rankVoices returns best-first"
);
assert.deepStrictEqual(
  input,
  [genericDefault, googleUS, microsoftNatural],
  "rankVoices never mutates the browser's voice list"
);

// ---------------------------------------------------------------------------
// Natural detection + settings.
// ---------------------------------------------------------------------------

assert.strictEqual(isNaturalVoice(microsoftNatural), true, "a natural-named voice counts as natural");
assert.strictEqual(isNaturalVoice(googleUS), true, "Google US English counts as natural");
assert.strictEqual(isNaturalVoice(genericDefault), false, "the flat default voice is not natural");
assert.strictEqual(isNaturalVoice(compactRobot), false, "a compact voice is not natural");

assert.deepStrictEqual(
  naturalVoiceSettings(microsoftNatural),
  { rate: 1, pitch: 1 },
  "a natural voice plays at its own pace — slowing it would make it sound less human"
);
assert.deepStrictEqual(
  naturalVoiceSettings(genericDefault),
  { rate: 0.92, pitch: 1 },
  "a flat default voice is slowed slightly so its words stay clear"
);
assert.deepStrictEqual(
  naturalVoiceSettings(null),
  { rate: 0.92, pitch: 1 },
  "no voice still returns a safe setting"
);

// ---------------------------------------------------------------------------
// Honest label — never claims a human voice the device lacks.
// ---------------------------------------------------------------------------

assert.ok(
  describeVoiceChoice(microsoftNatural).includes("most natural voice"),
  "a natural voice is labelled as the browser's most natural"
);
assert.ok(
  describeVoiceChoice(microsoftNatural).includes("Microsoft Aria Online (Natural)"),
  "the label names the voice actually speaking"
);
assert.ok(
  describeVoiceChoice(genericDefault).includes("no natural voice on this device"),
  "a default voice is labelled honestly — no human voice is claimed"
);
assert.ok(
  describeVoiceChoice(null).includes("silently"),
  "no voice at all is labelled as silent, not as a voice"
);

// ---------------------------------------------------------------------------
// Voice row state (Wave 12 Fix 5) — the player row is never silently
// absent: picker when there is a choice, single name when there is
// one voice, honest notes otherwise.
// ---------------------------------------------------------------------------

assert.deepStrictEqual(
  voiceRowState(false, false, []),
  { kind: "unsupported" },
  "no speech synthesis at all reports unsupported, whatever the voices list says"
);
assert.deepStrictEqual(
  voiceRowState(true, false, []),
  { kind: "loading" },
  "voices not yet reported means still loading, not 'none'"
);
assert.deepStrictEqual(
  voiceRowState(true, false, [googleUS]),
  { kind: "loading" },
  "a voice list that arrived before voiceschanged still counts as loading"
);
assert.deepStrictEqual(
  voiceRowState(true, true, []),
  { kind: "none" },
  "voices finished loading and there are none — reported as none, not a picker"
);
assert.deepStrictEqual(
  voiceRowState(true, true, [googleUS]),
  { kind: "single", voice: googleUS },
  "one voice is shown by name — a one-option dropdown would be a fake choice"
);

const sixth = voice({ name: "Zira" });
const seventh = voice({ name: "David" });
const rowChoice = voiceRowState(true, true, [
  genericDefault,
  compactRobot,
  googleUS,
  microsoftNatural,
  sixth,
  seventh,
]);
assert.strictEqual(rowChoice.kind, "choice", "several voices means a real picker");
if (rowChoice.kind === "choice") {
  assert.deepStrictEqual(
    rowChoice.voices.map((v) => v.name),
    [
      "Microsoft Aria Online (Natural) - English (United States)",
      "Google US English",
      "Zira",
      "David",
      "English",
    ],
    "the picker lists the best voices first and at most five — the compact robot voice is cut"
  );
}

console.log("explainerVoice.test.ts: all assertions passed");

// ---------------------------------------------------------------------------
// Spoken delivery — sentence chunks + a real pause between ideas
// (Wave 17 Job 2). One long utterance is read as a flat run-on;
// the player speaks one chunk at a time instead.
// ---------------------------------------------------------------------------

assert.deepStrictEqual(
  splitNarrationForSpeech("First the plant takes in sunlight. Then it splits water. Finally it makes sugar."),
  [
    "First the plant takes in sunlight.",
    "Then it splits water.",
    "Finally it makes sugar.",
  ],
  "narration splits into one spoken chunk per sentence"
);
assert.deepStrictEqual(
  splitNarrationForSpeech("Plants make food from sunlight."),
  ["Plants make food from sunlight."],
  "a one-sentence narration is a single chunk"
);
assert.deepStrictEqual(
  splitNarrationForSpeech("Wait — really? Yes! It works."),
  ["Wait — really?", "Yes!", "It works."],
  "questions and exclamations end a chunk too"
);
assert.deepStrictEqual(
  splitNarrationForSpeech("Think about it… then try it yourself."),
  ["Think about it…", "then try it yourself."],
  "an ellipsis is a pause, so it ends a chunk"
);
assert.deepStrictEqual(
  splitNarrationForSpeech("It needs light; it also needs water."),
  ["It needs light;", "it also needs water."],
  "a semicolon is a pause too, so it splits there"
);
assert.deepStrictEqual(splitNarrationForSpeech(""), [], "empty narration has no chunks");
assert.deepStrictEqual(
  splitNarrationForSpeech("   "),
  [],
  "whitespace-only narration has no chunks"
);
assert.deepStrictEqual(
  splitNarrationForSpeech("One idea.  Two spaces after the first."),
  ["One idea.", "Two spaces after the first."],
  "extra spaces between sentences never produce an empty chunk"
);

assert.strictEqual(
  SPEECH_PAUSE_BETWEEN_SENTENCES_MS,
  300,
  "the beat between spoken ideas is 300ms — a breath, not a wait"
);
assert.ok(
  SPEECH_PAUSE_BETWEEN_SENTENCES_MS > 0,
  "the pause is a real gap, never zero"
);

console.log("explainerVoice.test.ts: speech-chunk assertions passed");
