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
  containsPrivateContent,
  getCached,
  isCacheableRequest,
  normalizePrompt,
  resetMemoryCache,
  setCached,
} from "./cache";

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

  console.log("cache.test.ts: all assertions passed");
}

void main();
