/**
 * Service execution — the chokepoint every AI call runs through
 * (StudySMART "own AIs", Dec 5).
 *
 * Each route keeps its own prompt, schema and salvage logic (that is
 * the behaviour to preserve), but the MODEL side of every call runs
 * through here, per service AND per tier (Easy / Complex):
 *
 *  1. resolveServiceModels(serviceId, { tier }) — the tier's provider
 *     chain in preference order, with cooled-down providers already
 *     removed (circuit breaker, per service per tier — a failure in
 *     Guide AI's Easy tier never changes its Complex tier, and a
 *     failure in Guide AI never changes Tutor AI's list).
 *  2. attemptWithService(serviceId, tier, model, fn) — times one
 *     model attempt, records it in health, and feeds the breaker. A
 *     drop-in wrapper around the route's existing generateText /
 *     generateObjectSafe call.
 *  3. runService(serviceId, { attempt, ... }) — dispatcher (or an
 *     explicit tier) picks Easy or Complex, then cache lookup, then
 *     the tier's queue, then the model loop with per-attempt
 *     timeouts. Used by the short routes (chat, builder-bot,
 *     teach-back, video-explainer, guide-extra, music-part).
 *  4. acquireServiceSlot(serviceId, tier) — for the long/streaming
 *     routes (generate, generate-game) that keep their own loop:
 *     hold one concurrency slot for the whole request, release in
 *     finally.
 *
 * Tier model ordering: Easy tries the lite models first (small, fast,
 * cheap); Complex uses the service's own weight (standard/heavy) with
 * vision models first when the task needs vision (see lib/ai/router.ts).
 *
 * SERVER-ONLY: imports lib/providers.ts. Never import from a client
 * component.
 */

import { NextResponse } from "next/server";
import type { LanguageModel } from "ai";
import {
  getLiteModels,
  getModelsFor,
  getVisionModels,
  modelLabel,
  MISSING_KEY_MESSAGE,
} from "../providers";
import { breakerForService } from "./breaker";
import { serviceQueue, ServiceBusyError } from "./queue";
import {
  aiCacheGet,
  aiCacheSet,
  cacheKeyFor,
  cacheTtlMsForService,
  containsPrivateContent,
} from "./cache";
import { recordCacheOutcome, recordModelCall, recordServiceCall } from "./health";
import { getService, AI_SERVICES } from "./services";
import {
  distinctProviders,
  filterCooledModels,
  modelKeyOf,
  orderModelsByWeight,
  selectFallbackChain,
} from "./router";
import { queueFailedRequest } from "./retryQueue";
import { isServiceDegraded } from "./degradation";
import {
  dispatch,
  tierConfig,
  tierServiceId,
  type DispatchInput,
  type ServiceTier,
} from "./dispatcher";

export { MISSING_KEY_MESSAGE };

/** Thrown when a service tier cannot serve a request after trying its chain. */
export class ServiceError extends Error {
  readonly serviceId: string;
  readonly tier: ServiceTier;
  readonly attempts: Array<{ model: string; ms: number; kind: string }>;
  readonly lastError: unknown;
  /** True when the failed request was queued for retry (see lib/ai/retryQueue.ts). */
  readonly queuedForRetry: boolean;

  constructor(
    serviceId: string,
    tier: ServiceTier,
    attempts: Array<{ model: string; ms: number; kind: string }>,
    lastError: unknown,
    queuedForRetry: boolean = false
  ) {
    super(
      `The ${getService(serviceId).name} service could not answer right now after ${attempts.length} attempt(s). Please try again.`
    );
    this.name = "ServiceError";
    this.serviceId = serviceId;
    this.tier = tier;
    this.attempts = attempts;
    this.lastError = lastError;
    this.queuedForRetry = queuedForRetry;
  }
}

const STOP_CHAIN = Symbol("stopChain");

/**
 * Throw inside an attempt (or wrap an error with it) to stop the
 * model loop immediately — for non-retryable errors where trying
 * the next provider cannot help (e.g. Builder Bot's schema errors).
 */
export function stopChain<T>(err: T): T {
  if (err !== null && typeof err === "object") {
    (err as Record<symbol, boolean>)[STOP_CHAIN] = true;
  }
  return err;
}

function isStopChain(err: unknown): boolean {
  return (
    err !== null &&
    typeof err === "object" &&
    (err as Record<symbol, unknown>)[STOP_CHAIN] === true
  );
}

