/**
 * Load harness + honest capacity estimate (Wave 14 Job 3 — SCALE).
 *
 * WHAT IT MEASURES (no network, no provider keys, no paid calls):
 * the generation PIPELINE's own throughput — runService through
 * its queue, cache, in-flight dedup, breaker and fallback chain —
 * under simulated provider latency, using stubbed models (the
 * `models` override) and a stubbed attempt function. It measures
 * OUR code, not the providers.
 *
 * WHAT IT DOES NOT MEASURE: the providers' own free-tier quotas.
 * Those are the binding constraint, and they are modelled
 * separately in estimateDailyCapacity from documented numbers
 * (see FREE_TIER_BUDGETS — each with its source). The harness
 * never claims 10k/day is achieved unless the numbers support it.
 *
 * RUN: npx tsx --test lib/ai/loadHarness.test.ts
 * (Plain node:assert. The test prints the capacity report.)
 *
 * HONEST SCOPE: these are our own AI services — routing, prompts,
 * tiers, fallback chains, caching, queues — built around hosted
 * providers. They are NOT freshly trained in-house models, and no
 * number in this file claims otherwise.
 */

import type { LanguageModel } from "ai";
import { runService } from "./run";
import { resetAllBreakers } from "./breaker";
import { resetServiceQueue, serviceQueue } from "./queue";
import { resetMemoryCache } from "./cache";
import { resetHealth } from "./health";
import { resetRetryQueue } from "./retryQueue";
import type { ServiceTier } from "./dispatcher";

/** A stub model for the harness: never called, only labelled. */
export function fakeModel(provider: string, modelId: string): LanguageModel {
  return { provider, modelId } as unknown as LanguageModel;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Reset every piece of shared lib/ai state between simulations. */
export function resetLoadHarness(): void {
  resetAllBreakers();
  resetServiceQueue();
  resetMemoryCache();
  resetHealth();
  resetRetryQueue();
}

export type LoadSimulationOptions = {
  /** Service to drive. Default "tutor-chat". */
  serviceId?: string;
  /** Tier to drive. Default "easy". */
  tier?: ServiceTier;
  /** Concurrent requests to fire. Default 24. Keep below the
   *  tier's queue capacity (concurrency + 25 waiting) or the
   *  excess is refused with ServiceBusyError and counted as such. */
  requests?: number;
  /** Distinct prompts to cycle through. Default = requests (no
   *  sharing). Fewer than requests exercises cache + dedup. */
  distinctPrompts?: number;
  /** Simulated provider latency per attempt, ms. Default 200. */
  latencyMs?: number;
  /** Every Nth request's FIRST attempt fails (falls to the 2nd
   *  model). 0 = never fail. Default 0. */
  failFirstAttemptEvery?: number;
  /** Stubbed chain. Default 5 models across the working pool. */
  models?: LanguageModel[];
};

export type LoadSimulationResult = {
  requests: number;
  successes: number;
  failures: number;
  /** Refused by the queue (line full) — a capacity signal, not a provider failure. */
  busyRejections: number;
  cacheHits: number;
  deduped: number;
  /** Total provider-attempt calls the stub saw. */
  attemptCalls: number;
  /** Provider attempts per successful prompt (1.0 = first try every time). */
  avgAttemptsPerSuccess: number;
  wallMs: number;
  throughputPerSec: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  /** Highest concurrency the service queue saw (health). */
  maxActiveSeen: number;
};

/**
 * Drive `requests` concurrent runService calls with a stubbed
 * provider. No network: the attempt function only sleeps.
 */
export async function runLoadSimulation(
  opts: LoadSimulationOptions = {}
): Promise<LoadSimulationResult> {
  const serviceId = opts.serviceId ?? "tutor-chat";
  const tier = opts.tier ?? "easy";
  const requests = opts.requests ?? 24;
  const distinctPrompts = opts.distinctPrompts ?? requests;
  const latencyMs = opts.latencyMs ?? 200;
  const failEvery = opts.failFirstAttemptEvery ?? 0;
  const models = opts.models ?? [
    fakeModel("google", "gemini-3.8-flash"),
    fakeModel("pollinations", "openai"),
    fakeModel("sarvam", "sarvam-105b"),
    fakeModel("cohere", "command-a-03-2025"),
    fakeModel("google", "gemini-3.5-flash-lite"),
  ];
  let attemptCalls = 0;
  const latencies: number[] = [];
  let successes = 0;
  let failures = 0;
  let busyRejections = 0;
  let cacheHits = 0;
  let deduped = 0;

  const startedAt = Date.now();
  await Promise.all(
    Array.from({ length: requests }, (_, i) => {
      const prompt = `Load harness prompt ${i % distinctPrompts} for ${serviceId}`;
      let callAttempts = 0;
      const reqStartedAt = Date.now();
      return runService(serviceId, {
        tier,
        cacheKeyInput: prompt,
        models,
        timeoutMs: 30_000,
        // Stubbed attempts are a simulation, not real provider
        // traffic: they must not pollute live health/breaker stats.
        recordHealth: false,
        attempt: async () => {
          attemptCalls += 1;
          callAttempts += 1;
          await sleep(latencyMs);
          if (failEvery > 0 && i % failEvery === 0 && callAttempts === 1) {
            throw new Error("simulated first-attempt failure");
          }
          return { ok: true, prompt };
        },
      })
        .then((r) => {
          successes += 1;
          latencies.push(Date.now() - reqStartedAt);
          if (r.cached) cacheHits += 1;
          if (r.deduped) deduped += 1;
        })
        .catch((err: unknown) => {
          failures += 1;
          latencies.push(Date.now() - reqStartedAt);
          if (
            err instanceof Error &&
            err.name === "ServiceBusyError"
          ) {
            busyRejections += 1;
          }
        });
    })
  );
  const wallMs = Date.now() - startedAt;
  latencies.sort((a, b) => a - b);
  const avgLatencyMs =
    latencies.length > 0
      ? latencies.reduce((s, v) => s + v, 0) / latencies.length
      : 0;
  const p95LatencyMs =
    latencies.length > 0
      ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))]
      : 0;
  return {
    requests,
    successes,
    failures,
    busyRejections,
    cacheHits,
    deduped,
    attemptCalls,
    avgAttemptsPerSuccess: successes > 0 ? attemptCalls / successes : 0,
    wallMs,
    throughputPerSec: wallMs > 0 ? (successes / wallMs) * 1000 : 0,
    avgLatencyMs,
    p95LatencyMs,
    maxActiveSeen: serviceQueue.maxActiveSeen(`${serviceId}:${tier}`),
  };
}

