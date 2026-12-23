/**
 * Logic tests for the Psychology-of-People video style layer
 * (Wave 41 Job B, lib/videoStyle.ts): script shape
 * hook → teach → recap → closing, dressed sets, expressions,
 * gags, crossfade-or-cut transitions (never flash frames),
 * punch-in zooms, burned-in caption cues, scene timing ≥0.5s,
 * and the generated music/SFX schedule.
 *
 * Run: npx tsx lib/videoStyle.test.ts
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  capMiniVideoScenes,
  ensurePracticeAfterEachConcept,
  isPracticeScene,
  roleOf,
  sceneDurationSeconds,
  totalVideoSeconds,
  validatePracticePlacement,
  type ExplainerScene,
} from "./videoExplainer";
import {
  captionAtElapsed,
  captionCuesForScene,
  CROSSFADE_MS,
  ensureScriptStructure,
  expressionForScene,
  gagForScene,
  MAX_ZOOM,
  MIN_SCENE_SECONDS,
  MUSIC_PROGRESSION,
  musicChordAt,
  SET_PROPS,
  setForScene,
  sfxCuesForScenes,
  styledFrameAt,
  transitionAlphaAt,
  transitionForScene,
  validateScriptStructure,
  zoomScaleAt,
} from "./videoStyle";

function teach(title: string, keyPhrase: string, words = 30): ExplainerScene {
  return {
    title,
    narration: Array(words).fill("word").join(" ") + ".",
    onScreenText: keyPhrase,
    visual: "A character in a classroom acting it out step by step.",
    kind: "concept",
    role: "teach",
  };
}

// ---------------------------------------------------------------------------
// Script structure — hook → teach → recap → closing, guaranteed.
// ---------------------------------------------------------------------------

// A bare teach-only script (old cache / model ignored the shape)
// gets framing built ONLY from its own key phrases.
const bare = ensureScriptStructure([
  teach("Sunlight", "Plants eat sunlight"),
  teach("Sugar", "Leaves make sugar"),
]);
assert.deepStrictEqual(validateScriptStructure(bare), [], "structured script is valid");
assert.strictEqual(roleOf(bare[0]), "hook", "hook is first");
assert.strictEqual(roleOf(bare[bare.length - 1]), "closing", "closing is last");
assert.strictEqual(roleOf(bare[bare.length - 2]), "recap", "recap sits before the closing");
assert.ok(
  bare[0].narration.includes("Plants eat sunlight"),
  "synthesised hook teases the first teach scene's own key phrase — no invented claim"
);
assert.strictEqual(bare[0].onScreenText, "Plants eat sunlight", "hook key phrase is bold-readable sound-off");
assert.ok(
  bare[bare.length - 2].narration.includes("Plants eat sunlight") &&
    bare[bare.length - 2].narration.includes("Leaves make sugar"),
  "synthesised recap restates only the taught key phrases"
);
assert.ok(
  /surprised you/.test(bare[bare.length - 1].narration),
  "closing asks which idea surprised the student"
);

// Idempotent: structuring a structured script changes nothing.
assert.deepStrictEqual(
  ensureScriptStructure(bare).map((s) => roleOf(s)),
  bare.map((s) => roleOf(s)),
  "ensureScriptStructure is idempotent (cached scripts are safe)"
);

// Model-roled scenes keep their words and get reordered; extra
// framing scenes are demoted to teach, never dropped.
const messy = ensureScriptStructure([
  { ...teach("Middle", "Middle idea"), role: "closing" as const, title: "Early closing" },
  teach("One", "First idea"),
  { ...teach("Hook scene", "Hook phrase"), role: "hook" as const },
  { ...teach("Recap scene", "Recap phrase"), role: "recap" as const },
  { ...teach("Second closing", "Bye"), role: "closing" as const },
]);
assert.deepStrictEqual(validateScriptStructure(messy), [], "messy script is repaired to the shape");
assert.strictEqual(messy[0].title, "Hook scene", "the model's hook moves to the front, words kept");
assert.strictEqual(messy[messy.length - 1].title, "Early closing", "first closing wins the closing slot");
assert.ok(
  messy.some((s) => s.title === "Second closing" && roleOf(s) === "teach"),
  "extra closing is demoted to teach, not dropped"
);

// No teach scene at all: returned unchanged (nothing to frame).
const noTeach: ExplainerScene[] = [
  { title: "H", narration: "Wait.", onScreenText: "Wait", visual: "x", role: "hook" },
];
assert.deepStrictEqual(ensureScriptStructure(noTeach), noTeach, "no teach scene = unchanged");

// Practice only after teach scenes — hook/recap/closing never get one.
const withPractice = ensurePracticeAfterEachConcept(bare);
assert.deepStrictEqual(validatePracticePlacement(withPractice), [], "practice invariant holds with framing scenes");
assert.strictEqual(
  withPractice.filter(isPracticeScene).length,
  2,
  "one practice per teach scene, none for hook/recap/closing"
);
assert.strictEqual(roleOf(withPractice[1]), "teach", "hook is followed straight by teaching, no practice");

// ---------------------------------------------------------------------------
// Dressed sets, expressions, gags — never an empty room.
// ---------------------------------------------------------------------------

for (const [set, props] of Object.entries(SET_PROPS)) {
  assert.ok(props.length >= 5, `${set} set is dressed (${props.length} props, never empty)`);
}
assert.strictEqual(
  setForScene({ ...teach("Photosynthesis", "x"), visual: "A plant in a garden under sunlight." }),
  "garden",
  "plant/garden direction dresses the garden set"
);
assert.strictEqual(
  setForScene({ ...teach("Orbits", "x"), visual: "A rocket around a planet in space." }),
  "space",
  "space direction dresses the space set"
);
assert.strictEqual(setForScene(bare[bare.length - 2]), "stage", "recap plays on the stage set");
assert.strictEqual(setForScene(bare[bare.length - 1]), "stage", "closing plays on the stage set");
assert.strictEqual(setForScene(teach("Fractions", "x")), "classroom", "default set is the dressed classroom");

assert.strictEqual(expressionForScene(bare[0], 0), "wow", "hook face is shocked");
assert.strictEqual(expressionForScene(bare[bare.length - 2], 3), "proud", "recap face is proud");
assert.strictEqual(expressionForScene(bare[bare.length - 1], 4), "curious", "closing face is curious");

const ownGag = gagForScene({ ...teach("Gravity", "Things fall"), gag: "The character drops an apple on their own foot." }, 1);
assert.notStrictEqual(ownGag.label, "The character drops an apple on their own foot.", "stage direction never renders as copy (Wave 42)");
assert.strictEqual(ownGag.label, "Aha!", "visible burst label is fixed short copy");
assert.strictEqual(gagForScene(bare[0], 0).kind, "starburst", "hook gag is a starburst");
assert.strictEqual(gagForScene(bare[bare.length - 2], 3).kind, "confetti", "recap gag is confetti");
assert.ok(gagForScene(teach("X", "y"), 2).label.length > 0, "teach scenes always have a gag label");

// ---------------------------------------------------------------------------
// Transitions — crossfade or cut ONLY, never a flash frame.
// ---------------------------------------------------------------------------

const script = withPractice;
script.forEach((scene, i) => {
  const t = transitionForScene(scene, i);
  assert.ok(t === "cut" || t === "crossfade", `scene ${i} transition is cut or crossfade, never a flash`);
  assert.ok(
    sceneDurationSeconds(scene.narration, scene) >= MIN_SCENE_SECONDS,
    `scene ${i} is never under 0.5s`
  );
});
assert.strictEqual(transitionForScene(script[0], 0), "cut", "hook cuts in — frame 1 is the punch");
const practiceIdx = script.findIndex(isPracticeScene);
assert.strictEqual(transitionForScene(script[practiceIdx], practiceIdx), "cut", "practice question cuts in");
assert.strictEqual(transitionAlphaAt("cut", 0), 1, "a cut is at full opacity from frame 1");
assert.strictEqual(transitionAlphaAt("crossfade", 0), 0, "crossfade starts on the outgoing scene");
assert.strictEqual(transitionAlphaAt("crossfade", CROSSFADE_MS), 1, "crossfade completes in 300ms");
let lastAlpha = 0;
for (let ms = 0; ms <= CROSSFADE_MS; ms += 16) {
  const a = transitionAlphaAt("crossfade", ms);
  assert.ok(a >= lastAlpha, "crossfade alpha only rises — no flicker");
  lastAlpha = a;
}

// Scroll-stopper frame 1: bold key phrase at full opacity, no
// slide-in, character shocked — readable sound-off instantly.
const frame1 = styledFrameAt(script[0], 0, 0);
assert.strictEqual(frame1.keyPhraseAlpha, 1, "hook key phrase is fully visible on frame 1");
assert.strictEqual(frame1.keyPhraseSlideX, 0, "hook key phrase does not slide in from off-screen");
assert.strictEqual(frame1.alpha, 1, "hook scene is fully opaque on frame 1");
assert.strictEqual(frame1.expression, "wow", "frame 1 face is the big shocked face");
assert.ok(frame1.caption.length > 0, "frame 1 already carries a burned-in caption");

// ---------------------------------------------------------------------------
// Punch-in zooms — bounded and continuous (no torn/flash frames).
// ---------------------------------------------------------------------------

for (const [i, scene] of script.entries()) {
  const durMs = sceneDurationSeconds(scene.narration, scene) * 1000;
  let prev = zoomScaleAt(scene, 0);
  for (let ms = 16; ms <= durMs; ms += 16) {
    const z = zoomScaleAt(scene, ms);
    assert.ok(z >= 1 && z <= MAX_ZOOM, `scene ${i} zoom stays within 1–${MAX_ZOOM}`);
    assert.ok(Math.abs(z - prev) < 0.02, `scene ${i} zoom never jumps frame-to-frame`);
    prev = z;
  }
}
assert.ok(zoomScaleAt(script[0], 0) > 1.1, "hook starts punched in");
assert.ok(
  zoomScaleAt(script[0], 0) > zoomScaleAt(script[0], 400),
  "hook punch settles after frame 1"
);

// ---------------------------------------------------------------------------
// Burned-in captions — sentence-synced, present, never <0.5s.
// ---------------------------------------------------------------------------

const captioned: ExplainerScene = {
  title: "Water",
  narration: "Plants drink water through their roots. Then the water travels up the stem. Finally it reaches the leaves.",
  onScreenText: "Roots drink water",
  visual: "A garden.",
  role: "teach",
};
const cues = captionCuesForScene(captioned);
assert.strictEqual(cues.length, 3, "one caption cue per narration sentence");
assert.strictEqual(cues[0].start, 0, "captions start with the scene");
assert.strictEqual(
  cues[cues.length - 1].end,
  sceneDurationSeconds(captioned.narration, captioned),
  "captions tile the whole scene"
);
for (const cue of cues) {
  assert.ok(cue.end - cue.start >= MIN_SCENE_SECONDS, "no caption cue flashes under 0.5s");
  assert.ok(cue.text.length > 0, "every cue has text");
}
assert.strictEqual(captionAtElapsed(captioned, 0), cues[0].text, "first caption shows at scene start");
assert.strictEqual(
  captionAtElapsed(captioned, cues[1].start + 0.1),
  cues[1].text,
  "caption advances with the narration"
);
// A one-word sentence merges instead of flashing.
const flashy: ExplainerScene = {
  ...captioned,
  narration: "Wow. " + Array(60).fill("word").join(" ") + ".",
};
for (const cue of captionCuesForScene(flashy)) {
  assert.ok(cue.end - cue.start >= MIN_SCENE_SECONDS, "short sentences merge — captions never flash");
}
// Practice caption is the question.
const practiceScene = script[practiceIdx];
assert.strictEqual(
  captionCuesForScene(practiceScene)[0].text,
  practiceScene.question,
  "practice caption is the question"
);

// ---------------------------------------------------------------------------
// Music bed + SFX schedule — generated audio, beats punctuated.
// ---------------------------------------------------------------------------

assert.strictEqual(MUSIC_PROGRESSION.length, 4, "four-chord music bed loop");
for (const chord of MUSIC_PROGRESSION) {
  assert.ok(chord.frequencies.every((f) => f > 50 && f < 2000), `${chord.name} chord frequencies are sane`);
  assert.ok(chord.bass > 0, `${chord.name} has a bass note`);
}
assert.strictEqual(musicChordAt(0).name, "C", "bed starts on C");
assert.strictEqual(musicChordAt(8).name, "C", "bed loops every 8 seconds");

const sfx = sfxCuesForScenes(script);
const total = totalVideoSeconds(script);
assert.ok(sfx.length > 0, "script has SFX cues");
for (let i = 0; i < sfx.length; i += 1) {
  assert.ok(sfx[i].atSeconds >= 0 && sfx[i].atSeconds < total, "every SFX cue lands inside the video");
  if (i > 0) assert.ok(sfx[i].atSeconds >= sfx[i - 1].atSeconds, "SFX cues are sorted");
}
assert.strictEqual(sfx[0].kind, "pop", "hook opens with a pop");
assert.ok(sfx.some((c) => c.kind === "confetti"), "recap gets confetti SFX");
assert.ok(sfx.some((c) => c.kind === "ding"), "closing question gets a ding");

// ---------------------------------------------------------------------------
// Mini-video cap keeps the shape inside 20–45s.
// ---------------------------------------------------------------------------

// Typical quick script: hook + 2 teach/practice + recap + closing.
const quick = ensurePracticeAfterEachConcept(
  ensureScriptStructure([
    { ...teach("Hook", "Plants eat sunlight", 15), role: "hook" as const },
    teach("Sunlight", "Plants eat sunlight", 30),
    teach("Sugar", "Leaves make sugar", 30),
    { ...teach("Recap", "The big ideas", 18), role: "recap" as const },
    { ...teach("Closing", "Which one surprised you?", 14), role: "closing" as const },
  ])
);
const capped = capMiniVideoScenes(quick);
assert.ok(capped.totalSeconds <= 45, `mini-video fits 45s (got ${capped.totalSeconds}s)`);
assert.strictEqual(roleOf(capped.scenes[0]), "hook", "capped mini keeps the hook");
assert.strictEqual(
  roleOf(capped.scenes[capped.scenes.length - 1]),
  "closing",
  "capped mini keeps the closing question"
);
assert.ok(capped.scenes.some((s) => roleOf(s) === "teach"), "capped mini still teaches");
assert.deepStrictEqual(
  validatePracticePlacement(capped.scenes),
  [],
  "capped mini keeps the practice invariant"
);

// Dec 23: visual beats — expression/gag rotate every 2.5s in a
// teach scene so no scene sits on one frozen pose.
{
  const scene = teach("Beats", "Keep moving", 60);
  const f0 = styledFrameAt(scene, 1, 100);
  const f1 = styledFrameAt(scene, 1, 2600);
  const f2 = styledFrameAt(scene, 1, 5100);
  assert.equal(f0.beatIndex, 0);
  assert.equal(f1.beatIndex, 1);
  assert.equal(f2.beatIndex, 2);
  assert.ok(f0.beatProgress >= 0 && f0.beatProgress < 1);
  assert.notEqual(f0.expression, f1.expression, "expression rotates per beat");
  assert.notEqual(f1.expression, f2.expression, "expression keeps rotating");
  assert.notEqual(f0.gag.kind, f1.gag.kind, "gag rotates per beat");
}

console.log("videoStyle.test.ts: all assertions passed");
