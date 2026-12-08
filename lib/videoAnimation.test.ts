/**
 * Logic tests for the Wave 17 Job 3 animation timing in
 * lib/videoExplainer.ts: step reveals, the speaking equalizer,
 * and the download canvas's per-tick frame.
 *
 * These pin the TIMING — that the animation state actually
 * changes over time — not a visual render, which no test can
 * watch. The player (ExplainerPlayer) and the download canvas
 * (VideoStudio) both read these same functions, so a passing
 * test means both surfaces move.
 *
 * Run: npx tsx lib/videoAnimation.test.ts
 * (Plain node:assert, no network, no DB, no browser.)
 */
import assert from "node:assert";
import {
  downloadFrameAt,
  equalizerBarHeights,
  revealedStepsForProgress,
  type ExplainerScene,
} from "./videoExplainer";

function scene(narration: string): ExplainerScene {
  return {
    title: "Photosynthesis",
    narration,
    onScreenText: "Plants make food from sunlight",
    visual: "A simple sketch showing the idea step by step.",
  };
}

// ---------------------------------------------------------------------------
// Step reveals — the first step shows from the start, the rest
// arrive evenly across the scene, all showing by the end.
// ---------------------------------------------------------------------------

assert.strictEqual(
  revealedStepsForProgress(0, 24, 3),
  1,
  "at the start of a scene the first step is already showing"
);
assert.strictEqual(
  revealedStepsForProgress(8, 24, 3),
  2,
  "a third of the way through, the second step has arrived"
);
assert.strictEqual(
  revealedStepsForProgress(16, 24, 3),
  3,
  "two thirds through, all three steps are showing"
);
assert.strictEqual(
  revealedStepsForProgress(24, 24, 3),
  3,
  "at the end of the scene every step is showing — never more than exist"
);
assert.strictEqual(
  revealedStepsForProgress(100, 24, 3),
  3,
  "past the end, the count stays capped at the step count"
);
assert.strictEqual(
  revealedStepsForProgress(0, 24, 0),
  0,
  "a scene with no steps reveals none"
);
assert.strictEqual(
  revealedStepsForProgress(0, 0, 3),
  3,
  "a zero-length scene reveals everything at once instead of dividing by zero"
);
assert.strictEqual(
  revealedStepsForProgress(-5, 24, 3),
  1,
  "a negative elapsed time is treated as the start, never below one step"
);

// ---------------------------------------------------------------------------
// Speaking equalizer — bars move while the narration plays.
// ---------------------------------------------------------------------------

const barsAtZero = equalizerBarHeights(0);
assert.strictEqual(barsAtZero.length, 5, "the player shows five equalizer bars");
for (const h of barsAtZero) {
  assert.ok(h >= 0.2 && h <= 1, `every bar height stays in 0.2–1 (got ${h})`);
}
assert.deepStrictEqual(
  equalizerBarHeights(0),
  barsAtZero,
  "the equalizer is deterministic — the same moment always gives the same heights"
);
const barsLater = equalizerBarHeights(0.5);
const moved = barsAtZero.some((h, i) => Math.abs(h - barsLater[i]) > 0.05);
assert.ok(moved, "the bars have visibly moved half a second later — the equalizer is real motion, not a static row");
assert.ok(
  new Set(barsAtZero.map((h) => h.toFixed(3))).size > 1,
  "the bars are not all the same height — each has its own phase, so they never move in lockstep"
);
assert.strictEqual(
  equalizerBarHeights(1, 3).length,
  3,
  "barCount is honoured when a caller asks for a different number of bars"
);

// ---------------------------------------------------------------------------
// Download frame — the canvas draws a real frame per tick, not the
// same static slide. (Before Wave 17 the loop redrew the identical
// frame every 100ms, so the downloaded .webm was static.)
// ---------------------------------------------------------------------------