// ---------------------------------------------------------------------------
// Daily capacity — the honest ceiling on the current free tiers
// ---------------------------------------------------------------------------

export type ProviderBudget = {
  /** Provider / model group. */
  name: string;
  /** Free-tier calls available per day. */
  callsPerDay: number;
  /** Where the number comes from — read it before trusting it. */
  source: string;
};

/**
 * The working pool's free-tier budgets, as documented (Dec 7).
 *
 * - Gemini: AI Studio rate-limit readings for a free project,
 *   Oct–Nov 2026 (several independent readings agree): Flash
 *   models 20 requests/day each, Flash-Lite models 500/day each.
 *   The pool uses 3.8 + 3.6 Flash (20 + 20) and 3.5 + 3.1
 *   Flash-Lite (500 + 500) = 1,040/day. Google says these limits
 *   vary by project and are not guaranteed; verify against the
 *   project's own AI Studio page before planning on them. Limits
 *   are per project, not per key — a second key adds nothing.
 * - Pollinations: 1 reply / 45s per egress IP, documented in
 *   lib/chatFallback.ts (POLLINATIONS_RETRY_AFTER_MS) =
 *   86,400 / 45 = 1,920/day per IP. Vercel egress IPs are SHARED
 *   across projects, so the real rate is lower and unpredictable —
 *   treat 1,920 as the optimistic per-IP ceiling.
 * - Cohere trial: ~33 calls/day, effectively exhausted
 *   (lib/chatFallback.ts header).
 * - Sarvam: free-tier allowance is not documented anywhere this
 *   repo can verify — excluded (0) from the conservative ceiling.
 *   Measure it from the project's own key before counting it.
 */
