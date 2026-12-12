import { NextRequest, NextResponse } from "next/server";
import {
  launchGateReport,
  loadCampaignMetrics,
  loadCampaignState,
  loadSavedTemplates,
  loadSuppressions,
  serviceRoleClient,
} from "@/lib/outreachServer";
import { isOutreachAuthed } from "@/lib/outreachAuth";
import {
  isSuppressed,
  LAUNCH_LABEL,
  planEmail1Schedule,
} from "@/lib/outreachLaunch";
import { isCampaignStatus, isCampaignTerminal, demoVideoUrl } from "@/lib/outreach";
import { missingMailConfig } from "@/lib/outreachMail";

/**
 * /api/outreach/campaign — master switch + live metrics.
 *
 * GET  → { ok, state: { running, daily_cap, started_at, paused_at },
 *          metrics: { emailsSent, followUpsQueued, repliesReceived,
 *                     activePilots, paidSchools, totalSchools,
 *                     blockedEmails } }
 *         Founder cookie required.
 *
 * POST { action: "start" | "pause" } → flips the master switch.
 *         Starting is BLOCKED until the founder has saved their own
 *         demo email template (409) — the campaign cannot send
 *         anything until the template is pasted AND Start is hit.
 *         Starting ARMS the scheduler (gate b) and assigns Email-1
 *         slots with the launch planner (Wave 43 Job U): Tue
 *         Jan 12 2027 7:30 AM recipient-local, EST->PST waves,
 *         4-minute spacing, 45/day cap, weekdays rolling. Starting
 *         early never sends early — gates (a) custom domain and
 *         (c) sender config plus the Jan 12 floor still block every
 *         send until they pass, and the response names the blockers.
 *         Founder cookie required.
 */

export const dynamic = "force-dynamic";

function notAuthed() {
  return NextResponse.json(
    { ok: false, error: "Sign in to the outreach dashboard first (founder passcode)." },
    { status: 401 }
  );
}

export async function GET(req: NextRequest) {
  if (!isOutreachAuthed(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Campaign state isn't available — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment.",
      },
      { status: 503 }
    );
  }
  const { state, missingTable } = await loadCampaignState(sb);
  const metrics = await loadCampaignMetrics(sb);
  const missingMail = missingMailConfig();
  const { saved: templatesSaved } = await loadSavedTemplates(sb);
  const gates = launchGateReport(state.running);
  return NextResponse.json({
    ok: true,
    state,
    metrics,
    templatesSaved,
    launch: {
      label: LAUNCH_LABEL,
      gates: gates.gates,
      blockingGates: gates.blocking.map((g) => g.id),
      canSend: gates.canSend,
      dryRun: gates.dryRun,
      summary: gates.summary,
    },
    mail: {
      configured: missingMail.length === 0,
      missing: missingMail,
      demoVideoSet: demoVideoUrl().length > 0,
    },
    ...(missingTable
      ? { warning: "Migration 0031 hasn't been applied yet — campaign state is shown as not started." }
      : {}),
  });
}

export async function POST(req: NextRequest) {
  if (!isOutreachAuthed(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Campaign switch isn't available — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment.",
      },
      { status: 503 }
    );
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Request body must be JSON." }, { status: 400 });
  }
  const action = body.action;
  if (action !== "start" && action !== "pause") {
    return NextResponse.json(
      { ok: false, error: 'action must be "start" or "pause".' },
      { status: 400 }
    );
  }
  if (action === "start") {
    // No founder wording yet → the campaign cannot start. The drip
    // engine would refuse to send anyway (defaults are preview
    // only), so block here with a plain reason instead of starting
    // a campaign that can never send.
    const { saved: templatesSaved } = await loadSavedTemplates(sb);
    if (!templatesSaved) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Save your demo email template first — the campaign can't start until your email text is saved in the dashboard template box.",
        },
        { status: 409 }
      );
    }
  }
  const now = new Date();
  const running = action === "start";
  const { error } = await sb
    .from("outreach_campaign_state")
    .upsert(
      {
        id: 1,
        running,
        started_at: running ? now.toISOString() : undefined,
        paused_at: running ? null : now.toISOString(),
        updated_at: now.toISOString(),
      },
      { onConflict: "id" }
    );
  if (error) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Couldn't flip the campaign switch — migration 0031 may not be applied yet.",
        detail: error.message,
      },
      { status: 503 }
    );
  }
  let scheduled = 0;
  if (running) {
    // Assign Email-1 slots with the launch planner: Jan 12 2027
    // 7:30 AM recipient-local, EST->CST->MST->PST waves, 4-minute
    // spacing, 45/day cap, weekdays rolling. Rows that already have
    // a slot keep it (re-starting never reshuffles armed cohorts);
    // blocked/suppressed/terminal rows get no slot.
    const { data: rows } = await sb
      .from("outreach_schools")
      .select("id, timezone, drip_step, next_send_at, campaign_status, do_not_contact, contact_email, domain")
      .eq("drip_step", 0);
    const { data: blocklist } = await sb.from("outreach_blocklist").select("email, domain");
    const { suppressions } = await loadSuppressions(sb);
    const blocked = new Set<string>();
    for (const b of (blocklist ?? []) as { email?: string; domain?: string }[]) {
      if (b.email) blocked.add(`e:${b.email.toLowerCase()}`);
      if (b.domain) blocked.add(`d:${b.domain.toLowerCase()}`);
    }
    type Row = {
      id: string;
      timezone?: string;
      next_send_at?: string | null;
      campaign_status?: string;
      do_not_contact?: boolean;
      contact_email?: string;
      domain?: string;
    };
    const eligible = ((rows ?? []) as Row[]).filter((row) => {
      if (row.next_send_at) return false;
      if (row.do_not_contact) return false;
      if (isCampaignStatus(row.campaign_status) && isCampaignTerminal(row.campaign_status)) return false;
      const email = (row.contact_email ?? "").toLowerCase();
      const domain = (row.domain || email.split("@")[1] || "").toLowerCase();
      if (blocked.has(`e:${email}`) || blocked.has(`d:${domain}`)) return false;
      if (isSuppressed(email, suppressions)) return false;
      return true;
    });
    const plan = planEmail1Schedule(
      eligible.map((row) => ({
        id: row.id,
        email: row.contact_email ?? "",
        timezone: row.timezone || "EST",
      })),
      { dailyCap: 45 }
    );
    for (const planned of plan) {
      await sb
        .from("outreach_schools")
        .update({ next_send_at: planned.slot.toISOString() })
        .eq("id", planned.contactId);
      scheduled++;
    }
  }
  const { state } = await loadCampaignState(sb);
  const metrics = await loadCampaignMetrics(sb);
  return NextResponse.json({
    ok: true,
    state,
    metrics,
    scheduled,
    launch: (() => {
      const gates = launchGateReport(state.running);
      return {
        label: LAUNCH_LABEL,
        gates: gates.gates,
        blockingGates: gates.blocking.map((g) => g.id),
        canSend: gates.canSend,
        dryRun: gates.dryRun,
        summary: gates.summary,
      };
    })(),
    note: running
      ? `${scheduled} queued contact${scheduled === 1 ? "" : "s"} got an Email-1 slot from ${LAUNCH_LABEL} (EST->PST waves, 45/day). ${launchGateReport(state.running).summary}`
      : "Campaign paused — nothing will send until you press Start Campaign again.",
  });
}
