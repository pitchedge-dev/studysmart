import { NextRequest, NextResponse } from "next/server";
import {
  campaignStatusAfterStep,
  canSendDripStep,
  demoVideoUrl,
  DRIP_TEMPLATES,
  isCampaignTerminal,
  nextDripStep,
  partnerLink,
  renderDripTemplate,
  validDripTemplates,
  type CampaignStatus,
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
import { validateOutreachEmail } from "@/lib/outreachValidator";
import {
  checkLinkLive,
  isOutreachAuthorized,
  launchGateReport,
  loadCampaignState,
  loadAllSchools,
  loadSavedTemplates,
  loadSuppressions,
  serviceRoleClient,
} from "@/lib/outreachServer";
import {
  clampSlotToLaunchFloor,
  followUpSlot,
  isBeforeLaunchFloor,
  isSuppressed,
  LAUNCH_LABEL,
  threadingHeaders,
  type Suppression,
} from "@/lib/outreachLaunch";
import {
  runDailyHealthCheckSafe,
  runScheduledCronJobs,
} from "@/lib/ai/dailyRun";
import type { SupabaseClient } from "@supabase/supabase-js";
import { ensurePilotSet, expireAccessCodes } from "@/lib/masterAccessCodesServer";

/**
 * /api/outreach/drip — 3-step email drip: dry-run list + send engine.
 *
 * GET  → the due drafts as JSON (dry-run list, nothing is sent):
 *         { ok, dryRun: true, sent: false, drafts: [...] }.
 *         Uses the SAVED templates from outreach_templates when the
 *         founder has edited them; otherwise the repo defaults.
 *         Auth: founder cookie, or the cron secret.
 *         GET ?scheduled=1 → runs the send engine (Vercel Cron can
 *         only issue GET requests, so the daily cron hits this URL).
 *
 * POST → sends the due drafts. Auth: founder cookie (manual send
 *         from the dashboard) or the cron secret (scheduled send).
 *         Body: { templates? (manual override), manual?: boolean }.
 *         Send "x-outreach-manual: 1" for a manual send from the
 *         dashboard; a plain cron-secret POST is a scheduled run.
 *
 * SCHEDULING — there is no per-timezone cron job (that would need a
 * scheduler per zone, which does not exist here). Instead:
 * - Vercel Cron hits GET /api/outreach/drip?scheduled=1 ONCE DAILY
 *   (see vercel.json — the Vercel Hobby plan only allows one cron
 *   per day). The route still works, just with coarser timing (a
 *   school's 7:30 AM slot is picked up at the next daily run).
 *   Either way the route computes who is due from the stored slots.
 * - DAILY AI HEALTH CHECK (Wave 24): the same daily cron invocation
 *   ALSO triggers the Daily AI Health Check across every section AI
 *   (lib/ai/dailyRun.ts runScheduledCronJobs). The check runs on
 *   EVERY invocation, unconditionally — even while the outreach
 *   campaign is on hold. The campaign-hold gate (executeSend's
 *   paused check) gates ONLY the email sending, never the health
 *   check: the check starts before the send engine runs, the two
 *   run concurrently, and a health-check failure never fails the
 *   cron invocation (it is logged and reported in the response's
 *   `healthCheck` summary). The run is persisted where
 *   /admin/ai-lab reads it.
 * - Each run computes who is due: a row is due when its
 *   next_send_at (a 7:30 AM local slot in the recipient's zone,
 *   weekdays only) has passed, the drip isn't finished, and the
 *   campaign isn't terminal for that row.
 * - Each run computes who is due: a row is due when its
 *   next_send_at (a 7:30 AM local slot in the recipient's zone,
 *   weekdays only) has passed, the drip isn't finished, and the
 *   campaign isn't terminal for that row.
 * - Step 1 slots are assigned when the campaign starts (and lazily
 *   for rows added later); step 2 is the Day-4 bump (step-1 + 3:
 *   Tue Jan 12 2027 cohort -> Fri Jan 15) and step 3 the Day-9 final
 *   (step-1 + 9: Thu Jan 21), each 7:30 AM local, weekend-rolled.
 *
 * LAUNCH GATES + DATE FLOOR (Wave 43 Job U) — no campaign email
 * sends, manual or scheduled, unless ALL of: (a) custom domain
 * wired, (b) owner clicked Start Campaign (running), (c) sender
 * configured — and never before Tue Jan 12 2027 7:30 AM
 * recipient-local. The scheduler stays armed gated: a run before
 * the floor or with a gate unmet sends nothing and names the
 * blocker. Dry-run is the default until every gate passes. The
 * partner + demo-video links are live-checked at send time; a
 * failed link blocks the run. Bounce/unsubscribe suppressions
 * (migration 0073) are honoured alongside the blocklist.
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
 * / pilot activated / paid). The terminal check is ALSO re-run
 * fresh immediately before each send (Wave 6): a reply or VIP
 * redemption marked after the run's draft list was built still
 * stops that send, and the remaining follow-ups stay cancelled.
 * drip_step advances ONLY after a real
 * provider response with a message ID. With no mail provider
 * configured the route returns the drafts as QUEUED and sends
 * nothing — never a fake send.
 *
 * THREADING — steps 2–3 carry In-Reply-To / References set to the
 * step-1 Message-ID (stored on the row), so they land in the same
 * thread in the recipient's inbox.
 *
 * NO-TEMPLATE GUARD (Dec 5) — nothing sends until the founder has
 * pasted their own demo email and saved it in the dashboard AND the
 * campaign is started. The repo defaults exist only so the dry-run
 * preview has something to show; the send engine refuses to use
 * them. A manual POST may still pass templates explicitly in its
 * body — that is the founder supplying the wording in the call
 * itself — but a scheduled run, and any send without saved or
 * supplied templates, sends nothing and says so plainly.
 *
 * NO-DEMO-VIDEO BLOCK (Dec 5) — the step-1 email names a
 * walkthrough video that does not exist yet
 * (OUTREACH_DEMO_VIDEO_URL is unset). Until that env var is set,
 * step-1 drafts are EXCLUDED from the send engine and from the
 * dry-run list, reported as blocked:"no-demo-video" — never sent
 * with a blank video line, and never with an invented URL. Steps
 * 2–3 do not reference the video and are unaffected. The block sits
 * after the no-template guard: with no saved wording nothing sends
 * at all, video or not.
 */

export const dynamic = "force-dynamic";

function notAuthed() {
  return NextResponse.json(
    { ok: false, error: "Sign in to the outreach dashboard first (founder passcode)." },
    { status: 401 }
  );
}

/**
 * The drip wording for this run: the founder's SAVED templates when
 * they exist (saved: true), otherwise the repo defaults for preview
 * only (saved: false — the send engine must refuse to use them).
 */
async function loadTemplates(
  sb: SupabaseClient
): Promise<{ templates: DripTemplate[]; saved: boolean }> {
  const { templates, saved } = await loadSavedTemplates(sb);
  if (saved && templates) return { templates, saved: true };
  return { templates: DRIP_TEMPLATES, saved: false };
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
  /** Wave 48 pre-send validator problems; non-empty = never sends. */
  validationProblems: string[];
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
  const { suppressions } = await loadSuppressions(sb);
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
      if (isSuppressed(row.contact_email, suppressions)) continue;
      const tz = row.timezone || "EST";
      // Never schedule before Tue Jan 12 2027 7:30 AM recipient-local:
      // a pre-launch run arms January slots, it does not send early.
      const base = clampSlotToLaunchFloor(nextWeekday730(now, tz), tz);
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
    if (isBlocked(row, blocklist)) continue;
    if (isSuppressed(row.contact_email, suppressions)) continue;
    const step = nextDripStep(row.drip_step);
    // Auto-stop guard (shared rule — see canSendDripStep): a
    // replied / pilot-activated / paid row never gets a draft, and
    // a stamped reply / activation stops the send even if the
    // status somehow lags.
    if (step === null || !canSendDripStep(row, step)) continue;
    if (!row.next_send_at) continue; // slot not assigned yet; next run assigns it
    const at = new Date(row.next_send_at).getTime();
    if (Number.isNaN(at) || at > now.getTime()) continue;
    // Hard date floor, re-checked per row: a slot somehow stamped
    // before Jan 12 7:30 AM recipient-local is never due early.
    if (isBeforeLaunchFloor(new Date(at), row.timezone || "EST")) continue;
    if (isBeforeLaunchFloor(now, row.timezone || "EST")) continue;
    if (await alreadySentStep(sb, row.id, step)) continue; // dedup guard
    const template = templates.find((t) => t.step === step);
    if (!template) continue;
    // Wave 73: every email carries the ONE school code (the 4
    // role codes are revealed on /schools-partner). Ensure the
    // pilot set + school code exist (idempotent, backfills).
    const pilot = await ensurePilotSet(sb, { schoolName: row.name,
      outreachSchoolId: row.id, domain: row.domain || null });
    const rendered = renderDripTemplate(template,
      { ...row, roleCodes: pilot.codes, schoolCode: pilot.schoolCode }, {
      demoVideoUrl: demoVideoUrl(),
      partnerLink: partnerLink(),
    });
    // Pre-Send Validator: unreplaced {{...}}, a missing/invalid
    // school code, or a leaked role code blocks this email.
    const validation = validateOutreachEmail({
      subject: rendered.subject,
      body: rendered.body,
      codes: pilot.codes ?? {},
      schoolCode: pilot.schoolCode ?? "",
    });
    drafts.push({
      schoolId: row.id,
      schoolName: row.name,
      to: row.contact_email,
      step,
      subject: rendered.subject,
      body: rendered.body,
      row,
      validationProblems: validation.problems,
    });
  }
  drafts.sort((a, b) => {
    const atA = a.row.next_send_at ? new Date(a.row.next_send_at).getTime() : 0;
    const atB = b.row.next_send_at ? new Date(b.row.next_send_at).getTime() : 0;
    return atA - atB;
  });
  return { drafts };
}

