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

  // 10. Tier decisions for the 15 follow-up routes (Dec 5) — the
  // exact dispatch inputs each route passes. Mandated-Complex
  // first, then the Brain-decided ones (short input → Easy,
  // long/multi-step/image → Complex).
  // Mandated Complex: builder-bot (guide edits), teach-back
  // (grading), music-part (vision/audio), enrich (guide work),
  // school/ai-material (teacher material), snap-to-solve (vision),
  // video-summary (summaries).
  assert.equal(
    dispatch({
      serviceId: "builder-bot",
      taskKind: "guide-generation",
      inputLength: 40,
    }).tier,
    "complex"
  );
  assert.equal(
    dispatch({
      serviceId: "teach-back",
      needsMultiStep: true,
      inputLength: 200,
    }).tier,
    "complex"
  );
  assert.equal(
    dispatch({ serviceId: "music", hasImage: true }).tier,
    "complex"
  );
  assert.equal(
    dispatch({ serviceId: "music", hasAudio: true }).tier,
    "complex"
  );
  assert.equal(
    dispatch({
      serviceId: "guide-generation",
      taskKind: "guide-generation",
      hasImage: true,
      inputLength: 100,
    }).tier,
    "complex"
  );
  assert.equal(
    dispatch({
      serviceId: "teacher-material",
      taskKind: "teacher-material",
      inputLength: 80,
    }).tier,
    "complex"
  );
  assert.equal(
    dispatch({
      serviceId: "snap-to-solve",
      hasImage: true,
      needsMultiStep: true,
    }).tier,
    "complex"
  );
  assert.equal(
    dispatch({ serviceId: "video-summary", inputLength: 100 }).tier,
    "complex"
  );
  // Brain-decided: check-lines — one line Easy, a full page Complex.
  assert.equal(
    dispatch({
      serviceId: "check-lines",
      taskKind: "single-question-check",
      inputLength: 60,
      needsMultiStep: false,
    }).tier,
    "easy"
  );
  assert.equal(
    dispatch({
      serviceId: "check-lines",
      inputLength: 400,
      needsMultiStep: true,
    }).tier,
    "complex"
  );
  // Brain-decided: check-reasoning — a handwriting photo is always
  // Complex (image + multi-step).
  assert.equal(
    dispatch({
      serviceId: "check-reasoning",
      hasImage: true,
      needsMultiStep: true,
    }).tier,
    "complex"
  );
  // Brain-decided: bell-ringer, concept-map, debate, warmup and
  // personalized-practice — short input Easy, long input or grading
  // Complex.
  assert.equal(
    dispatch({ serviceId: "warmup", inputLength: 120 }).tier,
    "easy"
  );
  assert.equal(
    dispatch({ serviceId: "warmup", inputLength: 2000 }).tier,
    "complex"
  );
  assert.equal(
    dispatch({ serviceId: "concept-map", inputLength: 120 }).tier,
    "easy"
  );
  assert.equal(
    dispatch({ serviceId: "concept-map", inputLength: 2000 }).tier,
    "complex"
  );
  assert.equal(
    dispatch({ serviceId: "debate", inputLength: 200 }).tier,
    "easy"
  );
  assert.equal(
    dispatch({
      serviceId: "debate",
      inputLength: 200,
      needsMultiStep: true,
    }).tier,
    "complex"
  );
  assert.equal(
    dispatch({ serviceId: "personalized-practice", inputLength: 200 })
      .tier,
    "easy"
  );
  assert.equal(
    dispatch({ serviceId: "personalized-practice", inputLength: 2000 })
      .tier,
    "complex"
  );
  // /api/videos runs the video-summary service's Easy tier
  // explicitly (verification lookups) — the route passes tier
  // "easy" to serviceModels rather than dispatching, because the
  // service itself is ALWAYS_COMPLEX and dispatch would return
  // Complex. The Easy tier exists for the service:
  assert.equal(tierConfig(getService("video-summary"), "easy").weight, "light");

  console.log("dispatcher.test.ts: all assertions passed");
}

main();
