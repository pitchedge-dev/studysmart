import { NextRequest, NextResponse } from "next/server";
import {
  campaignStatusAfterStep,
  demoVideoUrl,
  DRIP_TEMPLATES,
  isCampaignTerminal,
  nextDripStep,
  partnerLink,
  renderDripTemplate,
  type DripTemplate,
  type OutreachSchool,
} from "@/lib/outreach";
import {
  DAILY_SEND_CAP,
  daysUntilStep,
  nextStepSlot,
  nextWeekday730,
  remainingDailyCap,
  staggerMinutes,
} from "@/lib/outreachSchedule";
import { missingMailConfig, sendOutreachEmail } from "@/lib/outreachMail";
import {
  isOutreachAuthorized,
  loadCampaignState,
  loadAllSchools,
  serviceRoleClient,
} from "@/lib/outreachServer";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * /api/outreach/drip — 3-step email drip: dry-run list + send engine.
 *
 * GET  → the due drafts as JSON (dry-run list, nothing is sent):
 *         { ok, dryRun: true, sent: false, drafts: [...] }.
 *         Uses the SAVED templates from outreach_templates when the
 *         founder has edited them; otherwise the repo defaults.
 *         Auth: founder cookie, or the cron secret.
 *         GET ?scheduled=1 → runs the send engine (Vercel Cron can
 *         only issue GET requests, so the hourly cron hits this URL).
 *
 * POST → sends the due drafts. Auth: founder cookie (manual send
 *         from the dashboard) or the cron secret (scheduled send).
 *         Body: { templates? (manual override), manual?: boolean }.
 *         Send "x-outreach-manual: 1" for a manual send from the
 *         dashboard; a plain cron-secret POST is a scheduled run.
 *
 * SCHEDULING — there is no per-timezone cron job (that would need a
 * scheduler per zone, which does not exist here). Instead:
 * - Vercel Cron hits GET /api/outreach/drip?scheduled=1 HOURLY
 *   (see vercel.json). NOTE: the Vercel Hobby plan only allows one
 *   cron per day — an hourly cron needs the Pro plan. On Hobby, set
 *   the schedule to once daily instead; the route still works, just
 *   with coarser timing (a school's 7:30 AM slot is picked up at the
 *   next daily run). Either way the route computes who is due from
 *   the stored slots.
 * - Each run computes who is due: a row is due when its
 *   next_send_at (a 7:30 AM local slot in the recipient's zone,
 *   weekdays only) has passed, the drip isn't finished, and the
 *   campaign isn't terminal for that row.
 * - Step 1 slots are assigned when the campaign starts (and lazily
 *   for rows added later); step 2 is 4 days after step 1, step 3 is
 *   5 days after step 2, each at 7:30 AM local, pushed past weekends.
 * - Sends are staggered 4 minutes apart (the slot assignment adds
 *   the offset) and capped at 45/day (the campaign's daily_cap).
 * - The scheduled run sends NOTHING while the campaign is paused
 *   (running = false); a manual send from the dashboard is the
 *   founder's explicit action and runs anyway.
 *
 * SAFETY — a row is never sent when: it is on the do-not-contact
 * blocklist (email or domain) or flagged do_not_contact; its email
 * already has a 'sent' log row for that step (dedup even if the
 * tracker row was edited); the campaign is terminal for it (replied
 * / pilot activated / paid). drip_step advances ONLY after a real
 * provider response with a message ID. With no mail provider
 * configured the route returns the drafts as QUEUED and sends
 * nothing — never a fake send.
 *
 * THREADING — steps 2–3 carry In-Reply-To / References set to the
 * step-1 Message-ID (stored on the row), so they land in the same
 * thread in the recipient's inbox.
 */

export const dynamic = "force-dynamic";

function notAuthed() {
  return NextResponse.json(
    { ok: false, error: "Sign in to the outreach dashboard first (founder passcode)." },
    { status: 401 }
  );
}

function validTemplates(value: unknown): DripTemplate[] | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const steps = new Set<number>();
  for (const t of value as Record<string, unknown>[]) {
    if (
      typeof t !== "object" ||
      t === null ||
      typeof t.step !== "number" ||
      ![1, 2, 3].includes(t.step) ||
      typeof t.subject !== "string" ||
      !t.subject.trim() ||
      typeof t.body !== "string" ||
      !t.body.trim()
    ) {
      return null;
    }
    steps.add(t.step);
  }
  if (steps.size !== 3) return null;
  return (value as DripTemplate[]).slice().sort((a, b) => a.step - b.step);
}

