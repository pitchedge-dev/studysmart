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
