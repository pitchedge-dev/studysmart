/**
 * Regression tests for the P0 crash fix (live re-test Dec 5 10:25–11:06):
 *  - lib/ai/healthView.ts — the AiHealthStatus panel used to read the
 *    /api/ai/health payload's `services` ARRAY as if it were a record
 *    of { name, easy, complex }; `svc[tierKey]` was undefined and
 *    `tier.status` threw, crashing the whole app every time the Your
 *    Account modal opened. The normalizer understands the endpoint's
 *    REAL shape (array + chains array) and never throws.
 * Run: npx tsc lib/ai/healthView.test.ts --outDir .test-out --module
 *        commonjs --target es2020 --esModuleInterop --skipLibCheck
 *        && node .test-out/lib/ai/healthView.test.js; rm -rf .test-out
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import { normalizeHealthResponse } from "./healthView";

// The REAL endpoint shape: services is an array with tiers nested
// under `tiers`, chain depth/providers in a separate top-level
// `chains` array (lib/ai/health.ts healthSnapshot + lib/ai/run.ts
// chainReport). This is the payload that crashed the old panel.
const realPayload = {
  services: [
    {
      serviceId: "tutor-chat",
      name: "Tutor AI",
      status: "up",
      tiers: {
        easy: {
          status: "up",
          calls: 12,
          failures: 0,
          lastLatencyMs: 800,
          cacheHits: 3,
          cacheMisses: 9,
          queueDepth: 0,
        },
        complex: {
          status: "degraded",
          calls: 4,
          failures: 1,
          lastLatencyMs: 4200,
          cacheHits: 0,
          cacheMisses: 4,
          queueDepth: 1,
        },
      },
    },
    {
      serviceId: "arena-generation",
      name: "Arena AI",
      status: "up",
      tiers: {
        easy: {
          status: "up",
          calls: 2,
          failures: 0,
          lastLatencyMs: 900,
          cacheHits: 0,
          cacheMisses: 2,
          queueDepth: 0,
        },
        complex: {
          status: "up",
          calls: 0,
          failures: 0,
          lastLatencyMs: null,
          cacheHits: 0,
          cacheMisses: 0,
          queueDepth: 0,
        },
      },
    },
  ],
  chains: [
    {
      serviceId: "tutor-chat",
      tier: "easy",
      depth: 14,
      distinctProviders: 6,
      models: [],
    },
    {
      serviceId: "tutor-chat",
      tier: "complex",
      depth: 7,
      distinctProviders: 4,
      models: [],
    },
  ],
  retryQueue: { total: 1, dropped: 0, failed: 1 },
  cache: { memoryEntries: 0, supabaseAvailable: false },
  scope: "all",
  at: "2026-12-05T15:30:00.000Z",
};

const normalized = normalizeHealthResponse(realPayload);
assert.ok(normalized !== null, "real payload normalizes (old code crashed on it)");
assert.strictEqual(normalized.services.length, 2);
assert.strictEqual(normalized.services[0].id, "tutor-chat");
assert.strictEqual(normalized.services[0].name, "Tutor AI");
assert.strictEqual(normalized.services[0].easy.status, "up");
assert.strictEqual(normalized.services[0].easy.lastLatencyMs, 800);
assert.strictEqual(normalized.services[0].easy.chainDepth, 14);
assert.strictEqual(normalized.services[0].easy.distinctProviders, 6);
assert.strictEqual(normalized.services[0].complex.status, "degraded");
assert.strictEqual(normalized.services[0].complex.chainDepth, 7);
assert.strictEqual(normalized.services[0].complex.queueDepth, 1);
assert.strictEqual(normalized.services[1].complex.chainDepth, null);
assert.strictEqual(normalized.retryQueued, 1);
assert.strictEqual(normalized.memoryEntries, 0);

// Defensive: the OLD record shape the panel used to expect still
// normalizes instead of crashing.
const oldRecordPayload = {
  services: {
    "tutor-chat": {
      name: "Tutor AI",
      easy: { status: "up", calls: 1, failures: 0 },
      complex: { status: "up", calls: 0, failures: 0 },
    },
  },
  chains: [],
  retryQueue: { total: 0 },
  cache: { memoryEntries: 0 },
};
const fromRecord = normalizeHealthResponse(oldRecordPayload);
assert.ok(fromRecord !== null);
assert.strictEqual(fromRecord.services.length, 1);
assert.strictEqual(fromRecord.services[0].id, "tutor-chat");
assert.strictEqual(fromRecord.services[0].easy.calls, 1);

// Malformed payloads never throw — the panel shows "Health check
// unavailable" instead of crashing the modal.
for (const bad of [
  null,
  undefined,
  "not json",
  42,
  {},
  { services: null },
  { services: [] },
  { services: "oops" },
  { services: [{ serviceId: 42 }] },
]) {
  assert.strictEqual(
    normalizeHealthResponse(bad),
    null,
    `malformed payload must yield null: ${JSON.stringify(bad)}`
  );
}

// A service whose tiers are not an object still normalizes —
// defensively, as a service with zeroed tiers — and never throws.
const zeroed = normalizeHealthResponse({
  services: [{ serviceId: "x", tiers: "nope" }],
});
assert.ok(zeroed !== null);
assert.strictEqual(zeroed.services.length, 1);
assert.strictEqual(zeroed.services[0].easy.calls, 0);
assert.strictEqual(zeroed.services[0].easy.status, "up");

console.log("healthView.test.ts: all assertions passed");