async function loadTemplates(sb: SupabaseClient): Promise<DripTemplate[]> {
  const { data, error } = await sb
    .from("outreach_templates")
    .select("step, subject, body")
    .order("step", { ascending: true });
  if (error || !data || data.length !== 3) return DRIP_TEMPLATES;
  const parsed = validTemplates(data);
  return parsed ?? DRIP_TEMPLATES;
}

type BlockEntry = { email: string; domain: string };

async function loadBlocklist(sb: SupabaseClient): Promise<BlockEntry[]> {
  const { data, error } = await sb.from("outreach_blocklist").select("email, domain");
  if (error || !data) return [];
  return (data as BlockEntry[]).map((r) => ({
    email: (r.email ?? "").toLowerCase(),
    domain: (r.domain ?? "").toLowerCase(),
  }));
}

function isBlocked(row: OutreachSchool, blocklist: BlockEntry[]): boolean {
  if (row.do_not_contact) return true;
  const email = row.contact_email.toLowerCase();
  const domain = (row.domain || email.split("@")[1] || "").toLowerCase();
  return blocklist.some(
    (b) =>
      (b.email !== "" && b.email === email) || (b.domain !== "" && b.domain === domain)
  );
}

async function sentTodayCount(sb: SupabaseClient, now: Date): Promise<number> {
  const startOfDayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const { count } = await sb
    .from("outreach_send_log")
    .select("id", { count: "exact", head: true })
    .eq("status", "sent")
    .gte("sent_at", startOfDayUtc.toISOString());
  return count ?? 0;
}

async function alreadySentStep(
  sb: SupabaseClient,
  schoolId: string,
  step: 1 | 2 | 3
): Promise<boolean> {
  const { count } = await sb
    .from("outreach_send_log")
    .select("id", { count: "exact", head: true })
    .eq("school_id", schoolId)
    .eq("step", step)
    .eq("status", "sent");
  return (count ?? 0) > 0;
}

type Draft = {
  schoolId: string;
  schoolName: string;
  to: string;
  step: 1 | 2 | 3;
  subject: string;
  body: string;
  row: OutreachSchool;
};

async function dueDrafts(
  sb: SupabaseClient,
  templates: DripTemplate[],
  now: Date,
  opts: { assignMissingSlots: boolean }
): Promise<{ drafts: Draft[]; error?: string; status?: number }> {
  const { schools, error } = await loadAllSchools(sb);
  if (error) return { drafts: [], error, status: 503 };
  const blocklist = await loadBlocklist(sb);
  const existingSlots = schools
    .map((s) => (s.next_send_at ? new Date(s.next_send_at) : null))
    .filter((d): d is Date => d !== null && !Number.isNaN(d.getTime()));
  const drafts: Draft[] = [];
  // Assign step-1 slots to queued rows that never got one (added
  // after the campaign started, or created before scheduling
  // existed). The slot is the next 7:30 AM local weekday, staggered
  // 4 minutes per already-scheduled slot in the same window.
  if (opts.assignMissingSlots) {
    for (const row of schools) {
      if (row.drip_step !== 0 || row.next_send_at || isCampaignTerminal(row.campaign_status)) {
        continue;
      }
      if (isBlocked(row, blocklist)) continue;
      const tz = row.timezone || "EST";
      const base = nextWeekday730(now, tz);
      const slot = new Date(base.getTime() + staggerMinutes(existingSlots, base) * 60 * 1000);
      existingSlots.push(slot);
      await sb
        .from("outreach_schools")
        .update({ next_send_at: slot.toISOString() })
        .eq("id", row.id);
      row.next_send_at = slot.toISOString();
    }
  }
  for (const row of schools) {
    if (isCampaignTerminal(row.campaign_status)) continue;
    if (isBlocked(row, blocklist)) continue;
    const step = nextDripStep(row.drip_step);
    if (step === null) continue;
    if (!row.next_send_at) continue; // slot not assigned yet; next run assigns it
    const at = new Date(row.next_send_at).getTime();
    if (Number.isNaN(at) || at > now.getTime()) continue;
    if (await alreadySentStep(sb, row.id, step)) continue; // dedup guard
    const template = templates.find((t) => t.step === step);
    if (!template) continue;
    const rendered = renderDripTemplate(template, row, {
      demoVideoUrl: demoVideoUrl(),
      partnerLink: partnerLink(),
    });
    drafts.push({
      schoolId: row.id,
      schoolName: row.name,
      to: row.contact_email,
      step,
      subject: rendered.subject,
      body: rendered.body,
      row,
    });
  }
  drafts.sort((a, b) => {
    const atA = a.row.next_send_at ? new Date(a.row.next_send_at).getTime() : 0;
    const atB = b.row.next_send_at ? new Date(b.row.next_send_at).getTime() : 0;
    return atA - atB;
  });
  return { drafts };
}

