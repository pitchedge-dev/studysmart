/**
 * Tests for the daily cron wiring (lib/ai/dailyRun.ts, Wave 24 Job B).
 * Run: npx tsx lib/ai/dailyRun.test.ts
 * (Plain node:assert, no network, no DB — the health-check runner
 * and the drip send are both stubs, so no provider call is spent
 * and no email is sent.)
 *
 * What is pinned:
 *  - the health check runs on EVERY scheduled invocation, even
 *    when the campaign is on hold (the drip stub returns the
 *    paused response) — and emails are only "sent" when the drip
 *    send itself says so;
 *  - the health check starts BEFORE the drip send (it cannot be
 *    skipped by a paused campaign);
 *  - a failing health check never fails the cron invocation (the
 *    drip response still comes back with an { ok: false } health
 *    summary);
 *  - a failing drip send never loses the health result;
 *  - runDailyHealthCheckSafe never throws.
 */
import assert from "node:assert";
import { NextResponse } from "next/server";
import {
  runDailyHealthCheckSafe,
  runScheduledCronJobs,
  type HealthCheckSummary,
} from "./dailyRun";
import type { HealthCheckRun } from "./healthCheck";

function fakeRun(overrides?: Partial<HealthCheckRun>): HealthCheckRun {
  return {
    id: "run-test-1",
    startedAt: "2026-12-09T00:00:00.000Z",
    finishedAt: "2026-12-09T00:00:05.000Z",
    durationMs: 5000,
    triggeredBy: "cron",
    services: [],
    groups: [],
    servicesChecked: 24,
    servicesPassed: 24,
    readyCount: 24,
    loadGate: {
      gate: "load-5000",
      status: "pending",
      score: "not ready",
      measured: null,
      detail: "Pending.",
    },
    partial: false,
    ...overrides,
  };
}

const OK_SUMMARY: HealthCheckSummary = {
  ok: true,
  runId: "run-test-1",
  triggeredBy: "cron",
  servicesChecked: 24,
  servicesPassed: 24,
  readyCount: 24,
  partial: false,
};

async function main() {
  // --- runDailyHealthCheckSafe: success returns the summary. ---
  const ok = await runDailyHealthCheckSafe("cron", async () => fakeRun());
  assert.deepEqual(ok, OK_SUMMARY);

  // --- runDailyHealthCheckSafe: a throwing runner never throws —
  // it logs the error and returns an { ok: false } summary. ---
  const logged: unknown[][] = [];
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    logged.push(args);
  };
  try {
    const failed = await runDailyHealthCheckSafe("cron", async () => {
      throw new Error("probe exploded");
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.runId, null);
    assert.equal(failed.error, "probe exploded");
    assert.equal(failed.partial, true);
    assert.equal(failed.triggeredBy, "cron");
  } finally {
    console.error = origError;
  }
  assert.equal(logged.length, 1);
  assert.ok(String(logged[0][1]).includes("probe exploded"));

  // --- The health check runs even when the campaign is on hold,
  // and it starts BEFORE the drip send. ---
  const order: string[] = [];
  let healthCalls = 0;
  const pausedDrip = async () => {
    order.push("drip");
    return NextResponse.json({
      ok: true,
      sent: 0,
      queued: 0,
      paused: true,
      note: "Campaign is paused.",
    });
  };
  const pausedRes = await runScheduledCronJobs({
    runHealthCheck: () => {
      order.push("health");
      healthCalls += 1;
      return Promise.resolve(OK_SUMMARY);
    },
    sendDrip: pausedDrip,
  });
  assert.equal(healthCalls, 1);
  assert.deepEqual(order, ["health", "drip"]);
  assert.equal(pausedRes.status, 200);
  const pausedBody = (await pausedRes.json()) as Record<string, unknown>;
  assert.equal(pausedBody.paused, true);
  assert.equal(pausedBody.sent, 0);
  assert.deepEqual(pausedBody.healthCheck, OK_SUMMARY);

  // --- When the campaign is active, the drip send runs too and
  // the response carries both results. ---
  let sentCalls = 0;
  const activeRes = await runScheduledCronJobs({
    runHealthCheck: () => Promise.resolve(OK_SUMMARY),
    sendDrip: async () => {
      sentCalls += 1;
      return NextResponse.json({ ok: true, sent: 3, failed: 0 });
    },
  });
  assert.equal(sentCalls, 1);
  const activeBody = (await activeRes.json()) as Record<string, unknown>;
  assert.equal(activeBody.sent, 3);
  assert.deepEqual(activeBody.healthCheck, OK_SUMMARY);

  // --- A failing health check never fails the cron invocation:
  // the drip response still comes back, with the failure noted. ---
  const failedHealthRes = await runScheduledCronJobs({
    runHealthCheck: () => Promise.reject(new Error("health exploded")),
    sendDrip: pausedDrip,
  });
  assert.equal(failedHealthRes.status, 200);
  const failedHealthBody = (await failedHealthRes.json()) as Record<
    string,
    unknown
  >;
  assert.equal(failedHealthBody.paused, true);
  const failedSummary = failedHealthBody.healthCheck as HealthCheckSummary;
  assert.equal(failedSummary.ok, false);
  assert.equal(failedSummary.error, "health exploded");

  // --- A failing drip send never loses the health result. ---
  const failedDripRes = await runScheduledCronJobs({
    runHealthCheck: () => Promise.resolve(OK_SUMMARY),
    sendDrip: async () => {
      throw new Error("mail provider down");
    },
  });
  assert.equal(failedDripRes.status, 500);
  const failedDripBody = (await failedDripRes.json()) as Record<
    string,
    unknown
  >;
  assert.equal(failedDripBody.ok, false);
  assert.deepEqual(failedDripBody.healthCheck, OK_SUMMARY);

  console.log("dailyRun.test.ts: all assertions passed");
}

void main();
