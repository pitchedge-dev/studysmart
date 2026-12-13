import { NextRequest, NextResponse } from "next/server";
import { configuredPasscode, isOutreachAuthed } from "@/lib/outreachAuth";
import { getSupabaseServiceRole } from "@/lib/supabase";
import {
  runSandboxDay25,
  runSandboxMutation,
  type SandboxSelector,
} from "@/lib/healthSandbox";
import {
  CRAWLER_DEFAULT_BASE_URL,
  crawlRoutes,
  normalizeCrawlerBaseUrl,
  runStressSimulation,
  watchdogSummary,
  type CrawlerFetch,
} from "@/lib/healthStress";
import { buildSampleOutreachEmail } from "@/lib/outreachValidator";
import { mailConfigured, missingMailConfig, sendOutreachEmail } from "@/lib/outreachMail";
import { chainReport } from "@/lib/ai/run";
import { FALLBACK_CHAIN_DEPTH } from "@/lib/ai/router";
import { breakerForService } from "@/lib/ai/breaker";
import { AI_SERVICES } from "@/lib/ai/services";

/**
 * POST /api/admin/health-actions — founder health actions
 * (Wave 48 Part B). Diagnostics GET lives in Part A's
 * app/api/admin/health/route.ts; this route owns the ACTIONS the
 * health page buttons call. Founder-gated with the same passcode
 * cookie as /admin/outreach (lib/outreachAuth.ts).
 *
 * Body: { action, setId?, schoolName?, baseUrl?, students? }
 *  - "stress"         30-student in-process simulation (honest label
 *                     in the result; no accounts/rows/network) +
 *                     watchdog summary.
 *  - "crawler"        route + viewport fetch crawler over baseUrl
 *                     (default production) + watchdog summary.
 *  - "watchdog"       AI fallback chain + autosave summary only.
 *  - "sample-email"   render Email 1 for a SAMPLE school, validate
 *                     it, and send it ONLY to the founder inbox
 *                     (OUTREACH_FOUNDER_EMAIL / FOUNDER_EMAIL, else
 *                     the address in OUTREACH_FROM_EMAIL) when Resend
 *                     is configured. Never sent to a school. When
 *                     mail isn't configured: honest not-connected +
 *                     the full preview render.
 *  - "sandbox-day25"  Pilot Impact Report from real recorded counts
 *                     for a TEST pilot set (preview, not sent).
 *  - "sandbox-day30"  expire the TEST set's 4 codes now + verify lock.
 *  - "sandbox-reset"  restore the TEST set to active + verify unlock.
 * Sandbox set selection: pass setId or schoolName, or omit both to
 * auto-discover when exactly one test set exists. Non-test sets are
 * refused before any write (lib/healthSandbox.ts).
 */

const ACTIONS = [
  "stress",
  "crawler",
  "watchdog",
  "sample-email",
  "sandbox-day25",
  "sandbox-day30",
  "sandbox-reset",
] as const;
type HealthAction = (typeof ACTIONS)[number];

function gate(req: NextRequest): NextResponse | null {
  if (!configuredPasscode()) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        error:
          "The founder dashboards aren't configured yet — set OUTREACH_PASSCODE in the environment.",
      },
      { status: 503 },
    );
  }
  if (!isOutreachAuthed(req)) {
    return NextResponse.json(
      { ok: false, error: "Sign in with the founder passcode first." },
      { status: 401 },
    );
  }
  return null;
}

function watchdog() {
  const cooledDownServices = AI_SERVICES.filter(
    (s) => breakerForService(s.id).cooledDownCount() > 0,
  ).length;
  return watchdogSummary({
    chains: chainReport(),
    targetDepth: FALLBACK_CHAIN_DEPTH,
    cooledDownServices,
  });
}

/**
 * The founder inbox a sample email may go to — env only, never a
 * school address from any list. OUTREACH_FROM_EMAIL is the sender
 * ("StudySMART <hello@…>"); its address doubles as the founder inbox
 * unless OUTREACH_FOUNDER_EMAIL / FOUNDER_EMAIL names one directly.
 */
function founderInbox(): string | null {
  const direct =
    process.env.OUTREACH_FOUNDER_EMAIL?.trim() ||
    process.env.FOUNDER_EMAIL?.trim();
  const candidate = direct || process.env.OUTREACH_FROM_EMAIL?.trim() || "";
  const match =
    candidate.match(/<([^<>\s]+@[^<>\s]+)>/) ??
    candidate.match(/^([^\s<>]+@[^\s<>]+)$/);
  const email = match?.[1]?.toLowerCase() ?? null;
  if (!email || email.endsWith(".invalid") || email.endsWith("@example.com")) {
    return null;
  }
  return email;
}

