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

// ---------------------------------------------------------------------------
// Supabase tier (shared across instances, best-effort)
// ---------------------------------------------------------------------------

let supabaseChecked = false;
let supabaseAvailable = false;
let supabaseFallbackLogged = false;

async function checkSupabaseCacheTable(): Promise<boolean> {
  if (supabaseChecked) return supabaseAvailable;
  supabaseChecked = true;
  try {
    const { getSupabase } = await import("../supabase");
    const sb = getSupabase();
    if (!sb) {
      supabaseAvailable = false;
    } else {
      const { error } = await sb.from("ai_cache").select("key").limit(1);
      // 42P01 = table does not exist (migration 0026 not applied yet).
      supabaseAvailable = !error;
      if (error && error.code !== "42P01") {
        console.log(
          "[ai-cache] Supabase cache probe failed, using memory cache only:",
          error.message
        );
      }
    }
  } catch {
    supabaseAvailable = false;
  }
  if (!supabaseAvailable && !supabaseFallbackLogged) {
    supabaseFallbackLogged = true;
    console.log(
      "[ai-cache] ai_cache table not available — using in-memory cache only (apply supabase/migrations/0026_ai_cache.sql to share the cache across instances)."
    );
  }
  return supabaseAvailable;
}

async function supabaseGet(key: string): Promise<unknown | null> {
  try {
    const { getSupabase } = await import("../supabase");
    const sb = getSupabase();
    if (!sb) return null;
    const { data, error } = await sb
      .from("ai_cache")
      .select("value, hits")
      .eq("key", key)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (error || !data) return null;
    // Best-effort hit counter — a failure here never fails the request.
    void sb
      .from("ai_cache")
      .update({ hits: (data.hits ?? 0) + 1 })
      .eq("key", key);
    return data.value ?? null;
  } catch {
    return null;
  }
}

async function supabaseSet(
  key: string,
  serviceId: string,
  value: unknown,
  ttlMs: number = MEMORY_TTL_MS,
): Promise<void> {
  try {
    const { getSupabase } = await import("../supabase");
    const sb = getSupabase();
    if (!sb) return;
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    await sb.from("ai_cache").upsert(
      {
        key,
        service: serviceId,
        value,
        hits: 0,
        expires_at: expiresAt,
      },
      { onConflict: "key" }
    );
  } catch {
    // Best-effort only — the memory tier already holds the value.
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

/** Look up a cached answer. Never throws. */
export async function aiCacheGet(key: string): Promise<CacheLookup> {
  const mem = memoryGet(key);
  if (mem !== null && mem !== undefined) {
    return { hit: true, value: mem, tier: "memory" };
  }
  if (await checkSupabaseCacheTable()) {
    const value = await supabaseGet(key);
    if (value !== null && value !== undefined) {
      memorySet(key, value);
      return { hit: true, value, tier: "supabase" };
    }
  }
  return { hit: false, value: null, tier: "none" };
}

/** Store an answer under its key, in both tiers. Never throws. */
export async function aiCacheSet(
  key: string,
  serviceId: string,
  value: unknown,
  ttlMs: number = MEMORY_TTL_MS,
): Promise<void> {
  memorySet(key, value, ttlMs);
  if (await checkSupabaseCacheTable()) {
    await supabaseSet(key, serviceId, value, ttlMs);
  }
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
 * or null on a miss. Never throws.
 */
export async function getCached(
  serviceId: string,
  tier: "easy" | "complex",
  prompt: string
): Promise<unknown | null> {
  try {
    const service = getService(serviceId);
    const key = cacheKeyFor(serviceId, prompt, tierConfig(service, tier).weight, tier);
    const found = await aiCacheGet(key);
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
 */
export async function setCached(
  serviceId: string,
  tier: "easy" | "complex",
  prompt: string,
  value: unknown
): Promise<void> {
  try {
    const service = getService(serviceId);
    if (!isCacheableRequest(service.cacheable, prompt)) return;
    const key = cacheKeyFor(serviceId, prompt, tierConfig(service, tier).weight, tier);
    await aiCacheSet(key, serviceId, value, cacheTtlMsForService(serviceId));
  } catch {
    // Cache is best-effort; a failure never fails the request.
  }
}

/** Memory-tier size, for the health endpoint. */
export function memoryCacheSize(): number {
  return memoryStore.size;
}

/** Whether the shared Supabase tier is available (null = not probed yet). */
export function supabaseCacheStatus(): boolean | null {
  if (!supabaseChecked) return null;
  return supabaseAvailable;
}
