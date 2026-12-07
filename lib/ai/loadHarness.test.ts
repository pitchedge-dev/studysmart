/**
 * Tests for the load harness + honest capacity estimate
 * (lib/ai/loadHarness.ts, Wave 14 Job 3 — SCALE).
 * Run: npx tsx --test lib/ai/loadHarness.test.ts
 * (Plain node:assert, no network — the "providers" are stubbed
 * sleeps, so nothing ever leaves the machine. The test prints the
 * capacity report; read it before quoting any number.)
 *
 * WHAT IS PINNED HERE:
 *  1. In-flight dedup + cache collapse a simultaneous burst:
 *     30 concurrent requests over 10 distinct prompts spend
 *     exactly 10 provider attempts.
 *  2. Pipeline throughput under simulated latency is measured,
 *     not assumed — and the queue refuses honestly (ServiceBusy
 *     counting) instead of hanging when it is over capacity.
 *  3. The fallback chain still serves when every other first
 *     attempt fails.
 *  4. The honest ceiling: on the current free tiers the capacity
 *     estimate is BELOW 10,000 prompts/day, bound by provider
 *     quotas — the test fails if anyone "fixes" the math to claim
 *     10k is achieved.
 */
import assert from "node:assert";
import {
  capacityReportText,
  estimateDailyCapacity,
  FREE_TIER_CALLS_PER_DAY,
  resetLoadHarness,
  runLoadSimulation,
} from "./loadHarness";

async function main() {
  // 1. Burst collapse: 30 concurrent requests, 10 distinct prompts.
  //    Tutor AI Easy runs 12 concurrent, so all 10 distinct
  //    executions fit — the other 20 must be served by dedup (same
  //    prompt already running) or cache (same prompt just finished),
  //    never by a second provider call.
  resetLoadHarness();
  const burst = await runLoadSimulation({
    serviceId: "tutor-chat",
    tier: "easy",
    requests: 30,
    distinctPrompts: 10,
    latencyMs: 50,
  });
  assert.equal(burst.successes, 30, "every burst request must succeed");
  assert.equal(burst.failures, 0, "no burst request may fail");
  assert.equal(
    burst.attemptCalls,
    10,
    "30 requests over 10 prompts must spend exactly 10 provider attempts"
  );
  assert.equal(
    burst.cacheHits + burst.deduped,
    20,
    "the other 20 requests must be served by cache or dedup"
  );
  assert.ok(burst.deduped > 0, "simultaneous duplicates must dedup");

  // 2. Throughput: 24 distinct prompts, 200ms simulated latency,
  //    12 Easy-tier slots → the pipeline, not the stub, sets the pace.
  resetLoadHarness();
  const throughput = await runLoadSimulation({
    serviceId: "tutor-chat",
    tier: "easy",
    requests: 24,
    distinctPrompts: 24,
    latencyMs: 200,
  });
  assert.equal(throughput.successes, 24);
  assert.equal(throughput.attemptCalls, 24, "no sharing with distinct prompts");
  assert.equal(throughput.cacheHits, 0);
  assert.equal(throughput.deduped, 0);
  assert.ok(
    throughput.throughputPerSec > 20,
    `pipeline must clear 20/s at 200ms latency on 12 slots, got ${throughput.throughputPerSec.toFixed(1)}/s`
  );
  assert.ok(
    throughput.p95LatencyMs < 1000,
    `p95 must stay under 1s, got ${throughput.p95LatencyMs}ms`
  );
  assert.equal(throughput.busyRejections, 0, "24 requests must fit the queue");

  // 3. Fallback under failure: every other request's first attempt
  //    fails — the chain must still serve every request (2nd model).
  resetLoadHarness();
  const fallback = await runLoadSimulation({
    serviceId: "tutor-chat",
    tier: "easy",
    requests: 12,
    distinctPrompts: 12,
    latencyMs: 50,
    failFirstAttemptEvery: 2,
  });
  assert.equal(fallback.successes, 12, "fallback must serve every request");
  assert.ok(
    fallback.avgAttemptsPerSuccess > 1.4 &&
      fallback.avgAttemptsPerSuccess < 1.6,
    `half the requests should cost 2 attempts, got avg ${fallback.avgAttemptsPerSuccess}`
  );

  // 4. The honest ceiling. Measured pipeline throughput (test 2)
  //    is far above what the free-tier quotas allow, so the binding
  //    constraint must be provider quotas — and the ceiling must be
  //    BELOW 10,000/day. If this assertion ever fails, the budgets
  //    changed (a new key, a paid tier) — update FREE_TIER_BUDGETS
  //    with the new documented numbers, never fudge the math.
  const estimate = estimateDailyCapacity({
    avgAttemptsPerPrompt: fallback.avgAttemptsPerSuccess,
    cacheHitRate: 0.2,
    dedupRate: 0,
    pipelineThroughputPerSec: throughput.throughputPerSec,
  });
  assert.equal(
    FREE_TIER_CALLS_PER_DAY,
    2993,
    "free-tier budget sum must stay 1,040 + 1,920 + 33 + 0"
  );
  assert.equal(
    estimate.bindingConstraint,
    "provider quotas",
    "the pipeline is not the bottleneck — the free-tier quotas are"
  );
  assert.ok(
    estimate.ceilingPromptsPerDay < 10_000,
    `10k/day is NOT achieved on free tiers (ceiling ${estimate.ceilingPromptsPerDay})`
  );
  assert.ok(estimate.gapTo10k > 0, "the gap to 10k must be reported, not hidden");
  assert.ok(
    estimate.callsNeededPerDayFor10k > FREE_TIER_CALLS_PER_DAY,
    "10k/day needs more provider calls than the free tiers offer"
  );

  // 5. Print the report — the numbers the Wave 14 report cites.
  console.log(
    capacityReportText(estimate, throughput)
  );
  console.log(
    `  Burst check: ${burst.successes}/${burst.requests} ok, ${burst.attemptCalls} provider attempts, ${burst.deduped} deduped, ${burst.cacheHits} cache hits.`
  );
  console.log(
    `  Fallback check: ${fallback.successes}/${fallback.requests} ok at avg ${fallback.avgAttemptsPerSuccess.toFixed(2)} attempts/prompt.`
  );

  console.log("load harness: all assertions passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