export const FREE_TIER_BUDGETS: ProviderBudget[] = [
  {
    name: "Gemini (3.8 + 3.6 Flash @ ~20/day, 3.5 + 3.1 Flash-Lite @ ~500/day)",
    callsPerDay: 1040,
    source:
      "AI Studio rate-limit readings, Oct–Nov 2026 (independent reports agree); Google: limits vary, not guaranteed; per project, not per key.",
  },
  {
    name: "Pollinations (1 reply / 45s per egress IP)",
    callsPerDay: 1920,
    source:
      "lib/chatFallback.ts POLLINATIONS_RETRY_AFTER_MS = 45,000ms; optimistic — Vercel egress IPs are shared.",
  },
  {
    name: "Cohere trial",
    callsPerDay: 33,
    source: "Trial key, ~33 calls/day, effectively exhausted (lib/chatFallback.ts).",
  },
  {
    name: "Sarvam (unknown free allowance — excluded)",
    callsPerDay: 0,
    source:
      "No verifiable free-tier number in-repo; measure from the project's own key before counting it.",
  },
];

/** Sum of the documented free-tier budgets above. */
export const FREE_TIER_CALLS_PER_DAY = FREE_TIER_BUDGETS.reduce(
  (s, b) => s + b.callsPerDay,
  0
);

/**
 * What a paid tier or a new provider key would add (no card, no
 * sign-up in this job — planning numbers only, from in-repo docs
 * and public pricing pages read Dec 7):
 * - Groq free plan (KEY-GATED, no key today): 1,000 requests/day
 *   per model — gpt-oss-120b, gpt-oss-20b and qwen3.8-27b =
 *   +3,000/day (lib/providers.ts header). One key unlocks all three.
 * - OpenRouter free :free models (PARKED): 50 requests/day with no
 *   purchase — negligible at this scale (lib/providers.ts header).
 * - Paid Gemini Tier 1: 3.8 Flash 10,000 requests/day (public
 *   pricing/rate-limit pages, Oct 2026) — a paid tier, needs a
 *   card and a parent decision; NOT started here.
 */
export const SCALE_OPTIONS: ProviderBudget[] = [
  {
    name: "Groq key (free plan, 3 models @ 1,000/day)",
    callsPerDay: 3000,
    source: "lib/providers.ts header — key-gated today, no key set.",
  },
  {
    name: "OpenRouter free :free models (parked)",
    callsPerDay: 50,
    source: "lib/providers.ts header — 50/day with no purchase.",
  },
  {
    name: "Paid Gemini Tier 1 (3.8 Flash)",
    callsPerDay: 10000,
    source:
      "Public Gemini API pricing/rate-limit pages, Oct 2026 — paid tier, needs a card + parent decision.",
  },
];

export type DailyCapacityInput = {
  /** Provider calls available per day. Default: the free-tier sum. */
  providerCallsPerDay?: number;
  /** Provider attempts per successful prompt (measured by the
   *  simulation). Default 1.2 (mostly first-try, some retries). */
  avgAttemptsPerPrompt?: number;
  /** Fraction of requests served from cache (shared class
   *  material repeats). Default 0.2. An assumption — measure it
   *  from live health data, don't treat it as a fact. */
  cacheHitRate?: number;
  /** Fraction of requests absorbed by in-flight dedup (same prompt
   *  arriving together). Default 0. Only helps simultaneous
   *  bursts, not spread-out traffic. */
  dedupRate?: number;
  /** Measured pipeline throughput (requests/sec, one instance).
   *  Omit when unmeasured — the provider ceiling binds first
   *  anyway at this scale. */
  pipelineThroughputPerSec?: number;
};

export type DailyCapacityEstimate = {
  providerCallsPerDay: number;
  /** Prompts/day the provider quotas allow. */
  providerLimitedPromptsPerDay: number;
  /** Prompts/day the pipeline allows (one instance), or null. */
  pipelineLimitedPromptsPerDay: number | null;
  /** The real ceiling: the smaller of the two. */
  ceilingPromptsPerDay: number;
  bindingConstraint: "provider quotas" | "pipeline throughput";
  gapTo10k: number;
  gapTo20k: number;
  /** Provider calls/day 10k prompts would need at this efficiency. */
  callsNeededPerDayFor10k: number;
  /** Provider calls/day 20k prompts would need at this efficiency. */
  callsNeededPerDayFor20k: number;
};

