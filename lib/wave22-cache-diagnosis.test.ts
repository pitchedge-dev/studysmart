/**
 * Wave 22 Job A — cache diagnosis tests (Dec 9 re-test).
 *
 * The Dec 9 re-test (00:49–01:29 EST, deployment ac7dc74) repeated
 * "Water Cycle" with untouched defaults THREE times as test account
 * B and rebuilt from scratch every time (~60s each, same 27-question
 * guide) with no cache hit — after Wave 21 had already fixed four
 * store/lookup defects. These tests pin what the code diagnosis
 * established, using the REAL key builders / resolver / cache
 * functions (not a re-implementation):
 *
 *  1. For B the key CANNOT have differed. B is a Teacher, and
 *     teachers never match a school on the Hub (Wave 12 Fix 7 —
 *     matchedSchool stays null), so B's body tier is
 *     profile.age_tier ?? "middle" on every request, and the
 *     server reads the same profile tier when the token is valid.
 *     Three identical key inputs give three identical keys — so a
 *     key difference cannot explain three misses for B. The
 *     remaining explanation is the shared tier never serving or
 *     storing on the preview deployment, plus Vercel serving the
 *     three generations from different instances (each route is
 *     its own function; idle instances are reaped across a
 *     40-minute re-test window). See the Wave 22 report for the
 *     exact live checks that decides it (ai_cache table +
 *     policies/grants on the preview DB, Preview env vars, Vercel
 *     log lines).
 *  2. The probe could not detect a read-ok/write-denied tier: a
 *     select that returns [] with no error (RLS, no read policy)
 *     used to probe "available" while every store failed 42501
 *     and every cross-instance read missed. The probe now also
 *     writes a sentinel row and reports a refused write as
 *     "write-failed" — pinned here.
 *  3. Residual, NOT fixed by this job: a STUDENT with no profile
 *     age_tier still falls back to the client's async-derived body
 *     tier, which flips from "middle" to the school-derived tier
 *     when school detection settles after sign-in — so that
 *     student's first generation and second generation key
 *     differently. Closing it needs a server school-tier
 *     resolution with role awareness (teachers must NOT get the
 *     school tier — the client gives them none), so it is a
 *     follow-up, pinned here so the behaviour cannot change
 *     silently.
 *
 * Run: npx tsx lib/wave22-cache-diagnosis.test.ts
 * (Plain node:assert, no network — the Supabase tier is a fake
 * behind the lib/ai/cache.ts test seam.)
 */
import assert from "node:assert";
import {
  exactCacheKeyInput,
  topicCacheKeyInput,
  topicFromText,
  topicFromTitle,
  type GuideCacheKeyFields,
} from "./guideCacheKey";
import { resolveRequestAgeTier } from "./requestAgeTier";
import {
  aiCacheSet,
  CACHE_PROBE_KEY,
  checkSupabaseCacheTable,
  getCached,
  resetMemoryCache,
  resetSupabaseCacheProbeForTests,
  setCacheSupabaseClientForTests,
  setCached,
  supabaseCacheProbeError,
  supabaseCacheStatus,
  SUPABASE_PROBE_RETRY_MS,
  type AiCacheSupabaseClient,
} from "./ai/cache";

type FakeRow = { value: unknown; hits: number; expires_at: string };

/** Minimal fake ai_cache table: honours the probe, the expiry
 *  filter and the upsert, and can fail the probe read or any
 *  write independently — the two failure modes the probe must
 *  tell apart. */