export type ResolvedModels = {
  /** The fallback chain: primary + up to 4 backups (max 5 deep). */
  models: LanguageModel[];
  /** Real chain depth (5 when the full pool resolves, fewer when not). */
  depth: number;
  /** How many distinct providers the chain covers (the honest depth). */
  distinctProviders: number;
  /** True when providers exist but ALL are cooled down for this tier. */
  allCooledDown: boolean;
  /** Suggested wait before retrying, in ms (0 when not cooled down). */
  retryAfterMs: number;
};

/**
 * The service tier's fallback chain: primary + 4 backups, ordered
 * across different providers first (see selectFallbackChain).
 * `needsVision` puts vision-capable models first (image/audio work).
 */
export function resolveServiceModels(
  serviceId: string,
  opts?: { tier?: ServiceTier; needsVision?: boolean; depth?: number }
): ResolvedModels {
  const tier = opts?.tier ?? "complex";
  const service = getService(serviceId);
  const config = tierConfig(service, tier);
  const base = getModelsFor(service.category);
  if (base.length === 0) {
    return {
      models: [],
      depth: 0,
      distinctProviders: 0,
      allCooledDown: false,
      retryAfterMs: 0,
    };
  }
  const lite = config.weight === "light" ? getLiteModels() : [];
  const vision =
    config.weight === "heavy" || opts?.needsVision ? getVisionModels() : [];
  const ordered = orderModelsByWeight(config.weight, base, lite, vision);
  const key = tierServiceId(serviceId, tier);
  const available = filterCooledModels(key, ordered);
  if (available.length === 0) {
    const breaker = breakerForService(key);
    let retryAfterMs = 0;
    for (const m of ordered) {
      retryAfterMs = Math.max(
        retryAfterMs,
        breaker.cooldownRemainingMs(modelKeyOf(m))
      );
    }
    return {
      models: [],
      depth: 0,
      distinctProviders: 0,
      allCooledDown: true,
      retryAfterMs,
    };
  }
  // Dec 20 round 2: top-up routes ask for a deeper chain. The
  // default 5-deep chain, after selectTopUpModels moves
  // Pollinations/Cohere to last resort, left only ~3 real
  // candidates (Gemini/GitHub/Groq) and every deeper backup
  // (OpenRouter/NVIDIA/Zhipu/...) was unreachable — when those
  // three flaked together the guide stalled below the floor.
  const chain = selectFallbackChain(available, opts?.depth);
  // Degradation handling (Daily AI Health Check, Wave 15 Job 3):
  // a service that failed a health-check gate is deprioritized —
  // its PRIMARY model is skipped so the fallback chain carries the
  // traffic from the backups. Only when a backup exists to fall
  // back to (chain depth ≥ 2): a single-model chain keeps its only
  // model, and the breaker still cools it on failure. The
  // degradation clears when a later health-check run passes.
  const effectiveChain =
    chain.length >= 2 && isServiceDegraded(serviceId)
      ? chain.slice(1)
      : chain;
  return {
    models: effectiveChain,
    depth: effectiveChain.length,
    distinctProviders: distinctProviders(effectiveChain),
    allCooledDown: false,
    retryAfterMs: 0,
  };
}

/** Shorthand: just the usable models for a service tier (empty when none are usable). */
export function serviceModels(
  serviceId: string,
  opts?: { tier?: ServiceTier; needsVision?: boolean; depth?: number }
): LanguageModel[] {
  return resolveServiceModels(serviceId, opts).models;
}

/** Vision-capable models for a service tier, breaker-filtered. */
export function serviceVisionModels(
  serviceId: string,
  tier: ServiceTier = "complex"
): LanguageModel[] {
  return filterCooledModels(tierServiceId(serviceId, tier), getVisionModels());
}

/**
 * Record one model attempt for a service tier: health stats +
 * breaker + per-backup health. Call after every attempt, success or
 * failure — the breaker only learns from attempts it sees. The
 * breaker key is the full model label ("provider/model"): cooling
 * is per backup, so a cooled-down model never cools its sibling.
 */
export function recordServiceAttempt(
  serviceId: string,
  tier: ServiceTier,
  model: LanguageModel,
  ms: number,
  ok: boolean
): void {
  const key = tierServiceId(serviceId, tier);
  recordServiceCall(key, { ms, ok });
  recordModelCall(key, modelKeyOf(model), { ms, ok });
  const breaker = breakerForService(key);
  const modelKey = modelKeyOf(model);
  if (ok) breaker.recordSuccess(modelKey);
  else breaker.recordFailure(modelKey);
}

