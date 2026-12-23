/**
 * Regression tests for the Dec 5 client-side question top-up:
 *  - lib/questionTopUpClient.ts — topUpGuideToFloor loops the
 *    /api/more-practice top-up mode until the 20-question floor is
 *    reached, with honest progress, and never throws: a guide the
 *    providers cannot grow keeps its honest thin-guide note.
 * Run: npx tsc lib/questionTopUpClient.test.ts --outDir /tmp/questionTopUpClient-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/questionTopUpClient-test/questionTopUpClient.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.
 *  fetch is stubbed on globalThis — the real endpoint is never hit.)
 */
import assert from "node:assert";
import {
  countGuideQuestions,
  MIN_GUIDE_QUESTIONS,
} from "./questionCount";
import {
  shouldAutoTopUpOnOpen,
  topUpGuideToFloor,
  topUpMissing,
} from "./questionTopUpClient";

// A guide whose only questions are `n` quiz MCQs — the counter
// reads quiz.length, so the total is exactly n.
function guideWithTotal(n: number) {
  return {
    guideTitle: "Stub guide",
    modules: [],
    quiz: Array.from({ length: n }, (_, i) => ({
      question: `Stub question ${i + 1}?`,
      options: ["Alpha", "Beta", "Gamma", "Delta"],
      correctAnswer: "Alpha",
      explanation: `Stub explanation ${i + 1}.`,
    })),
  };
}

type StubResponse = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
};

// A fetch stub that answers each top-up call with the next total
// in `totals` (the "server" returns a guide holding that many
// questions). `calls` records every invocation for assertions.
function stubFetch(totals: number[], calls: unknown[]) {
  return async (input: unknown, init?: unknown) => {
    calls.push({ input, init });
    const total = totals.shift();
    if (total === undefined) {
      const res: StubResponse = {
        ok: false,
        status: 502,
        json: async () => ({ error: "no more stubbed responses" }),
      };
      return res as never;
    }
    const guide = guideWithTotal(total);
    // Like the real route, `added` is the delta over the guide the
    // client posted — not the new total.
    let added = total;
    try {
      const body = JSON.parse(
        String((init as { body?: unknown } | undefined)?.body ?? "{}")
      ) as { guide?: Parameters<typeof countGuideQuestions>[0] };
      added = total - countGuideQuestions(body.guide).total;
    } catch {
      // Unparseable body in a stub — keep the total as the delta.
    }
    const res: StubResponse = {
      ok: true,
      status: 200,
      json: async () => ({
        guide,
        added,
        total,
        reachedFloor: total >= MIN_GUIDE_QUESTIONS,
      }),
    };
    return res as never;
  };
}

const originalFetch = globalThis.fetch;