/**
 * The send engine, shared by POST (manual / cron-secret callers)
 * and GET ?scheduled=1 (Vercel Cron, which can only issue GET).
 * `isManual` bypasses the paused switch — a manual send is the
 * founder's explicit action; a scheduled run sends nothing while
 * the campaign is paused.
 */
async function executeSend(
  sb: SupabaseClient,
  templates: DripTemplate[],
  now: Date,
  isManual: boolean
) {
  const { state } = await loadCampaignState(sb);
  const scheduled = !isManual;
  if (scheduled && !state.running) {
    return NextResponse.json({
      ok: true,
      sent: 0,
      queued: 0,
      paused: true,
      note: "Campaign is paused — the scheduled sender did nothing. Press Start Campaign in the dashboard to resume.",
    });
  }
  const { drafts, error, status } = await dueDrafts(sb, templates, now, {
    assignMissingSlots: true,
  });
  if (error) {
    return NextResponse.json({ ok: false, sent: false, error }, { status: status ?? 503 });
  }
  const missing = missingMailConfig();
  if (missing.length > 0) {
    // No provider: everything stays queued, nothing is recorded as
    // sent, and drip_step does not advance. This is the honest
    // dry-run state — the founder wires a provider to go live.
    return NextResponse.json({
      ok: true,
      sent: 0,
      queued: drafts.length,
      drafts: drafts.map(({ row: _row, ...rest }) => rest),
      error:
        `No mail provider configured — set ${missing.join(" and ")} in Vercel to enable live sending. ${drafts.length} email${drafts.length === 1 ? " is" : "s are"} queued, none sent.`,
    });
  }
  const sentToday = await sentTodayCount(sb, now);
  const cap = state.daily_cap > 0 ? state.daily_cap : DAILY_SEND_CAP;
  let remaining = remainingDailyCap(sentToday, cap);
  const sent: { schoolId: string; schoolName: string; to: string; step: number; messageId: string }[] = [];
  const failed: { schoolId: string; schoolName: string; to: string; step: number; error: string }[] = [];
  const queued: { schoolId: string; schoolName: string; to: string; step: number }[] = [];
  for (const draft of drafts) {
    if (remaining <= 0) {
      queued.push({ schoolId: draft.schoolId, schoolName: draft.schoolName, to: draft.to, step: draft.step });
      continue;
    }
    const row = draft.row;
    const threadId = row.thread_message_id ?? undefined;
    const result = await sendOutreachEmail({
      to: draft.to,
      subject: draft.subject,
      body: draft.body,
      ...(draft.step > 1 && threadId
        ? { inReplyTo: threadId, references: threadId }
        : {}),
    });
    if (!result.sent) {
      // Provider refused (or vanished mid-run): log the failure,
      // leave the row exactly as it was — the same draft comes back
      // due on the next run.
      await sb.from("outreach_send_log").insert({
        school_id: row.id,
        step: draft.step,
        status: "failed",
        provider: result.provider ?? "",
        provider_response: result.reason,
      });
      failed.push({
        schoolId: draft.schoolId,
        schoolName: draft.schoolName,
        to: draft.to,
        step: draft.step,
        error: result.reason,
      });
      continue;
    }
    // Real send confirmed by a provider message ID: advance the drip.
    const nextStep = nextDripStep(draft.step);
    const tz = row.timezone || "EST";
    const stepSentAt =
      draft.step === 1 ? "step1_sent_at" : draft.step === 2 ? "step2_sent_at" : "step3_sent_at";
    const updates: Record<string, unknown> = {
      drip_step: row.drip_step + 1,
      campaign_status: campaignStatusAfterStep(draft.step),
      [stepSentAt]: now.toISOString(),
      thread_message_id: row.thread_message_id ?? result.messageId,
    };
    if (nextStep !== null) {
      const slot = nextStepSlot(now, daysUntilStep(nextStep as 2 | 3), tz);
      updates.next_send_at = slot.toISOString();
    } else {
      updates.next_send_at = null;
    }
    await sb.from("outreach_send_log").insert({
      school_id: row.id,
      step: draft.step,
      message_id: result.messageId,
      status: "sent",
      provider: result.provider,
      provider_response: "",
    });
    await sb.from("outreach_schools").update(updates).eq("id", row.id);
    sent.push({
      schoolId: draft.schoolId,
      schoolName: draft.schoolName,
      to: draft.to,
      step: draft.step,
      messageId: result.messageId,
    });
    remaining--;
  }
  return NextResponse.json({
    ok: true,
    sent: sent.length,
    failed: failed.length,
    queued: queued.length,
    sentList: sent,
    failedList: failed,
    queuedList: queued,
    dailyCap: cap,
    sentToday: sentToday + sent.length,
  });
}

