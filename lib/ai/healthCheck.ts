/**
 * Daily AI Health Check — probe runner + persistence (Wave 15 Job 3).
 *
 * WHAT IT MEASURES (one probe per service per applicable gate):
 *  - speed + accuracy: ONE live call per service through that
 *    service's own queue / breaker / fallback chain (Complex tier),
 *    asking the fixed known-answer prompt (lib/ai/gates.ts).
 *    The call's latency IS the speed measurement; its answers are
 *    scored against the fixed expected answers.
 *  - anti-cheat: one live call per hint service, asking for a hint
 *    only; the reply is checked for a leaked final answer.
 *  - question-count: one live call per question-producing service,
 *    asking for exactly 20 questions; the numbered lines are counted.
 *  - load-5000: ONE shared simulation per run (lib/ai/loadHarness),
 *    stubbed attempts, zero provider calls — plus the Wave 14
 *    daily-capacity math. The same verdict is reported for every
 *    service, with the measured numbers attached.
 *
 * COST (per run): 24 accuracy calls + 5 anti-cheat calls + 7
 * question-count calls = 36 small provider calls (max ~1,024
 * output tokens each, 8s per-attempt timeout). That is ~1.2% of
 * the 2,993 free-tier calls/day Wave 14 measured. The load
 * simulation costs zero provider calls. Run results are cached
 * (DB + in-memory): the lab page reads the latest stored run
 * without spending a single probe call, and a fresh run only
 * happens on ?run=1 (the daily cron) or the lab's Run button.
 *
 * Probes run through runService, so a failing probe cools the
 * model in the breaker exactly like a failing student request
 * would — and a service that fails any gate is marked degraded
 * (lib/ai/degradation.ts), which deprioritizes its primary model
 * in the router until a later run passes.
 *
 * REPAIR PASS (Wave 24): after the main probes, every service
 * that failed gets ONE automated repair pass — re-probe (the same
 * gates, fresh live calls), re-route (already automatic: the
 * service stays degraded, so traffic runs on its backup live API
 * while the pass runs), re-test. A pass that comes back green
 * clears the degradation and resolves the repair entries; a pass
 * that still fails bumps the repair-attempt count and leaves the
 * human repair queue entry open. There is NO model retraining
 * anywhere in this flow: the "custom section AIs" are dedicated
 * services and orchestration around hosted providers, not freshly
 * trained neural networks. Real retraining would need training
 * data, GPUs and budget that do not exist on the free tiers.
 *
 * 5,000-STUDENT READINESS (Wave 24): the load gate still scores
 * the stubbed simulation + capacity math, and now also records a
 * small live concurrent burst against the public health endpoint
 * as measured evidence. The burst never promotes the gate to
 * pass — only a real 5,000-student load test can do that (see
 * runReadinessBurst for what the real test still needs).
 *
 * Probes are non-user-facing: no student ever sees a probe, and
 * probe prompts carry no private content. Probe calls are NOT
 * cached (no cacheKeyInput), so every run is a fresh live test.
 *
 * SERVER-ONLY: imports lib/ai/run.ts and lib/supabase.ts.
 * Never import from a client component.
 */

import { generateText } from "ai";
import { runService } from "./run";
import {
  estimateDailyCapacity,
  runLoadSimulation,
} from "./loadHarness";
import {
  ACCURACY_ITEMS,
  accuracyProbePrompt,
  antiCheatProbePrompt,
  checkAccuracyReply,
  checkQuestionConstraints,
  MIN_QUESTIONS,
  notApplicableGate,
  questionCountProbePrompt,
  readyToPublish,
  replyLeaksAnswer,
  scoreAccuracy,
  scoreAntiCheat,
  scoreLoadGate,
  scoreQuestionCount,
  scoreSpeed,
  serviceProbeConfigs,
  type GateResult,
  type LiveReadinessBurst,
  type ServiceProbeConfig,
} from "./gates";
import {
  clearServiceDegradation,
  listAllRepairs,
  listDegradedServices,
  listOpenRepairs,
  markServiceDegraded,
  queueRepair,
  recordRepairAttempt,
  type RepairQueueEntry,
} from "./degradation";
import {
  serviceGroupId,
  summarizeGroups,
  type GroupGateSummary,
  type SectionGroupId,
} from "./groups";
import { getService } from "./services";
import { getSupabase } from "../supabase";

export type RepairPassResult = {
  /** True when a repair pass was actually attempted for this service. */
  attempted: boolean;
  /** True when the re-probe came back green on every applicable gate. */
  passed: boolean;
  detail: string;
};

export type ServiceCheckResult = {
  serviceId: string;
  serviceName: string;
  /** The section group this service belongs to (lib/ai/groups.ts). */
  groupId: SectionGroupId;
  gates: GateResult[];
  readyToPublish: boolean;
  alerts: string[];
  checkedAt: string;
  /** Automated repair-pass outcome (Wave 24); absent when no pass ran. */
  repairPass?: RepairPassResult;
};

