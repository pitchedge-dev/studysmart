/**
 * Daily cron wiring (Wave 24 Job B).
 *
 * Vercel Hobby allows ONE cron per day, and it already belongs to
 * the outreach drip (vercel.json: GET /api/outreach/drip?scheduled=1
 * daily). No second cron is added and the plan is not upgraded.
 * Instead the drip handler ALSO triggers the Daily AI Health Check
 * on every invocation — see runScheduledCronJobs below, called
 * from app/api/outreach/drip/route.ts.
 *
 * HOW IT RUNS (Next 14 has no `after()` — that is Next 15):
 * the health check starts FIRST, as a promise, and the drip send
 * runs concurrently; the health result is awaited only after the
 * drip response is ready. The email path is never blocked waiting
 * for the check, and the check is never skipped because the
 * campaign is on hold: the campaign-hold gate lives inside the
 * drip send (executeSend returns "paused" without sending), while
 * the health-check promise was already started unconditionally.
 *
 * FAILURE ISOLATION: the health check can never fail the cron
 * invocation. runDailyHealthCheckSafe catches everything the run
 * throws and returns an { ok: false } summary; runScheduledCronJobs
 * likewise catches a failing drip send and still returns the
 * health summary. Errors are logged with console.error — the log
 * line carries the error message only, never the cron secret or
 * the Authorization header.
 *
 * WHERE THE RESULT LANDS: runDailyHealthCheck persists the run
 * (runs + per-service results + groups + alerts + repair queue)
 * best-effort to Supabase, and /admin/ai-lab reads it through
 * GET /api/ai/health-check. The merged cron response also carries
 * a `healthCheck` summary so the cron log shows what ran.
 */

import { NextResponse } from "next/server";
import {
  runDailyHealthCheck,
  type HealthCheckRun,
} from "./healthCheck";

/** The health-check summary merged into the cron response. */
export type HealthCheckSummary = {
  ok: boolean;
  runId: string | null;
  triggeredBy: HealthCheckRun["triggeredBy"];
  servicesChecked: number;
  servicesPassed: number;
  readyCount: number;
  partial: boolean;
  /** Present only when the run itself errored (never a secret). */
  error?: string;
};

function errorSummary(
  triggeredBy: HealthCheckRun["triggeredBy"],
  err: unknown
): HealthCheckSummary {
  return {
    ok: false,
    runId: null,
    triggeredBy,
    servicesChecked: 0,
    servicesPassed: 0,
    readyCount: 0,
    partial: true,
    error: err instanceof Error ? err.message : "Health check failed.",
  };
}

/**
 * Run the daily health check and never throw: a failure is logged
 * (message only — never the cron secret) and returned as an
 * { ok: false } summary. `runner` is injectable so tests can prove
 * the failure isolation without spending provider calls.
 */
export async function runDailyHealthCheckSafe(
  triggeredBy: HealthCheckRun["triggeredBy"] = "cron",
  runner: (
    triggeredBy: HealthCheckRun["triggeredBy"]
  ) => Promise<HealthCheckRun> = runDailyHealthCheck
): Promise<HealthCheckSummary> {
  try {
    const run = await runner(triggeredBy);
    return {
      ok: true,
      runId: run.id,
      triggeredBy: run.triggeredBy,
      servicesChecked: run.servicesChecked,
      servicesPassed: run.servicesPassed,
      readyCount: run.readyCount,
      partial: run.partial,
    };
  } catch (err) {
    console.error(
      "[daily-health-check] run failed:",
      err instanceof Error ? err.message : "unknown error"
    );
    return errorSummary(triggeredBy, err);
  }
}

/**
 * One scheduled cron invocation: the health check AND the drip
 * send.
 *
 *  - `runHealthCheck` starts FIRST and unconditionally — it is
 *    already running before `sendDrip` is even called, so a
 *    paused campaign, a missing template, or a missing mail
 *    provider can never skip it. Only the email sending is gated
 *    by the campaign state, inside `sendDrip` itself.
 *  - `sendDrip` runs concurrently with the check and its response
 *    is returned unchanged (plus the health summary). A drip
 *    failure never loses the health result, and a health failure
 *    never loses the drip response.
 */
export async function runScheduledCronJobs(opts: {
  runHealthCheck: () => Promise<HealthCheckSummary>;
  sendDrip: () => Promise<NextResponse>;
}): Promise<NextResponse> {
  const healthPromise = opts.runHealthCheck();
  let drip: NextResponse;
  try {
    drip = await opts.sendDrip();
  } catch (err) {
    console.error(
      "[daily-health-check] drip send failed during scheduled run:",
      err instanceof Error ? err.message : "unknown error"
    );
    drip = NextResponse.json(
      {
        ok: false,
        sent: false,
        error: `Drip send failed: ${err instanceof Error ? err.message : "unknown error"}`,
      },
      { status: 500 }
    );
  }
  let health: HealthCheckSummary;
  try {
    health = await healthPromise;
  } catch (err) {
    health = errorSummary("cron", err);
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await drip.json()) as Record<string, unknown>;
  } catch {
    body = { ok: false, error: "Drip handler returned an unreadable response." };
  }
  return NextResponse.json(
    { ...body, healthCheck: health },
    { status: drip.status }
  );
}
