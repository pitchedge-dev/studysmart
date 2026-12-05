/**
 * Normalize the GET /api/ai/health payload for the AiHealthStatus
 * panel (Dec 5, P0 crash fix).
 *
 * ROOT CAUSE (live re-test 2026-12-05 10:25–11:06): the health
 * endpoint returns `services` as an ARRAY of
 * { serviceId, name, status, tiers: { easy, complex } } (see
 * lib/ai/health.ts healthSnapshot), but AiHealthStatus typed it as
 * a RECORD of { name, easy, complex } and read `svc[tierKey]` —
 * undefined for every service — then `tier.status` threw a
 * TypeError on the first render after the fetch resolved, crashing
 * the whole app ("Application error: a client-side exception has
 * occurred") every time the Your Account modal opened. The chain
 * depth / provider counts the panel showed live under
 * `chains: Array<{ serviceId, tier, depth, distinctProviders }>`
 * (lib/ai/run.ts chainReport), not on the tier objects at all.
 *
 * This module is the single place that understands the endpoint's
 * real shape. It accepts the array shape (and, defensively, the old
 * record shape), and NEVER throws: anything unrecognised yields null
 * and the panel shows "Health check unavailable" instead of
 * crashing the modal.
 */

export type NormalizedTier = {
  status: "up" | "degraded" | "down";
  calls: number;
  failures: number;
  lastLatencyMs: number | null;
  cacheHits: number;
  cacheMisses: number;
  queueDepth: number;
  /** From the chains array, when present — null when unknown. */
  chainDepth: number | null;
  distinctProviders: number | null;
};

export type NormalizedService = {
  id: string;
  name: string;
  easy: NormalizedTier;
  complex: NormalizedTier;
};

export type NormalizedHealth = {
  services: NormalizedService[];
  retryQueued: number;
  memoryEntries: number | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function toStatus(value: unknown): NormalizedTier["status"] {
  return value === "degraded" || value === "down" ? value : "up";
}

function normalizeTier(
  raw: unknown,
  chain: { depth?: unknown; distinctProviders?: unknown } | null
): NormalizedTier {
  const t = isRecord(raw) ? raw : {};
  return {
    status: toStatus(t.status),
    calls: toNumber(t.calls, 0),
    failures: toNumber(t.failures, 0),
    lastLatencyMs:
      typeof t.lastLatencyMs === "number" ? t.lastLatencyMs : null,
    cacheHits: toNumber(t.cacheHits, 0),
    cacheMisses: toNumber(t.cacheMisses, 0),
    queueDepth: toNumber(t.queueDepth, 0),
    chainDepth: typeof chain?.depth === "number" ? chain.depth : null,
    distinctProviders:
      typeof chain?.distinctProviders === "number"
        ? chain.distinctProviders
        : null,
  };
}

/**
 * Parse the health payload into renderable rows, or null when the
 * payload is not a health response at all. Never throws.
 */
export function normalizeHealthResponse(payload: unknown): NormalizedHealth | null {
  try {
    if (!isRecord(payload)) return null;
    const rawServices = payload.services;
    const rawChains = Array.isArray(payload.chains) ? payload.chains : [];
    const chainByKey = new Map<string, { depth?: unknown; distinctProviders?: unknown }>();
    for (const c of rawChains) {
      if (!isRecord(c)) continue;
      if (typeof c.serviceId !== "string" || typeof c.tier !== "string") continue;
      chainByKey.set(`${c.serviceId}:${c.tier}`, c);
    }
    const services: NormalizedService[] = [];
    const pushService = (id: string, name: string, tiers: unknown): void => {
      const t = isRecord(tiers) ? tiers : {};
      services.push({
        id,
        name,
        easy: normalizeTier(t.easy, chainByKey.get(`${id}:easy`) ?? null),
        complex: normalizeTier(t.complex, chainByKey.get(`${id}:complex`) ?? null),
      });
    };
    if (Array.isArray(rawServices)) {
      // The real endpoint shape: [{ serviceId, name, status, tiers }].
      for (const s of rawServices) {
        if (!isRecord(s)) continue;
        const id = typeof s.serviceId === "string" ? s.serviceId : "";
        if (!id) continue;
        pushService(id, typeof s.name === "string" ? s.name : id, s.tiers);
      }
    } else if (isRecord(rawServices)) {
      // Defensive: the old record shape the panel used to expect.
      for (const [id, s] of Object.entries(rawServices)) {
        if (!isRecord(s)) continue;
        pushService(
          id,
          typeof s.name === "string" ? s.name : id,
          // Old shape carried the tiers at the top level.
          { easy: (s as Record<string, unknown>).easy, complex: (s as Record<string, unknown>).complex }
        );
      }
    } else {
      return null;
    }
    if (services.length === 0) return null;
    const retryQueue = isRecord(payload.retryQueue) ? payload.retryQueue : {};
    const cache = isRecord(payload.cache) ? payload.cache : {};
    return {
      services,
      retryQueued: toNumber(retryQueue.total, 0),
      memoryEntries:
        typeof cache.memoryEntries === "number" ? cache.memoryEntries : null,
    };
  } catch {
    return null;
  }
}
