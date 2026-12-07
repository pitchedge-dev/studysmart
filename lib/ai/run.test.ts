/**
 * Tests for service execution (lib/ai/run.ts).
 * Run: npx tsc lib/ai/run.test.ts --outDir .test-out --module commonjs
 *        --target es2020 --esModuleInterop --skipLibCheck
 *        && node .test-out/lib/ai/run.test.js; rm -rf .test-out
 * (Plain node:assert, no network — provider calls are stubbed or
 * avoided: the cache-hit path never calls a provider, the cooled-down
 * path refuses before any call, and attempt stubs never touch the
 * network. No env keys are set in tests, so only the no-key
 * Pollinations models resolve.)
 */
import assert from "node:assert";
import type { LanguageModel } from "ai";
import {
  attemptWithService,
  resolveServiceModels,
  runService,
  stopChain,
  ServiceError,
} from "./run";
import { ServiceBusyError } from "./queue";
import { breakerForService, resetAllBreakers } from "./breaker";
import { modelKeyOf } from "./router";
import { getVisionModels } from "../providers";
import { serviceVisionModels } from "./run";
import { aiCacheSet, resetMemoryCache } from "./cache";
import { cacheKeyFor } from "./cache";
import { healthSnapshot, resetHealth } from "./health";
import { resetServiceQueue } from "./queue";

function fakeModel(provider: string, modelId: string): LanguageModel {
  return { provider, modelId } as unknown as LanguageModel;
}

