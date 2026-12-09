import { NextRequest, NextResponse } from "next/server";
import { configuredPasscode } from "@/lib/outreachAuth";
import { isCronAuthed, isHealthCheckAuthed } from "@/lib/ai/healthCheckAuth";
import {
  loadDegradedServices,
  loadLatestRun,
  loadOpenAlerts,
  loadOpenRepairs,
  loadRunHistory,
  runDailyHealthCheck,
} from "@/lib/ai/healthCheck";

/**
 * GET /api/ai/health-check — Daily AI Health Check (Wave 15 Job 3).
 *
 * Founder-gated (same passcode cookie as /admin/outreach — see
 * lib/outreachAuth.ts), OR the Vercel Cron secret: when
 * CRON_SECRET is set in the environment, Vercel Cron sends
 * `Authorization: Bearer <CRON_SECRET>` automatically, so the
 * daily cron run authenticates without a cookie. The main agent
 * must set CRON_SECRET in Vercel when wiring the daily cron, or
 * the cron run gets a 403.
 *
 *  GET /api/ai/health-check
 *    Latest stored run + recent history + open repair queue +
 *    currently degraded services. No probe calls are spent.
 *  GET /api/ai/health-check?run=1
 *    Runs a fresh full check (24 services, ~36 small provider
 *    calls — see lib/ai/healthCheck.ts for the cost), then returns
 *    the new run. This is what the daily cron calls.
 *
 * The response names OUR services and their gate scores only —
 * never an external provider/model name (Wave 14 rule). A run
 * that has not happened yet returns run: null with an honest
 * note, never a fabricated passing result.
 */

export async function GET(req: NextRequest) {
  const configured =
    configuredPasscode() !== null ||
    (process.env.CRON_SECRET ?? "").trim().length > 0;
  if (!configured) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        error:
          "AI health check isn't configured yet — set OUTREACH_PASSCODE (founder) and CRON_SECRET (daily cron) in the environment.",
      },
      { status: 503 }
    );
  }
  if (!isHealthCheckAuthed(req)) {
    return NextResponse.json(
      { ok: false, error: "Founder only — sign in on /admin/ai-lab first." },
      { status: 403 }
    );
  }

  const forceRun = req.nextUrl.searchParams.get("run") === "1";
  try {
    if (forceRun) {
      const run = await runDailyHealthCheck(
        isCronAuthed(req) ? "cron" : "manual"
      );
      return NextResponse.json({
        ok: true,
        run,
        history: await loadRunHistory(),
        repairs: await loadOpenRepairs(),
        degraded: loadDegradedServices(),
        alerts: await loadOpenAlerts(),
        at: new Date().toISOString(),
      });
    }
    const run = await loadLatestRun();
    return NextResponse.json({
      ok: true,
      run,
      history: await loadRunHistory(),
      repairs: await loadOpenRepairs(),
      degraded: loadDegradedServices(),
      alerts: await loadOpenAlerts(),
      note:
        run === null
          ? "No health-check run yet — call with ?run=1 to run the first check."
          : undefined,
      at: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: `Health check failed: ${err instanceof Error ? err.message : "unknown error"}`,
      },
      { status: 500 }
    );
  }
}