/**
 * Pure capacity math. A prompt costs avgAttempts provider calls,
 * except the fraction served free by cache/dedup (h), which costs
 * zero: calls per prompt = avgAttempts * (1 - h).
 */
export function estimateDailyCapacity(
  input: DailyCapacityInput = {}
): DailyCapacityEstimate {
  const providerCallsPerDay =
    input.providerCallsPerDay ?? FREE_TIER_CALLS_PER_DAY;
  const avgAttempts = input.avgAttemptsPerPrompt ?? 1.2;
  const freeFraction = Math.min(
    0.9,
    Math.max(0, (input.cacheHitRate ?? 0.2) + (input.dedupRate ?? 0))
  );
  const callsPerPrompt = avgAttempts * (1 - freeFraction);
  const providerLimited = Math.floor(providerCallsPerDay / callsPerPrompt);
  const pipelineLimited =
    input.pipelineThroughputPerSec !== undefined
      ? Math.floor(input.pipelineThroughputPerSec * 86_400)
      : null;
  const ceiling =
    pipelineLimited === null
      ? providerLimited
      : Math.min(providerLimited, pipelineLimited);
  return {
    providerCallsPerDay,
    providerLimitedPromptsPerDay: providerLimited,
    pipelineLimitedPromptsPerDay: pipelineLimited,
    ceilingPromptsPerDay: ceiling,
    bindingConstraint:
      pipelineLimited !== null && pipelineLimited < providerLimited
        ? "pipeline throughput"
        : "provider quotas",
    gapTo10k: Math.max(0, 10_000 - ceiling),
    gapTo20k: Math.max(0, 20_000 - ceiling),
    callsNeededPerDayFor10k: Math.ceil(10_000 * callsPerPrompt),
    callsNeededPerDayFor20k: Math.ceil(20_000 * callsPerPrompt),
  };
}

/** One human-readable capacity report, for the test output and the Wave 14 report. */
export function capacityReportText(
  estimate: DailyCapacityEstimate,
  sim?: LoadSimulationResult
): string {
  const lines = [
    "StudySMART AI capacity (measured, no network — see lib/ai/loadHarness.ts)",
    `  Free-tier provider calls/day: ${estimate.providerCallsPerDay.toLocaleString()} (${FREE_TIER_BUDGETS.map((b) => `${b.name}: ${b.callsPerDay.toLocaleString()}`).join("; ")})`,
    `  Provider-limited prompts/day: ${estimate.providerLimitedPromptsPerDay.toLocaleString()}`,
    `  Pipeline-limited prompts/day (one instance): ${estimate.pipelineLimitedPromptsPerDay === null ? "not measured" : estimate.pipelineLimitedPromptsPerDay.toLocaleString()}`,
    `  CEILING: ${estimate.ceilingPromptsPerDay.toLocaleString()} prompts/day — binding constraint: ${estimate.bindingConstraint}`,
    `  Gap to 10,000/day: ${estimate.gapTo10k.toLocaleString()} prompts/day (needs ${estimate.callsNeededPerDayFor10k.toLocaleString()} provider calls/day)`,
    `  Gap to 20,000/day: ${estimate.gapTo20k.toLocaleString()} prompts/day (needs ${estimate.callsNeededPerDayFor20k.toLocaleString()} provider calls/day)`,
    "  Vercel Hobby limits (not changeable in code): 60s function timeout (lib/generationBudget.ts); 1 cron/day (vercel.json); queue/breaker/cache state is per serverless instance — instances multiply concurrency but share the same provider quotas; the Supabase cache is the cross-instance layer.",
  ];
  if (sim) {
    lines.push(
      `  Simulated pipeline: ${sim.successes}/${sim.requests} ok in ${sim.wallMs}ms (${sim.throughputPerSec.toFixed(1)}/s, p95 ${sim.p95LatencyMs}ms, ${sim.attemptCalls} provider attempts, ${sim.cacheHits} cache hits, ${sim.deduped} deduped, ${sim.busyRejections} queue refusals).`
    );
  }
  return lines.join("\n");
}