async function runAll() {
  // Already at the floor: no network at all, nothing added.
  {
    const calls: unknown[] = [];
    globalThis.fetch = stubFetch([], calls) as never;
    const result = await topUpGuideToFloor({ guide: guideWithTotal(20) });
    assert.strictEqual(calls.length, 0);
    assert.deepStrictEqual(
      { added: result.added, total: result.total, reachedFloor: result.reachedFloor, attempts: result.attempts },
      { added: 0, total: 20, reachedFloor: true, attempts: 0 }
    );
  }

  // One call grows a thin guide (13) straight to the floor.
  {
    const calls: unknown[] = [];
    globalThis.fetch = stubFetch([20], calls) as never;
    const seen: number[] = [];
    const result = await topUpGuideToFloor({
      guide: guideWithTotal(13),
      onProgress: (total) => seen.push(total),
    });
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(result.added, 7);
    assert.strictEqual(result.total, 20);
    assert.strictEqual(result.reachedFloor, true);
    assert.strictEqual(result.attempts, 1);
    // Progress reports the starting count first (13/20), then the
    // count after the attempt (20/20) — the UI never shows a fake
    // jump straight to the floor.
    assert.deepStrictEqual(seen, [13, 20]);
    assert.strictEqual(countGuideQuestions(result.guide).total, 20);
  }

  // Two calls: 13 -> 17 -> 20. The loop keeps going until the floor.
  {
    const calls: unknown[] = [];
    globalThis.fetch = stubFetch([17, 20], calls) as never;
    const result = await topUpGuideToFloor({ guide: guideWithTotal(13) });
    assert.strictEqual(calls.length, 2);
    assert.strictEqual(result.added, 7);
    assert.strictEqual(result.total, 20);
    assert.strictEqual(result.reachedFloor, true);
    assert.strictEqual(result.attempts, 2);
  }

  // The providers never answer (502 every time): the helper returns
  // honestly — added 0, floor not reached — and NEVER throws, so the
  // guide keeps its thin-guide note instead of a fake count.
  {
    const calls: unknown[] = [];
    globalThis.fetch = stubFetch([], calls) as never;
    const result = await topUpGuideToFloor({
      guide: guideWithTotal(13),
      retryDelayMs: () => 0,
    });
    assert.strictEqual(calls.length, 10);
    assert.strictEqual(result.added, 0);
    assert.strictEqual(result.total, 13);
    assert.strictEqual(result.reachedFloor, false);
    assert.strictEqual(result.attempts, 10);
    assert.strictEqual(countGuideQuestions(result.guide).total, 13);
  }

  // A network throw is swallowed the same way — no exception escapes.
  {
    globalThis.fetch = (async () => {
      throw new Error("network down");
    }) as never;
    const result = await topUpGuideToFloor({
      guide: guideWithTotal(13),
      retryDelayMs: () => 0,
    });
    assert.strictEqual(result.added, 0);
    assert.strictEqual(result.reachedFloor, false);
  }

  // Dec 23 speed-3: transient 502s then success — retries reach
  // the floor instead of shipping thin after 3 attempts.
  {
    const calls: unknown[] = [];
    let n = 0;
    globalThis.fetch = (async (input: unknown, init?: unknown) => {
      calls.push({ input, init });
      n += 1;
      if (n <= 4) {
        return {
          ok: false,
          status: 502,
          json: async () => ({ error: "providers busy" }),
        } as never;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          guide: guideWithTotal(20),
          added: 7,
          total: 20,
          reachedFloor: true,
        }),
      } as never;
    }) as never;
    const result = await topUpGuideToFloor({
      guide: guideWithTotal(13),
      retryDelayMs: () => 0,
    });
    assert.strictEqual(calls.length, 5);
    assert.strictEqual(result.total, 20);
    assert.strictEqual(result.reachedFloor, true);
  }

  // Stale mid-loop: a newer guide was generated after the first
  // attempt, so the loop stops and returns what it has (17) — it
  // must not keep growing a guide that is no longer on screen.
  {
    const calls: unknown[] = [];
    globalThis.fetch = stubFetch([17, 20], calls) as never;
    let stale = false;
    const result = await topUpGuideToFloor({
      guide: guideWithTotal(13),
      isStale: () => stale,
      onProgress: () => {
        stale = true;
      },
    });
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(result.total, 17);
    assert.strictEqual(result.reachedFloor, false);
  }

  // topUpMissing: the count the next call should ask for.
  assert.strictEqual(topUpMissing(guideWithTotal(13)), 7);
  assert.strictEqual(topUpMissing(guideWithTotal(20)), 0);
  assert.strictEqual(topUpMissing(null), 20);

  // shouldAutoTopUpOnOpen: the saved-guide failure (Dec 5 fix).
  // Opening a saved 12- or 13-question guide on its dedicated page
  // never topped it up — only the manual button existed. The
  // GuideView mount effect now tops up automatically, owner only,
  // once per guide, and never for a guide already at the floor.
  const thinOwner = {
    total: 13,
    isOwner: true,
    guideId: "guide-123",
    alreadyAttemptedFor: null,
  };
  assert.strictEqual(
    shouldAutoTopUpOnOpen(thinOwner),
    true,
    "thin saved guide, owner, never attempted"
  );
  assert.strictEqual(
    shouldAutoTopUpOnOpen({ ...thinOwner, total: 12 }),
    true,
    "the 12-question guide from the live re-test"
  );
  assert.strictEqual(
    shouldAutoTopUpOnOpen({ ...thinOwner, total: 20 }),
    false,
    "at the floor already"
  );
  assert.strictEqual(
    shouldAutoTopUpOnOpen({ ...thinOwner, total: 21 }),
    false,
    "above the floor"
  );
  assert.strictEqual(
    shouldAutoTopUpOnOpen({ ...thinOwner, isOwner: false }),
    false,
    "not the owner — keep the manual button"
  );
  assert.strictEqual(
    shouldAutoTopUpOnOpen({ ...thinOwner, guideId: null }),
    false,
    "no saved guide id (inline/unsaved view)"
  );
  assert.strictEqual(
    shouldAutoTopUpOnOpen({
      ...thinOwner,
      alreadyAttemptedFor: "guide-123",
    }),
    false,
    "already attempted for this guide — once only"
  );
  assert.strictEqual(
    shouldAutoTopUpOnOpen({
      ...thinOwner,
      guideId: "guide-456",
      alreadyAttemptedFor: "guide-123",
    }),
    true,
    "a different guide has not been attempted yet"
  );

  globalThis.fetch = originalFetch;
  console.log("questionTopUpClient.test.ts: all assertions passed");
}

void runAll().catch((err) => {
  globalThis.fetch = originalFetch;
  console.error(err);
  process.exit(1);
});
