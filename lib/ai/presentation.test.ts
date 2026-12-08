/**
 * Tests pinning the presentation rule (Wave 14 Job 3): NO external
 * provider name appears in ANY user-facing string — generation
 * progress labels, popup copy, error messages, health payloads,
 * or API error bodies. Provider names live only in code comments,
 * server logs and lib/ai internals.
 *
 * Run: npx tsx --test lib/ai/presentation.test.ts
 * (Plain node:assert, no network.)
 *
 * If a test here fails after a copy change, the fix is to reword
 * the string to name OUR service (Guide AI, Tutor AI, …) — never
 * to weaken the list below.
 */
import assert from "node:assert";
import {
  applyProgressEvent,
  initialProgressState,
  type GenerationProgressEvent,
  type GenerationProgressState,
} from "../generationProgress";
import {
  GENERATING_APOLOGY,
  GENERATING_PROCESS,
  GENERATING_STAGES,
} from "../../components/GeneratingPopup";
import {
  MISSING_KEY_MESSAGE,
  OVERLOADED_MESSAGE,
  safeErrorDetail,
} from "../providers";
import { stripModelLabels, ServiceError } from "./run";
import {
  publicChainReport,
  publicHealthSnapshot,
  type ServiceHealth,
} from "./health";
import { AI_SERVICES, serviceNames } from "./services";

/** Every external provider name that must never reach a student. */
const PROVIDER_NAMES = [
  "gemini",
  "pollinations",
  "cohere",
  "sarvam",
  "groq",
  "openrouter",
  "chatgpt",
  "github models",
  "nvidia",
  "cerebras",
  "deepseek",
  "hugging face",
  "huggingface",
  "moonshot",
  "zhipu",
  "qwen",
  "dashscope",
  "siliconflow",
  "aiml",
  "upstage",
  "minimax",
  "novita",
  "cloudflare",
  "ai21",
  "sambanova",
];

/** Fail with the offending name when a user-facing string leaks one. */
function assertNoProviderName(text: string, where: string): void {
  const lower = text.toLowerCase();
  for (const name of PROVIDER_NAMES) {
    assert.ok(
      !lower.includes(name),
      `${where} names an external provider ("${name}"): ${JSON.stringify(text)}`
    );
  }
}

/** Model labels the server can emit in a progress event (the full
 *  working pool + key-gated providers — the reducer must ignore
 *  every one of them). */
const MODEL_LABELS = [
  "google/gemini-3.8-flash",
  "google/gemini-3.5-flash-lite",
  "pollinations/openai",
  "sarvam/sarvam-105b",
  "cohere/command-a-03-2025",
  "groq/openai/gpt-oss-20b",
  "github/openai/gpt-4.1-mini",
  "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free",
];