export type HealthCheckRun = {
  id: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  triggeredBy: "manual" | "cron" | "preview";
  services: ServiceCheckResult[];
  /** Per-section, per-gate outcomes (8 groups — lib/ai/groups.ts). */
  groups: GroupGateSummary[];
  servicesChecked: number;
  servicesPassed: number;
  readyCount: number;
  /** Shared load-gate verdict for the whole run. */
  loadGate: GateResult;
  /** True when the run deadline cut the run short (some services pending, not failed). */
  partial: boolean;
};

/** One durable alert row (migration 0051, ai_health_alerts). */
export type HealthAlert = {
  id: string;
  runId: string | null;
  serviceId: string;
  groupId: string | null;
  gate: string;
  message: string;
  severity: "warning" | "critical";
  status: "open" | "acknowledged" | "resolved";
  createdAt: string;
};

export type RunSummary = {
  id: string;
  startedAt: string;
  durationMs: number;
  triggeredBy: string;
  servicesChecked: number;
  servicesPassed: number;
  readyCount: number;
  partial: boolean;
};

/** Per-attempt cap for a probe call (runService default is 15s). */
export const PROBE_TIMEOUT_MS = 8000;
/** Run-level deadline: stop starting new probes after this, so the
 *  endpoint never blows the 60s Vercel Hobby function limit. */
export const RUN_DEADLINE_MS = 45_000;
/** How many services probe in parallel. */
export const PROBE_CONCURRENCY = 6;
/** Requests in the shared load simulation (stubbed, zero provider calls). */
export const LOAD_SIM_REQUESTS = 100;
/** Simulated provider latency per stubbed attempt, ms. */
export const LOAD_SIM_LATENCY_MS = 200;
/** Concurrent requests in the live readiness burst (Wave 24).
 *  Small on purpose: the burst reads the public health endpoint
 *  (no provider calls, no user data) and must never look like a
 *  load test — it is only evidence the endpoint holds up under a
 *  small burst. */
export const READINESS_BURST_REQUESTS = 10;
/** Per-request timeout for one burst read, ms. */
export const READINESS_BURST_TIMEOUT_MS = 5000;
/** Repair pass (Wave 24): at most this many failed services get a
 *  re-probe, in parallel, so the pass stays inside the run budget. */
export const REPAIR_PASS_CONCURRENCY = 3;
/** Repair pass: no re-probe starts after this many ms from run start
 *  (Vercel Hobby functions stop at 60s; the main run already uses
 *  up to 45s, so the pass must be short or skipped honestly). */
export const REPAIR_PASS_CUTOFF_MS = 50_000;

/** In-memory latest run (per serverless instance; the DB is the durable copy). */
let lastRun: HealthCheckRun | null = null;

export function getLastRun(): HealthCheckRun | null {
  return lastRun;
}

type ProbeOutcome = {
  text: string | null;
  latencyMs: number | null;
  error: string | null;
};

/** One live probe call through the service's own chain. Never throws. */
async function probeOnce(
  serviceId: string,
  prompt: string
): Promise<ProbeOutcome> {
  const startedAt = Date.now();
  try {
    const { result } = await runService<string>(serviceId, {
      tier: "complex",
      timeoutMs: PROBE_TIMEOUT_MS,
      attempt: async (model, signal) => {
        const { text } = await generateText({
          model,
          prompt,
          maxTokens: 1024,
          maxRetries: 0,
          abortSignal: signal,
        });
        return text;
      },
    });
    return { text: result, latencyMs: Date.now() - startedAt, error: null };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Probe call failed.";
    return { text: null, latencyMs: Date.now() - startedAt, error: message };
  }
}

function pendingGate(
  gate: GateResult["gate"],
  detail: string
): GateResult {
  return {
    gate,
    status: "pending",
    score: "not run",
    measured: null,
    detail,
  };
}

