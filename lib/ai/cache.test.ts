/**
 * Tests for the per-service cache (lib/ai/cache.ts).
 * Run: npx tsc lib/ai/cache.test.ts --outDir .test-out --module
 *        commonjs --target es2020 --esModuleInterop --skipLibCheck
 *        && node .test-out/lib/ai/cache.test.js; rm -rf .test-out
 * (Plain node:assert, no network — no env keys are set in tests, so
 * the Supabase tier is never probed with a live client.)
 */
import assert from "node:assert";
import {
  aiCacheGet,
  aiCacheSet,
  cacheKeyFor,
  CACHE_PROBE_KEY,
  checkSupabaseCacheTable,
  containsPrivateContent,
  getCached,
  isCacheableRequest,
  normalizePrompt,
  resetMemoryCache,
  resetSupabaseCacheProbeForTests,
  setCacheSupabaseClientForTests,
  setCached,
  supabaseCacheStatus,
  SUPABASE_PROBE_RETRY_MS,
  type AiCacheSupabaseClient,
} from "./cache";

/**
 * A fake ai_cache table (Wave 21 Job A): stands in for the shared
 * Supabase tier so the tests can prove the cross-instance
 * round-trip — store on one "instance", read on another — through
 * the ACTUAL getCached/setCached functions the route uses, with no
 * network. The fake honours the probe, the expiry filter, the hit
 * counter and the upsert, and can be made to fail each of them.
 */
type FakeRow = { value: unknown; hits: number; expires_at: string };

class FakeAiCacheTable implements AiCacheSupabaseClient {
  rows = new Map<string, FakeRow>();
  probeError: { code?: string; message?: string } | null = null;
  writeError: { code?: string; message?: string } | null = null;
  readError: { code?: string; message?: string } | null = null;
  probeCalls = 0;
  writeCalls = 0;

  from(table: string) {
    assert.equal(table, "ai_cache");
    const self = this;
    return {
      select(_columns: string) {
        return {
          limit(_n: number) {
            self.probeCalls += 1;
            return Promise.resolve({ error: self.probeError });
          },
          eq(_column: string, value: string) {
            return {
              gt(_column: string, _value: string) {
                return {
                  maybeSingle() {
                    if (self.readError) {
                      return Promise.resolve({ data: null, error: self.readError });
                    }
                    const row = self.rows.get(value) ?? null;
                    const live =
                      row && row.expires_at > new Date().toISOString() ? row : null;
                    return Promise.resolve({
                      data: live ? { value: live.value, hits: live.hits } : null,
                      error: null,
                    });
                  },
                };
              },
            };
          },
        };
      },
      update(values: { hits: number }) {
        return {
          eq(_column: string, value: string) {
            const row = self.rows.get(value);
            if (row) row.hits = values.hits;
            return Promise.resolve({ error: null });
          },
        };
      },
      upsert(values: Record<string, unknown>, _options: { onConflict: string }) {
        self.writeCalls += 1;
        if (self.writeError) {
          return Promise.resolve({ error: self.writeError });
        }
        self.rows.set(values.key as string, {
          value: values.value,
          hits: 0,
          expires_at: values.expires_at as string,
        });
        return Promise.resolve({ error: null });
      },
    };
  }
}

