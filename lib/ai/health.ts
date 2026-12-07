/**
 * Per-service health tracking (StudySMART "own AIs", Dec 5).
 *
 * Every model attempt a service makes is recorded here — success or
 * failure, latency, cache hits — so the health endpoint can say, per
 * service AND per tier (Easy / Complex), whether it is up, degraded,
 * or down, instead of the site failing silently when a provider dies.
 *
 * Stats are keyed by tier-qualified service id ("guide-generation:
 * complex"), so the Easy tier and the Complex tier of the same
 * service are tracked separately — a failing Easy tier never drags
 * down the Complex tier's numbers, and vice versa.
 *
 * Status rules (over the last 10 recorded calls, minimum 3 calls):
 * - down: at least 80% of recent calls failed.
 * - degraded: at least 30% failed, or any provider is currently
 *   cooled down for this service tier.
 * - up: everything else (including a tier with no traffic yet —
 *   "up" means the tier is configured and its providers are
 *   reachable; the call count is shown alongside, so zero traffic
 *   is visible, not hidden).
 *
 * State is in-memory per serverless instance. The health endpoint
 * says so honestly; the shared cache (lib/ai/cache.ts) is what is
 * shared across instances.
 */

import { breakerForService } from "./breaker";
import type { ServiceTier } from "./dispatcher";

export type ServiceStatus = "up" | "degraded" | "down";

export type ModelHealth = {
  model: string;
  calls: number;
  failures: number;
  lastLatencyMs: number | null;
  cooledDown: boolean;
};

export type TierHealth = {
  tier: ServiceTier;
  status: ServiceStatus;
  calls: number;
  failures: number;
  failureRate: number | null;
  lastLatencyMs: number | null;
  lastErrorAt: string | null;
  cacheHits: number;
  cacheMisses: number;
  cacheHitRate: number | null;
  queueDepth: number;
  cooledDownProviders: number;
  /** Per backup (per provider-model) health for this tier. */
  models: ModelHealth[];
};

export type ServiceHealth = {
  serviceId: string;
  name: string;
  /** Worst tier status: down if either tier is down, else degraded if either is. */
  status: ServiceStatus;
  tiers: { easy: TierHealth; complex: TierHealth };
};

type ServiceStats = {
  calls: number;
  failures: number;
  lastLatencyMs: number | null;
  lastErrorAt: string | null;
  cacheHits: number;
  cacheMisses: number;
  /** Ring buffer of the last 10 outcomes: true = success. */
  recent: boolean[];
};

const stats = new Map<string, ServiceStats>();

/** Per backup (per provider-model) stats, keyed "tierServiceId::model". */
const modelStats = new Map<
  string,
  { model: string; calls: number; failures: number; lastLatencyMs: number | null }
>();

function statsFor(serviceId: string): ServiceStats {
  let s = stats.get(serviceId);
  if (!s) {
    s = {
      calls: 0,
      failures: 0,
      lastLatencyMs: null,
      lastErrorAt: null,
      cacheHits: 0,
      cacheMisses: 0,
      recent: [],
    };
    stats.set(serviceId, s);
  }
  return s;
}

/**
 * Record one completed model call. `serviceId` is tier-qualified
 * ("guide-generation:complex") — callers pass the tier key from
 * lib/ai/dispatcher.ts tierServiceId().
 */
export function recordServiceCall(
  serviceId: string,
  outcome: { ms: number; ok: boolean }
): void {
  const s = statsFor(serviceId);
  s.calls += 1;
  s.lastLatencyMs = outcome.ms;
  if (!outcome.ok) {
    s.failures += 1;
    s.lastErrorAt = new Date().toISOString();
  }
  s.recent.push(outcome.ok);
  if (s.recent.length > 10) s.recent.shift();
}

/** Record a cache hit or miss for a tier-qualified service id. */
export function recordCacheOutcome(
  serviceId: string,
  hit: boolean
): void {
  const s = statsFor(serviceId);
  if (hit) s.cacheHits += 1;
  else s.cacheMisses += 1;
}

/**
 * Record one model call for a single backup (provider-model) inside
 * a service tier. The breaker and health both track per backup, not
 * just per service — a failing gemini-3.8-flash must not hide that
 * its sibling gemini-3.5-lite is still serving.
 */
export function recordModelCall(
  tierServiceId: string,
  model: string,
  outcome: { ms: number; ok: boolean }
): void {
  const key = `${tierServiceId}::${model}`;
  let s = modelStats.get(key);
  if (!s) {
    s = { model, calls: 0, failures: 0, lastLatencyMs: null };
    modelStats.set(key, s);
  }
  s.calls += 1;
  s.lastLatencyMs = outcome.ms;
  if (!outcome.ok) s.failures += 1;
}

function modelsForTier(tierServiceId: string): ModelHealth[] {
  const prefix = `${tierServiceId}::`;
  const breaker = breakerForService(tierServiceId);
  const out: ModelHealth[] = [];
  for (const [key, s] of modelStats) {
    if (!key.startsWith(prefix)) continue;
    out.push({
      model: s.model,
      calls: s.calls,
      failures: s.failures,
      lastLatencyMs: s.lastLatencyMs,
      cooledDown: !breaker.isAvailable(s.model),
    });
  }
  return out.sort((a, b) => a.model.localeCompare(b.model));
}