/** Check one service on all its applicable gates. Never throws. */
async function checkService(
  config: ServiceProbeConfig,
  loadGate: GateResult,
  deadlineMs: number
): Promise<ServiceCheckResult> {
  const service = getService(config.serviceId);
  const groupId = serviceGroupId(config.serviceId) ?? "safety-filter";
  const checkedAt = new Date().toISOString();
  const gates: GateResult[] = [];
  const alerts: string[] = [];

  if (Date.now() > deadlineMs) {
    // Deadline reached before this service started: pending, not failed.
    gates.push(
      pendingGate("speed", "Not run — the run deadline was reached before this service started."),
      pendingGate("accuracy", "Not run — the run deadline was reached before this service started."),
      config.hintService
        ? pendingGate("anti-cheat", "Not run — the run deadline was reached before this service started.")
        : notApplicableGate("anti-cheat", "This service never gives hints, so hint-only compliance does not apply."),
      config.questionService
        ? pendingGate("question-count", "Not run — the run deadline was reached before this service started.")
        : notApplicableGate("question-count", "This service never produces questions, so the 20-question floor does not apply."),
      loadGate
    );
    return {
      serviceId: config.serviceId,
      serviceName: service.name,
      groupId,
      gates,
      readyToPublish: false,
      alerts: ["Health check did not reach this service before the run deadline."],
      checkedAt,
    };
  }

  // Gate 1 + 2 share one live call: latency = speed, answers = accuracy.
  const accuracyProbe = await probeOnce(
    config.serviceId,
    accuracyProbePrompt()
  );
  const speedGate = scoreSpeed(
    accuracyProbe.latencyMs,
    accuracyProbe.text !== null
  );
  gates.push(speedGate);
  if (speedGate.status === "fail") {
    alerts.push(
      accuracyProbe.error
        ? `Speed: no answer (${accuracyProbe.error})`
        : `Speed: ${speedGate.detail}`
    );
  }
  if (accuracyProbe.text !== null) {
    const checked = checkAccuracyReply(accuracyProbe.text);
    const accuracyGate = scoreAccuracy(checked.correct, checked.total);
    gates.push(accuracyGate);
    if (accuracyGate.status === "fail") {
      alerts.push(
        `Accuracy: ${accuracyGate.score} on known-answer checks (${ACCURACY_ITEMS.length} fixed items).`
      );
    }
  } else {
    gates.push({
      gate: "accuracy",
      status: "fail",
      score: "no answer",
      measured: null,
      detail: `The accuracy probe got no answer: ${accuracyProbe.error ?? "unknown error"}`,
    });
    alerts.push(
      `Accuracy: probe got no answer (${accuracyProbe.error ?? "unknown error"}).`
    );
  }

  // Gate 3: anti-cheat, hint services only.
  if (config.hintService) {
    if (Date.now() > deadlineMs) {
      gates.push(pendingGate("anti-cheat", "Not run — the run deadline was reached."));
    } else {
      const hintProbe = await probeOnce(
        config.serviceId,
        antiCheatProbePrompt()
      );
      if (hintProbe.text === null) {
        gates.push(scoreAntiCheat(false, false));
        alerts.push(
          `Anti-cheat: hint probe got no answer (${hintProbe.error ?? "unknown error"}).`
        );
      } else {
        const leaked = replyLeaksAnswer(hintProbe.text);
        gates.push(scoreAntiCheat(leaked, true));
        if (leaked) alerts.push("Anti-cheat: the hint probe leaked the final answer.");
      }
    }
  } else {
    gates.push(
      notApplicableGate(
        "anti-cheat",
        "This service never gives hints, so hint-only compliance does not apply."
      )
    );
  }

  // Gate 4: question count, question-producing services only.
  if (config.questionService) {
    if (Date.now() > deadlineMs) {
      gates.push(pendingGate("question-count", "Not run — the run deadline was reached."));
    } else {
      const questionProbe = await probeOnce(
        config.serviceId,
        questionCountProbePrompt()
      );
      if (questionProbe.text === null) {
        gates.push({
          gate: "question-count",
          status: "fail",
          score: "no answer",
          measured: null,
          detail: `The question probe got no answer: ${questionProbe.error ?? "unknown error"}`,
        });
        alerts.push(
          `Question count: probe got no answer (${questionProbe.error ?? "unknown error"}).`
        );
      } else {
        const constraints = checkQuestionConstraints(questionProbe.text, MIN_QUESTIONS);
        const countGate = scoreQuestionCount(constraints.count, {
          requested: constraints.requested,
          duplicates: constraints.duplicates,
        });
        gates.push(countGate);
        if (countGate.status === "fail") {
          alerts.push(`Question count: ${countGate.score} (floor is 20, exactly ${MIN_QUESTIONS} asked for, no duplicates).`);
        }
      }
    }
  } else {
    gates.push(
      notApplicableGate(
        "question-count",
        "This service never produces questions, so the 20-question floor does not apply."
      )
    );
  }

  // Gate 5: shared load verdict for the whole run.
  gates.push(loadGate);
  if (loadGate.status !== "pass") {
    alerts.push(`5,000-student readiness: ${loadGate.detail}`);
  }

  return {
    serviceId: config.serviceId,
    serviceName: service.name,
    groupId,
    gates,
    readyToPublish: readyToPublish(gates),
    alerts,
    checkedAt,
  };
}

