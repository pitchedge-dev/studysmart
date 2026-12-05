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
  recordServiceCall,
  resetHealth,
} from "./health";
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

  // Queue depths flow into the snapshot.
  snap = healthSnapshot(NAMES, { "check-lines:easy": 3 });
  const c2 = snap.find((s) => s.serviceId === "check-lines")!;
  assert.equal(c2.tiers.easy.queueDepth, 3);

  resetHealth();
  console.log("health.test.ts: all assertions passed");
}

main();
