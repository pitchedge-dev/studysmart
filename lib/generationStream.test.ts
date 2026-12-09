/**
 * Tests for the Free-plan limit marker on generation errors
 * (Dec 5, coordinator integration): lib/generationStream.ts attaches
 * `limitReached: true` to the error it throws when /api/generate
 * refuses with HTTP 429 (upgrade: "scholar"), and app/page.tsx reads
 * it via isLimitError to offer the Scholar upgrade button next to
 * the message. The marker is the whole contract between the stream
 * transport and the Hub banner — if it ever stops being set, the
 * banner silently degrades to a bare error.
 * Run: npx tsc lib/generationStream.test.ts --outDir /tmp/generationStream-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && NODE_PATH=$PWD/node_modules node /tmp/generationStream-test/generationStream.test.js
 * (NODE_PATH because the compiled output lives in /tmp, outside the
 * worktree's node_modules. No test runner in package.json; plain
 * node:assert, no network. streamGenerate's error paths are NOT
 * covered here — they need a live route — but the Wave 23 Job A
 * done-forwarding IS: a stubbed fetch serves one SSE stream, and
 * the test asserts the `done` event (with its `cache` field)
 * reaches onProgress before the guide resolves.)
 */
import assert from "node:assert";
import {
  isLimitError,
  parseProgressChunk,
  streamGenerate,
} from "./generationStream";
import type { GenerationProgressEvent } from "./generationProgress";

let checks = 0;
function check(name: string, actual: unknown, expected: unknown): void {
  checks++;
  assert.deepStrictEqual(actual, expected, name);
}

// --- isLimitError: the 429 marker contract ------------------------------
{
  const limitErr = new Error("You've used your 2 free study guides for this week.");
  (limitErr as Error & { limitReached?: boolean }).limitReached = true;
  check("marked limit error is a limit error", isLimitError(limitErr), true);

  check("plain error is not a limit error", isLimitError(new Error("boom")), false);

  const notLimit = new Error("Failed to generate study material.");
  (notLimit as Error & { limitReached?: boolean }).limitReached = false;
  check("explicit limitReached:false is not a limit error", isLimitError(notLimit), false);

  check("null is not a limit error", isLimitError(null), false);
  check("undefined is not a limit error", isLimitError(undefined), false);
  check("a string is not a limit error", isLimitError("limit"), false);
  check("an object without the marker is not a limit error", isLimitError({}), false);
}

// --- parseProgressChunk still frames events (guard the transport) -------
{
  const { events, rest } = parseProgressChunk(
    'data: {"type":"attempt-started","provider":"gemini"}\n\n' +
      'data: {"type":"done","guide":{}}\n\n'
  );
  check("two complete frames parse", events.length, 2);
  check("first frame type", (events[0] as { type: string }).type, "attempt-started");
  check("second frame type", (events[1] as { type: string }).type, "done");
  check("nothing left over", rest, "");
}

// --- streamGenerate forwards the done event (Wave 23 Job A) ----------
// Before this, streamGenerate returned on `done` WITHOUT calling
// onProgress, so the Wave 22 `cache` field never reached the popup
// reducer and every hit showed "built fresh". A stubbed fetch
// serves one SSE stream; no network, no Supabase (unconfigured
// here, so authedFetch falls through to the stubbed global fetch).
// Async, so it runs in an IIFE and prints the summary last.
void (async () => {
  const frames =
    'data: {"type":"attempt-succeeded","attempt":1,"totalAttempts":6,"model":"x","salvaged":false}\n\n' +
    'data: {"type":"done","guide":{"guideTitle":"Water Cycle"},"cache":{"hit":"exact","sharedTier":"served"}}\n\n';
  let sent = false;
  const fakeRes = {
    headers: { get: () => "text/event-stream" },
    body: {
      getReader: () => ({
        read: async () => {
          if (sent) return { done: true, value: undefined };
          sent = true;
          return { done: false, value: Buffer.from(frames) };
        },
        releaseLock: () => {},
      }),
    },
  } as unknown as Response;
  const origFetch = globalThis.fetch;
  (globalThis as { fetch: unknown }).fetch = async () => fakeRes;
  try {
    const seen: GenerationProgressEvent[] = [];
    const guide = await streamGenerate({
      body: { text: "Water Cycle" },
      onProgress: (event) => seen.push(event),
    });
    check(
      "done resolves with the guide",
      (guide as { guideTitle: string }).guideTitle,
      "Water Cycle"
    );
    check("done event reaches onProgress", seen.length, 2);
    const done = seen[1] as {
      type: string;
      cache?: { hit: string; sharedTier: string };
    };
    check("second event is done", done.type, "done");
    check("done carries the cache hit", done.cache?.hit, "exact");
    check("done carries the shared tier", done.cache?.sharedTier, "served");
  } finally {
    (globalThis as { fetch: unknown }).fetch = origFetch;
  }

  console.log(`generationStream: ${checks} checks passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
