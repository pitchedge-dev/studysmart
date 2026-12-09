/**
 * Tests for the Wave 18 Job C held-top-up progress state:
 *  - lib/generationProgress.ts — heldTopUpProgressState drives the
 *    "Generating" popup while a thin guide's first render is held
 *    behind the question top-up (the guide must not first-render
 *    under the 20-question floor). The state is honest: it steps
 *    the bar back to the top-up position with the LIVE count in the
 *    detail, and the later topup-done event moves it forward again.
 * Run: npx tsc lib/generationProgress.test.ts --outDir /tmp/generationProgress-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/generationProgress-test/generationProgress.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  applyProgressEvent,
  heldTopUpProgressState,
  initialProgressState,
  TOPUP_DONE_PERCENT,
  TOPUP_START_PERCENT,
  type GenerationProgressState,
} from "./generationProgress";

function doneState(): GenerationProgressState {
  // What the stream's "done" event leaves behind when a thin guide
  // lands: bar at 100%, "your guide is ready" — which is NOT true
  // yet for a guide under the floor.
  return applyProgressEvent(initialProgressState(), {
    type: "done",
    guide: {},
  });
}

// The held state steps the bar BACK to the top-up position (96%),
// because a new phase of real work started — and says so plainly.
const held = heldTopUpProgressState(doneState(), 13, 20);
assert.strictEqual(held.percent, TOPUP_START_PERCENT);
assert.strictEqual(held.percent, 96);
assert.match(held.label, /adding more practice questions/i);
assert.match(held.label, /Guide AI/);
assert.ok(!/Gemini|Pollinations|Sarvam|Cohere|Groq/i.test(held.label));
assert.strictEqual(
  held.detail,
  "13 of 20 practice questions so far — your guide appears once it has all 20."
);
assert.strictEqual(held.done, false);

// Live totals update the detail as the top-up reports them.
const heldLater = heldTopUpProgressState(held, 18, 20);
assert.strictEqual(heldLater.percent, TOPUP_START_PERCENT);
assert.strictEqual(
  heldLater.detail,
  "18 of 20 practice questions so far — your guide appears once it has all 20."
);

// The topup-done event moves the bar forward again (96 -> 98),
// never backwards, and names the real number added.
const afterDone = applyProgressEvent(heldLater, {
  type: "topup-done",
  added: 7,
});
assert.strictEqual(afterDone.percent, TOPUP_DONE_PERCENT);
assert.strictEqual(afterDone.percent, 98);
assert.match(afterDone.label, /Added 7 more practice questions/);

// A top-up that added nothing is still honest about it.
const afterEmpty = applyProgressEvent(held, {
  type: "topup-done",
  added: 0,
});
assert.strictEqual(afterEmpty.percent, TOPUP_DONE_PERCENT);
assert.match(afterEmpty.label, /No extra questions landed/);

// --- Wave 23 Job A: the dialog copy follows the ACTUAL cache outcome ---
// The opening detail must be true whether the guide is built fresh
// or served from the cache — a hit emits ONLY the done event, so
// this copy is all the student sees for the whole run on a hit.
{
  const initial = initialProgressState();
  assert.strictEqual(initial.cacheHit, null);
  assert.ok(
    !/built fresh/i.test(initial.detail),
    "opening detail must not claim a fresh build"
  );
  assert.ok(!/built fresh/i.test(initial.label));
}

// A done event with cache.hit "exact" says the guide was loaded
// from the saved copy — never "built fresh".
{
  const cached = applyProgressEvent(initialProgressState(), {
    type: "done",
    guide: {},
    cache: { hit: "exact", sharedTier: "served" },
  });
  assert.strictEqual(cached.percent, 100);
  assert.strictEqual(cached.done, true);
  assert.strictEqual(cached.cacheHit, "exact");
  assert.match(cached.label, /loaded from your saved guide/i);
  assert.match(cached.detail, /loaded in seconds/i);
  assert.ok(
    !/built fresh|building your guide/i.test(`${cached.label} ${cached.detail}`),
    "cached copy must not mention a fresh build"
  );
}

// A topic-key hit reports the same cached copy.
{
  const cached = applyProgressEvent(initialProgressState(), {
    type: "done",
    guide: {},
    cache: { hit: "topic", sharedTier: "served" },
  });
  assert.strictEqual(cached.cacheHit, "topic");
  assert.match(cached.label, /loaded from your saved guide/i);
}

// A fresh build (hit null) keeps the old "your guide is ready" copy.
{
  const fresh = applyProgressEvent(initialProgressState(), {
    type: "done",
    guide: {},
    cache: { hit: null, sharedTier: "stored" },
  });
  assert.strictEqual(fresh.cacheHit, null);
  assert.strictEqual(fresh.label, "Done — your guide is ready.");
  assert.strictEqual(fresh.detail, "");
}

// A done event with no cache field at all is a fresh build too.
{
  const fresh = applyProgressEvent(initialProgressState(), {
    type: "done",
    guide: {},
  });
  assert.strictEqual(fresh.cacheHit, null);
  assert.strictEqual(fresh.label, "Done — your guide is ready.");
}

// A thin cache hit keeps its cacheHit through the held top-up, so
// the guide view's chip still shows after the top-up finishes.
{
  const cachedDone = applyProgressEvent(initialProgressState(), {
    type: "done",
    guide: {},
    cache: { hit: "exact", sharedTier: "served" },
  });
  const heldCached = heldTopUpProgressState(cachedDone, 13, 20);
  assert.strictEqual(heldCached.cacheHit, "exact");
  const afterTopUp = applyProgressEvent(heldCached, {
    type: "topup-done",
    added: 7,
  });
  assert.strictEqual(afterTopUp.cacheHit, "exact");
}

console.log("generationProgress.test.ts (held top-up): all assertions passed");