const threeStep = scene(
  "First the plant takes in sunlight. Then it splits water. Finally it makes sugar."
);
// 14 words → 5.6s spoken → 6s scene at 150 wpm (ceil).
const frame0 = downloadFrameAt(threeStep, 0);
assert.strictEqual(frame0.progress, 0, "at 0ms the scene has not progressed");
assert.strictEqual(frame0.keyPhraseAlpha, 0, "at 0ms the key phrase is invisible");
assert.strictEqual(frame0.keyPhraseSlideX, 64, "at 0ms the key phrase sits 64px off to the right");
assert.strictEqual(frame0.titleAlpha, 0, "at 0ms the scene title is invisible");
assert.strictEqual(frame0.visibleSteps, 1, "at 0ms the first step is already revealed, like in the player");
assert.strictEqual(frame0.stepAlphas[0], 0, "at 0ms the first step is still fading in");
assert.strictEqual(frame0.accentX, 0, "at 0ms the accent sweep starts at the left");

const frame600 = downloadFrameAt(threeStep, 600);
assert.strictEqual(frame600.keyPhraseAlpha, 1, "by 600ms the key phrase has fully slid in");
assert.strictEqual(frame600.keyPhraseSlideX, 0, "by 600ms the key phrase has arrived at its place");
assert.ok(frame600.titleAlpha > 0 && frame600.titleAlpha < 1, "at 600ms the title is mid-fade, not snapped in");
assert.strictEqual(frame600.stepAlphas[0], 1, "by 600ms the first step has fully faded in");

const frame800 = downloadFrameAt(threeStep, 800);
assert.strictEqual(frame800.titleAlpha, 1, "by 800ms the title is fully visible");

const mid = downloadFrameAt(threeStep, 3000);
assert.strictEqual(mid.progress, 0.5, "halfway through the 6s scene, progress is exactly a half");
assert.strictEqual(
  mid.visibleSteps,
  2,
  "halfway through, the second step has arrived and the third has not"
);
assert.deepStrictEqual(
  mid.stepAlphas,
  [1, 1, 0],
  "halfway through, the first two steps are fully in and the third has not started fading"
);
// A step fades, never snaps: step 2 is revealed at 4000ms and
// fades over the next 400ms, so at 4200ms it is mid-fade.
const fading = downloadFrameAt(threeStep, 4200);
assert.ok(
  fading.stepAlphas[2] > 0 && fading.stepAlphas[2] < 1,
  "a newly revealed step is mid-fade, not snapped to full opacity"
);

const end = downloadFrameAt(threeStep, 6000);
assert.strictEqual(end.progress, 1, "at the scene's end, progress is 1");
assert.strictEqual(end.visibleSteps, 3, "at the end every step is showing");
assert.deepStrictEqual(
  end.stepAlphas,
  [1, 1, 1],
  "at the end every step is fully opaque"
);

// The accent sweep keeps moving for the whole scene and loops.
assert.strictEqual(downloadFrameAt(threeStep, 1200).accentX, 0.5, "halfway through its 2.4s loop the accent is mid-sweep");
assert.strictEqual(downloadFrameAt(threeStep, 2400).accentX, 0, "after one full loop the accent is back at the left");
assert.ok(
  downloadFrameAt(threeStep, 100).accentX !== downloadFrameAt(threeStep, 200).accentX,
  "the accent position changes between ticks — it is continuous motion"
);

// A practice scene has no steps, but the frame still animates.
const practice: ExplainerScene = {
  ...threeStep,
  kind: "practice",
  question: "What does the plant take in first?",
};
const practiceFrame = downloadFrameAt(practice, 0);
assert.strictEqual(practiceFrame.visibleSteps, 0, "a practice scene has no steps to reveal");
assert.deepStrictEqual(practiceFrame.stepAlphas, [], "a practice scene has no step alphas");
assert.strictEqual(practiceFrame.keyPhraseAlpha, 0, "a practice scene's key phrase still slides in from nothing");

console.log("videoAnimation.test.ts: all assertions passed");
