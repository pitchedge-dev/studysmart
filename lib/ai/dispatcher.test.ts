/**
 * Tests for the StudySMART Brain dispatcher (lib/ai/dispatcher.ts)
 * — the master router that picks Easy vs Complex per request.
 * Run: npx tsc lib/ai/dispatcher.test.ts --outDir .test-out --module
 *        commonjs --target es2020 --esModuleInterop --skipLibCheck
 *        && node .test-out/lib/ai/dispatcher.test.js; rm -rf .test-out
 * (Plain node:assert, no network, no DB. The dispatcher is purely
 * rule-based — no provider call happens on the routing path.)
 */
import assert from "node:assert";
import type { LanguageModel } from "ai";
import {
  complexityScore,
  dispatch,
  tierConfig,
  tierServiceId,
} from "./dispatcher";
import { orderModelsByWeight } from "./router";
import { breakerForService, resetAllBreakers } from "./breaker";
import { cacheKeyFor } from "./cache";
import { getService } from "./services";

function fakeModel(provider: string, modelId: string): LanguageModel {
  return { provider, modelId } as unknown as LanguageModel;
}

function main() {
  // 1. Generating a study guide is ALWAYS Complex — even a short one.
  assert.equal(
    dispatch({ serviceId: "guide-generation", inputLength: 12 }).tier,
    "complex"
  );
  assert.equal(
    dispatch({
      serviceId: "guide-generation",
      taskKind: "guide-generation",
      inputLength: 12,
    }).tier,
    "complex"
  );

  // 2. Homework Help is ALWAYS Complex.
  assert.equal(
    dispatch({ serviceId: "tutor-chat", inputLength: 5 }).tier,
    "complex"
  );
  assert.equal(
    dispatch({ serviceId: "homework-tools", taskKind: "homework-help" }).tier,
    "complex"
  );
  assert.equal(
    dispatch({ serviceId: "guide-extras", inputLength: 20 }).tier,
    "complex"
  );

  // 3. Checking a single question (and similarly small jobs) goes to Easy.
  const check = dispatch({
    serviceId: "check-lines",
    taskKind: "single-question-check",
    inputLength: 60,
  });
  assert.equal(check.tier, "easy");
  assert.equal(
    dispatch({ serviceId: "teach-back", taskKind: "mcq-grading", inputLength: 80 })
      .tier,
    "easy"
  );
  assert.equal(
    dispatch({ serviceId: "check-lines", taskKind: "hint-nudge", inputLength: 40 })
      .tier,
    "easy"
  );
  assert.equal(
    dispatch({ serviceId: "feedback", taskKind: "short-lookup", inputLength: 30 })
      .tier,
    "easy"
  );

  // 4. Anything with an image goes to Complex — even for a service
  // that would otherwise run Easy.
  assert.equal(
    dispatch({
      serviceId: "check-lines",
      taskKind: "single-question-check",
      hasImage: true,
      inputLength: 60,
    }).tier,
    "complex"
  );
  assert.equal(
    dispatch({ serviceId: "transcribe", hasAudio: true }).tier,
    "complex"
  );

  // Essay grading and multi-step reasoning go to Complex.
  assert.equal(
    dispatch({ serviceId: "feedback", isEssayGrading: true }).tier,
    "complex"
  );
  assert.equal(
    dispatch({ serviceId: "debate", needsMultiStep: true }).tier,
    "complex"
  );

  // A long input goes to Complex even for a small-job kind.
  assert.equal(
    dispatch({
      serviceId: "check-lines",
      taskKind: "single-question-check",
      inputLength: 5000,
    }).tier,
    "complex"
  );

  // 5. Everything else is decided by the score (the tiebreaker):
  // a short, plain lookup lands Easy; the score rises with length.
  assert.ok(complexityScore({ serviceId: "warmup", inputLength: 20 }) < 50);
  assert.ok(
    complexityScore({ serviceId: "warmup", inputLength: 3000 }) >= 50,
    "long input must push the score over the threshold"
  );
  assert.equal(
    dispatch({ serviceId: "warmup", inputLength: 20 }).tier,
    "easy"
  );

  // 6. The Easy tier selects the smaller/faster model first: light
  // ordering puts the lite model ahead of the full model.
  const lite = [fakeModel("google", "gemini-3.1-flash-lite")];
  const full = [fakeModel("google", "gemini-3.8-flash")];
  const easyFirst = orderModelsByWeight("light", full, lite, []);
  assert.equal(easyFirst[0].modelId, "gemini-3.1-flash-lite");
  const complexFirst = orderModelsByWeight("standard", full, lite, []);
  assert.equal(complexFirst[0].modelId, "gemini-3.8-flash");

  // 7. Tier config: Easy is light with a higher concurrency cap (its
  // models answer faster); Complex keeps the service's own weight.
  const guide = getService("guide-generation");
  const easyConfig = tierConfig(guide, "easy");
  const complexConfig = tierConfig(guide, "complex");
  assert.equal(easyConfig.weight, "light");
  assert.equal(complexConfig.weight, "standard");
  assert.ok(easyConfig.concurrency > complexConfig.concurrency);
  assert.equal(tierServiceId("guide-generation", "easy"), "guide-generation:easy");
  assert.equal(tierServiceId("guide-generation", "complex"), "guide-generation:complex");

  // 8. Per-tier isolation: cooling a model for the Easy tier does
  // not cool it for the Complex tier of the same service.
  resetAllBreakers();
  const easyBreaker = breakerForService("check-lines:easy");
  easyBreaker.recordFailure("google/gemini-3.8-flash");
  easyBreaker.recordFailure("google/gemini-3.8-flash");
  easyBreaker.recordFailure("google/gemini-3.8-flash");
  assert.equal(easyBreaker.isAvailable("google/gemini-3.8-flash"), false);
  assert.equal(
    breakerForService("check-lines:complex").isAvailable("google/gemini-3.8-flash"),
    true,
    "Easy-tier cooldown must not touch the Complex tier"
  );

  // 9. Per-tier cache namespaces: Easy and Complex keys never collide.
  const kEasy = cacheKeyFor("check-lines", "3x + 5 = 20", "light", "easy");
  const kComplex = cacheKeyFor("check-lines", "3x + 5 = 20", "standard", "complex");
  assert.notEqual(kEasy, kComplex);
  resetAllBreakers();

  console.log("dispatcher.test.ts: all assertions passed");
}

main();
