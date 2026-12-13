import { NextRequest, NextResponse } from "next/server";
import { configuredPasscode, isOutreachAuthed } from "@/lib/outreachAuth";
import {
  HEALTH_ACTIONS,
  HEALTH_CHECKS,
  HEALTH_PART_B_ACTIONS,
  isHealthAction,
} from "@/lib/healthSuite";
import {
  getWatchdogStatus,
  runFullDiagnostic,
} from "@/lib/healthSuiteServer";

/**
 * /api/admin/health — "Run Full System Diagnostic" (Wave 48 Part A).
 *
 * Founder-gated with the SAME passcode cookie as /admin/outreach,
 * /admin/codes, /admin/ai-lab and /admin/marketing
 * (lib/outreachAuth.ts, validated server-side on every request) —
 * the gate below mirrors app/api/admin/marketing/route.ts exactly.
 *
 * GET  → gate state + watchdog status (AI fallback chain depth,
 *        Study Mode autosave debounce) + the check/action catalog.
 * POST { action: "diagnostic" } → runs the 8-check suite
 *        (lib/healthSuiteServer) and returns the full report.
 * POST { action: "stress" | "crawler" | "sample-email" |
 *        "sandbox-day25" | "sandbox-day30" | "sandbox-reset" }
 *      → Part B implements these on this same route. Until then
 *        they answer honestly as not-implemented (501) and the
 *        page shows that error as-is — never a fake result.
 */

export const dynamic = "force-dynamic";
// The suite budget is 15 s; give the route headroom above it.
export const maxDuration = 30;

function gate(req: NextRequest): NextResponse | null {
  if (!configuredPasscode()) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        error:
          "The founder dashboards aren't configured yet — set OUTREACH_PASSCODE in the environment.",
      },
      { status: 503 }
    );
  }
  if (!isOutreachAuthed(req)) {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        authed: false,
        error: "Sign in with the founder passcode first.",
      },
      { status: 401 }
    );
  }
  return null;
}

function fail(error: string, status = 400, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error, ...extra }, { status });
}

export async function GET(req: NextRequest) {
  const blocked = gate(req);
  if (blocked) return blocked;
  const watchdog = await getWatchdogStatus();
  return NextResponse.json({
    ok: true,
    configured: true,
    authed: true,
    watchdog,
    checks: HEALTH_CHECKS,
    actions: HEALTH_ACTIONS,
  });
}

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const body = (await req.json()) as unknown;
    return body && typeof body === "object"
      ? (body as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function POST(req: NextRequest) {
  const blocked = gate(req);
  if (blocked) return blocked;
  const body = await readBody(req);
  const action = body.action;

  if (action === "diagnostic") {
    const report = await runFullDiagnostic();
    return NextResponse.json({ ok: true, action, report });
  }

  if (isHealthAction(action) && HEALTH_PART_B_ACTIONS.includes(action)) {
    return fail(
      `The "${action}" action isn't implemented yet — it lands with Wave 48 Part B on this same route. Nothing ran.`,
      501,
      { action, notImplemented: true }
    );
  }

  return fail(
    `Unknown health action. Known actions: ${HEALTH_ACTIONS.join(", ")}.`
  );
}