/**
 * Drop-in wrapper around a route's existing model call. Times it,
 * records it for health + breaker, and rethrows failures unchanged
 * so the route's own fallback loop behaves exactly as before.
 */
export async function attemptWithService<T>(
  serviceId: string,
  tier: ServiceTier,
  model: LanguageModel,
  fn: () => Promise<T>,
  options?: {
    /**
     * When provided, only errors this calls retryable count as a
     * provider failure for the breaker/health record. A
     * non-retryable error (bad schema, validation, our own bug) is
     * still rethrown — it just does not cool a healthy model. Routes
     * pass their existing isRetryableProviderError here.
     */
    isRetryable?: (err: unknown) => boolean;
  }
): Promise<T> {
  const startedAt = Date.now();
  try {
    const result = await fn();
    recordServiceAttempt(serviceId, tier, model, Date.now() - startedAt, true);
    return result;
  } catch (err) {
    if (!options?.isRetryable || options.isRetryable(err)) {
      recordServiceAttempt(serviceId, tier, model, Date.now() - startedAt, false);
    }
    throw err;
  }
}

/** Hold one concurrency slot for a service tier; release in finally.
 * `maxWaitMs` (Wave 26 Job D) bounds the wait in line — see
 * ServiceQueue.acquire; callers that cannot usefully wait pass it,
 * the long routes leave it out and keep the unbounded wait. */
export function acquireServiceSlot(
  serviceId: string,
  tier: ServiceTier = "complex",
  opts?: { maxWaitMs?: number }
): Promise<{ release: () => void }> {
  const service = getService(serviceId);
  const config = tierConfig(service, tier);
  return serviceQueue.acquire(tierServiceId(serviceId, tier), {
    concurrency: config.concurrency,
    ...(typeof opts?.maxWaitMs === "number"
      ? { maxWaitMs: opts.maxWaitMs }
      : {}),
  });
}

/** Run fn inside a service tier's queue (slot held for the whole call). */
export function withServiceQueue<T>(
  serviceId: string,
  tier: ServiceTier,
  fn: () => Promise<T>
): Promise<T> {
  const service = getService(serviceId);
  const config = tierConfig(service, tier);
  return serviceQueue.run(tierServiceId(serviceId, tier), fn, {
    concurrency: config.concurrency,
  });
}

/**
 * Map a queue/service error to an honest HTTP response, or null
 * when the error is not a service-busy error (the route's own
 * error handling then applies).
 */
export function serviceErrorResponse(err: unknown): NextResponse | null {
  if (err instanceof ServiceBusyError) {
    return NextResponse.json(
      {
        error: `This part of StudySMART is busy right now — you're #${err.position} in line. Please try again in a few seconds.`,
        retryable: true,
        retryAfterMs: err.retryAfterMs,
        position: err.position,
      },
      { status: 503 }
    );
  }
  return null;
}

export type ServiceAttempt<T> = (
  model: LanguageModel,
  signal: AbortSignal
) => Promise<T>;

export type RunServiceOptions<T> = {
  /** Stable input for the cache key (prompt + params). Omit to skip caching. */
  cacheKeyInput?: string;
  /**
   * Explicit tier. When omitted, the StudySMART Brain dispatcher
   * decides from `dispatchInput` (or defaults to Complex when no
   * dispatch input is given — Complex is the safe default).
   */
  tier?: ServiceTier;
  /** Input for the dispatcher (task kind, length, image/audio flags). */
  dispatchInput?: Omit<DispatchInput, "serviceId">;
  /** True when the task needs a vision-capable model first. */
  needsVision?: boolean;
  /** Per-model attempt cap in ms. Default 15000. */
  timeoutMs?: number;
  /**
   * Test-only override for the fallback chain: when given, the loop
   * tries exactly these models (in order) instead of resolving the
   * live chain. Lets tests prove the 5-deep chain behaviour without
   * a network call. Never set in production code.
   */
  models?: LanguageModel[];
  /**
   * Set false for simulations (the load harness) so stubbed calls
   * never pollute live health/breaker stats: a stubbed success must
   * not clear a real model's consecutive failures, and 100 stubbed
   * calls must not inflate a service's call counts. Default true —
   * real calls (including health-check probes) always record.
   */
  recordHealth?: boolean;
  /** One attempt against one model — the route's own call lives here. */
  attempt: ServiceAttempt<T>;
};

