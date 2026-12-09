/**
 * Tests for health-check degradation handling (lib/ai/degradation.ts)
 * and its wiring into the router (lib/ai/run.ts resolveServiceModels).
 * Run: npx tsx --test lib/ai/degradation.test.ts
 * (Plain node:assert, no network, no DB. The routing test sets a
 * dummy GOOGLE_GENERATIVE_AI_API_KEY in-process so the chain
 * resolves deeper than 1 — model objects are only constructed,
 * never called — and restores the environment afterwards.)
 */
import assert from "node:assert";
import {
  clearServiceDegradation,
  isServiceDegraded,
  listAllRepairs,
  listDegradedServices,
  listOpenRepairs,
  markServiceDegraded,
  queueRepair,
  recordRepairAttempt,
  resetDegradation,
} from "./degradation";
import { AI_SERVICES } from "./services";
import { resolveServiceModels } from "./run";
import { modelLabel } from "../providers";

function main() {
  resetDegradation();

  // --- Registry: mark / list / clear. ---
  assert.equal(isServiceDegraded("tutor-chat"), false);
  assert.deepEqual(listDegradedServices(), []);
  markServiceDegraded("tutor-chat", ["anti-cheat"], "Hint probe leaked the answer.");
  assert.equal(isServiceDegraded("tutor-chat"), true);
  assert.equal(isServiceDegraded("music"), false);
  const listed = listDegradedServices();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].serviceId, "tutor-chat");
  assert.deepEqual(listed[0].failedGates, ["anti-cheat"]);

  // Clearing removes it and resolves its open repair entries.
  queueRepair("tutor-chat", "anti-cheat", "Hint probe leaked the answer.");
  assert.equal(listOpenRepairs().length, 1);
  clearServiceDegradation("tutor-chat");
  assert.equal(isServiceDegraded("tutor-chat"), false);
  assert.equal(listOpenRepairs().length, 0);
  assert.equal(listAllRepairs().length, 1);
  assert.equal(listAllRepairs()[0].status, "resolved");

  // --- Repair queue: one open entry per (service, gate) — no duplicates. ---
  resetDegradation();
  const first = queueRepair("guide-generation", "accuracy", "3/6 correct.");
  const second = queueRepair("guide-generation", "accuracy", "3/6 correct.");
  assert.equal(first.id, second.id);
  assert.equal(listOpenRepairs().length, 1);
  queueRepair("guide-generation", "speed", "Too slow.");
  assert.equal(listOpenRepairs().length, 2);
  // A different service gets its own entry.
  queueRepair("music", "accuracy", "No answer.");
  assert.equal(listOpenRepairs().length, 3);
  // Clearing one service resolves only its entries.
  clearServiceDegradation("guide-generation");
  assert.deepEqual(
    listOpenRepairs().map((e) => e.serviceId),
    ["music"]
  );

  // --- Degradation routing: a degraded service's chain drops its primary. ---
  resetDegradation();
  const previousKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  process.env.GOOGLE_GENERATIVE_AI_API_KEY = "dummy-test-key";
  try {
    const before = resolveServiceModels("tutor-chat", { tier: "complex" });
    assert.ok(
      before.depth >= 2,
      `expected a chain depth >= 2 with a dummy key, got ${before.depth}`
    );
    const beforeLabels = before.models.map((m) => modelLabel(m));
    // Another service's chain, captured before any degradation.
    const musicBefore = resolveServiceModels("music", { tier: "complex" });
    const musicLabels = musicBefore.models.map((m) => modelLabel(m));

    markServiceDegraded("tutor-chat", ["speed"], "Probe too slow.");
    const degraded = resolveServiceModels("tutor-chat", { tier: "complex" });
    const degradedLabels = degraded.models.map((m) => modelLabel(m));
    // Primary dropped, backups unchanged and in order — the fallback
    // chain carries the traffic.
    assert.deepEqual(degradedLabels, beforeLabels.slice(1));
    assert.equal(degraded.depth, before.depth - 1);
    assert.ok(
      !degradedLabels.includes(beforeLabels[0]),
      "the failed primary must not remain in the chain"
    );

    // Another service is unaffected by tutor-chat's degradation.
    const musicAfter = resolveServiceModels("music", { tier: "complex" });
    assert.deepEqual(
      musicAfter.models.map((m) => modelLabel(m)),
      musicLabels
    );

    // Clearing the degradation restores the primary.
    clearServiceDegradation("tutor-chat");
    const restored = resolveServiceModels("tutor-chat", { tier: "complex" });
    assert.deepEqual(
      restored.models.map((m) => modelLabel(m)),
      beforeLabels
    );
    assert.equal(restored.depth, before.depth);
  } finally {
    if (previousKey === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    else process.env.GOOGLE_GENERATIVE_AI_API_KEY = previousKey;
    resetDegradation();
  }

  // --- Degradation with a single-model chain keeps its only model. ---
  // (Keyless env: chains are depth 1 — dropping the only model would
  // leave nothing to serve, so the chain is unchanged.)
  const single = resolveServiceModels("tutor-chat", { tier: "complex" });
  assert.equal(single.depth, 1);
  markServiceDegraded("tutor-chat", ["accuracy"], "No answer.");
  const singleDegraded = resolveServiceModels("tutor-chat", { tier: "complex" });
  assert.equal(singleDegraded.depth, 1);
  assert.equal(
    modelLabel(singleDegraded.models[0]),
    modelLabel(single.models[0])
  );
  resetDegradation();

  // --- Backup routing for ALL 24 services × both tiers (Wave 24):
  // degrading any service drops exactly its primary and keeps the
  // backups in order; clearing restores it. ---
  const savedKeys: Record<string, string | undefined> = {};
  for (const k of [
    "GOOGLE_GENERATIVE_AI_API_KEY",
    "SARVAM_API_KEY",
    "COHERE_API_KEY",
  ] as const) {
    savedKeys[k] = process.env[k];
    process.env[k] = "dummy-test-key";
  }
  try {
    for (const service of AI_SERVICES) {
      for (const tier of ["easy", "complex"] as const) {
        resetDegradation();
        const before = resolveServiceModels(service.id, { tier });
        assert.ok(
          before.depth >= 2,
          `${service.id}:${tier} chain too thin to test backup routing`
        );
        const beforeLabels = before.models.map((m) => modelLabel(m));
        markServiceDegraded(service.id, ["speed"], "Probe too slow.");
        const degraded = resolveServiceModels(service.id, { tier });
        assert.deepEqual(
          degraded.models.map((m) => modelLabel(m)),
          beforeLabels.slice(1),
          `${service.id}:${tier} must route to backups without its primary`
        );
        assert.equal(degraded.depth, before.depth - 1);
        assert.ok(!degraded.models.map((m) => modelLabel(m)).includes(beforeLabels[0]));
        clearServiceDegradation(service.id);
        const restored = resolveServiceModels(service.id, { tier });
        assert.deepEqual(
          restored.models.map((m) => modelLabel(m)),
          beforeLabels,
          `${service.id}:${tier} must restore its primary after clearing`
        );
      }
    }
  } finally {
    for (const [k, v] of Object.entries(savedKeys)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetDegradation();
  }

  // --- Repair attempts (Wave 24): a failed repair pass bumps the
  // attempt count and stamps the time, keeps the entry queued, and
  // never duplicates the entry. This is re-probe + re-route +
  // re-test bookkeeping — NOT retraining (no model is trained). ---
  resetDegradation();
  const entry = queueRepair("guide-generation", "accuracy", "3/6 correct.");
  assert.equal(entry.attempts, 0);
  assert.equal(entry.lastAttemptAt, null);
  const attempted = recordRepairAttempt("guide-generation", "accuracy");
  assert.equal(attempted.id, entry.id);
  assert.equal(attempted.attempts, 1);
  assert.ok(attempted.lastAttemptAt !== null);
  assert.equal(attempted.status, "queued");
  assert.equal(listOpenRepairs().length, 1);
  recordRepairAttempt("guide-generation", "accuracy");
  assert.equal(listOpenRepairs()[0].attempts, 2);
  assert.equal(listOpenRepairs().length, 1);
  // A repair attempt for a pair with no open entry queues one
  // first, so the attempt is not lost.
  const fresh = recordRepairAttempt("music", "speed");
  assert.equal(fresh.attempts, 1);
  assert.equal(listOpenRepairs().length, 2);
  // A passing run resolves the entry; attempts stay on the record.
  clearServiceDegradation("guide-generation");
  assert.equal(listOpenRepairs().length, 1);
  const resolved = listAllRepairs().find((e) => e.serviceId === "guide-generation")!;
  assert.equal(resolved.status, "resolved");
  assert.equal(resolved.attempts, 2);
  resetDegradation();

  console.log("degradation.test.ts: all assertions passed");
}

main();