export async function GET(req: NextRequest) {
  if (!isOutreachAuthorized(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Drip list isn't available — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment, and migration 0021 must be applied in Supabase.",
      },
      { status: 503 }
    );
  }
  // Vercel Cron can only issue GET requests, so the scheduled send
  // runs here too: GET /api/outreach/drip?scheduled=1 with the cron
  // secret (or the founder cookie) executes the send engine exactly
  // like POST, including the paused check. Without the flag this is
  // the dry-run list only.
  const scheduled = new URL(req.url).searchParams.get("scheduled") === "1";
  if (scheduled) {
    const templates = await loadTemplates(sb);
    return executeSend(sb, templates, new Date(), false);
  }
  const templates = await loadTemplates(sb);
  const { drafts, error, status } = await dueDrafts(sb, templates, new Date(), {
    assignMissingSlots: false,
  });
  if (error) {
    return NextResponse.json({ ok: false, error }, { status: status ?? 503 });
  }
  return NextResponse.json({
    ok: true,
    dryRun: true,
    sent: false,
    drafts: drafts.map(({ row: _row, ...rest }) => rest),
    note: "Dry-run list only — nothing was sent.",
  });
}

export async function POST(req: NextRequest) {
  if (!isOutreachAuthorized(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        sent: false,
        error:
          "Drip isn't available — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment, and migration 0021 must be applied in Supabase.",
      },
      { status: 503 }
    );
  }
  const isManual = req.headers.get("x-outreach-manual") === "1";
  let templates: DripTemplate[] = await loadTemplates(sb);
  try {
    const body = (await req.json()) as Record<string, unknown>;
    if (body?.templates !== undefined) {
      const parsed = validTemplates(body.templates);
      if (!parsed) {
        return NextResponse.json(
          { ok: false, error: "templates must be the 3 drip steps (1, 2, 3), each with a non-empty subject and body." },
          { status: 400 }
        );
      }
      templates = parsed;
    }
  } catch {
    // Empty / non-JSON body: fall through with the saved templates.
  }
  return executeSend(sb, templates, new Date(), isManual);
}