const NO_DEMO_VIDEO_NOTE =
  "Demo video not ready yet — step-1 emails are held until OUTREACH_DEMO_VIDEO_URL is set.";

/**
 * NO-DEMO-VIDEO BLOCK — split step-1 drafts out of a due list
 * while the walkthrough video URL is unset. The held drafts are
 * never sent, never counted as queued, and stay due (same slot,
 * same drip_step) so they go out once the video exists. Steps 2–3
 * pass through untouched — they do not reference the video.
 */
function excludeHeldStep1(drafts: Draft[]): { drafts: Draft[]; heldStep1: number } {
  if (demoVideoUrl().length > 0) return { drafts, heldStep1: 0 };
  const held = drafts.filter((d) => d.step === 1);
  return { drafts: drafts.filter((d) => d.step !== 1), heldStep1: held.length };
}

/**
 * The send engine, shared by POST (manual / cron-secret callers)
 * and GET ?scheduled=1 (Vercel Cron, which can only issue GET).
 * `isManual` bypasses the paused switch — a manual send is the
 * founder's explicit action; a scheduled run sends nothing while
 * the campaign is paused. `templatesSaved` is false until the
 * founder saves their own wording; without it (and without an
 * explicit templates override in the POST body) NOTHING sends —
 * the repo defaults are preview-only.
 */
