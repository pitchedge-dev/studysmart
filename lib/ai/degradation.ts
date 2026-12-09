/**
 * Degradation handling for the Daily AI Health Check (Wave 15 Job 3).
 *
 * When a service fails a health-check gate:
 *  1. It is marked DEGRADED in this in-memory registry. The router
 *     (lib/ai/run.ts resolveServiceModels) then skips that service's
 *     PRIMARY model — the fallback chain carries the traffic from
 *     the backups, which is exactly what the chain is for. The
 *     primary is not retried until a later health-check run passes
 *     and clears the degradation. (Model-level cooling from failed
 *     probe attempts already happens through the breaker in
 *     recordServiceAttempt; this registry is the service-level
 *     deprioritization on top of it.)
 *  2. A repair-queue entry is opened for it. The "auto-retraining /
 *     repair trigger" is a QUEUED mechanism only: there are no
 *     custom models yet, so there is no training run to start and
 *     none is faked. A queue entry means "a human (or a future
 *     staging pipeline) needs to look at this service" — the lab
 *     shows it as queued, and it resolves only when a later run
 *     passes.
 *  3. The automated REPAIR PASS (Wave 24, lib/ai/healthCheck.ts)
 *     re-probes the failed service, re-tests its gates, and — when
 *     the re-probe passes — clears the degradation so the primary
 *     model serves again. Re-routing to the backup is automatic
 *     the whole time (resolveServiceModels in lib/ai/run.ts skips
 *     the primary while a service is degraded). When the re-probe
 *     still fails, the queue entry's attempt count is bumped
 *     (recordRepairAttempt) and the entry stays queued for a
 *     human. NOTHING here retrains a model: the "custom section
 *     AIs" are dedicated services and orchestration around hosted
 *     providers, not freshly trained neural networks — there is no
 *     model to retrain. Real model retraining would be a separate
 *     piece of work (training data, GPUs, budget) that is currently
 *     impossible on the free tiers; it is not faked, queued, or
 *     implied anywhere in this module.
 *
 * State is in-memory per serverless instance, like the breaker and
 * health stats. The durable copy lives in the ai_repair_queue
 * table (migration 0049, written best-effort by the endpoint) —
 * the lab reads the table, not this registry.
 */

import type { AiServiceId } from "./services";
import type { GateId } from "./gates";

export type DegradedService = {
  serviceId: AiServiceId;
  /** Gates that failed on the run that marked it degraded. */
  failedGates: GateId[];
  reason: string;
  /** ISO timestamp of the run that marked it degraded. */
  since: string;
};

export type RepairQueueEntry = {
  id: string;
  serviceId: AiServiceId;
  gate: GateId;
  reason: string;
  status: "queued" | "in_progress" | "resolved";
  createdAt: string;
  resolvedAt: string | null;
  /** Automated repair-pass attempts made against this entry (Wave 24). */
  attempts: number;
  /** ISO timestamp of the last repair-pass attempt, or null. */
  lastAttemptAt: string | null;
};

const degraded = new Map<AiServiceId, DegradedService>();
const repairQueue: RepairQueueEntry[] = [];
let repairSeq = 0;

/** Mark a service degraded (its primary model is deprioritized). */
export function markServiceDegraded(
  serviceId: AiServiceId,
  failedGates: GateId[],
  reason: string,
  at: string = new Date().toISOString()
): void {
  degraded.set(serviceId, { serviceId, failedGates, reason, since: at });
}

/** Clear a degradation — called only when a later run passes. */
export function clearServiceDegradation(serviceId: AiServiceId): void {
  degraded.delete(serviceId);
  // A passing run resolves that service's open repair entries.
  for (const entry of repairQueue) {
    if (entry.serviceId === serviceId && entry.status !== "resolved") {
      entry.status = "resolved";
      entry.resolvedAt = new Date().toISOString();
    }
  }
}

/** True when the service is currently degraded (primary deprioritized). */
export function isServiceDegraded(serviceId: AiServiceId): boolean {
  return degraded.has(serviceId);
}

/** All currently degraded services, sorted by id. */
export function listDegradedServices(): DegradedService[] {
  return [...degraded.values()].sort((a, b) =>
    a.serviceId.localeCompare(b.serviceId)
  );
}

/**
 * Open a repair-queue entry for a failed gate. One open entry per
 * (service, gate): re-running the check while an entry is still
 * open does not duplicate it.
 */
export function queueRepair(
  serviceId: AiServiceId,
  gate: GateId,
  reason: string,
  at: string = new Date().toISOString()
): RepairQueueEntry {
  const existing = repairQueue.find(
    (e) =>
      e.serviceId === serviceId && e.gate === gate && e.status !== "resolved"
  );
  if (existing) return existing;
  repairSeq += 1;
  const entry: RepairQueueEntry = {
    id: `repair-${Date.now()}-${repairSeq}`,
    serviceId,
    gate,
    reason,
    status: "queued",
    createdAt: at,
    resolvedAt: null,
    attempts: 0,
    lastAttemptAt: null,
  };
  repairQueue.push(entry);
  return entry;
}

/**
 * Record one automated repair-pass attempt against a service's
 * open repair entry for a gate (Wave 24). Bumps the attempt count
 * and stamps the time so the founder can see in /admin/ai-lab how
 * many times the automated pass has re-probed and still failed.
 * When no open entry exists for the pair (e.g. the entry was
 * resolved between the run and the repair pass), one is queued
 * first so the attempt is not lost. The entry stays queued — an
 * attempt never resolves it; only a passing run does (via
 * clearServiceDegradation).
 */
export function recordRepairAttempt(
  serviceId: AiServiceId,
  gate: GateId,
  at: string = new Date().toISOString()
): RepairQueueEntry {
  const entry = queueRepair(
    serviceId,
    gate,
    "Automated repair pass re-probed this gate and it still failed.",
    at
  );
  entry.attempts += 1;
  entry.lastAttemptAt = at;
  return entry;
}

/** Open (queued / in_progress) repair entries, oldest first. */
export function listOpenRepairs(): RepairQueueEntry[] {
  return repairQueue.filter((e) => e.status !== "resolved");
}

/** All repair entries, newest first. */
export function listAllRepairs(): RepairQueueEntry[] {
  return [...repairQueue].reverse();
}

/** Test/ops reset — clears degradations and the repair queue. */
export function resetDegradation(): void {
  degraded.clear();
  repairQueue.length = 0;
  repairSeq = 0;
}
