/**
 * Tests for per-service fallback-chain depth (lib/ai/run.ts chainReport).
 * Run: npx tsx --test lib/ai/chainDepth.test.ts
 * (Plain node:assert, no network — provider keys are DUMMY values set
 * on process.env for this process only; model objects are constructed,
 * never called, so no request ever leaves the machine. Keys are
 * restored in a finally block.)
 *
 * WHY: the honest depth is 5 models across 4 working providers
 * (Gemini, Pollinations, Sarvam, Cohere) + cache as the final safety
 * net — Groq is key-gated with no key, GitHub Models has no token,
 * OpenRouter is parked. This test proves every one of the 25
 * services × 2 tiers actually resolves that chain when the working
 * keys are present, and proves the keyless fallback (Pollinations
 * only) when they are not. It also pins the ONE honest exception:
 * the 6 heavy/vision Complex tiers (music, syllabus-scan,
 * snap-to-solve, check-reasoning, transcribe, image-extraction) resolve 4 deep / 3
 * providers, because Sarvam is text-only and no other vision model
 * in the working pool has a key — a 5th vision slot needs a key for
 * Groq / GitHub Models / OpenRouter / NVIDIA (a providers.ts +
 * env decision, not a lib/ai fix).
 */
import assert from "node:assert";
import { AI_SERVICES } from "./services";
import { chainReport, MISSING_KEY_MESSAGE, runService } from "./run";
import { resetAllBreakers } from "./breaker";
import { resetServiceQueue } from "./queue";
import { resetRetryQueue } from "./retryQueue";

/** The working keyed pool (dummy values — construction only, no calls). */
const WORKING_KEYS = [
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "SARVAM_API_KEY",
  "COHERE_API_KEY",
] as const;

const HEAVY_VISION_COMPLEX: string[] = [
  "music",
  "syllabus-scan",
  "snap-to-solve",
  "check-reasoning",
  "transcribe",
  "image-extraction",
];

async function main() {
  resetAllBreakers();
  resetServiceQueue();
  resetRetryQueue();

  const saved: Record<string, string | undefined> = {};
  for (const k of WORKING_KEYS) saved[k] = process.env[k];
  try {
    // 1. Keyless: only the no-key Pollinations model resolves, for
    // every service and tier — the safety net still exists with no
    // keys at all, and no service resolves an empty chain by accident.
    for (const k of WORKING_KEYS) delete process.env[k];
    resetAllBreakers();
    for (const row of chainReport()) {
      assert.equal(row.depth, 1, `${row.serviceId}:${row.tier} keyless depth`);
      assert.equal(row.distinctProviders, 1);
      assert.deepEqual(row.models, ["pollinations/openai"]);
    }

    // 2. Working pool: every text chain is 5 deep across 4
    // providers; every Easy tier is 5 deep; the 6 heavy/vision
    // Complex tiers are honestly 4 deep / 3 providers (see header).
    for (const k of WORKING_KEYS) process.env[k] = "dummy-test-key";
    resetAllBreakers();
    const report = chainReport();
    assert.equal(report.length, AI_SERVICES.length * 2, "one row per service x tier");
    for (const row of report) {
      assert.ok(
        row.depth >= 4,
        `${row.serviceId}:${row.tier} chain too thin: depth ${row.depth}`
      );
      assert.ok(
        row.distinctProviders >= 3,
        `${row.serviceId}:${row.tier} covers too few providers: ${row.distinctProviders}`
      );
      if (row.tier === "easy") {
        assert.equal(row.depth, 5, `${row.serviceId}:easy must be 5 deep`);
      }
      if (HEAVY_VISION_COMPLEX.includes(row.serviceId) && row.tier === "complex") {
        assert.equal(row.depth, 4, `${row.serviceId}:complex vision chain is 4 deep`);
        assert.equal(row.distinctProviders, 3);
      } else if (row.tier === "complex") {
        assert.equal(row.depth, 5, `${row.serviceId}:complex must be 5 deep`);
        assert.equal(row.distinctProviders, 4);
      }
    }

    // 3. No two adjacent models in any chain share a provider while
    // another provider still has an unused model — one provider's
    // outage cannot eat two chain slots in a row.
    for (const row of report) {
      for (let i = 1; i < row.models.length; i++) {
        const prev = row.models[i - 1].split("/")[0];
        const cur = row.models[i].split("/")[0];
        // Adjacent repeats are only allowed once the distinct
        // providers are exhausted (the 5th slot on a 4-provider pool).
        if (prev === cur) {
          assert.equal(
            row.distinctProviders,
            4,
            `${row.serviceId}:${row.tier} repeats a provider early`
          );
          assert.ok(i >= 4, "repeat must be the last slot");
        }
      }
    }

    // 4. Total provider outage (empty chain override): runService
    // throws the honest missing-key error — no faked answer, no
    // result smuggled out on the error, nothing queued as if it
    // were a transient failure.
    resetAllBreakers();
    let outageErr: unknown = null;
    try {
      await runService("check-lines", {
        tier: "complex",
        models: [],
        attempt: async () => "must never run",
      });
    } catch (err) {
      outageErr = err;
    }
    assert.ok(outageErr instanceof Error, "expected an error");
    assert.equal(outageErr.message, MISSING_KEY_MESSAGE);
    assert.equal(
      "result" in (outageErr as unknown as Record<string, unknown>),
      false,
      "outage error must carry no result"
    );
  } finally {
    for (const k of WORKING_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    resetAllBreakers();
  }

  console.log("chainDepth.test.ts: all assertions passed");
}

void main();
