import { NextRequest, NextResponse } from "next/server";
import {
  loadCampaignMetrics,
  loadCampaignState,
  loadSavedTemplates,
  serviceRoleClient,
} from "@/lib/outreachServer";
import { isOutreachAuthed } from "@/lib/outreachAuth";
import { nextWeekday730, staggerMinutes } from "@/lib/outreachSchedule";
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
 *         Starting assigns a 7:30 AM local slot (weekdays only,
 *         staggered 4 minutes apart) to every queued row that has
 *         never been scheduled, so the hourly sender has something
 *         due to pick up. Pausing stops the SCHEDULED sender only —
 *         a manual "Send due now" from the dashboard is the founder's
 *         explicit action and still works.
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
  return NextResponse.json({
    ok: true,
    state,
    metrics,
    templatesSaved,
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
    // Assign step-1 slots to every queued row that never got one.
    const { data: rows } = await sb
      .from("outreach_schools")
      .select("id, timezone, drip_step, next_send_at, campaign_status, do_not_contact, contact_email, domain")
      .eq("drip_step", 0);
    const { data: blocklist } = await sb.from("outreach_blocklist").select("email, domain");
    const blocked = new Set<string>();
    for (const b of (blocklist ?? []) as { email?: string; domain?: string }[]) {
      if (b.email) blocked.add(`e:${b.email.toLowerCase()}`);
      if (b.domain) blocked.add(`d:${b.domain.toLowerCase()}`);
    }
    const existingSlots = ((rows ?? []) as { next_send_at?: string | null }[])
      .map((r) => (r.next_send_at ? new Date(r.next_send_at) : null))
      .filter((d): d is Date => d !== null && !Number.isNaN(d.getTime()));
    for (const row of (rows ?? []) as {
      id: string;
      timezone?: string;
      next_send_at?: string | null;
      campaign_status?: string;
      do_not_contact?: boolean;
      contact_email?: string;
      domain?: string;
    }[]) {
      if (row.next_send_at) continue;
      if (row.do_not_contact) continue;
      if (isCampaignStatus(row.campaign_status) && isCampaignTerminal(row.campaign_status)) continue;
      const email = (row.contact_email ?? "").toLowerCase();
      const domain = (row.domain || email.split("@")[1] || "").toLowerCase();
      if (blocked.has(`e:${email}`) || blocked.has(`d:${domain}`)) continue;
      const base = nextWeekday730(now, row.timezone || "EST");
      const slot = new Date(base.getTime() + staggerMinutes(existingSlots, base) * 60 * 1000);
      existingSlots.push(slot);
      await sb.from("outreach_schools").update({ next_send_at: slot.toISOString() }).eq("id", row.id);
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
    note: running
      ? `${scheduled} queued school${scheduled === 1 ? "" : "s"} got a 7:30 AM local send slot. The hourly sender picks them up from there.`
      : "Campaign paused — the scheduled sender will send nothing until you press Start Campaign again.",
  });
}
