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
 * node:assert, no network. streamGenerate itself is NOT covered here
 * — it needs a fetch + SSE stream, so the live re-test covers it;
 * what IS covered is the marker contract both sides rely on.)
 */
import assert from "node:assert";
import { isLimitError, parseProgressChunk } from "./generationStream";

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

console.log(`generationStream: ${checks} checks passed`);
