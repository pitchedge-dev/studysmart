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
  countQuestions,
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
  type ServiceProbeConfig,
} from "./gates";
import {
  clearServiceDegradation,
  listAllRepairs,
  listDegradedServices,
  listOpenRepairs,
  markServiceDegraded,
  queueRepair,
  type RepairQueueEntry,
} from "./degradation";
import { getService } from "./services";
import { getSupabase } from "../supabase";

export type ServiceCheckResult = {
  serviceId: string;
  serviceName: string;
  gates: GateResult[];
  readyToPublish: boolean;
  alerts: string[];
  checkedAt: string;
};

export type HealthCheckRun = {
  id: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  triggeredBy: "manual" | "cron" | "preview";
  services: ServiceCheckResult[];
  servicesChecked: number;
  servicesPassed: number;
  readyCount: number;
  /** Shared load-gate verdict for the whole run. */
  loadGate: GateResult;
  /** True when the run deadline cut the run short (some services pending, not failed). */
  partial: boolean;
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
        const countGate = scoreQuestionCount(countQuestions(questionProbe.text));
        gates.push(countGate);
        if (countGate.status === "fail") {
          alerts.push(`Question count: ${countGate.score} (floor is 20).`);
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
    gates,
    readyToPublish: readyToPublish(gates),
    alerts,
    checkedAt,
  };
}

/** Measure the shared load gate: one stubbed simulation + capacity math. */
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
    return scoreLoadGate({
      requests: sim.requests,
      failures: sim.failures,
      avgLatencyMs: sim.avgLatencyMs,
      throughputPerSec: sim.throughputPerSec,
      pipelineConcurrentStudents: Math.floor(sim.throughputPerSec * 60),
      providerPromptsPerDay: capacity.ceilingPromptsPerDay,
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
    servicesChecked,
    servicesPassed,
    readyCount: results.filter((r) => r.readyToPublish).length,
    loadGate,
    partial: servicesChecked < configs.length,
  };

  // Degradation + repair queue: a failing service stays routed to
  // its backups; a passing service clears its degradation and
  // resolves its open repair entries.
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
          }) => ({
            serviceId: r.service,
            serviceName: r.service_name,
            gates: r.gates,
            readyToPublish: r.ready_to_publish,
            alerts: r.alerts ?? [],
            checkedAt: r.checked_at,
          })
        );
        const run: HealthCheckRun = {
          id: runRow.id,
          startedAt: runRow.started_at,
          finishedAt: runRow.finished_at,
          durationMs: runRow.duration_ms,
          triggeredBy: runRow.triggered_by,
          services,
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
      .select("id,service,gate,reason,status,created_at,resolved_at")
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
    }) => ({
      id: r.id,
      serviceId: r.service,
      gate: r.gate as RepairQueueEntry["gate"],
      reason: r.reason,
      status: r.status as RepairQueueEntry["status"],
      createdAt: r.created_at,
      resolvedAt: r.resolved_at,
    }));
  } catch {
    return listOpenRepairs();
  }
}

/** Currently degraded services (in-memory registry — the live routing state). */
export function loadDegradedServices() {
  return listDegradedServices();
}

/** All repair entries, newest first (in-memory registry). */
export function loadAllRepairs() {
  return listAllRepairs();
}
