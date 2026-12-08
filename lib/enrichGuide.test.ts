/**
 * Tests for the Wave 18 Job C enrichment retries:
 *  - lib/enrichGuide.ts — requestEnrichment retries transient
 *    failures up to 4 times (5s, 15s, then 60s between attempts).
 *    The 4th attempt, a full minute after the 3rd, is what saves
 *    the finishing sections when the chain flaps for more than a
 *    minute (Dec 8 re-test: a Solar System guide showed "Finishing
 *    sections couldn't load" although the guide itself was fine).
 *    A partial 200 is still a failure, not a result.
 * Run: npx tsc lib/enrichGuide.test.ts --outDir /tmp/enrichGuide-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/enrichGuide-test/enrichGuide.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.
 *  fetch and setTimeout are stubbed on globalThis — the real endpoint
 *  is never hit, and the retry delays run immediately.)
 */
import assert from "node:assert";
import { hasEnrichment, requestEnrichment } from "./enrichGuide";

// Complete finishing sections — the shape /api/enrich returns.
function fullSections() {
  return {
    objectives: ["Explain the solar system"],
    cheatSheet: "Sun at the centre, eight planets.",
    realWorldApplications: ["Satellites orbit Earth."],
    faq: [{ question: "How many planets?", answer: "Eight." }],
    finalReview: {
      questions: [
        {
          question: "Which planet is closest to the Sun?",
          options: ["Mercury", "Venus", "Earth", "Mars"],
          correctAnswer: "Mercury",
          explanation: "Mercury orbits closest to the Sun.",
          whyWrong: [],
        },
      ],
    },
  };
}

const originalFetch = globalThis.fetch;
const originalSetTimeout = globalThis.setTimeout;

async function withStubs<T>(
  fetchStub: (url: unknown, init?: unknown) => Promise<unknown>,
  delaysSeen: number[],
  run: () => Promise<T>
): Promise<T> {
  (globalThis as { fetch: unknown }).fetch = fetchStub;
  (globalThis as { setTimeout: unknown }).setTimeout = (
    fn: (...args: unknown[]) => void,
    ms?: number
  ) => {
    if (typeof ms === "number") delaysSeen.push(ms);
    fn();
    return 0 as unknown as ReturnType<typeof setTimeout>;
  };
  try {
    return await run();
  } finally {
    (globalThis as { fetch: unknown }).fetch = originalFetch;
    (globalThis as { setTimeout: unknown }).setTimeout = originalSetTimeout;
  }
}

function okResponse() {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    json: async () => fullSections(),
  };
}

function failResponse(status = 500) {
  return {
    ok: false,
    status,
    statusText: "Internal Server Error",
    json: async () => ({ error: "boom" }),
  };
}

async function main() {
  // First try succeeds — one call, no waits.
  {
    let calls = 0;
    const delays: number[] = [];
    const fields = await withStubs(
      async () => {
        calls += 1;
        return okResponse();
      },
      delays,
      () => requestEnrichment({ text: "Solar System" })
    );
    assert.ok(fields && hasEnrichment(fields));
    assert.strictEqual(calls, 1);
    assert.deepStrictEqual(delays, []);
  }

  // Three failures, then the 4th attempt lands: the sections are
  // saved, not lost. The waits are 5s, 15s, then 60s.
  {
    let calls = 0;
    const delays: number[] = [];
    const fields = await withStubs(
      async () => {
        calls += 1;
        return calls < 4 ? failResponse() : okResponse();
      },
      delays,
      () => requestEnrichment({ text: "Solar System" })
    );
    assert.ok(fields && hasEnrichment(fields));
    assert.strictEqual(calls, 4);
    assert.deepStrictEqual(delays, [5000, 15000, 60000]);
  }

  // All four attempts fail — null, after exactly 4 calls.
  {
    let calls = 0;
    const delays: number[] = [];
    const fields = await withStubs(
      async () => {
        calls += 1;
        return failResponse(503);
      },
      delays,
      () => requestEnrichment({ text: "Solar System" })
    );
    assert.strictEqual(fields, null);
    assert.strictEqual(calls, 4);
    assert.deepStrictEqual(delays, [5000, 15000, 60000]);
  }

  // A 200 with incomplete sections is a failure, not a result —
  // it retries instead of merging empty arrays over the guide.
  {
    let calls = 0;
    const delays: number[] = [];
    const fields = await withStubs(
      async () => {
        calls += 1;
        return calls < 2
          ? {
              ok: true,
              status: 200,
              statusText: "OK",
              json: async () => ({ objectives: [], faq: [] }),
            }
          : okResponse();
      },
      delays,
      () => requestEnrichment({ text: "Solar System" })
    );
    assert.ok(fields && hasEnrichment(fields));
    assert.strictEqual(calls, 2);
    assert.deepStrictEqual(delays, [5000]);
  }

  // Stale: a newer guide was generated — the loop stops at once.
  {
    let calls = 0;
    const delays: number[] = [];
    const fields = await withStubs(
      async () => {
        calls += 1;
        return failResponse();
      },
      delays,
      () =>
        requestEnrichment({
          text: "Solar System",
          isStale: () => true,
        })
    );
    assert.strictEqual(fields, null);
    assert.strictEqual(calls, 0);
    assert.deepStrictEqual(delays, []);
  }

  console.log("enrichGuide.test.ts (retrying enrichment): all assertions passed");
}

void main();
