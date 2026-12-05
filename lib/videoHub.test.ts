/**
 * Logic tests for Video & Research Hub pure helpers (lib/videoHub.ts):
 * the topic fallback (title resolved → summary succeeds with no typed
 * topic), the deck counter, and the YouTube URL parsing the live test
 * exercised.
 *
 * Run: npx tsc lib/videoHub.test.ts --outDir /tmp/videohub-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && NODE_PATH="$PWD/node_modules" node /tmp/videohub-test/videoHub.test.js
 * (NODE_PATH is needed because the compiled output lives in /tmp and
 *  lib/videoHub.ts imports zod from the app's node_modules.)
 * (No test runner in package.json; plain node:assert, no network, no DB.
 *  youTubeTitleFor itself is NOT tested here — it fetches oEmbed over
 *  the network; the route test below pins the rule that uses it.)
 */
import assert from "node:assert";
import {
  deckCounterPosition,
  parseYouTubeVideoId,
  resolveSummaryTopic,
  validateVideoSummary,
} from "./videoHub";

// ---------------------------------------------------------------------------
// Topic fallback — REGRESSION (live test 2026-12-04):
// a valid YouTube URL + a timestamped transcript + NO typed topic
// failed with "That video link couldn't be identified", even though
// the embed had already resolved the video's title. The resolved
// title is a real, verified topic, so it is the fallback in every
// case — transcript or not — and a typed topic is only required
// when no title can be resolved at all.
// ---------------------------------------------------------------------------

// The exact URL from the live test: CrashCourse Photosynthesis.
const CRASHCOURSE_URL = "https://www.youtube.com/watch?v=sQK3Yr4Sc_k";

assert.strictEqual(
  parseYouTubeVideoId(CRASHCOURSE_URL),
  "sQK3Yr4Sc_k",
  "the live-test URL parses to a valid 11-character video id"
);

// Title resolved, no typed topic → the title IS the topic (the bug:
// the route used to skip the title lookup whenever a transcript
// was present, so this case 400'd).
assert.strictEqual(
  resolveSummaryTopic({
    topicInput: "",
    videoTitle: "Photosynthesis | The Crash Course Biology",
  }),
  "Photosynthesis | The Crash Course Biology",
  "resolved video title is the topic fallback when no topic is typed"
);

// A typed topic always wins over the resolved title.
assert.strictEqual(
  resolveSummaryTopic({
    topicInput: "Cellular respiration",
    videoTitle: "Photosynthesis | The Crash Course Biology",
  }),
  "Cellular respiration",
  "the student's own typed topic wins over the resolved title"
);

// Nothing typed and no title resolvable → null: the caller must ask
// the student to type the topic instead of guessing one.
assert.strictEqual(
  resolveSummaryTopic({ topicInput: "", videoTitle: null }),
  null,
  "no typed topic and no resolvable title means no topic at all"
);
assert.strictEqual(
  resolveSummaryTopic({ topicInput: "   ", videoTitle: "  " }),
  null,
  "blank topic and blank title are the same as none"
);

// A non-YouTube URL has no resolvable title, so the typed topic is
// the only thing that can save it.
assert.strictEqual(
  parseYouTubeVideoId("https://example.com/some-video.mp4"),
  null,
  "a non-YouTube URL has no video id and therefore no oEmbed title"
);
assert.strictEqual(
  resolveSummaryTopic({ topicInput: "Photosynthesis", videoTitle: null }),
  "Photosynthesis",
  "with no resolvable title, a typed topic is the topic"
);

// ---------------------------------------------------------------------------
// Deck counter — REGRESSION (live test 2026-12-04):
// "N of 13" lagged one card behind after advancing, because the
// counter was derived from the queue length and Hard/Good cards
// rejoin the queue, so the queue never shrank on those marks.
// The counter is now answered + 1, clamped to the run total.
// ---------------------------------------------------------------------------

assert.strictEqual(deckCounterPosition(0, 13), 1, "first card shows 1 of 13");
assert.strictEqual(
  deckCounterPosition(1, 13),
  2,
  "after one mark (Hard or Good — the card rejoins the queue) the counter is 2 of 13, not stuck at 1"
);
assert.strictEqual(
  deckCounterPosition(2, 13),
  3,
  "after two marks the counter is 3 of 13"
);
assert.strictEqual(
  deckCounterPosition(12, 13),
  13,
  "the last card of the run shows 13 of 13"
);
assert.strictEqual(
  deckCounterPosition(15, 13),
  13,
  "recycled Hard cards coming back after a full pass never push the counter past the total"
);
assert.strictEqual(deckCounterPosition(0, 0), 0, "an empty deck shows 0");
assert.strictEqual(
  deckCounterPosition(0, 3),
  1,
  "a weak-cards review run of 3 shows 1 of 3"
);
assert.strictEqual(
  deckCounterPosition(2, 3),
  3,
  "a weak-cards review run of 3 ends at 3 of 3"
);

// ---------------------------------------------------------------------------
// Guardrail: the summary validator still refuses a summary with no
// topic — the fallback only ever supplies a REAL title, never a
// guessed one, so a model response without a topic stays invalid.
// ---------------------------------------------------------------------------

assert.strictEqual(
  validateVideoSummary(
    {
      topic: "",
      tldr: "One. Two. Three.",
      chapters: [],
      takeaways: ["A", "B", "C"],
      vocabulary: [],
      formulas: [],
    },
    false
  ),
  null,
  "a summary with no topic is still invalid"
);

console.log("videoHub.test.ts: all assertions passed");
