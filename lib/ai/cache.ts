/**
 * Per-service deterministic cache (StudySMART "own AIs", Dec 5).
 *
 * WHY: when 600 students generate the same unit guide, the provider
 * should be called ONCE, not 600 times. The cache key is a hash of
 * (service, normalized prompt, task weight), so an identical request
 * to the same service is served without calling any provider — and a
 * request to a different service never hits another service's entry.
 *
 * TWO TIERS: an in-memory LRU (per serverless instance, instant) and
 * the shared Supabase `ai_cache` table from migration 0026 (shared
 * across instances — the tier that actually absorbs a school-wide
 * spike). When the table is missing or Supabase is not configured,
 * the code uses the memory tier only and logs one honest line — it
 * never fails a request because the cache is unavailable.
 *
 * PRIVACY: a cached answer is only ever served for the EXACT same
 * prompt key, and prompts containing a student's name, email, phone
 * or school are never stored at all (containsPrivateContent). The
 * key is a one-way hash — the prompt text itself is never stored as
 * a key, and the cached value is the model's answer, not the prompt.
 *
 * SERVER-ONLY: imports node:crypto. Never import from a client
 * component — the status view reads the health endpoint instead.
 */

import { createHash } from "node:crypto";
import { getService } from "./services";
import { tierConfig } from "./dispatcher";

export type AiTaskWeight = "light" | "standard" | "heavy";

const MEMORY_TTL_MS = 60 * 60 * 1000; // 1 hour (default — see cacheTtlMs)
const MEMORY_MAX_ENTRIES = 500;

type MemoryEntry = {
  value: unknown;
  storedAtMs: number;
  /** When this entry stops being served (per-service TTL — a
   *  guide lives 7 days, most services 1 hour). */
  expiresAtMs: number;
  hits: number;
};

const memoryStore = new Map<string, MemoryEntry>();

