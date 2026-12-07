/**
 * Tests for per-tier health tracking (lib/ai/health.ts).
 * Run: npx tsc lib/ai/health.test.ts --outDir .test-out --module
 *        commonjs --target es2020 --esModuleInterop --skipLibCheck
 *        && node .test-out/lib/ai/health.test.js; rm -rf .test-out
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  healthSnapshot,
  recordCacheOutcome,
  recordModelCall,
  recordServiceCall,
  resetHealth,
} from "./health";
import { breakerForService, resetAllBreakers } from "./breaker";
import { serviceNames } from "./services";

const NAMES = serviceNames();

function main() {
  resetHealth();

  // No traffic yet: every service reports up with zero calls, both tiers.
  let snap = healthSnapshot(NAMES, {});
  const guide = snap.find((s) => s.serviceId === "guide-generation")!;
  assert.equal(guide.status, "up");
  assert.equal(guide.tiers.complex.calls, 0);
  assert.equal(guide.tiers.easy.calls, 0);
  assert.equal(guide.tiers.complex.cacheHitRate, null);

  // All successes: stays up, latency recorded.
  recordServiceCall("guide-generation:complex", { ms: 1200, ok: true });
  recordServiceCall("guide-generation:complex", { ms: 900, ok: true });
  snap = healthSnapshot(NAMES, {});
  const g2 = snap.find((s) => s.serviceId === "guide-generation")!;
  assert.equal(g2.tiers.complex.status, "up");
  assert.equal(g2.tiers.complex.calls, 2);
  assert.equal(g2.tiers.complex.lastLatencyMs, 900);

  // 4 failures out of 5 recent calls (80%) → down.
  for (let i = 0; i < 4; i++) {
    recordServiceCall("tutor-chat:complex", { ms: 100, ok: false });
  }
  recordServiceCall("tutor-chat:complex", { ms: 100, ok: true });
  snap = healthSnapshot(NAMES, {});
  const tutor = snap.find((s) => s.serviceId === "tutor-chat")!;
  assert.equal(tutor.tiers.complex.status, "down");
  assert.equal(tutor.status, "down", "service status is the worst tier");
  assert.equal(tutor.tiers.complex.failureRate, 0.8);

  // 1 failure out of 3 recent calls (33%) → degraded, not down.
  resetHealth();
  recordServiceCall("music:complex", { ms: 100, ok: false });
  recordServiceCall("music:complex", { ms: 100, ok: true });
  recordServiceCall("music:complex", { ms: 100, ok: true });
  snap = healthSnapshot(NAMES, {});
  const music = snap.find((s) => s.serviceId === "music")!;
  assert.equal(music.tiers.complex.status, "degraded");

  // Cache hit rate math.
  recordCacheOutcome("music:complex", true);
  recordCacheOutcome("music:complex", true);
  recordCacheOutcome("music:complex", false);
  snap = healthSnapshot(NAMES, {});
  const m2 = snap.find((s) => s.serviceId === "music")!;
  assert.equal(m2.tiers.complex.cacheHits, 2);
  assert.equal(m2.tiers.complex.cacheMisses, 1);
  assert.ok(Math.abs((m2.tiers.complex.cacheHitRate ?? 0) - 2 / 3) < 1e-9);

  // Tiers are tracked separately: failures in Easy do not touch Complex.
  resetHealth();
  recordServiceCall("check-lines:easy", { ms: 50, ok: false });
  recordServiceCall("check-lines:easy", { ms: 50, ok: false });
  recordServiceCall("check-lines:easy", { ms: 50, ok: false });
  recordServiceCall("check-lines:easy", { ms: 50, ok: false });
  snap = healthSnapshot(NAMES, {});
  const check = snap.find((s) => s.serviceId === "check-lines")!;
  assert.equal(check.tiers.easy.status, "down");
  assert.equal(check.tiers.complex.status, "up");
  assert.equal(check.tiers.complex.calls, 0);

  // Per-backup health: a failing model is visible on its own, and
  // a cooled-down model is flagged — a failing gemini-3.8-flash
  // must not hide that its sibling is still serving, and the tier
  // must read degraded (not down, not up) while a provider is
  // cooled down even with zero recorded call failures.
  resetHealth();
  resetAllBreakers();
  recordModelCall("guide-generation:complex", "google/gemini-3.8-flash", { ms: 100, ok: false });
  recordModelCall("guide-generation:complex", "google/gemini-3.8-flash", { ms: 100, ok: false });
  recordModelCall("guide-generation:complex", "google/gemini-3.5-flash-lite", { ms: 80, ok: true });
  snap = healthSnapshot(NAMES, {});
  const g3 = snap.find((s) => s.serviceId === "guide-generation")!;
  const flash = g3.tiers.complex.models.find((m) => m.model === "google/gemini-3.8-flash")!;
  assert.equal(flash.calls, 2);
  assert.equal(flash.failures, 2);
  assert.equal(flash.cooledDown, false);
  const lite = g3.tiers.complex.models.find((m) => m.model === "google/gemini-3.5-flash-lite")!;
  assert.equal(lite.calls, 1);
  assert.equal(lite.failures, 0);
  // Cool the failing model (3rd consecutive failure) — per-model
  // health must now flag it, and the tier degrades on the cooldown
  // alone even though the tier's own call record is empty.
  const gb = breakerForService("guide-generation:complex");
  gb.recordFailure("google/gemini-3.8-flash");
  gb.recordFailure("google/gemini-3.8-flash");
  gb.recordFailure("google/gemini-3.8-flash");
  snap = healthSnapshot(NAMES, {});
  const g4 = snap.find((s) => s.serviceId === "guide-generation")!;
  assert.equal(
    g4.tiers.complex.models.find((m) => m.model === "google/gemini-3.8-flash")!.cooledDown,
    true
  );
  assert.equal(g4.tiers.complex.cooledDownProviders, 1);
  assert.equal(
    g4.tiers.complex.status,
    "degraded",
    "a cooled-down provider must degrade the tier even with no failed calls"
  );
  assert.equal(g4.tiers.easy.status, "up", "the other tier is untouched");
  resetAllBreakers();

  // Queue depths flow into the snapshot.
  snap = healthSnapshot(NAMES, { "check-lines:easy": 3 });
  const c2 = snap.find((s) => s.serviceId === "check-lines")!;
  assert.equal(c2.tiers.easy.queueDepth, 3);

  resetHealth();
  console.log("health.test.ts: all assertions passed");
}

main();
