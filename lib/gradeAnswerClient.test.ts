/**
 * Tests for the client-side short-answer grading path (Wave 23
 * Job B): fast local verdict first, one semantic AI grade for
 * answers the local check cannot decide, honest fallback when the
 * AI cannot be reached.
 *
 * The fetch to /api/grade-answer is stubbed here (plain node, no
 * network, no live database) — the route itself is exercised by
 * the live re-test, which is the only place a real AI verdict can
 * be observed.
 *
 * Run: npx tsx lib/gradeAnswerClient.test.ts
 */
import assert from "node:assert";
import { gradeShortAnswer } from "./gradeAnswerClient";

let checks = 0;
function check(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    await fn();
    checks += 1;
    console.log(`ok - ${name}`);
  })();
}

// The Dec 9 re-test's three exact cases (keys and answers verbatim
// from the re-test report).
const RETEST_MASS_KEY = "Because it accounts for about 99.86% of the total mass.";
const RETEST_MASS_PARAPHRASE =
  "It holds nearly all the mass of the whole solar system, so its gravitational pull is far stronger than anything else and keeps the planets in orbit around it.";
const RETEST_STAR_KEY =
  "A G-type main-sequence star; it provides the light and heat that drive the entire system.";
const RETEST_STAR_PARAPHRASE = "G-type main-sequence star";
const RETEST_MOON_KEY = "One, the Moon.";
const RETEST_MOON_ANSWER = "One";

const realFetch = globalThis.fetch;
let fetchCalls = 0;
let stubCorrect: boolean | null = null;
let stubOk = true;
let stubThrows = false;

function installStub() {
  fetchCalls = 0;
  globalThis.fetch = (async (
    _input: unknown,
    _init?: unknown
  ): Promise<unknown> => {
    fetchCalls += 1;
    if (stubThrows) throw new Error("network down");
    return {
      ok: stubOk,
      json: async () => ({ correct: stubCorrect }),
    };
  }) as typeof fetch;
}

function restoreFetch() {
  globalThis.fetch = realFetch;
}

async function main() {
  installStub();
  try {
    // --- Local fast paths never call the AI ------------------------
    await check("re-test (ii): subset of a verbose key passes without an AI call", async () => {
      stubCorrect = null;
      const r = await gradeShortAnswer(RETEST_STAR_PARAPHRASE, RETEST_STAR_KEY);
      assert.equal(r.correct, true);
      assert.equal(r.source, "local");
      assert.equal(fetchCalls, 0);
    });

    await check("re-test (iii): bare matching number passes without an AI call", async () => {
      const r = await gradeShortAnswer(RETEST_MOON_ANSWER, RETEST_MOON_KEY);
      assert.equal(r.correct, true);
      assert.equal(r.source, "local");
      assert.equal(fetchCalls, 0);
    });

    await check("exact answer passes without an AI call", async () => {
      const r = await gradeShortAnswer(RETEST_MASS_KEY, RETEST_MASS_KEY);
      assert.equal(r.correct, true);
      assert.equal(r.source, "exact");
      assert.equal(fetchCalls, 0);
    });

    await check("wrong number fails locally and is never sent to the AI", async () => {
      const r = await gradeShortAnswer("10 times", "About 318 times");
      assert.equal(r.correct, false);
      assert.equal(r.source, "local-fail");
      assert.equal(fetchCalls, 0);
    });

    await check("wrong percent fails locally and is never sent to the AI", async () => {
      const r = await gradeShortAnswer(
        "It holds 98.86% of the total mass",
        RETEST_MASS_KEY
      );
      assert.equal(r.correct, false);
      assert.equal(r.source, "local-fail");
      assert.equal(fetchCalls, 0);
    });

    // --- Undecided answers go to the AI -----------------------------
    await check("re-test (i): paraphrase in different words passes when the AI says correct", async () => {
      stubOk = true;
      stubCorrect = true;
      const before = fetchCalls;
      const r = await gradeShortAnswer(RETEST_MASS_PARAPHRASE, RETEST_MASS_KEY);
      assert.equal(r.correct, true);
      assert.equal(r.source, "ai");
      assert.equal(fetchCalls, before + 1);
    });

    await check("red-giant answer fails when the AI says incorrect", async () => {
      stubOk = true;
      stubCorrect = false;
      const r = await gradeShortAnswer(
        "The Sun is a red giant star",
        RETEST_STAR_KEY
      );
      assert.equal(r.correct, false);
      assert.equal(r.source, "ai");
    });

    await check("unrelated answer fails when the AI says incorrect", async () => {
      stubCorrect = false;
      const r = await gradeShortAnswer(
        "Jupiter is the largest planet",
        RETEST_MASS_KEY
      );
      assert.equal(r.correct, false);
      assert.equal(r.source, "ai");
    });

    // --- Honest fallback when the AI cannot be reached -------------
    await check("AI 502 counts the answer incorrect, never a faked pass", async () => {
      stubOk = false;
      stubCorrect = null;
      const r = await gradeShortAnswer(RETEST_MASS_PARAPHRASE, RETEST_MASS_KEY);
      assert.equal(r.correct, false);
      assert.equal(r.source, "ai-unavailable");
    });

    await check("AI network failure counts the answer incorrect", async () => {
      stubOk = true;
      stubThrows = true;
      const r = await gradeShortAnswer(RETEST_MASS_PARAPHRASE, RETEST_MASS_KEY);
      assert.equal(r.correct, false);
      assert.equal(r.source, "ai-unavailable");
      stubThrows = false;
    });
  } finally {
    restoreFetch();
  }
  console.log(`\n${checks} checks passed.`);
}

void main();