/** Collapse whitespace + lowercase, so "Photosynthesis " and "photosynthesis" hit the same entry. */
export function normalizePrompt(prompt: string): string {
  return prompt.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Deterministic key for (service, tier, prompt, weight). A different
 * service, a different tier, or a different weight never collides
 * with this entry — the Easy tier and the Complex tier of the same
 * service have separate cache namespaces by design.
 */
export function cacheKeyFor(
  serviceId: string,
  prompt: string,
  weight: AiTaskWeight,
  tier: "easy" | "complex" = "complex"
): string {
  const hash = createHash("sha256");
  hash.update(`${serviceId}\n${tier}\n${weight}\n${normalizePrompt(prompt)}`);
  return hash.digest("hex").slice(0, 48);
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?){2}\d{4}\b/;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/;
const NAME_INTRO_RE = /\bmy name is\b|\bcall me\b|\bi am (?:mr|mrs|ms|miss|dr)\.?\s+[A-Z]/i;
const SCHOOL_EMAIL_RE = /@[A-Z0-9.-]+\.(edu|org|sch\.uk|ac\.uk)\b/i;

/**
 * True when the prompt carries something personal — a name, email,
 * phone or school address. Such prompts are served normally but are
 * NEVER written to the cache, so one student's private content can
 * never be served to another student.
 */
export function containsPrivateContent(prompt: string): boolean {
  return (
    EMAIL_RE.test(prompt) ||
    PHONE_RE.test(prompt) ||
    SSN_RE.test(prompt) ||
    NAME_INTRO_RE.test(prompt) ||
    SCHOOL_EMAIL_RE.test(prompt)
  );
}

/** True when this request may be cached (service allows it + nothing private inside). */
export function isCacheableRequest(
  serviceAllowsCache: boolean,
  prompt: string
): boolean {
  return serviceAllowsCache && !containsPrivateContent(prompt);
}

// ---------------------------------------------------------------------------
// Memory tier (always available)
// ---------------------------------------------------------------------------

function memoryGet(key: string, nowMs: number = Date.now()): unknown | null {
  const entry = memoryStore.get(key);
  if (!entry) return null;
  if (nowMs > entry.expiresAtMs) {
    memoryStore.delete(key);
    return null;
  }
  entry.hits += 1;
  return entry.value;
}

function memorySet(
  key: string,
  value: unknown,
  ttlMs: number = MEMORY_TTL_MS,
  nowMs: number = Date.now(),
): void {
  if (memoryStore.size >= MEMORY_MAX_ENTRIES) {
    // Evict the oldest entry (Map keeps insertion order).
    const oldest = memoryStore.keys().next();
    if (!oldest.done) memoryStore.delete(oldest.value);
  }
  memoryStore.set(key, { value, storedAtMs: nowMs, expiresAtMs: nowMs + ttlMs, hits: 0 });
}

/** Test/ops reset for the memory tier. */
export function resetMemoryCache(): void {
  memoryStore.clear();
}

// Wave 22 Job A — one more probe gap, below the Wave 21 note:
// the select probe cannot detect a tier that reads empty but
// refuses writes (missing insert policy/grant). The probe now
// also writes a sentinel row (CACHE_PROBE_KEY) and reports a
// refused write as "write-failed", so a tier that can never store
// is named as down instead of probing "available" while every
// cross-instance repeat misses.
// ---------------------------------------------------------------------------
// Supabase tier (shared across instances, best-effort)
//
// Wave 21 Job A — why this section changed: the Dec 8 re-test
// repeated "Water Cycle" minutes after generating it and rebuilt
// from scratch. The memory tier is per serverless instance, so a
// repeat on a different instance can only hit here — and this tier
// used to fail SILENTLY in two ways: (1) checkSupabaseCacheTable
// cached a failed probe FOREVER for the instance's lifetime, so one
// transient failure at cold start disabled the shared tier until
// the instance was recycled; (2) supabaseSet swallowed its errors,
// so a guide that never reached the shared tier left no trace in
// the logs and setCached returned void, so the route could not know
// either. The probe now retries after a cooldown, every failed
// read/write is logged with its error, a failed read/write marks
// the tier down (re-probed after the cooldown, not hammered), and
// aiCacheSet reports what the shared tier actually stored.
// ---------------------------------------------------------------------------

/** How long a failed probe keeps the shared tier off before the
 *  next cache operation re-probes (Wave 21 Job A): long enough to
 *  avoid hammering a dead endpoint on every request, short enough
 *  that a transient cold-start failure heals within a minute. */
export const SUPABASE_PROBE_RETRY_MS = 60 * 1000;

type SupabaseProbeState = {
  checked: boolean;
  available: boolean;
  lastProbeMs: number;
};

let supabaseProbe: SupabaseProbeState = {
  checked: false,
  available: false,
  lastProbeMs: 0,
};
/** Why the last probe failed: "not-configured" (no Supabase env),
 *  "probe-failed" (a client exists but the ai_cache table could not
 *  be reached), or "write-failed" (the table reads fine but refuses
 *  writes — Wave 22 Job A, see below). Lets aiCacheSet report the
 *  failure honestly instead of guessing from the environment. */
let supabaseProbeError:
  | "not-configured"
  | "probe-failed"
  | "write-failed"
  | null = null;
let supabaseFallbackLogged = false;

/**
 * Wave 22 Job A — the probe's sentinel row. The probe must prove
 * the shared tier accepts WRITES, not just reads: a select that
 * returns [] with no error (RLS enabled, no read policy) and a
 * refused upsert (missing insert policy/grant) used to probe
 * "available" while every store failed 42501 and every
 * cross-instance read missed — the Dec 9 re-test's shape, with the
 * health signal claiming the tier was up. The probe writes this
 * one row (key __probe__, never looked up by the app, 5-minute
 * expiry so it self-cleans) and treats a refused write as the tier
 * being down, named as write-failed. One row ever: every probe
 * upserts the same key.
 */
export const CACHE_PROBE_KEY = "__probe__";
export const CACHE_PROBE_TTL_MS = 5 * 60 * 1000;

/** Why the last probe failed, if it did — see supabaseProbeError. */
export function supabaseCacheProbeError():
  | "not-configured"
  | "probe-failed"
  | "write-failed"
  | null {
  return supabaseProbeError;
}

/**
 * Minimal structural shape of the Supabase client this module
 * uses — only the ai_cache calls, so the round-trip tests can
 * inject a fake table (lib/ai/cache.test.ts) without a network
 * client. The real SupabaseClient satisfies this shape at runtime;
 * the cast in cacheSupabaseClient() is that structural promise.
 */
export type AiCacheSupabaseClient = {
  from(table: string): {
    select(columns: string): {
      limit(n: number): PromiseLike<{ error: { code?: string; message?: string } | null }>;
      eq(column: string, value: string): {
        gt(column: string, value: string): {
          maybeSingle(): PromiseLike<{
            data: { value: unknown; hits?: number } | null;
            error: { code?: string; message?: string } | null;
          }>;
        };
      };
    };
    update(values: { hits: number }): {
      eq(column: string, value: string): PromiseLike<unknown>;
    };
    upsert(
      values: Record<string, unknown>,
      options: { onConflict: string }
    ): PromiseLike<{ error: { code?: string; message?: string } | null }>;
  };
};

/**
 * Test seam (lib/ai/cache.test.ts only): a fake ai_cache table
 * for the cross-instance round-trip tests. Production always uses
 * the real getSupabase() client. Pass null to clear.
 */
let testSupabaseClient: AiCacheSupabaseClient | null = null;
export function setCacheSupabaseClientForTests(
  client: AiCacheSupabaseClient | null
): void {
  testSupabaseClient = client;
}

async function cacheSupabaseClient(): Promise<AiCacheSupabaseClient | null> {
  if (testSupabaseClient) return testSupabaseClient;
  const { getSupabase } = await import("../supabase");
  return getSupabase() as unknown as AiCacheSupabaseClient | null;
}

/** Test/ops reset for the probe state (lib/ai/cache.test.ts). */
export function resetSupabaseCacheProbeForTests(): void {
  supabaseProbe = { checked: false, available: false, lastProbeMs: 0 };
  supabaseProbeError = null;
  supabaseFallbackLogged = false;
}

/**
 * A failed read/write marks the shared tier down: the next cache
 * operation re-probes after the cooldown instead of hammering a
 * dead endpoint — and a later successful probe brings it back.
 */
function markSupabaseTierDown(nowMs: number): void {
  supabaseProbe = { checked: true, available: false, lastProbeMs: nowMs };
}

export async function checkSupabaseCacheTable(
  nowMs: number = Date.now()
): Promise<boolean> {
  if (supabaseProbe.checked) {
    if (supabaseProbe.available) return true;
    // Wave 21 Job A: a failed probe used to stick FOREVER for the
    // instance's lifetime — one transient cold-start failure
    // disabled the shared tier until the instance was recycled,
    // and every repeat on that instance missed. Re-probe once the
    // cooldown has elapsed; inside it, stay off (no hammering).
    if (nowMs - supabaseProbe.lastProbeMs < SUPABASE_PROBE_RETRY_MS) {
      return false;
    }
  }
  supabaseProbe = { checked: true, available: false, lastProbeMs: nowMs };
  try {
    const sb = await cacheSupabaseClient();
    if (!sb) {
      supabaseProbe.available = false;
      supabaseProbeError = "not-configured";
    } else {
      const { error } = await sb.from("ai_cache").select("key").limit(1);
      // 42P01 = table does not exist (migration 0026 not applied yet).
      if (error) {
        supabaseProbe.available = false;
        supabaseProbeError = "probe-failed";
        console.error(
          "[ai-cache] Supabase cache probe failed, using memory cache only:",
          error.code ?? "",
          error.message
        );
      } else {
        // Wave 22 Job A — the select above CANNOT prove the tier
        // works: it says nothing about writes, and with RLS
        // enabled and no read policy it returns [] with no error
        // at all. So the probe also writes the sentinel row: a
        // refused upsert (missing insert policy/grant — 42501)
        // means the tier is down, named as write-failed, instead
        // of "available" with every store silently failing.
        const { error: writeError } = await sb.from("ai_cache").upsert(
          {
            key: CACHE_PROBE_KEY,
            service: "cache-probe",
            value: { probe: 1 },
            hits: 0,
            expires_at: new Date(nowMs + CACHE_PROBE_TTL_MS).toISOString(),
          },
          { onConflict: "key" }
        );
        if (writeError) {
          supabaseProbe.available = false;
          supabaseProbeError = "write-failed";
          console.error(
            "[ai-cache] Supabase cache probe write failed, using memory cache only:",
            writeError.code ?? "",
            writeError.message
          );
        } else {
          supabaseProbe.available = true;
          supabaseProbeError = null;
        }
      }
    }
  } catch (err) {
    supabaseProbe.available = false;
    supabaseProbeError = "probe-failed";
    console.error("[ai-cache] Supabase cache probe threw:", err);
  }
  if (!supabaseProbe.available && !supabaseFallbackLogged) {
    supabaseFallbackLogged = true;
    console.log(
      "[ai-cache] ai_cache table not available — using in-memory cache only (apply supabase/migrations/0026_ai_cache.sql to share the cache across instances)."
    );
  }
  return supabaseProbe.available;
}

async function supabaseGet(key: string): Promise<unknown | null> {
  try {
    const sb = await cacheSupabaseClient();
    if (!sb) return null;
    const { data, error } = await sb
      .from("ai_cache")
      .select("value, hits")
      .eq("key", key)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (error) {
      // A failed READ is not a miss — the row may be there. Log
      // it, mark the tier down so the next call re-probes after
      // the cooldown, and miss honestly for this request.
      console.error("[ai-cache] Supabase cache read failed:", error.message);
      markSupabaseTierDown(Date.now());
      return null;
    }
    if (!data) return null;
    // Best-effort hit counter — a failure here never fails the request.
    void sb
      .from("ai_cache")
      .update({ hits: (data.hits ?? 0) + 1 })
      .eq("key", key);
    return data.value ?? null;
  } catch (err) {
    console.error("[ai-cache] Supabase cache read threw:", err);
    markSupabaseTierDown(Date.now());
    return null;
  }
}

async function supabaseSet(
  key: string,
  serviceId: string,
  value: unknown,
  ttlMs: number = MEMORY_TTL_MS,
): Promise<boolean> {
  try {
    const sb = await cacheSupabaseClient();
    if (!sb) return false;
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    const { error } = await sb.from("ai_cache").upsert(
      {
        key,
        service: serviceId,
        value,
        hits: 0,
        expires_at: expiresAt,
      },
      { onConflict: "key" }
    );
    if (error) {
      // Wave 21 Job A: this used to be swallowed — a guide that
      // never reached the shared tier left no trace anywhere, and
      // the repeat on another instance missed with no signal.
      console.error("[ai-cache] Supabase cache write failed:", error.message);
      markSupabaseTierDown(Date.now());
      return false;
    }
    return true;
  } catch (err) {
    console.error("[ai-cache] Supabase cache write threw:", err);
    markSupabaseTierDown(Date.now());
    return false;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type CacheLookup = {
  hit: boolean;
  value: unknown | null;
  tier: "memory" | "supabase" | "none";
};

/**
 * What one cache store achieved (Wave 21 Job A). The route logs
 * the shared-tier outcome, so a guide that never reaches the
 * Supabase tier — the only tier shared across serverless instances
 * — is visible in the server logs instead of silent (the Dec 8
 * re-test's repeat missed with no signal at all).
 */
export type CacheStoreResult = {
  /** Stored in the per-instance memory tier. */
  memoryStored: boolean;
  /** Stored in the shared Supabase tier. */
  supabaseStored: boolean;
  /**
   * Why the shared tier did or did not store the entry:
   * "stored" (shared tier has it), "not-configured" (no Supabase
   * env — local dev), "unavailable" (the ai_cache table could not
   * be reached), "write-failed" (the upsert itself failed), or
   * "not-cacheable" (private content, or the service forbids it).
   */
  supabaseStatus: "stored" | "not-configured" | "unavailable" | "write-failed" | "not-cacheable";
};

/** Look up a cached answer. Never throws. */
export async function aiCacheGet(
  key: string,
  /** TTL for re-populating the memory tier from a Supabase hit —
   *  the caller passes the service TTL (guide-generation: 7 days).
   *  Wave 21 Job A: this used to be the 1-hour default, so a guide
   *  fetched from the shared tier re-entered memory already
   *  short-lived, against Wave 19's "7 days in both tiers". */
  repopulateTtlMs: number = MEMORY_TTL_MS,
  nowMs: number = Date.now(),
): Promise<CacheLookup> {
  const mem = memoryGet(key, nowMs);
  if (mem !== null && mem !== undefined) {
    return { hit: true, value: mem, tier: "memory" };
  }
  if (await checkSupabaseCacheTable(nowMs)) {
    const value = await supabaseGet(key);
    if (value !== null && value !== undefined) {
      memorySet(key, value, repopulateTtlMs, nowMs);
      return { hit: true, value, tier: "supabase" };
    }
  }
  return { hit: false, value: null, tier: "none" };
}

/**
 * Store an answer under its key, in both tiers. Never throws.
 * Returns what the store achieved — the caller (see setCached)
 * logs a shared-tier failure, so a guide that never reaches the
 * Supabase tier is visible instead of silent.
 */
export async function aiCacheSet(
  key: string,
  serviceId: string,
  value: unknown,
  ttlMs: number = MEMORY_TTL_MS,
): Promise<CacheStoreResult> {
  memorySet(key, value, ttlMs);
  const result: CacheStoreResult = {
    memoryStored: true,
    supabaseStored: false,
    supabaseStatus: "unavailable",
  };
  if (!(await checkSupabaseCacheTable())) {
    // Wave 22 Job A: a write-denied tier reports "write-failed",
    // not the generic "unavailable" — the route log then names the
    // failing piece (missing insert policy/grant) instead of
    // leaving the next re-test to guess.
    result.supabaseStatus =
      supabaseProbeError === "not-configured"
        ? "not-configured"
        : supabaseProbeError === "write-failed"
          ? "write-failed"
          : "unavailable";
    return result;
  }
  result.supabaseStored = await supabaseSet(key, serviceId, value, ttlMs);
  result.supabaseStatus = result.supabaseStored ? "stored" : "write-failed";
  return result;
}

/**
 * How long a service's cached answers live (ms). Most services
 * keep the 1-hour default; guide-generation keeps 7 days — a
 * generated guide is stable content, and a repeat topic hours or
 * days later must still load from cache in seconds instead of
 * rebuilding (Wave 19 Job A: the 1-hour TTL was the second reason
 * the Dec 8 "Water Cycle" repeat missed — the guide it repeated
 * was generated the day before).
 */
export function cacheTtlMsForService(serviceId: string): number {
  try {
    return getService(serviceId).cacheTtlMs ?? MEMORY_TTL_MS;
  } catch {
    return MEMORY_TTL_MS;
  }
}

/**
 * Route-friendly cache lookup: the key is (service, tier, prompt)
 * via cacheKeyFor, using the tier's weight. Returns the cached value
 * or null on a miss. Never throws. A Supabase hit re-populates the
 * memory tier with the service TTL (7 days for guide-generation).
 */
export async function getCached(
  serviceId: string,
  tier: "easy" | "complex",
  prompt: string,
  nowMs: number = Date.now(),
): Promise<unknown | null> {
  try {
    const service = getService(serviceId);
    const key = cacheKeyFor(serviceId, prompt, tierConfig(service, tier).weight, tier);
    const found = await aiCacheGet(key, cacheTtlMsForService(serviceId), nowMs);
    return found.hit ? found.value : null;
  } catch {
    return null;
  }
}

/**
 * Route-friendly cache store. No-op for prompts with private
 * content and for services that do not allow caching — so a lookup
 * can never return another student's data. Never throws. The
 * entry lives for the service's TTL (guide-generation: 7 days).
 * Returns what the store achieved: the caller logs a shared-tier
 * failure (Wave 21 Job A) instead of assuming the entry landed.
 */
export async function setCached(
  serviceId: string,
  tier: "easy" | "complex",
  prompt: string,
  value: unknown
): Promise<CacheStoreResult> {
  const notStored: CacheStoreResult = {
    memoryStored: false,
    supabaseStored: false,
    supabaseStatus: "not-cacheable",
  };
  try {
    const service = getService(serviceId);
    if (!isCacheableRequest(service.cacheable, prompt)) return notStored;
    const key = cacheKeyFor(serviceId, prompt, tierConfig(service, tier).weight, tier);
    return await aiCacheSet(key, serviceId, value, cacheTtlMsForService(serviceId));
  } catch {
    // Cache is best-effort; a failure never fails the request.
    return notStored;
  }
}

/** Memory-tier size, for the health endpoint. */
export function memoryCacheSize(): number {
  return memoryStore.size;
}

/** Whether the shared Supabase tier is available (null = not probed yet). */
export function supabaseCacheStatus(): boolean | null {
  if (!supabaseProbe.checked) return null;
  return supabaseProbe.available;
}