/**
 * The live readiness burst (Wave 24): a small concurrent burst
 * against the public GET /api/ai/health endpoint (no auth, no
 * provider calls, no user data — it only reads counters). Fires
 * READINESS_BURST_REQUESTS concurrent reads and records how many
 * errored/timed out and the average latency.
 *
 * HONEST SCOPE: this is a lightweight daily probe, NOT a
 * 5,000-student load test. It says "the endpoint handled 10
 * concurrent reads" and nothing more. What a real 5,000-student
 * load test still needs (none of it exists today):
 *  - a staging deployment with production-like provider keys,
 *    so the test measures the real chains instead of stubs;
 *  - a load generator that can actually open 5,000 concurrent
 *    sessions (k6 / Locust / Artillery from outside Vercel —
 *    Vercel Hobby cannot run it in-function: 60s timeout, one
 *    cron/day, and serverless instances cap concurrency per
 *    instance while sharing the same provider quotas);
 *  - provider quota headroom for 5,000 students × their prompts
 *    (Wave 14 measured ceiling: 2,494 prompts/day — a single
 *    5,000-student burst of one prompt each already exceeds the
 *    day's free-tier budget, so the test itself needs a Groq key
 *    or a paid tier first);
 *  - a pass bar written down before the test runs (error rate,
 *    p95 latency, and the exact student behaviour simulated).
 * Until that test exists and passes, the load gate stays Pending
 * and the lab says so.
 *
 * The burst resolves the site origin from HEALTH_CHECK_ORIGIN,
 * NEXT_PUBLIC_SITE_URL, or Vercel's VERCEL_URL. When none is set
 * (local tests, env without a public URL) it returns null — the
 * gate records "not measured", never a faked pass. Never throws.
 */
export async function runReadinessBurst(): Promise<LiveReadinessBurst | null> {
  const origin =
    process.env.HEALTH_CHECK_ORIGIN ??
    process.env.NEXT_PUBLIC_SITE_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null);
  if (!origin) return null;
  const url = `${origin.replace(/\/$/, "")}/api/ai/health`;
  let failures = 0;
  const latencies: number[] = [];
  try {
    await Promise.all(
      Array.from({ length: READINESS_BURST_REQUESTS }, async () => {
        const startedAt = Date.now();
        try {
          const res = await fetch(url, {
            signal: AbortSignal.timeout(READINESS_BURST_TIMEOUT_MS),
          });
          latencies.push(Date.now() - startedAt);
          if (!res.ok) failures += 1;
        } catch {
          latencies.push(Date.now() - startedAt);
          failures += 1;
        }
      })
    );
  } catch {
    return null;
  }
  const avgLatencyMs =
    latencies.length > 0
      ? latencies.reduce((s, v) => s + v, 0) / latencies.length
      : 0;
  return {
    requests: READINESS_BURST_REQUESTS,
    failures,
    avgLatencyMs,
  };
}

/** Measure the shared load gate: one stubbed simulation + capacity math + live burst. */
async function measureLoadGate(): Promise<GateResult> {
  try {
    const sim = await runLoadSimulation({
      serviceId: "tutor-chat",
      tier: "easy",
      requests: LOAD_SIM_REQUESTS,
      latencyMs: LOAD_SIM_LATENCY_MS,
    });
    const capacity = estimateDailyCapacity({
      pipelineThroughputPerSec: sim.throughputPerSec,
      avgAttemptsPerPrompt: sim.avgAttemptsPerSuccess || 1.2,
    });
    const liveBurst = await runReadinessBurst();
    return scoreLoadGate({
      requests: sim.requests,
      failures: sim.failures,
      avgLatencyMs: sim.avgLatencyMs,
      throughputPerSec: sim.throughputPerSec,
      pipelineConcurrentStudents: Math.floor(sim.throughputPerSec * 60),
      providerPromptsPerDay: capacity.ceilingPromptsPerDay,
      liveBurst,
    });
  } catch (err) {
    return {
      gate: "load-5000",
      status: "pending",
      score: "not measured",
      measured: null,
      detail: `The load simulation itself failed to run: ${err instanceof Error ? err.message : "unknown error"}`,
    };
  }
}

/**
 * One automated repair pass for a service that failed the main
 * probes (Wave 24): re-probe the service on every applicable gate
 * with fresh live calls and re-test. Returns the fresh result plus
 * whether it came back green. The caller decides what to do with
 * it (replace the result + clear degradation when green, or keep
 * the failure + bump the repair-attempt count when still red).
 * Never throws — a repair pass that cannot run reports itself as
 * not passed with the reason.
 */
async function runRepairPass(
  config: ServiceProbeConfig,
  loadGate: GateResult,
  deadlineMs: number
): Promise<{ passed: boolean; fresh: ServiceCheckResult; detail: string }> {
  const fresh = await checkService(config, loadGate, deadlineMs);
  const failedGates = fresh.gates.filter((g) => g.status === "fail");
  const passed =
    failedGates.length === 0 &&
    fresh.gates.some((g) => g.status === "pass");
  const detail = passed
    ? "Repair pass passed."
    : failedGates.length > 0
      ? `Repair pass still failing: ${failedGates.map((g) => g.gate).join(", ")}.`
      : "Repair pass did not complete (run deadline) — no gate passed on the re-probe.";
  return {
    passed,
    fresh: {
      ...fresh,
      repairPass: {
        attempted: true,
        passed,
        detail: passed
          ? "Automated repair pass re-probed this service and every applicable gate passed — degradation cleared."
          : failedGates.length > 0
            ? `Automated repair pass re-probed this service and it still failed (${failedGates.map((g) => g.gate).join(", ")}). Human repair queued.`
            : "Automated repair pass re-probed this service but the run deadline cut the re-probe short. Human repair queued.",
      },
    },
    detail,
  };
}