async function sampleEmailAction() {
  const sample = buildSampleOutreachEmail();
  const preview = {
    subject: sample.subject,
    body: sample.body,
    codes: sample.codes,
    validation: sample.validation,
  };
  if (!sample.validation.ok) {
    // The validator gate applies to the sample exactly as to a real
    // send: a failing render is never sent anywhere.
    return NextResponse.json(
      {
        ok: false,
        action: "sample-email",
        sent: false,
        error: `Sample email failed validation and was not sent: ${sample.validation.problems.join(" ")}`,
        preview,
      },
      { status: 500 },
    );
  }
  const recipient = founderInbox();
  if (!mailConfigured() || !recipient) {
    const missing = missingMailConfig();
    return NextResponse.json({
      ok: true,
      action: "sample-email",
      sent: false,
      notConnected: true,
      error:
        "Sample email rendered and validated, but not sent — " +
        (missing.length > 0
          ? `mail isn't configured yet (set ${missing.join(" and ")} in Vercel).`
          : "no founder inbox is configured (set OUTREACH_FOUNDER_EMAIL, or OUTREACH_FROM_EMAIL with an address).") +
        " Preview below is the exact email that would be sent to the founder inbox — never to a school.",
      recipient,
      preview,
    });
  }
  const result = await sendOutreachEmail({
    to: recipient,
    subject: sample.subject,
    body: sample.body,
  });
  return NextResponse.json(
    {
      ok: result.sent,
      action: "sample-email",
      sent: result.sent,
      recipient,
      ...(result.sent
        ? { messageId: result.messageId, provider: result.provider }
        : { notConnected: result.queued, error: result.reason }),
      preview,
    },
    { status: result.sent ? 200 : 502 },
  );
}

export async function GET(req: NextRequest) {
  const blocked = gate(req);
  if (blocked) return blocked;
  return NextResponse.json({ ok: true, actions: ACTIONS, watchdog: watchdog() });
}

export async function POST(req: NextRequest) {
  const blocked = gate(req);
  if (blocked) return blocked;

  let body: Record<string, unknown> = {};
  try {
    const parsed = (await req.json()) as unknown;
    if (parsed && typeof parsed === "object") {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    body = {};
  }
  const action = body.action as HealthAction;
  if (!ACTIONS.includes(action)) {
    return NextResponse.json(
      { ok: false, error: `Unknown action. Valid actions: ${ACTIONS.join(", ")}.` },
      { status: 400 },
    );
  }

  const selector: SandboxSelector = {
    setId: typeof body.setId === "string" && body.setId.trim() ? body.setId.trim() : null,
    schoolName:
      typeof body.schoolName === "string" && body.schoolName.trim()
        ? body.schoolName.trim()
        : null,
  };

  switch (action) {
    case "watchdog":
      return NextResponse.json({ ok: true, action, watchdog: watchdog() });

    case "stress": {
      const students =
        typeof body.students === "number" ? body.students : undefined;
      const stress = await runStressSimulation({ students });
      return NextResponse.json(
        { ok: stress.ok, action, stress, watchdog: watchdog() },
        { status: stress.ok ? 200 : 500 },
      );
    }

    case "crawler": {
      const requested =
        typeof body.baseUrl === "string" && body.baseUrl.trim()
          ? body.baseUrl
          : CRAWLER_DEFAULT_BASE_URL;
      const baseUrl = normalizeCrawlerBaseUrl(requested);
      if (!baseUrl) {
        return NextResponse.json(
          { ok: false, action, error: "baseUrl must be an http(s) URL." },
          { status: 400 },
        );
      }
      const crawler = await crawlRoutes({
        baseUrl,
        fetchFn: fetch as unknown as CrawlerFetch,
      });
      return NextResponse.json(
        { ok: crawler.ok, action, crawler, watchdog: watchdog() },
        { status: crawler.ok ? 200 : 500 },
      );
    }

    case "sample-email":
      return sampleEmailAction();

    case "sandbox-day25": {
      const result = await runSandboxDay25(getSupabaseServiceRole(), selector);
      return NextResponse.json(
        { ...result, action },
        { status: result.httpStatus },
      );
    }

    case "sandbox-day30":
    case "sandbox-reset": {
      const result = await runSandboxMutation(
        getSupabaseServiceRole(),
        action === "sandbox-day30" ? "day30" : "reset",
        selector,
      );
      return NextResponse.json(
        { ...result, action },
        { status: result.httpStatus },
      );
    }
  }
}