async function executeSend(
  sb: SupabaseClient,
  templates: DripTemplate[],
  templatesSaved: boolean,
  now: Date,
  isManual: boolean,
  templatesOverride: boolean
) {
  const { state } = await loadCampaignState(sb);
  // LAUNCH GATES (Wave 43 Job U): manual sends no longer bypass the
  // gates. Gate (b) is the owner's Start Campaign click itself, so
  // "Send due now" while paused sends nothing — same as the cron.
  const gates = launchGateReport(state.running);
  if (!gates.canSend) {
    return NextResponse.json({
      ok: true,
      sent: 0,
      queued: 0,
      paused: !state.running,
      dryRun: true,
      gates: gates.gates,
      blockingGates: gates.blocking.map((g) => g.id),
      note: `${gates.summary} Scheduled launch: ${LAUNCH_LABEL}. Nothing was sent.`,
    });
  }
  void isManual;
  if (!templatesSaved && !templatesOverride) {
    // No founder wording yet: the defaults are preview-only, so
    // the engine sends nothing — not one email — until the demo
    // email is pasted and saved in the dashboard.
    return NextResponse.json({
      ok: true,
      sent: 0,
      queued: 0,
      blocked: "no-template",
      note: "No demo email template saved yet — paste your demo email in the dashboard template box and save it. Nothing was sent.",
    });
  }
  const { drafts: allDrafts, error, status } = await dueDrafts(sb, templates, now, {
    assignMissingSlots: true,
  });
  if (error) {
    return NextResponse.json({ ok: false, sent: false, error }, { status: status ?? 503 });
  }
  const { drafts, heldStep1 } = excludeHeldStep1(allDrafts);
  const videoBlock =
    heldStep1 > 0
      ? { blocked: "no-demo-video", heldStep1, note: NO_DEMO_VIDEO_NOTE }
      : null;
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
      ...(videoBlock ?? {}),
      error:
        `No mail provider configured — set ${missing.join(" and ")} in Vercel to enable live sending. ${drafts.length} email${drafts.length === 1 ? " is" : "s are"} queued, none sent.`,
    });
  }
  // Live-at-send-time link preflight: partner page + demo video must
  // both answer right now, or nothing sends pointing at a dead link.
  const [partnerCheck, videoCheck] = await Promise.all([
    checkLinkLive(partnerLink()),
    checkLinkLive(demoVideoUrl()),
  ]);
  if (!partnerCheck.passed || !videoCheck.passed) {
    return NextResponse.json({
      ok: true,
      sent: 0,
      queued: drafts.length,
      blocked: "link-check-failed",
      links: { partner: partnerCheck, demoVideo: videoCheck },
      note: `Link preflight failed — partner page: ${partnerCheck.detail} Demo video: ${videoCheck.detail} Nothing was sent.`,
    });
  }
  const sentToday = await sentTodayCount(sb, now);
  const cap = state.daily_cap > 0 ? state.daily_cap : DAILY_SEND_CAP;
  let remaining = remainingDailyCap(sentToday, cap);
  const sent: { schoolId: string; schoolName: string; to: string; step: number; messageId: string }[] = [];
  const failed: { schoolId: string; schoolName: string; to: string; step: number; error: string }[] = [];
  const queued: { schoolId: string; schoolName: string; to: string; step: number }[] = [];
  const stopped: { schoolId: string; schoolName: string; to: string; step: number; reason: string }[] = [];
  for (const draft of drafts) {
    if (remaining <= 0) {
      queued.push({ schoolId: draft.schoolId, schoolName: draft.schoolName, to: draft.to, step: draft.step });
      continue;
    }
    const row = draft.row;
    // AUTO-STOP RE-CHECK (Dec 5, Wave 6) — the draft list above
    // was built from a snapshot taken at run start. A reply (POST
    // /api/outreach/replied) or a VIP redemption (POST
    // /api/outreach/pilot-activated) marked AFTER that snapshot
    // must still stop this send, so the row is re-read fresh right
    // here, immediately before sending. If the row is now terminal
    // (replied / pilot_activated / paid), has a stamped reply /
    // activation, or is no longer due this step, the send is
    // SKIPPED: nothing is sent, nothing is logged as sent, and the
    // drip does not advance — the remaining follow-ups stay
    // cancelled (the marking endpoints already set drip_step = 3
    // and next_send_at = null). If the fresh read itself fails, the
    // send is skipped too: never send on a stale read — the draft
    // stays due and the next run tries again.
    const { data: freshRowData } = await sb
      .from("outreach_schools")
      .select("campaign_status, drip_step, replied_at, pilot_activated_at")
      .eq("id", row.id)
      .maybeSingle();
    const freshRow = freshRowData as {
      campaign_status?: CampaignStatus;
      drip_step?: number;
      replied_at?: string | null;
      pilot_activated_at?: string | null;
    } | null;
    if (
      !freshRow ||
      !canSendDripStep(
        {
          campaign_status: freshRow.campaign_status ?? row.campaign_status,
          drip_step: typeof freshRow.drip_step === "number" ? freshRow.drip_step : row.drip_step,
          replied_at: freshRow.replied_at ?? row.replied_at,
          pilot_activated_at: freshRow.pilot_activated_at ?? row.pilot_activated_at,
        },
        draft.step
      )
    ) {
      stopped.push({
        schoolId: draft.schoolId,
        schoolName: draft.schoolName,
        to: draft.to,
        step: draft.step,
        reason:
          "Contact replied or activated their pilot after this run's draft list was built — follow-up stopped, nothing sent.",
      });
      continue;
    }
    if (draft.validationProblems.length > 0) {
      stopped.push({
        schoolId: draft.schoolId,
        schoolName: draft.schoolName,
        to: draft.to,
        step: draft.step,
        reason: `Pre-send validator blocked this email: ${draft.validationProblems.join("; ")}`,
      });
      continue;
    }
    const result = await sendOutreachEmail({
      to: draft.to,
      subject: draft.subject,
      body: draft.body,
      ...threadingHeaders(draft.step, row.thread_message_id),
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
      // Anchor Day-4/Day-9 on the step-1 send so cohort dates stay
      // exact (Jan 12 -> Jan 15 -> Jan 21) even if a sweep ran late.
      const step1At =
        draft.step === 1
          ? now
          : row.step1_sent_at
            ? new Date(row.step1_sent_at)
            : null;
      const slot =
        step1At && !Number.isNaN(step1At.getTime())
          ? followUpSlot(step1At, nextStep as 2 | 3, tz)
          : nextStepSlot(now, daysUntilStep(nextStep as 2 | 3), tz);
      updates.next_send_at = clampSlotToLaunchFloor(slot, tz).toISOString();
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
    stopped: stopped.length,
    sentList: sent,
    failedList: failed,
    queuedList: queued,
    stoppedList: stopped,
    dailyCap: cap,
    sentToday: sentToday + sent.length,
    ...(videoBlock ?? {}),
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
  //
  // WAVE 24: the scheduled invocation ALSO runs the Daily AI Health
  // Check (runScheduledCronJobs starts the check unconditionally
  // before the send engine runs, so a paused campaign never skips
  // it — the paused gate inside executeSend stops only emails).
  const scheduled = new URL(req.url).searchParams.get("scheduled") === "1";
  if (scheduled) {
    const { templates, saved } = await loadTemplates(sb);
    return runScheduledCronJobs({
      runHealthCheck: async () => {
        // Wave 47: daily pilot-expiry sweep rides the one Hobby
        // cron (hourly sweep impossible on Hobby; redeem/read
        // checks enforce the exact 30-day boundary regardless).
        await expireAccessCodes(sb).catch(() => null);
        return runDailyHealthCheckSafe("cron");
      },
      sendDrip: () => executeSend(sb, templates, saved, new Date(), false, false),
    });
  }
  const { templates, saved } = await loadTemplates(sb);
  const { drafts: allDrafts, error, status } = await dueDrafts(sb, templates, new Date(), {
    assignMissingSlots: false,
  });
  if (error) {
    return NextResponse.json({ ok: false, error }, { status: status ?? 503 });
  }
  const { drafts, heldStep1 } = excludeHeldStep1(allDrafts);
  return NextResponse.json({
    ok: true,
    dryRun: true,
    sent: false,
    templatesSaved: saved,
    drafts: drafts.map(({ row: _row, ...rest }) => rest),
    ...(heldStep1 > 0 ? { blocked: "no-demo-video", heldStep1 } : {}),
    note:
      (saved
        ? "Dry-run list only — nothing was sent."
        : "Dry-run list only — nothing was sent. These drafts use the default wording; save your own demo email template before anything can send.") +
      (heldStep1 > 0 ? ` ${NO_DEMO_VIDEO_NOTE}` : ""),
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
  const { templates: savedTemplates, saved } = await loadTemplates(sb);
  let templates: DripTemplate[] = savedTemplates;
  let templatesOverride = false;
  try {
    const body = (await req.json()) as Record<string, unknown>;
    if (body?.templates !== undefined) {
      const parsed = validDripTemplates(body.templates);
      if (!parsed) {
        return NextResponse.json(
          { ok: false, error: "templates must be the 3 drip steps (1, 2, 3), each with a non-empty subject and body." },
          { status: 400 }
        );
      }
      templates = parsed;
      templatesOverride = true;
    }
  } catch {
    // Empty / non-JSON body: fall through with the saved templates.
  }
  return executeSend(sb, templates, saved, new Date(), isManual, templatesOverride);
}