export type RunServiceResult<T> = {
  result: T;
  /** Service display name that served it ("Guide AI"), or "cache" on a cache hit. */
  model: string;
  cached: boolean;
  /** True when this request shared an identical request already in
   *  flight instead of spending its own provider call (see the
   *  in-flight dedup in runService). */
  deduped: boolean;
  attempts: number;
  tier: ServiceTier;
  /** Why the dispatcher picked this tier (or "explicit tier"). */
  dispatcherReason: string;
};

/**
 * Strip provider/model labels from attempt records before they
 * leave the server in an API error body. The records stay intact
 * in server logs (console.error at the call site); the client gets
 * the failure kind, timing and retry advice — never a vendor name.
 * Used by /api/chat, /api/music-part and /api/video-summary, the
 * three routes that return `debug.attempts` to the client.
 */
export function stripModelLabels<T extends { model?: unknown }>(
  attempts: T[]
): Array<Omit<T, "model">> {
  return attempts.map((a) => {
    const copy = { ...a };
    delete copy.model;
    return copy;
  });
}

/**
 * In-flight requests by cache key (see the dedup in runService).
 * Module-level, like the queue/breaker state: entries live only
 * while a request is running and are deleted in a finally block.
 */
const inflightByKey = new Map<string, Promise<RunServiceResult<unknown>>>();

/**
 * Full service execution: dispatcher picks Easy/Complex → cache →
 * the tier's queue → breaker-filtered model loop with per-attempt
 * timeouts. Throws ServiceError (carrying the attempt list + last
 * error) when every model fails, or ServiceBusyError when the tier's
 * queue is full.
 */