class FakeAiCacheTable implements AiCacheSupabaseClient {
  rows = new Map<string, FakeRow>();
  probeError: { code?: string; message?: string } | null = null;
  writeError: { code?: string; message?: string } | null = null;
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
                    const row = self.rows.get(value) ?? null;
                    const live =
                      row && row.expires_at > new Date().toISOString()
                        ? row
                        : null;
                    return Promise.resolve({
                      data: live
                        ? { value: live.value, hits: live.hits }
                        : null,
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

/** The /api/generate key fields for B's default-form "Water Cycle"
 *  repeat (see lib/guideCacheKey.ts KEY COMPOSITION). */
function waterCycleKeyFields(tier: string): GuideCacheKeyFields {
  return {
    text: "water cycle",
    images: [],
    files: null,
    includeQuiz: true,
    extractConcepts: true,
    educationLevel: "",
    testTiming: "",
    studyHours: "",
    ageTier: tier,
  };
}

async function main() {
  // --- 1. B's key is stable across three identical generations. ---
  // B is a Teacher: matchedSchool is always null on the Hub, so the
  // body tier is profile.age_tier ?? "middle" — "middle" here, since
  // B's profile carries no age_tier — and the server reads the same
  // profile tier when the token is valid. All three generations
  // resolve the same tier, so all three compute the same keys.
  const tiers = [1, 2, 3].map(() =>
    resolveRequestAgeTier("middle", null)
  );
  assert.deepEqual(tiers, ["middle", "middle", "middle"]);
  const exactKeys = tiers.map((t) =>
    exactCacheKeyInput(waterCycleKeyFields(t))
  );
  assert.equal(exactKeys[0], exactKeys[1]);
  assert.equal(exactKeys[1], exactKeys[2]);
  const topicKeys = tiers.map((t) =>
    topicCacheKeyInput(waterCycleKeyFields(t), topicFromText("Water Cycle"))
  );
  assert.equal(topicKeys[0], topicKeys[1]);
  assert.equal(topicKeys[1], topicKeys[2]);
  // The stored topic key (from the title) agrees with the lookup
  // topic key (from the retyped topic).
  assert.equal(topicFromTitle("The Water Cycle Study Guide"), "water cycle");
  assert.equal(topicFromText("Water Cycle"), "water cycle");
  assert.equal(
    topicCacheKeyInput(
      waterCycleKeyFields("middle"),
      topicFromTitle("The Water Cycle Study Guide")
    ),
    topicKeys[0],
    "store-side and lookup-side topic keys must agree"
  );

  // --- 2. The probe now detects a read-ok / write-denied tier. ---
  const fake = new FakeAiCacheTable();
  setCacheSupabaseClientForTests(fake);
  resetSupabaseCacheProbeForTests();
  resetMemoryCache();

  // The tier reads fine (empty select, no error) but refuses every
  // write (missing insert policy/grant — 42501): the old probe
  // reported this tier "available" and every cross-instance repeat
  // missed with no signal. The probe must now report it down, named
  // as write-failed.
  fake.writeError = { code: "42501", message: "denied" };
  assert.equal(await checkSupabaseCacheTable(Date.now()), false);
  assert.equal(supabaseCacheProbeError(), "write-failed");
  assert.equal(supabaseCacheStatus(), false);

  // And a store against that tier says "write-failed" — not the
  // generic "unavailable" — so the route log names the failing
  // piece. The memory tier still holds the guide for this instance.
  const failedStore = await setCached(
    "guide-generation",
    "complex",
    "write-denied probe",
    { guideTitle: "Water Cycle Study Guide" }
  );
  assert.equal(failedStore.memoryStored, true);
  assert.equal(failedStore.supabaseStored, false);
  assert.equal(failedStore.supabaseStatus, "write-failed");

  // Once writes are allowed again (and the cooldown has elapsed),
  // the probe recovers — the tier is not stuck down.
  fake.writeError = null;
  assert.equal(
    await checkSupabaseCacheTable(Date.now() + SUPABASE_PROBE_RETRY_MS + 1000),
    true,
    "after the cooldown the probe retries and the tier recovers"
  );
  assert.equal(supabaseCacheProbeError(), null);
  assert.equal(supabaseCacheStatus(), true);

  // The sentinel row is written once per probe, never per request:
  // a healthy probe caches "available", so repeated checks do not
  // re-probe — and the sentinel is a single row under its own key,
  // never a guide row.
  resetSupabaseCacheProbeForTests();
  fake.probeCalls = 0;
  fake.writeCalls = 0;
  fake.rows.clear();
  assert.equal(await checkSupabaseCacheTable(5000), true);
  assert.equal(await checkSupabaseCacheTable(5001), true);
  assert.equal(await checkSupabaseCacheTable(5002), true);
  assert.equal(fake.probeCalls, 1, "one probe, not one per check");
  assert.equal(fake.writeCalls, 1, "one sentinel write per probe");
  assert.equal(fake.rows.size, 1);
  assert.equal(fake.rows.has(CACHE_PROBE_KEY), true);

  // The sentinel does not pollute the guide rows: storing a guide
  // afterwards leaves exactly one guide row plus the probe row.
  const guide = { guideTitle: "The Water Cycle Study Guide", modules: [] };
  const stored = await setCached(
    "guide-generation",
    "complex",
    exactCacheKeyInput(waterCycleKeyFields("middle")),
    guide
  );
  assert.equal(stored.supabaseStored, true);
  assert.equal(stored.supabaseStatus, "stored");
  const guideRows = [...fake.rows.keys()].filter((k) => k !== CACHE_PROBE_KEY);
  assert.equal(guideRows.length, 1, "exactly one guide row besides the probe row");

  // Cross-instance repeat still loads from the shared tier with the
  // probe write in place (memory wiped, probe state reset).
  resetMemoryCache();
  resetSupabaseCacheProbeForTests();
  assert.deepEqual(
    await getCached(
      "guide-generation",
      "complex",
      exactCacheKeyInput(waterCycleKeyFields("middle"))
    ),
    guide,
    "an identical repeat on another instance must load from the shared tier"
  );

  // A genuinely missing table (42P01) still reports probe-failed,
  // distinct from write-failed.
  resetSupabaseCacheProbeForTests();
  fake.probeError = { code: "42P01", message: 'relation "ai_cache" does not exist' };
  assert.equal(await checkSupabaseCacheTable(9000), false);
  assert.equal(supabaseCacheProbeError(), "probe-failed");
  fake.probeError = null;

  // --- 3. RESIDUAL (not fixed by this job): the student tier flip. ---
  // A student with no profile age_tier falls back to the client's
  // async-derived body tier: "middle" before school detection
  // settles, the school-derived tier after. The same form then keys
  // differently on generation 1 vs generation 2 — a first-generation
  // miss no server profile read can prevent (the profile has no
  // tier to read). Closing it needs a server school-tier resolution
  // with role awareness (teachers must NOT get the school tier —
  // the client gives them none). If that lands, THIS assertion
  // must flip to key equality.
  const studentGen1Tier = resolveRequestAgeTier("middle", null);
  const studentGen2Tier = resolveRequestAgeTier("high", null);
  assert.notEqual(
    exactCacheKeyInput(waterCycleKeyFields(studentGen1Tier)),
    exactCacheKeyInput(waterCycleKeyFields(studentGen2Tier)),
    "RESIDUAL: student body-tier flip changes the key (see header)"
  );

  // Leave no test state behind for other suites in this process.
  setCacheSupabaseClientForTests(null);
  resetSupabaseCacheProbeForTests();
  resetMemoryCache();

  console.log("wave22-cache-diagnosis.test: all assertions passed");
}

void main();