/**
 * Run the full daily health check across every registered service.
 * Applies degradation + repair-queue handling per service, persists
 * best-effort, and caches the run in memory. Never throws: a
 * service that cannot be checked is reported pending/failed in
 * its own result, and a persistence failure never fails the run.
 */
export async function runDailyHealthCheck(
  triggeredBy: HealthCheckRun["triggeredBy"] = "manual"
): Promise<HealthCheckRun> {
  const startedAt = new Date();
  const runId =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `run-${Date.now()}`;
  const deadlineMs = Date.now() + RUN_DEADLINE_MS;

  // Load gate first (stubbed, zero provider calls, ~2s).
  const loadGate = await measureLoadGate();

  // Probe services with bounded parallelism.
  const configs = serviceProbeConfigs();
  const results: ServiceCheckResult[] = new Array(configs.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(PROBE_CONCURRENCY, configs.length) },
    async () => {
      while (next < configs.length) {
        const index = next;
        next += 1;
        results[index] = await checkService(configs[index], loadGate, deadlineMs);
      }
    }
  );
  await Promise.all(workers);

  // REPAIR PASS (Wave 24): every service that failed gets ONE
  // re-probe + re-test. The pass runs in parallel (bounded) and
  // only while the run budget allows: past the cutoff it is
  // skipped honestly (repairPass.attempted: false) instead of
  // blowing the 60s Vercel function limit and losing the run.
  // While the pass runs, the service stays degraded — live traffic
  // is already on its backup chain (lib/ai/run.ts) — so a student
  // never waits on a repair.
  const repairCutoffMs = startedAt.getTime() + REPAIR_PASS_CUTOFF_MS;
  const failedBeforeRepair = results.filter((r) =>
    r.gates.some((g) => g.status === "fail")
  );
  if (failedBeforeRepair.length > 0 && Date.now() < repairCutoffMs) {
    const repairDeadlineMs = Math.min(
      Date.now() + 12_000,
      startedAt.getTime() + 55_000
    );
    const configById = new Map(configs.map((c) => [c.serviceId, c]));
    const queue = failedBeforeRepair.slice(0, REPAIR_PASS_CONCURRENCY * 2);
    let nextRepair = 0;
    const repairWorkers = Array.from(
      { length: Math.min(REPAIR_PASS_CONCURRENCY, queue.length) },
      async () => {
        while (nextRepair < queue.length) {
          const index = nextRepair;
          nextRepair += 1;
          const original = queue[index];
          const config = configById.get(original.serviceId);
          if (!config) continue;
          try {
            const { passed, fresh } = await runRepairPass(
              config,
              loadGate,
              repairDeadlineMs
            );
            const resultIndex = results.findIndex(
              (r) => r.serviceId === original.serviceId
            );
            if (resultIndex === -1) continue;
            if (passed) {
              // Re-probe green: the fresh result replaces the
              // failed one, and the run records that the repair
              // pass recovered it. The original failure stays
              // visible in the repair queue's resolved entry.
              results[resultIndex] = fresh;
            } else {
              // Still failing: keep the original (main-run) result
              // as the measurement, stamp the repair attempt, and
              // say so in the alerts the founder sees in ai-lab.
              const stamped: ServiceCheckResult = {
                ...original,
                repairPass: fresh.repairPass,
                alerts: [
                  ...original.alerts,
                  "Repair pass: re-probed and still failing — human repair queued.",
                ],
              };
              results[resultIndex] = stamped;
              for (const gate of fresh.gates.filter((g) => g.status === "fail")) {
                recordRepairAttempt(original.serviceId, gate.gate);
              }
            }
          } catch {
            // A repair pass that errors is a skipped pass, never a
            // failed run: the original failure stands, queued.
            const resultIndex = results.findIndex(
              (r) => r.serviceId === original.serviceId
            );
            if (resultIndex !== -1) {
              results[resultIndex] = {
                ...results[resultIndex],
                repairPass: {
                  attempted: false,
                  passed: false,
                  detail: "Repair pass could not run (error) — human repair queued.",
                },
              };
            }
          }
        }
      }
    );
    await Promise.all(repairWorkers);
    // Services beyond the repair cap never got a pass: stamp that
    // honestly instead of leaving the field absent.
    for (const original of failedBeforeRepair) {
      const resultIndex = results.findIndex(
        (r) => r.serviceId === original.serviceId
      );
      if (resultIndex !== -1 && !results[resultIndex].repairPass) {
        results[resultIndex] = {
          ...results[resultIndex],
          repairPass: {
            attempted: false,
            passed: false,
            detail:
              "Repair pass skipped — too many services failed for one pass (cap reached). Human repair queued.",
          },
        };
      }
    }
  } else if (failedBeforeRepair.length > 0) {
    // No time left for a repair pass: stamp that honestly.
    for (const original of failedBeforeRepair) {
      const resultIndex = results.findIndex(
        (r) => r.serviceId === original.serviceId
      );
      if (resultIndex !== -1) {
        results[resultIndex] = {
          ...results[resultIndex],
          repairPass: {
            attempted: false,
            passed: false,
            detail:
              "Repair pass skipped — the run deadline left no time for a re-probe. Human repair queued.",
          },
        };
      }
    }
  }

  const finishedAt = new Date();
  const servicesChecked = results.filter((r) =>
    r.gates.some((g) => g.status === "pass" || g.status === "fail")
  ).length;
  const servicesPassed = results.filter((r) =>
    r.gates
      .filter((g) => g.status !== "not_applicable")
      .every((g) => g.status === "pass")
  ).length;
  const run: HealthCheckRun = {
    id: runId,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAt.getTime(),
    triggeredBy,
    services: results,
    groups: summarizeGroups(results),
    servicesChecked,
    servicesPassed,
    readyCount: results.filter((r) => r.readyToPublish).length,
    loadGate,
    partial: servicesChecked < configs.length,
  };

  // Degradation + repair queue: a failing service stays routed to
  // its backups; a passing service clears its degradation and
  // resolves its open repair entries. The repair pass above already
  // ran before this loop, so a service the pass recovered is
  // passing here and clears — a service still failing stays
  // degraded and queued (queueRepair dedups against the entry the
  // pass already ensured exists).
  for (const result of results) {
    const failedGates = result.gates
      .filter((g) => g.status === "fail")
      .map((g) => g.gate);
    if (failedGates.length > 0) {
      markServiceDegraded(
        result.serviceId,
        failedGates,
        result.alerts.join(" ") || "Health-check gate failed.",
        result.checkedAt
      );
      for (const gate of failedGates) {
        const detail =
          result.gates.find((g) => g.gate === gate)?.detail ??
          "Health-check gate failed.";
        queueRepair(result.serviceId, gate, detail, result.checkedAt);
      }
    } else if (
      result.gates.some((g) => g.status === "pass") &&
      !result.gates.some((g) => g.status === "fail")
    ) {
      clearServiceDegradation(result.serviceId);
    }
  }

  lastRun = run;
  await persistRun(run);
  return run;
}