async function main() {
  // 1. Generation progress: every event type, every model label —
  //    the rendered label + detail must never name a provider, and
  //    the work must be presented as OUR service (Guide AI).
  const start: GenerationProgressState = initialProgressState();
  assertNoProviderName(start.label, "initial progress label");
  assertNoProviderName(start.detail, "initial progress detail");

  const events: GenerationProgressEvent[] = [];
  for (const model of MODEL_LABELS) {
    events.push(
      { type: "attempt-start", attempt: 1, totalAttempts: 5, model, shape: "full" },
      { type: "attempt-start", attempt: 2, totalAttempts: 5, model, shape: "simplified" },
      { type: "attempt-failed", attempt: 1, totalAttempts: 5, model, reason: "timeout" },
      { type: "attempt-failed", attempt: 2, totalAttempts: 5, model, reason: "overloaded" },
      { type: "attempt-failed", attempt: 3, totalAttempts: 5, model, reason: "error" },
      { type: "attempt-succeeded", attempt: 1, totalAttempts: 5, model, salvaged: false },
      { type: "attempt-succeeded", attempt: 2, totalAttempts: 5, model, salvaged: true },
      { type: "repair-start", model },
      { type: "topup-start", model }
    );
  }
  events.push(
    { type: "checking" },
    { type: "repair-done", improved: true },
    { type: "repair-done", improved: false },
    { type: "topup-done", added: 3 },
    { type: "topup-done", added: 0 },
    { type: "done", guide: {} }
  );
  let sawGuideAi = false;
  for (const event of events) {
    const state = applyProgressEvent(start, event);
    assertNoProviderName(state.label, `progress label for ${event.type}`);
    assertNoProviderName(state.detail, `progress detail for ${event.type}`);
    if (state.label.includes("Guide AI")) sawGuideAi = true;
  }
  assert.ok(sawGuideAi, "progress labels must name our service (Guide AI)");

  // 2. The popup's own copy: stage titles/descriptions, the
  //    process explanation and the apology. (The stage id
  //    "providers" is internal and stays — only the shown text
  //    is pinned here.)
  assert.ok(
    GENERATING_STAGES.some((s) => s.id === "providers"),
    "the providers stage id is part of the stage machine — do not rename it silently"
  );
  for (const stage of GENERATING_STAGES) {
    assertNoProviderName(stage.title, `stage title "${stage.id}"`);
    assertNoProviderName(stage.description, `stage description "${stage.id}"`);
  }
  // Wave 15.1: the stage titles must match the progress-bar labels
  // (lib/generationProgress.ts) — the Dec 8 re-test read the
  // checklist, not the bar, and found "Checking your guide" with
  // no "Guide AI is" prefix and a providers title with no attempt
  // counter (the counter is live progress state, rendered by the
  // popup when the stage is active — see GeneratingPopup.tsx).
  assert.equal(
    GENERATING_STAGES.find((s) => s.id === "checking")?.title,
    "Guide AI is checking your guide",
    "the checking stage title must carry the Guide AI prefix, like the bar label"
  );
  assert.ok(
    (GENERATING_STAGES.find((s) => s.id === "providers")?.title ?? "").startsWith(
      "Guide AI is building your guide"
    ),
    "the providers stage title must name Guide AI building the guide"
  );
  assertNoProviderName(GENERATING_PROCESS, "GENERATING_PROCESS");
  assertNoProviderName(GENERATING_APOLOGY, "GENERATING_APOLOGY");
  assert.ok(
    GENERATING_PROCESS.includes("Guide AI"),
    "the process explanation must present the work as Guide AI"
  );

  // 3. Error messages returned to the client.
  assertNoProviderName(MISSING_KEY_MESSAGE, "MISSING_KEY_MESSAGE");
  assertNoProviderName(OVERLOADED_MESSAGE, "OVERLOADED_MESSAGE");
  const scrubbed = safeErrorDetail(
    new Error(
      "Gemini API error 429: google/gemini-3.8-flash quota exhausted; " +
        "Pollinations also failed; key AIzaSyD1234567890abcdefghij"
    )
  );
  assertNoProviderName(scrubbed, "safeErrorDetail output");
  assert.ok(!scrubbed.includes("AIza"), "safeErrorDetail must still strip keys");
  assert.ok(
    scrubbed.includes("the AI service"),
    "scrubbed provider names become 'the AI service'"
  );

  // 4. ServiceError names the service, not its id or a provider.
  const serviceErr = new ServiceError(
    "check-lines",
    "complex",
    [{ model: "google/gemini-3.8-flash", ms: 100, kind: "failed" }],
    new Error("boom")
  );
  assertNoProviderName(serviceErr.message, "ServiceError message");
  assert.ok(
    serviceErr.message.includes("Step Checker AI"),
    "ServiceError must name the service display name"
  );
  assert.ok(
    !serviceErr.message.includes("check-lines"),
    "ServiceError must not expose the internal service id"
  );

  // 5. Attempt records sent to the client lose their model labels.
  const stripped = stripModelLabels([
    { model: "google/gemini-3.8-flash", ms: 120, kind: "timeout", status: 429, retryAfterMs: 5000 },
    { model: "pollinations/openai", ms: 900, kind: "error" },
  ]);
  assert.equal(stripped.length, 2);
  assertNoProviderName(JSON.stringify(stripped), "stripped attempt records");
  assert.equal(
    (stripped[0] as Record<string, unknown>).ms,
    120,
    "stripping keeps the timing/retry fields the client uses"
  );

  // 6. The health endpoint payload: depth + counts only, no model lists.
  const fakeHealth: ServiceHealth[] = [
    {
      serviceId: "guide-generation",
      name: "Guide AI",
      status: "degraded",
      tiers: {
        easy: {
          tier: "easy",
          status: "up",
          calls: 5,
          failures: 0,
          failureRate: 0,
          lastLatencyMs: 120,
          lastErrorAt: null,
          cacheHits: 2,
          cacheMisses: 3,
          cacheHitRate: 0.4,
          queueDepth: 0,
          cooledDownProviders: 1,
          models: [
            { model: "google/gemini-3.8-flash", calls: 5, failures: 0, lastLatencyMs: 120, cooledDown: false },
            { model: "pollinations/openai", calls: 0, failures: 0, lastLatencyMs: null, cooledDown: true },
          ],
        },
        complex: {
          tier: "complex",
          status: "degraded",
          calls: 3,
          failures: 1,
          failureRate: null,
          lastLatencyMs: 900,
          lastErrorAt: "2026-12-07T00:00:00.000Z",
          cacheHits: 0,
          cacheMisses: 3,
          cacheHitRate: 0,
          queueDepth: 1,
          cooledDownProviders: 1,
          models: [
            { model: "cohere/command-a-03-2025", calls: 1, failures: 1, lastLatencyMs: 900, cooledDown: true },
          ],
        },
      },
    },
  ];
  const pub = publicHealthSnapshot(fakeHealth);
  assertNoProviderName(JSON.stringify(pub), "public health snapshot");
  assert.ok(!("models" in pub[0].tiers.easy), "public snapshot drops the per-model list");
  assert.equal(pub[0].tiers.easy.calls, 5, "counts survive the strip");
  assert.equal(pub[0].tiers.complex.cooledDownProviders, 1);
  const pubChains = publicChainReport([
    { serviceId: "guide-generation", tier: "complex", depth: 5, distinctProviders: 4, models: ["google/gemini-3.8-flash", "pollinations/openai"] },
  ]);
  assertNoProviderName(JSON.stringify(pubChains), "public chain report");
  assert.equal(pubChains[0].depth, 5, "chain depth survives the strip");
  assert.equal(pubChains[0].distinctProviders, 4);

  // 7. Every service display name is ours — no provider name in
  //    any service name, and every service reads as a StudySMART AI.
  for (const s of AI_SERVICES) {
    assertNoProviderName(s.name, `service name "${s.id}"`);
    assert.ok(s.name.endsWith("AI"), `service "${s.id}" must read as an AI service`);
  }
  for (const name of Object.values(serviceNames())) {
    assertNoProviderName(name, "serviceNames()");
  }

  console.log("presentation: all assertions passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
