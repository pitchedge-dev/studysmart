/**
 * Smart AI Cost Router — task classification (StudySMART "own AIs", Dec 5).
 *
 * Extends the existing lib/costRouter.ts (do not duplicate it): every
 * task is classified by weight — lightweight tasks (short text, hints,
 * grading MCQs, simple Q&A) go to fast low-cost models, heavy tasks
 * (vision/image uploads, essay grading, music part extraction, long
 * generation, audio) go to full multimodal models — and every task
 * is assigned to the ONE service that owns it, so the request is
 * routed, cached, queued and health-tracked under that service.
 *
 * The pure helpers here (ordering + breaker filtering over model
 * lists passed in) are unit-testable without any provider. The live
 * resolution against lib/providers.ts lives in lib/ai/run.ts.
 */

import {
  routeCost,
  type CostTaskKind,
  type CostTier,
} from "../costRouter";
import { breakerForService } from "./breaker";
import { getService, type AiServiceId } from "./services";
import { modelLabel } from "../providers";
import type { LanguageModel } from "ai";

/** Which service owns each cost-router task kind. */
const TASK_SERVICE: Record<CostTaskKind, AiServiceId> = {
  "simple-chat": "tutor-chat",
  "bell-ringer": "warmup",
  warmup: "warmup",
  practice: "personalized-practice",
  guide: "guide-generation",
  "video-script": "video-explainer",
  "syllabus-scan": "syllabus-scan",
  debate: "debate",
  "essay-grading": "feedback",
  "music-studio": "music",
  vision: "check-reasoning",
};

export type AiTaskInput = {
  task: CostTaskKind;
  /** True when the request carries an image or audio that needs vision/audio. */
  hasImage?: boolean;
  /** True when the task needs step-by-step reasoning, not just a short answer. */
  needsReasoning?: boolean;
  /** Explicit service override (a route that knows its own service). */
  serviceId?: AiServiceId;
};

export type AiTaskRoute = {
  serviceId: AiServiceId;
  serviceName: string;
  weight: CostTier;
  category: ReturnType<typeof routeCost>["category"];
  reason: string;
};

/**
 * Classify one task: which service owns it, which weight it is, and
 * why. An image always upgrades the task to heavy — a text-only
 * model must never be asked to read a photo.
 */
export function classifyAiTask(input: AiTaskInput): AiTaskRoute {
  const base = routeCost(input.task);
  const serviceId = input.serviceId ?? TASK_SERVICE[input.task] ?? "default";
  const service = getService(serviceId);
  if (input.hasImage && base.tier !== "heavy") {
    return {
      serviceId,
      serviceName: service.name,
      weight: "heavy",
      category: base.category,
      reason: `${base.reason} Image input upgrades it to a multimodal model.`,
    };
  }
  return {
    serviceId,
    serviceName: service.name,
    weight: base.tier,
    category: base.category,
    reason: base.reason,
  };
}

/** Stable provider key for a model ("google", "groq", "pollinations", …). */
export function providerKeyOf(model: LanguageModel): string {
  return modelLabel(model).split("/")[0] ?? "unknown-provider";
}

/**
 * Full per-model key ("google/gemini-3.8-flash"). The circuit breaker
 * and per-model health are keyed by THIS, not by provider: per-model
 * quotas are separate, so a rate-limited model failing while a
 * sibling model on the same provider still serves is a real save —
 * cooling the whole provider would throw that save away.
 */
export function modelKeyOf(model: LanguageModel): string {
  return modelLabel(model);
}

export const FALLBACK_CHAIN_DEPTH = 5;

/**
 * Pick a service tier's fallback chain: primary + 4 backups (5 deep).
 * The chain is ordered across DIFFERENT providers first — the same
 * provider is never put twice in a row while another provider still
 * has an unused model — so one provider's outage cannot kill the
 * chain. When fewer than 5 distinct providers resolve, the remaining
 * slots are filled with sibling models on healthy providers (a
 * rate-limited model failing while its sibling still serves is a
 * real save), and the cache below the chain is the final safety net.
 *
 * Honest provider math: the working pool is Gemini, Pollinations,
 * Sarvam and Cohere (Groq is key-gated with no key, GitHub Models
 * has no token, OpenRouter is parked). A 5-deep chain is therefore
 * 4 distinct providers + 1 sibling model — never claimed as 5
 * independent providers. When fewer providers resolve (e.g. in a
 * keyless test env, only Pollinations), the chain is honestly
 * shorter: depth = models available, and the caller reports it.
 */
export function selectFallbackChain(
  models: LanguageModel[],
  maxDepth: number = FALLBACK_CHAIN_DEPTH
): LanguageModel[] {
  // Pass 1: one model per distinct provider, in first-appearance
  // order — the chain spreads across providers before any provider
  // repeats. Pass 2: fill the remaining slots with sibling models
  // (a rate-limited model failing while its sibling still serves is
  // a real save). With fewer distinct providers than slots, the
  // tail necessarily repeats a provider — that is the honest shape,
  // and distinctProviders() reports it.
  const seen = new Set<string>();
  const firstOfEach: LanguageModel[] = [];
  const leftovers: LanguageModel[] = [];
  for (const m of models) {
    const p = providerKeyOf(m);
    if (!seen.has(p)) {
      seen.add(p);
      firstOfEach.push(m);
    } else {
      leftovers.push(m);
    }
  }
  const chain = firstOfEach.slice(0, maxDepth);
  for (const m of leftovers) {
    if (chain.length >= maxDepth) break;
    chain.push(m);
  }
  return chain;
}

/** How many distinct providers a chain covers (the honest depth). */
export function distinctProviders(models: LanguageModel[]): number {
  return new Set(models.map((m) => providerKeyOf(m))).size;
}

/**
 * Order a model list by task weight (pure — lists passed in):
 * - light: cheap/fast lite models first, then the category chain.
 * - heavy: vision-capable models first, then the category chain.
 * - standard: the category chain unchanged.
 * Duplicates (same provider/model label) are removed, first wins.
 */
export function orderModelsByWeight(
  weight: CostTier,
  models: LanguageModel[],
  liteModels: LanguageModel[],
  visionModels: LanguageModel[]
): LanguageModel[] {
  const seen = new Set<string>();
  const ordered: LanguageModel[] = [];
  const push = (m: LanguageModel) => {
    const label = modelLabel(m);
    if (!seen.has(label)) {
      seen.add(label);
      ordered.push(m);
    }
  };
  if (weight === "light") {
    liteModels.forEach(push);
  } else if (weight === "heavy") {
    visionModels.forEach(push);
  }
  models.forEach(push);
  return ordered;
}

/**
 * Drop the models whose provider-model is cooled down for this
 * service tier. Cooling is per MODEL (see modelKeyOf): a cooled-down
 * gemini-3.8-flash never removes its sibling gemini-3.5-lite from
 * the chain, and a provider cooled down for Guide AI still serves
 * Tutor AI — the breaker is per service tier, so filtering is per
 * service tier too.
 */
export function filterCooledModels(
  serviceId: string,
  models: LanguageModel[]
): LanguageModel[] {
  const breaker = breakerForService(serviceId);
  return models.filter((m) => breaker.isAvailable(modelKeyOf(m)));
}