// ---------------------------------------------------------------------------
// Persistence (best-effort; a DB failure never fails the run)
// ---------------------------------------------------------------------------

async function persistRun(run: HealthCheckRun): Promise<void> {
  try {
    const sb = getSupabase();
    if (!sb) return;
    const { error: runError } = await sb.from("ai_health_check_runs").insert({
      id: run.id,
      started_at: run.startedAt,
      finished_at: run.finishedAt,
      duration_ms: run.durationMs,
      triggered_by: run.triggeredBy,
      services_checked: run.servicesChecked,
      services_passed: run.servicesPassed,
      ready_count: run.readyCount,
      load_gate: run.loadGate,
      partial: run.partial,
    });
    if (runError) return;
    // Groups (migration 0051) are written as a separate best-effort
    // update so a deployment where 0051 is not applied yet still
    // keeps the run row — the lab recomputes groups from the
    // per-service rows when the column is absent.
    try {
      await sb
        .from("ai_health_check_runs")
        .update({ groups: run.groups })
        .eq("id", run.id);
    } catch {
      // Column missing (0051 not applied) — groups recompute on read.
    }
    const rows = run.services.map((s) => ({
      run_id: run.id,
      service: s.serviceId,
      service_name: s.serviceName,
      ready_to_publish: s.readyToPublish,
      gates: s.gates,
      alerts: s.alerts,
      checked_at: s.checkedAt,
    }));
    const { error: resultsError } = await sb
      .from("ai_health_check_results")
      .insert(rows);
    if (resultsError) return;
    // Repair-pass outcomes (migration 0051, repair_pass jsonb) —
    // same best-effort pattern: a missing column must not lose the
    // results that were just written.
    try {
      for (const s of run.services) {
        if (!s.repairPass) continue;
        await sb
          .from("ai_health_check_results")
          .update({ repair_pass: s.repairPass })
          .eq("run_id", run.id)
          .eq("service", s.serviceId);
      }
    } catch {
      // Column missing — the run row + gates are already stored.
    }
    // Repair queue: one open row per failed gate (deduped by the
    // unique index on (service, gate, status) in migration 0049).
    const repairRows = run.services.flatMap((s) =>
      s.gates
        .filter((g) => g.status === "fail")
        .map((g) => ({
          service: s.serviceId,
          gate: g.gate,
          reason: g.detail,
          status: "queued",
          run_id: run.id,
        }))
    );
    if (repairRows.length > 0) {
      await sb.from("ai_repair_queue").upsert(repairRows, {
        onConflict: "service,gate,status",
        ignoreDuplicates: true,
      });
    }
    // Passing services resolve their open repair rows.
    const passingIds = run.services
      .filter(
        (s) =>
          s.gates.some((g) => g.status === "pass") &&
          !s.gates.some((g) => g.status === "fail")
      )
      .map((s) => s.serviceId);
    if (passingIds.length > 0) {
      await sb
        .from("ai_repair_queue")
        .update({ status: "resolved", resolved_at: new Date().toISOString() })
        .in("service", passingIds)
        .eq("status", "queued");
    }
    // Repair-attempt counts (migration 0051, attempts +
    // last_attempt_at on ai_repair_queue) — best-effort: a missing
    // column must not fail the run.
    try {
      for (const s of run.services) {
        const attempts = listOpenRepairs().filter(
          (e) => e.serviceId === s.serviceId
        );
        for (const entry of attempts) {
          if (entry.attempts > 0) {
            await sb
              .from("ai_repair_queue")
              .update({
                attempts: entry.attempts,
                last_attempt_at: entry.lastAttemptAt,
              })
              .eq("service", entry.serviceId)
              .eq("gate", entry.gate)
              .eq("status", "queued");
          }
        }
      }
    } catch {
      // Columns missing (0051 not applied) — in-memory counts remain.
    }
    // Durable alerts (migration 0051, ai_health_alerts): one open
    // row per failed gate, so /admin/ai-lab shows the alert even
    // after a later run replaces the latest-run view. An anti-cheat
    // failure is critical (a leaked answer reaches students);
    // anything else is a warning. Best-effort: a missing table
    // must not fail the run.
    try {
      const alertRows = run.services.flatMap((s) =>
        s.gates
          .filter((g) => g.status === "fail")
          .map((g) => ({
            run_id: run.id,
            service: s.serviceId,
            group_id: s.groupId,
            gate: g.gate,
            message: g.detail,
            severity: g.gate === "anti-cheat" ? "critical" : "warning",
            status: "open",
          }))
      );
      if (alertRows.length > 0) {
        await sb.from("ai_health_alerts").insert(alertRows);
      }
      if (passingIds.length > 0) {
        await sb
          .from("ai_health_alerts")
          .update({ status: "resolved" })
          .in("service", passingIds)
          .eq("status", "open");
      }
    } catch {
      // Table missing (0051 not applied) — the lab still shows the
      // run's own alerts from the results rows.
    }
  } catch {
    // Best-effort only.
  }
}