function failureRateOf(s: ServiceStats): number | null {
  if (s.recent.length < 3) return null;
  const failed = s.recent.filter((ok) => !ok).length;
  return failed / s.recent.length;
}

function statusOf(tierServiceId: string, s: ServiceStats): ServiceStatus {
  const rate = failureRateOf(s);
  if (rate !== null && rate >= 0.8) return "down";
  const cooled = breakerForService(tierServiceId).cooledDownCount();
  if ((rate !== null && rate >= 0.3) || cooled > 0) return "degraded";
  return "up";
}

function emptyStats(): ServiceStats {
  return {
    calls: 0,
    failures: 0,
    lastLatencyMs: null,
    lastErrorAt: null,
    cacheHits: 0,
    cacheMisses: 0,
    recent: [],
  };
}

function tierHealth(
  tierServiceId: string,
  tier: ServiceTier,
  queueDepth: number
): TierHealth {
  const s = stats.get(tierServiceId) ?? emptyStats();
  const rate = failureRateOf(s);
  const cacheTotal = s.cacheHits + s.cacheMisses;
  return {
    tier,
    status: statusOf(tierServiceId, s),
    calls: s.calls,
    failures: s.failures,
    failureRate: rate,
    lastLatencyMs: s.lastLatencyMs,
    lastErrorAt: s.lastErrorAt,
    cacheHits: s.cacheHits,
    cacheMisses: s.cacheMisses,
    cacheHitRate: cacheTotal > 0 ? s.cacheHits / cacheTotal : null,
    queueDepth,
    cooledDownProviders: breakerForService(tierServiceId).cooledDownCount(),
    models: modelsForTier(tierServiceId),
  };
}

function worstStatus(a: ServiceStatus, b: ServiceStatus): ServiceStatus {
  if (a === "down" || b === "down") return "down";
  if (a === "degraded" || b === "degraded") return "degraded";
  return "up";
}

/**
 * Snapshot every known service's health, both tiers.
 * `serviceNames` maps base service ids to display names;
 * `queueDepths` maps tier-qualified ids ("id:tier") to queue depth.
 * Services with no recorded calls are included with calls: 0.
 */
export function healthSnapshot(
  serviceNames: Record<string, string>,
  queueDepths: Record<string, number>
): ServiceHealth[] {
  const ids = new Set([
    ...Object.keys(serviceNames),
    ...[...stats.keys()].map((k) => k.split(":")[0]),
  ]);
  return [...ids].sort().map((serviceId) => {
    const easy = tierHealth(
      `${serviceId}:easy`,
      "easy",
      queueDepths[`${serviceId}:easy`] ?? 0
    );
    const complex = tierHealth(
      `${serviceId}:complex`,
      "complex",
      queueDepths[`${serviceId}:complex`] ?? 0
    );
    return {
      serviceId,
      name: serviceNames[serviceId] ?? serviceId,
      status: worstStatus(easy.status, complex.status),
      tiers: { easy, complex },
    };
  });
}

/** Test/ops reset — clears all recorded health (service + per-model). */
export function resetHealth(): void {
  stats.clear();
  modelStats.clear();
}

// ---------------------------------------------------------------------------
// Public payload (what GET /api/ai/health returns)
// ---------------------------------------------------------------------------

/** A tier's health without the per-backup model list. */
export type PublicTierHealth = Omit<TierHealth, "models">;
/** A service's health without per-backup model lists. */
export type PublicServiceHealth = Omit<ServiceHealth, "tiers"> & {
  tiers: { easy: PublicTierHealth; complex: PublicTierHealth };
};
/** One fallback-chain row without the model list. */
export type PublicChainRow = {
  serviceId: string;
  tier: ServiceTier;
  depth: number;
  distinctProviders: number;
};

/**
 * The health payload a student reads must name OUR services and
 * their chain depth — never an external provider/model. Per-backup
 * model labels ("google/gemini-3.8-flash") stay in the internal
 * snapshot (health.ts) and server logs; the endpoint strips them
 * before responding. Counts (calls, failures, cooled-down
 * providers, chain depth, distinct providers) are unaffected —
 * the panel loses nothing it renders.
 */
export function publicHealthSnapshot(
  services: ServiceHealth[]
): PublicServiceHealth[] {
  const stripTier = (t: TierHealth): PublicTierHealth => {
    const { models: _models, ...rest } = t;
    return rest;
  };
  return services.map((s) => ({
    ...s,
    tiers: { easy: stripTier(s.tiers.easy), complex: stripTier(s.tiers.complex) },
  }));
}

/** Chain rows without the model list (depth + distinct providers only). */
export function publicChainReport(
  chains: Array<{
    serviceId: string;
    tier: ServiceTier;
    depth: number;
    distinctProviders: number;
    models: string[];
  }>
): PublicChainRow[] {
  return chains.map((c) => ({
    serviceId: c.serviceId,
    tier: c.tier,
    depth: c.depth,
    distinctProviders: c.distinctProviders,
  }));
}