export async function runService<T>(
  serviceId: string,
  opts: RunServiceOptions<T>
): Promise<RunServiceResult<T>> {
  const service = getService(serviceId);
  let tier: ServiceTier;
  let dispatcherReason: string;
  if (opts.tier) {
    tier = opts.tier;
    dispatcherReason = "Explicit tier requested by the route.";
  } else if (opts.dispatchInput) {
    const decision = dispatch({ serviceId, ...opts.dispatchInput });
    tier = decision.tier;
    dispatcherReason = decision.reason;
  } else {
    tier = "complex";
    dispatcherReason = "No dispatch input — defaulted to Complex.";
  }
  const config = tierConfig(service, tier);
  const key = tierServiceId(serviceId, tier);
  // Simulations (load harness) opt out of health/breaker recording
  // via recordHealth: false — see RunServiceOptions.
  const record = opts.recordHealth !== false;

  // 1. Cache: identical requests to this service tier skip the providers.
  let cacheKey: string | null = null;
  if (
    opts.cacheKeyInput !== undefined &&
    config.cacheable &&
    !containsPrivateContent(opts.cacheKeyInput)
  ) {
    cacheKey = cacheKeyFor(serviceId, opts.cacheKeyInput, config.weight, tier);
    // Wave 21 Job A: a Supabase hit re-populates memory with the
    // SERVICE TTL (7 days for guide-generation), not the 1-hour
    // default — the same fix as the route-facing getCached.
    const lookup = await aiCacheGet(cacheKey, cacheTtlMsForService(serviceId));
    if (record) recordCacheOutcome(key, lookup.hit);
    if (lookup.hit) {
      return {
        result: lookup.value as T,
        model: "cache",
        cached: true,
        deduped: false,
        attempts: 0,
        tier,
        dispatcherReason,
      };
    }
  } else if (opts.cacheKeyInput !== undefined) {
    if (record) recordCacheOutcome(key, false);
  }

  // 2. Queue + model loop, inside this tier's concurrency cap.
  // The cache (step 1) is the final safety net BELOW the chain:
  // an identical request that was answered before never reaches
  // the providers at all, and a request that fails everywhere is
  // queued for retry below instead of faked.
  const execute = (): Promise<RunServiceResult<T>> =>
    withServiceQueue(serviceId, tier, async () => {
    const resolved = opts.models
      ? {
          models: opts.models,
          allCooledDown: false,
          retryAfterMs: 0,
        }
      : resolveServiceModels(serviceId, {
          tier,
          needsVision: opts.needsVision,
        });
    const models = resolved.models;
    if (models.length === 0) {
      if (resolved.allCooledDown) {
        throw new ServiceBusyError(
          key,
          1,
          Math.max(resolved.retryAfterMs, 1000)
        );
      }
      throw new Error(MISSING_KEY_MESSAGE);
    }
    const timeoutMs = opts.timeoutMs ?? 15_000;
    const attempts: Array<{ model: string; ms: number; kind: string }> = [];
    let lastError: unknown = null;
    for (const model of models) {
      const label = modelLabel(model);
      const startedAt = Date.now();
      try {
        const result = await opts.attempt(
          model,
          AbortSignal.timeout(timeoutMs)
        );
        const ms = Date.now() - startedAt;
        if (record) recordServiceAttempt(serviceId, tier, model, ms, true);
        if (cacheKey) {
          // Wave 21 Job A: store with the SERVICE TTL (7 days for
          // guide-generation) — the default 1-hour TTL used to
          // apply on this path.
          await aiCacheSet(cacheKey, key, result, cacheTtlMsForService(serviceId));
        }
        return {
          result,
          // The result names the SERVICE that served it, never the
          // provider/model that happened to answer. The provider
          // label stays in health/breaker records and server logs.
          model: service.name,
          cached: false,
          deduped: false,
          attempts: attempts.length + 1,
          tier,
          dispatcherReason,
        };
      } catch (err) {
        const ms = Date.now() - startedAt;
        if (record) recordServiceAttempt(serviceId, tier, model, ms, false);
        attempts.push({ model: label, ms, kind: "failed" });
        lastError = err;
        if (isStopChain(err)) break;
      }
    }
    // All 5 backups failed and there was no cache hit: honest error
    // + queue the request for retry. Never fake an answer, never
    // serve a canned response as if it were generated.
    queueFailedRequest({
      serviceId,
      tier,
      cacheKey,
      failedAt: new Date().toISOString(),
      attempts: attempts.length,
    });
    throw new ServiceError(serviceId, tier, attempts, lastError, true);
    });

  // 3. In-flight dedup (prompt dedup for SCALE): the cache in step
  // 1 only helps requests that arrive AFTER an identical one
  // finished. When 600 students generate the same unit guide at
  // once, the identical requests arrive TOGETHER — without dedup
  // they all miss the cache and all spend a provider call. So an
  // identical request that is already running is shared instead:
  // the waiter gets the first request's result (marked deduped)
  // and no second provider call happens. The key is the cache key
  // (service + normalized prompt hash), so dedup only ever applies
  // to cacheable requests — prompts with private content (a name,
  // email, school) never dedup and never cache, exactly as in
  // step 1. If the first request fails, the waiter does NOT
  // inherit the failure: it falls through and runs its own
  // attempt, so one failure never poisons the whole burst.
  if (!cacheKey) return execute();
  const inFlight = inflightByKey.get(cacheKey);
  if (inFlight) {
    try {
      const shared = (await inFlight) as RunServiceResult<T>;
      return { ...shared, deduped: true };
    } catch {
      // First request failed — run our own attempt below.
    }
  }
  const promise = execute();
  inflightByKey.set(
    cacheKey,
    promise as Promise<RunServiceResult<unknown>>
  );
  try {
    return await promise;
  } finally {
    if (inflightByKey.get(cacheKey) === promise) {
      inflightByKey.delete(cacheKey);
    }
  }
}

/**
 * Real fallback-chain depth per service tier, for the health
 * endpoint and the final report. Depth is 5 when the full working
 * pool resolves; fewer when providers are key-gated, parked, or
 * cooled down. Never claims 5 independent providers — see
 * distinctProviders.
 */
export function chainReport(): Array<{
  serviceId: string;
  tier: ServiceTier;
  depth: number;
  distinctProviders: number;
  models: string[];
}> {
  const out: Array<{
    serviceId: string;
    tier: ServiceTier;
    depth: number;
    distinctProviders: number;
    models: string[];
  }> = [];
  for (const s of AI_SERVICES) {
    for (const tier of ["easy", "complex"] as ServiceTier[]) {
      const resolved = resolveServiceModels(s.id, { tier });
      out.push({
        serviceId: s.id,
        tier,
        depth: resolved.depth,
        distinctProviders: resolved.distinctProviders,
        models: resolved.models.map((m) => modelLabel(m)),
      });
    }
  }
  return out;
}