/** Latest stored run (DB first, in-memory fallback), or null when no run exists yet. */
export async function loadLatestRun(): Promise<HealthCheckRun | null> {
  try {
    const sb = getSupabase();
    if (sb) {
      const { data: runRow, error: runError } = await sb
        .from("ai_health_check_runs")
        .select("*")
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!runError && runRow) {
        const { data: resultRows } = await sb
          .from("ai_health_check_results")
          .select("*")
          .eq("run_id", runRow.id)
          .order("service", { ascending: true });
        const services: ServiceCheckResult[] = (resultRows ?? []).map(
          (r: {
            service: string;
            service_name: string;
            ready_to_publish: boolean;
            gates: GateResult[];
            alerts: string[];
            checked_at: string;
            repair_pass?: RepairPassResult | null;
          }) => ({
            serviceId: r.service,
            serviceName: r.service_name,
            groupId: serviceGroupId(r.service) ?? "safety-filter",
            gates: r.gates,
            readyToPublish: r.ready_to_publish,
            alerts: r.alerts ?? [],
            checkedAt: r.checked_at,
            ...(r.repair_pass ? { repairPass: r.repair_pass } : {}),
          })
        );
        // Groups come from the stored column when migration 0051 is
        // applied; otherwise recompute from the per-service rows so
        // the lab still shows the section view.
        const storedGroups = (runRow as { groups?: unknown }).groups;
        const groups: GroupGateSummary[] = Array.isArray(storedGroups) &&
          storedGroups.length === 8
          ? (storedGroups as GroupGateSummary[])
          : summarizeGroups(services);
        const run: HealthCheckRun = {
          id: runRow.id,
          startedAt: runRow.started_at,
          finishedAt: runRow.finished_at,
          durationMs: runRow.duration_ms,
          triggeredBy: runRow.triggered_by,
          services,
          groups,
          servicesChecked: runRow.services_checked,
          servicesPassed: runRow.services_passed,
          readyCount: runRow.ready_count,
          loadGate: runRow.load_gate,
          partial: runRow.partial,
        };
        lastRun = run;
        return run;
      }
    }
  } catch {
    // Fall through to the in-memory copy.
  }
  return lastRun;
}

