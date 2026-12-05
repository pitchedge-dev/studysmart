/**
 * Tests for the cost router extension (lib/ai/router.ts).
 * Run: npx tsc lib/ai/router.test.ts --outDir .test-out --module
 *        commonjs --target es2020 --esModuleInterop --skipLibCheck
 *        && node .test-out/lib/ai/router.test.js; rm -rf .test-out
 * (Plain node:assert, no network, no DB. Fake models are plain
 * objects — modelLabel falls back to provider/modelId for them.)
 */
import assert from "node:assert";
import type { LanguageModel } from "ai";
import {
  classifyAiTask,
  distinctProviders,
  filterCooledModels,
  modelKeyOf,
  orderModelsByWeight,
  providerKeyOf,
  selectFallbackChain,
} from "./router";
import { breakerForService, resetAllBreakers } from "./breaker";

function fakeModel(provider: string, modelId: string): LanguageModel {
  return { provider, modelId } as unknown as LanguageModel;
}

function main() {
  // Classification: guide generation is standard weight, owned by Guide AI.
  const guide = classifyAiTask({ task: "guide" });
  assert.equal(guide.serviceId, "guide-generation");
  assert.equal(guide.weight, "standard");

  // A short chat is light and owned by Tutor AI.
  const chat = classifyAiTask({ task: "simple-chat" });
  assert.equal(chat.serviceId, "tutor-chat");
  assert.equal(chat.weight, "light");

  // Vision work is heavy.
  const vision = classifyAiTask({ task: "vision" });
  assert.equal(vision.weight, "heavy");

  // An image upgrades ANY task to heavy — a text-only model must
  // never be asked to read a photo.
  const chatWithImage = classifyAiTask({ task: "simple-chat", hasImage: true });
  assert.equal(chatWithImage.weight, "heavy");

  // Provider key: the SDK's provider field, not the model id.
  assert.equal(providerKeyOf(fakeModel("google", "gemini-3.8-flash")), "google");
  assert.equal(providerKeyOf(fakeModel("pollinations", "openai")), "pollinations");

  // Ordering: light tasks try the lite models FIRST (small/fast/cheap),
  // then the category chain — the Easy tier's whole point.
  const lite = [fakeModel("google", "gemini-3.1-flash-lite")];
  const chain = [
    fakeModel("google", "gemini-3.8-flash"),
    fakeModel("groq", "llama-3.3-70b-versatile"),
  ];
  const lightOrdered = orderModelsByWeight("light", chain, lite, []);
  assert.equal(lightOrdered[0].modelId, "gemini-3.1-flash-lite");
  assert.equal(lightOrdered.length, 3);

  // Heavy tasks try the vision models first.
  const visionModels = [fakeModel("google", "gemini-3.8-flash-vision")];
  const heavyOrdered = orderModelsByWeight("heavy", chain, lite, visionModels);
  assert.equal(heavyOrdered[0].modelId, "gemini-3.8-flash-vision");

  // Standard tasks keep the category chain unchanged.
  const stdOrdered = orderModelsByWeight("standard", chain, lite, visionModels);
  assert.deepEqual(
    stdOrdered.map((m) => m.modelId),
    ["gemini-3.8-flash", "llama-3.3-70b-versatile"]
  );

  // Duplicates are removed, first occurrence wins.
  const dupOrdered = orderModelsByWeight(
    "light",
    [fakeModel("google", "gemini-3.1-flash-lite")],
    lite,
    []
  );
  assert.equal(dupOrdered.length, 1);

  // Breaker filtering is per service tier AND per model: cooling
  // gemini-3.8-flash for Guide AI removes only that model — its
  // sibling gemini-3.5-lite still serves, and Tutor AI is untouched.
  resetAllBreakers();
  const breaker = breakerForService("guide-generation:complex");
  breaker.recordFailure("google/gemini-3.8-flash");
  breaker.recordFailure("google/gemini-3.8-flash");
  breaker.recordFailure("google/gemini-3.8-flash");
  const chainWithSibling = [
    fakeModel("google", "gemini-3.8-flash"),
    fakeModel("google", "gemini-3.5-flash-lite"),
    fakeModel("groq", "llama-3.3-70b-versatile"),
  ];
  const guideModels = filterCooledModels("guide-generation:complex", chainWithSibling);
  assert.deepEqual(
    guideModels.map((m) => m.modelId),
    ["gemini-3.5-flash-lite", "llama-3.3-70b-versatile"],
    "cooling one model must not cool its sibling on the same provider"
  );
  const tutorModels = filterCooledModels("tutor-chat:complex", chainWithSibling);
  assert.equal(tutorModels.length, 3, "other services keep the cooled model");
  assert.equal(modelKeyOf(fakeModel("google", "gemini-3.8-flash")), "google/gemini-3.8-flash");
  resetAllBreakers();

  // Fallback chain selection: primary + 4 backups, ordered across
  // DIFFERENT providers first — never the same provider twice in a
  // row while another provider still has an unused model.
  const pool = [
    fakeModel("google", "gemini-3.8-flash"),
    fakeModel("google", "gemini-3.5-flash-lite"),
    fakeModel("google", "gemini-3.1-flash-lite"),
    fakeModel("pollinations", "openai"),
    fakeModel("sarvam", "sarvam-105b"),
    fakeModel("cohere", "command-a-03-2025"),
    fakeModel("groq", "llama-3.3-70b-versatile"),
  ];
  const selected = selectFallbackChain(pool);
  assert.equal(selected.length, 5, "chain must be exactly 5 deep");
  assert.equal(distinctProviders(selected), 5, "first 5 must cover 5 providers");
  for (let i = 1; i < selected.length; i++) {
    assert.notEqual(
      providerKeyOf(selected[i]),
      providerKeyOf(selected[i - 1]),
      "same provider twice in a row"
    );
  }

  // With only 4 working providers, the 5th slot is a sibling model
  // on a healthy provider — and the chain still reports 4 distinct.
  const fourPool = pool.filter((m) => providerKeyOf(m) !== "groq");
  const fourChain = selectFallbackChain(fourPool);
  assert.equal(fourChain.length, 5);
  assert.equal(distinctProviders(fourChain), 4);
  const providers = fourChain.map((m) => providerKeyOf(m));
  assert.equal(
    new Set(providers).size,
    4,
    "5th slot must be a sibling model, not a 5th provider"
  );

  // With fewer models than 5, the chain is honestly shorter.
  const short = selectFallbackChain([fakeModel("pollinations", "openai")]);
  assert.equal(short.length, 1);
  assert.equal(distinctProviders(short), 1);

  console.log("router.test.ts: all assertions passed");
}

main();