async function main() {
  resetMemoryCache();

  // Key determinism: same prompt → same key, whatever the whitespace/case.
  const k1 = cacheKeyFor("guide-generation", "Photosynthesis", "standard", "complex");
  const k2 = cacheKeyFor("guide-generation", "  photosynthesis\n", "standard", "complex");
  assert.equal(k1, k2, "normalization must make identical prompts share a key");
  assert.equal(normalizePrompt("  Hello   WORLD\n"), "hello world");

  // A different service never collides with this entry.
  const kOther = cacheKeyFor("tutor-chat", "Photosynthesis", "standard", "complex");
  assert.notEqual(k1, kOther);

  // Easy and Complex tiers of the SAME service have separate keys.
  const kEasy = cacheKeyFor("guide-generation", "Photosynthesis", "light", "easy");
  const kComplex = cacheKeyFor("guide-generation", "Photosynthesis", "standard", "complex");
  assert.notEqual(kEasy, kComplex, "tiers must have separate cache namespaces");

  // Memory round-trip: store once, read back without a provider.
  const key = cacheKeyFor("guide-generation", "Photosynthesis unit", "standard", "complex");
  assert.deepEqual(await aiCacheGet(key), { hit: false, value: null, tier: "none" });
  const guide = { guideTitle: "Photosynthesis Study Guide", modules: [] };
  await aiCacheSet(key, "guide-generation:complex", guide);
  const hit = await aiCacheGet(key);
  assert.equal(hit.hit, true);
  assert.equal(hit.tier, "memory");
  assert.deepEqual(hit.value, guide);

  // A different key does not hit.
  const miss = await aiCacheGet(
    cacheKeyFor("guide-generation", "Mitosis unit", "standard", "complex")
  );
  assert.equal(miss.hit, false);

  // Privacy guard: names, emails, phones, school addresses are never cached.
  assert.equal(containsPrivateContent("My name is Aarav, help me study"), true);
  assert.equal(containsPrivateContent("email me at aarav@example.com"), true);
  assert.equal(containsPrivateContent("call me on 617-555-0142"), true);
  assert.equal(containsPrivateContent("my teacher is jane@rivers.edu"), true);
  assert.equal(containsPrivateContent("Photosynthesis: how plants make food"), false);
  assert.equal(containsPrivateContent("Solve 3x + 5 = 20"), false);
  assert.equal(isCacheableRequest(true, "Photosynthesis"), true);
  assert.equal(isCacheableRequest(true, "my name is Aarav"), false);
  assert.equal(isCacheableRequest(false, "Photosynthesis"), false);

  // Route-facing wrappers: getCached/setCached key by (service, tier,
  // prompt) with the tier's weight — Easy and Complex never collide.
  await setCached("guide-generation", "complex", "Photosynthesis unit", guide);
  assert.deepEqual(await getCached("guide-generation", "complex", "Photosynthesis unit"), guide);
  assert.equal(await getCached("guide-generation", "easy", "Photosynthesis unit"), null);
  assert.equal(await getCached("tutor-chat", "complex", "Photosynthesis unit"), null);

  // setCached never stores private content — a later lookup misses.
  await setCached("tutor-chat", "easy", "My name is Aarav, help me study", { reply: "hi" });
  assert.equal(await getCached("tutor-chat", "easy", "My name is Aarav, help me study"), null);

  // Per-entry TTL (Wave 19 Job A): an entry stored with a 1ms TTL
  // is gone a few ms later, while a default-TTL entry still serves.
  // This is the mechanism the 7-day guide-generation TTL rides on.
  const shortKey = cacheKeyFor("guide-generation", "ttl-probe", "standard", "complex");
  await aiCacheSet(shortKey, "guide-generation", { probe: 1 }, 1);
  assert.equal((await aiCacheGet(shortKey)).hit, true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    (await aiCacheGet(shortKey)).hit,
    false,
    "an expired entry must miss, not serve stale"
  );

  // --- Wave 21 Job A: the cross-instance round-trip through the
  // ACTUAL route functions (getCached/setCached), not just key
  // equality. The memory tier is per serverless instance, so a
  // repeat on a different instance can only hit the shared
  // Supabase tier — the Dec 8 re-test proved key-equality tests
  // pass while live still misses. The fake above stands in for the
  // ai_cache table; resetMemoryCache + resetSupabaseCacheProbeForTests
  // simulate a DIFFERENT instance (cold memory, unprobed tier).
  const fake = new FakeAiCacheTable();
  setCacheSupabaseClientForTests(fake);
  resetSupabaseCacheProbeForTests();
  resetMemoryCache();

  // The exact /api/generate key input for a default-form repeat of
  // "Water Cycle" (see lib/guideCacheKey.ts KEY COMPOSITION).
  const waterCyclePrompt = JSON.stringify({
    text: "water cycle",
    images: [],
    files: null,
    includeQuiz: true,
    extractConcepts: true,
    educationLevel: "",
    testTiming: "",
    studyHours: "",
    ageTier: "middle",
  });
  const stored = await setCached(
    "guide-generation",
    "complex",
    waterCyclePrompt,
    guide
  );
  assert.equal(stored.memoryStored, true);
  assert.equal(
    stored.supabaseStored,
    true,
    "the guide must reach the shared tier — the memory tier alone cannot serve another instance"
  );
  assert.equal(stored.supabaseStatus, "stored");
  // Wave 22 Job A: the probe writes one sentinel row (key
  // __probe__) before the guide upsert, so the table holds the
  // probe row plus exactly one guide row — count non-probe rows.
  assert.equal(fake.rows.size, 2, "probe row + exactly one guide row");
  assert.equal(
    [...fake.rows.keys()].filter((k) => k !== CACHE_PROBE_KEY).length,
    1,
    "exactly one shared-tier row for the exact key"
  );
  assert.equal(fake.writeCalls, 2, "probe sentinel write + guide upsert");

  // Different instance: memory wiped, probe state reset. The
  // repeat must load from the shared tier through the same call
  // the route makes — and the lookup must report the supabase tier.
  resetMemoryCache();
  resetSupabaseCacheProbeForTests();
  assert.deepEqual(
    await getCached("guide-generation", "complex", waterCyclePrompt),
    guide,
    "an identical repeat on another instance must load from the shared tier"
  );
  const crossInstance = await aiCacheGet(
    cacheKeyFor("guide-generation", waterCyclePrompt, "standard", "complex")
  );
  assert.equal(crossInstance.hit, true);
  assert.equal(
    crossInstance.tier,
    "memory",
    "the shared-tier hit re-populates this instance's memory tier"
  );

  // The topic key round-trips the same way: store under the
  // title's topic, wipe memory, look up by the retyped topic.
  const waterCycleTopicPrompt = JSON.stringify({
    text: "water cycle",
    includeQuiz: true,
    extractConcepts: true,
    educationLevel: "",
    testTiming: "",
    studyHours: "",
    ageTier: "middle",
  });
  const topicStored = await setCached(
    "guide-generation",
    "complex",
    waterCycleTopicPrompt,
    guide
  );
  assert.equal(topicStored.supabaseStored, true);
  resetMemoryCache();
  resetSupabaseCacheProbeForTests();
  assert.deepEqual(
    await getCached("guide-generation", "complex", waterCycleTopicPrompt),
    guide,
    "a retyped-topic repeat on another instance must load from the shared tier"
  );

  // A failed probe no longer disables the shared tier FOREVER:
  // one transient failure stays off inside the cooldown, then the
  // probe retries and recovers — the Dec 8 sticky-false defect.
  resetSupabaseCacheProbeForTests();
  fake.probeError = { code: "500", message: "transient outage" };
  fake.probeCalls = 0;
  assert.equal(await checkSupabaseCacheTable(1000), false);
  assert.equal(
    await checkSupabaseCacheTable(2000),
    false,
    "inside the cooldown the failed probe is not retried"
  );
  assert.equal(fake.probeCalls, 1, "no hammering inside the cooldown");
  assert.equal(supabaseCacheStatus(), false);
  fake.probeError = null;
  assert.equal(
    await checkSupabaseCacheTable(1000 + SUPABASE_PROBE_RETRY_MS + 1),
    true,
    "after the cooldown the probe retries and the tier recovers"
  );
  assert.equal(fake.probeCalls, 2);

  // A failed shared-tier WRITE is reported, not swallowed: the
  // memory tier still holds the guide (this instance serves it),
  // but the result says the shared tier did not store it — so the
  // route can log it and the next instance's miss is explained.
  resetSupabaseCacheProbeForTests();
  fake.writeError = { code: "42501", message: "denied" };
  const failedWrite = await setCached(
    "guide-generation",
    "complex",
    "write-fail probe",
    guide
  );
  assert.equal(failedWrite.memoryStored, true);
  assert.equal(failedWrite.supabaseStored, false);
  assert.equal(failedWrite.supabaseStatus, "write-failed");
  assert.deepEqual(
    await getCached("guide-generation", "complex", "write-fail probe"),
    guide,
    "the memory tier still serves the guide on this instance after a failed shared write"
  );
  fake.writeError = null;
  resetSupabaseCacheProbeForTests();

  // A failed shared-tier READ misses honestly, never throws — and
  // a later healthy read serves again.
  resetMemoryCache();
  resetSupabaseCacheProbeForTests();
  fake.readError = { code: "500", message: "read boom" };
  assert.equal(
    await getCached("guide-generation", "complex", waterCyclePrompt),
    null,
    "a failed shared-tier read is a miss, not a crash"
  );
  fake.readError = null;
  resetSupabaseCacheProbeForTests();
  assert.deepEqual(
    await getCached("guide-generation", "complex", waterCyclePrompt),
    guide,
    "the shared tier serves again once the read failure clears"
  );

  // A guide fetched from the shared tier re-enters memory with the
  // SERVICE TTL (7 days for guide-generation), not the 1-hour
  // default — Wave 19's "7 days in both tiers" (Wave 21 Job A).
  resetMemoryCache();
  resetSupabaseCacheProbeForTests();
  const t0 = Date.now();
  const guideKey = cacheKeyFor(
    "guide-generation",
    waterCyclePrompt,
    "standard",
    "complex"
  );
  const fromShared = await aiCacheGet(guideKey, 7 * 24 * 60 * 60 * 1000, t0);
  assert.equal(fromShared.hit, true);
  assert.equal(fromShared.tier, "supabase");
  const twoHoursLater = await aiCacheGet(
    guideKey,
    7 * 24 * 60 * 60 * 1000,
    t0 + 2 * 60 * 60 * 1000
  );
  assert.equal(twoHoursLater.hit, true);
  assert.equal(
    twoHoursLater.tier,
    "memory",
    "a guide re-populated from the shared tier must still serve from memory 2h later (7-day TTL, not 1h)"
  );

  // Private content still never reaches either tier.
  const notCached = await setCached(
    "guide-generation",
    "complex",
    "My name is Aarav, help me study",
    { reply: "hi" }
  );
  assert.equal(notCached.memoryStored, false);
  assert.equal(notCached.supabaseStored, false);
  assert.equal(notCached.supabaseStatus, "not-cacheable");

  // Leave no test state behind for other suites in this process.
  setCacheSupabaseClientForTests(null);
  resetSupabaseCacheProbeForTests();
  resetMemoryCache();

  console.log("cache.test.ts: all assertions passed");
}

void main();