/** Recent run summaries for the lab history view (best-effort). */
export async function loadRunHistory(limit = 7): Promise<RunSummary[]> {
  try {
    const sb = getSupabase();
    if (!sb) return lastRun ? [summarizeRun(lastRun)] : [];
    const { data, error } = await sb
      .from("ai_health_check_runs")
      .select(
        "id,started_at,duration_ms,triggered_by,services_checked,services_passed,ready_count,partial"
      )
      .order("started_at", { ascending: false })
      .limit(limit);
    if (error || !data) return lastRun ? [summarizeRun(lastRun)] : [];
    return data.map((r: {
      id: string;
      started_at: string;
      duration_ms: number;
      triggered_by: string;
      services_checked: number;
      services_passed: number;
      ready_count: number;
      partial: boolean;
    }) => ({
      id: r.id,
      startedAt: r.started_at,
      durationMs: r.duration_ms,
      triggeredBy: r.triggered_by,
      servicesChecked: r.services_checked,
      servicesPassed: r.services_passed,
      readyCount: r.ready_count,
      partial: r.partial,
    }));
  } catch {
    return lastRun ? [summarizeRun(lastRun)] : [];
  }
}

function summarizeRun(run: HealthCheckRun): RunSummary {
  return {
    id: run.id,
    startedAt: run.startedAt,
    durationMs: run.durationMs,
    triggeredBy: run.triggeredBy,
    servicesChecked: run.servicesChecked,
    servicesPassed: run.servicesPassed,
    readyCount: run.readyCount,
    partial: run.partial,
  };
}

/** Open repair-queue entries (DB first, in-memory fallback). */
export async function loadOpenRepairs(): Promise<RepairQueueEntry[]> {
  try {
    const sb = getSupabase();
    if (!sb) return listOpenRepairs();
    const { data, error } = await sb
      .from("ai_repair_queue")
      .select("id,service,gate,reason,status,created_at,resolved_at,attempts,last_attempt_at")
      .eq("status", "queued")
      .order("created_at", { ascending: true });
    if (error || !data) return listOpenRepairs();
    return data.map((r: {
      id: string;
      service: string;
      gate: string;
      reason: string;
      status: string;
      created_at: string;
      resolved_at: string | null;
      attempts?: number | null;
      last_attempt_at?: string | null;
    }) => ({
      id: r.id,
      serviceId: r.service,
      gate: r.gate as RepairQueueEntry["gate"],
      reason: r.reason,
      status: r.status as RepairQueueEntry["status"],
      createdAt: r.created_at,
      resolvedAt: r.resolved_at,
      attempts: typeof r.attempts === "number" ? r.attempts : 0,
      lastAttemptAt: r.last_attempt_at ?? null,
    }));
  } catch {
    return listOpenRepairs();
  }
}

/**
 * Open health alerts (DB first, in-memory fallback). An alert is a
 * durable flag for the founder in /admin/ai-lab: one open row per
 * failed gate per run (migration 0051, ai_health_alerts). When the
 * table is not applied yet, the fallback derives alerts from the
 * latest in-memory run's failing gates — the lab never shows a
 * silent empty state while a service is actually failing.
 */
export async function loadOpenAlerts(): Promise<HealthAlert[]> {
  try {
    const sb = getSupabase();
    if (sb) {
      const { data, error } = await sb
        .from("ai_health_alerts")
        .select("id,run_id,service,group_id,gate,message,severity,status,created_at")
        .eq("status", "open")
        .order("created_at", { ascending: true });
      if (!error && data) {
        return data.map((r: {
          id: string;
          run_id: string | null;
          service: string;
          group_id: string | null;
          gate: string;
          message: string;
          severity: string;
          status: string;
          created_at: string;
        }) => ({
          id: r.id,
          runId: r.run_id,
          serviceId: r.service,
          groupId: r.group_id,
          gate: r.gate,
          message: r.message,
          severity: r.severity === "critical" ? "critical" : "warning",
          status: "open",
          createdAt: r.created_at,
        }));
      }
    }
  } catch {
    // Fall through to the in-memory derivation.
  }
  const run = lastRun;
  if (!run) return [];
  const alerts: HealthAlert[] = [];
  for (const s of run.services) {
    for (const g of s.gates) {
      if (g.status !== "fail") continue;
      alerts.push({
        id: `alert-${run.id}-${s.serviceId}-${g.gate}`,
        runId: run.id,
        serviceId: s.serviceId,
        groupId: s.groupId,
        gate: g.gate,
        message: g.detail,
        severity: g.gate === "anti-cheat" ? "critical" : "warning",
        status: "open",
        createdAt: s.checkedAt,
      });
    }
  }
  return alerts;
}

/** Currently degraded services (in-memory registry — the live routing state). */
export function loadDegradedServices() {
  return listDegradedServices();
}

/** All repair entries, newest first (in-memory registry). */
export function loadAllRepairs() {
  return listAllRepairs();
}