async function main() {
  resetAllBreakers();
  resetHealth();
  resetServiceQueue();
  resetMemoryCache();

  // 1. Cache hit: a pre-populated answer is served without calling
  // any provider — the attempt function must never run.
  const prompt = "Photosynthesis unit guide cache test";
  const key = cacheKeyFor("guide-generation", prompt, "standard", "complex");
  await aiCacheSet(key, "guide-generation:complex", { guideTitle: "Cached Guide" });
  let attemptCalls = 0;
  const cached = await runService("guide-generation", {
    cacheKeyInput: prompt,
    tier: "complex",
    attempt: async () => {
      attemptCalls += 1;
      return { guideTitle: "Fresh Guide" };
    },
  });
  assert.equal(cached.cached, true);
  assert.equal(cached.model, "cache");
  assert.equal(attemptCalls, 0, "cache hit must not call any provider");
  assert.deepEqual(cached.result, { guideTitle: "Cached Guide" });
  assert.equal(cached.tier, "complex");

  // 2. Dispatcher integration: a small check on the check-lines
  // service routes to Easy, and the Easy cache key is used.
  const checkPrompt = "3x + 5 = 20 step check";
  const easyKey = cacheKeyFor("check-lines", checkPrompt, "light", "easy");
  await aiCacheSet(easyKey, "check-lines:easy", { verdict: "correct" });
  const dispatched = await runService("check-lines", {
    cacheKeyInput: checkPrompt,
    dispatchInput: { taskKind: "single-question-check", inputLength: 20 },
    attempt: async () => {
      throw new Error("must not be called on a cache hit");
    },
  });
  assert.equal(dispatched.tier, "easy");
  assert.equal(dispatched.cached, true);
  assert.deepEqual(dispatched.result, { verdict: "correct" });

  // 3. All providers cooled down: the service refuses honestly with
  // a busy error BEFORE any provider is called.
  const resolved = resolveServiceModels("tutor-chat", { tier: "complex" });
  assert.ok(resolved.models.length > 0, "expected at least one model to resolve");
  const breaker = breakerForService("tutor-chat:complex");
  for (const m of resolved.models) {
    const key = modelKeyOf(m);
    breaker.recordFailure(key);
    breaker.recordFailure(key);
    breaker.recordFailure(key);
  }
  assert.equal(resolveServiceModels("tutor-chat", { tier: "complex" }).models.length, 0);
  let busyErr: unknown = null;
  let providerCalls = 0;
  try {
    await runService("tutor-chat", {
      tier: "complex",
      attempt: async () => {
        providerCalls += 1;
        return "x";
      },
    });
  } catch (err) {
    busyErr = err;
  }
  assert.ok(busyErr instanceof ServiceBusyError, "expected ServiceBusyError");
  assert.equal(providerCalls, 0, "no provider may be called while cooled down");
  resetAllBreakers();

  // 4. attemptWithService records success and failure without
  // changing the result (drop-in wrapper behaviour).
  const model = fakeModel("groq", "llama-3.3-70b-versatile");
  const ok = await attemptWithService("teach-back", "complex", model, async () => 42);
  assert.equal(ok, 42);
  let threw = false;
  try {
    await attemptWithService("teach-back", "complex", model, async () => {
      throw new Error("provider down");
    });
  } catch (err) {
    threw = true;
    assert.equal((err as Error).message, "provider down");
  }
  assert.equal(threw, true, "failures must rethrow unchanged");

  // 4b. attemptWithService with an isRetryable predicate: a
  // non-retryable error (our bug, bad schema) must NOT cool the
  // model — only genuine provider failures count.
  resetAllBreakers();
  resetHealth();
  const probeModel = fakeModel("google", "gemini-3.8-flash");
  let nonRetryableCalls = 0;
  const badSchemaErr = new Error("Invalid schema");
  try {
    await attemptWithService("check-lines", "complex", probeModel, async () => {
      nonRetryableCalls += 1;
      throw badSchemaErr;
    }, { isRetryable: () => false });
    assert.fail("should have thrown");
  } catch (err) {
    assert.equal(err, badSchemaErr);
  }
  assert.equal(nonRetryableCalls, 1);
  assert.equal(
    breakerForService("check-lines:complex").isAvailable("google/gemini-3.8-flash"),
    true,
    "non-retryable error must not cool the model"
  );
  assert.equal(
    healthSnapshot({ "check-lines": "Check Lines AI" }, {})
      .find((s) => s.serviceId === "check-lines")?.tiers.complex.calls,
    0,
    "non-retryable error must not count as a health failure"
  );

  // 5. stopChain: a non-retryable error stops the model loop after
  // the first model instead of burning the whole chain.
  let serviceErr: ServiceError | null = null;
  try {
    await runService("check-lines", {
      tier: "easy",
      attempt: async () => {
        throw stopChain(new Error("bad schema"));
      },
    });
  } catch (err) {
    serviceErr = err as ServiceError;
  }
  assert.ok(serviceErr instanceof ServiceError, "expected ServiceError");
  assert.equal(serviceErr.attempts.length, 1, "stopChain must halt after one model");
  assert.equal(serviceErr.tier, "easy");

  // 6. Five-deep chain: primary + 3 backups failing → the 4th
  // backup serves. Stubbed models (no network): the first four
  // attempts fail, the fifth answers.
  resetAllBreakers();
  const chainModels = [
    fakeModel("google", "gemini-3.8-flash"),
    fakeModel("pollinations", "openai"),
    fakeModel("sarvam", "sarvam-105b"),
    fakeModel("cohere", "command-a-03-2025"),
    fakeModel("google", "gemini-3.5-flash-lite"),
  ];
  let attemptsMade = 0;
  const served = await runService("check-lines", {
    tier: "complex",
    models: chainModels,
    attempt: async (model) => {
      attemptsMade += 1;
      if (attemptsMade < 5) throw new Error(`model ${model.modelId} down`);
      return "served by backup 4";
    },
  });
  assert.equal(served.result, "served by backup 4");
  assert.equal(served.attempts, 5);
  // The result names the SERVICE that served it ("Step Checker AI"),
  // never the provider/model that happened to answer — provider
  // labels stay in health/breaker records and server logs only.
  assert.equal(served.model, "Step Checker AI");
  assert.equal(served.cached, false);

  // 7. All 5 failing with no cache hit: honest error, request queued
  // for retry — and NOTHING fabricated as an answer.
  const { resetRetryQueue, retryQueueDepth } = await import("./retryQueue");
  resetRetryQueue();
  let allFailErr: ServiceError | null = null;
  try {
    await runService("check-lines", {
      tier: "complex",
      models: chainModels,
      attempt: async () => {
        throw new Error("every provider down");
      },
    });
  } catch (err) {
    allFailErr = err as ServiceError;
  }
  assert.ok(allFailErr instanceof ServiceError, "expected ServiceError");
  assert.equal(allFailErr.attempts.length, 5, "all 5 backups must have been tried");
  assert.equal(allFailErr.queuedForRetry, true, "failed request must be queued for retry");
  assert.equal(retryQueueDepth("check-lines", "complex"), 1);
  // The error carries no result — nothing was faked.
  assert.equal("result" in (allFailErr as unknown as Record<string, unknown>), false);

  // 8. Dispatcher with ZERO providers available: the rules-only path
  // still routes correctly — guide generation stays Complex, a small
  // check stays Easy — because the dispatcher never calls a provider.
  const allResolved = resolveServiceModels("guide-generation", { tier: "complex" });
  for (const m of allResolved.models) {
    const b = breakerForService("guide-generation:complex");
    b.recordFailure(modelKeyOf(m));
    b.recordFailure(modelKeyOf(m));
    b.recordFailure(modelKeyOf(m));
  }
  const { dispatch } = await import("./dispatcher");
  assert.equal(
    dispatch({ serviceId: "guide-generation", inputLength: 100 }).tier,
    "complex",
    "dispatcher must route with zero providers available"
  );
  assert.equal(
    dispatch({
      serviceId: "check-lines",
      taskKind: "single-question-check",
      inputLength: 40,
    }).tier,
    "easy",
    "dispatcher must route small jobs to Easy with zero providers available"
  );

  // Vision chain (Dec 5, photo-path expansion): Pollinations
  // ("openai", keyless) is in the reasoning/vision chain as the
  // safety net — with NO env keys set (this test process), it is the
  // ONLY vision model that resolves, so a photo read always has at
  // least one model to try even with no keys at all. The label is
  // the "provider/model" spec key, which is what the Arena vision
  // read matches on when it decides which images to send. The
  // breaker is reset first: earlier sections of this test record
  // failures and cool models down, and a cooled-down Pollinations
  // would be filtered out of the service list below.
  resetAllBreakers();
  const vision = getVisionModels();
  assert.ok(vision.length >= 1, "vision chain must not be empty with no keys");
  assert.ok(
    vision.some(
      (m) =>
        modelKeyOf(m) === "pollinations/openai" ||
        (m.provider === "pollinations" && m.modelId === "openai")
    ),
    "Pollinations must be in the vision chain"
  );
  const arenaVision = serviceVisionModels("arena-generation", "complex");
  assert.ok(arenaVision.length >= 1);
  assert.ok(
    arenaVision.some((m) => modelKeyOf(m) === "pollinations/openai"),
    "the Arena vision read must be able to reach Pollinations"
  );

  resetAllBreakers();
  resetHealth();
  console.log("run.test.ts: all assertions passed");
}

void main();
