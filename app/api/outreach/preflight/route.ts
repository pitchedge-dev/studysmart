import { NextRequest, NextResponse } from "next/server";
import {
  demoVideoUrl,
  DRIP_TEMPLATES,
  partnerLink,
  renderDripTemplate,
} from "@/lib/outreach";
import { isOutreachAuthed } from "@/lib/outreachAuth";
import { missingMailConfig, sendOutreachEmail } from "@/lib/outreachMail";
import {
  auditContacts,
  auditRenderedTemplates,
  earliestLaunchUtc,
  LAUNCH_LABEL,
  msUntilLaunch,
  unresolvedPlaceholders,
  type AuditContact,
} from "@/lib/outreachLaunch";
import {
  checkLinkLive,
  launchGateReport,
  loadAllSchools,
  loadCampaignState,
  loadSavedTemplates,
  loadSuppressions,
  serviceRoleClient,
} from "@/lib/outreachServer";
import { ensurePilotSet } from "@/lib/masterAccessCodesServer";

/**
 * /api/outreach/preflight — launch pre-flight banner data + the
 * "Send Test Email to Myself" action (Wave 43 Job U).
 *
 * GET (founder cookie) → everything the banner shows, all real:
 *   launch label + countdown target, the three gates with plain
 *   details, verified-contact audit counted from tracker rows,
 *   template status (saved wording + placeholder dry-run over every
 *   tracker contact), partner/demo-video links LIVE-checked at
 *   request time (Passed/Failed, never hardcoded), suppression
 *   store readiness, and the Vercel Hobby one-cron limit in plain
 *   words. Nothing is sent by GET.
 *
 * POST (founder cookie) { ownerEmail, dryRun? } → renders Email 1
 *   for a sample tracker contact and sends it ONLY to the owner
 *   address entered in the admin (subject prefixed [TEST]). It can
 *   never email a school: the recipient is the entered address, and
 *   an entered address that matches a tracker contact is refused.
 *   With no sender configured it explains plainly and sends
 *   nothing. dryRun:true returns the rendered preview and sends
 *   nothing (the test path). This is the owner's own test inbox, so
 *   the Jan 12 campaign floor does not apply to it — it is not a
 *   campaign send and touches no tracker row, ledger or drip state.
 */

export const dynamic = "force-dynamic";

function notAuthed() {
  return NextResponse.json(
    { ok: false, error: "Sign in to the outreach dashboard first (founder passcode)." },
    { status: 401 }
  );
}

const PLATFORM_LIMIT =
  "Vercel Hobby allows one cron per day (12:30 UTC = 7:30 AM Eastern). Slots are pre-assigned at 7:30 AM recipient-local with 4-minute spacing and a 45/day cap, but the daily sweep picks up CST/MST/PST slots at the next run, not at 7:30 AM local that day. Exact per-zone timing needs Vercel Pro hourly crons or an external hourly scheduler.";

export async function GET(req: NextRequest) {
  if (!isOutreachAuthed(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Pre-flight isn't available — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment.",
      },
      { status: 503 }
    );
  }
  const now = new Date();
  const { state } = await loadCampaignState(sb);
  const gates = launchGateReport(state.running);
  const { schools, error } = await loadAllSchools(sb);
  const { templates: savedTemplates, saved } = await loadSavedTemplates(sb);
  const templates = saved && savedTemplates ? savedTemplates : DRIP_TEMPLATES;
  // Wave 47: ensure each school's pilot set, render with real codes.
  const pilotBySchool = new Map<string, AuditContact["roleCodes"]>();
  const schoolCodeBySchool = new Map<string, string>();
  for (const row of schools) {
    if (pilotBySchool.has(row.name)) continue;
    const pilot = await ensurePilotSet(sb, { schoolName: row.name,
      outreachSchoolId: row.id, domain: row.domain || null });
    pilotBySchool.set(row.name, pilot.codes);
    schoolCodeBySchool.set(row.name, pilot.schoolCode ?? "");
  }
  const contacts: AuditContact[] = schools.map((row) => ({
    schoolName: row.name,
    contactName: row.contact_name,
    firstName: row.first_name,
    role: row.role,
    email: row.contact_email,
    timezone: row.timezone || "EST",
    region: row.region,
    vipCode: row.vip_code,
    sourceUrl: row.source_url,
    roleCodes: pilotBySchool.get(row.name),
    schoolCode: schoolCodeBySchool.get(row.name) ?? "",
  }));
  const audit = auditContacts(contacts, []);
  const renderAudit = auditRenderedTemplates(contacts, templates, {
    partnerLink: partnerLink(),
    demoVideoUrl: demoVideoUrl(),
  });
  const [partnerCheck, videoCheck] = await Promise.all([
    checkLinkLive(partnerLink()),
    checkLinkLive(demoVideoUrl()),
  ]);
  const { suppressions, tableReady } = await loadSuppressions(sb);
  const verifiedContacts =
    audit.contacts -
    audit.blankEmail -
    audit.invalidEmail -
    audit.duplicateEmails.length;
  return NextResponse.json({
    ok: true,
    launch: {
      label: LAUNCH_LABEL,
      earliestUtc: earliestLaunchUtc().toISOString(),
      msUntilLaunch: msUntilLaunch(now),
      running: state.running,
    },
    gates: gates.gates,
    blockingGates: gates.blocking.map((g) => g.id),
    canSend: gates.canSend,
    dryRun: gates.dryRun,
    gateSummary: gates.summary,
    contacts: {
      total: audit.contacts,
      verified: Math.max(0, verifiedContacts),
      schoolsCovered: audit.schoolsCovered,
      distinctVipCodes: audit.distinctVipCodes,
      duplicateEmails: audit.duplicateEmails.length,
      invalidEmail: audit.invalidEmail,
      invalidTimezone: audit.invalidTimezone,
      blankRegion: audit.blankRegion,
      riversPresent: audit.riversPresent,
      timezoneCounts: audit.timezoneCounts,
      ...(error ? { trackerError: error } : {}),
    },
    templates: {
      saved,
      status: saved
        ? "Saved wording in outreach_templates (steps 1-3)."
        : "No saved wording yet — repo defaults shown for preview only; sends stay blocked.",
      rendersChecked: renderAudit.rendersChecked,
      rendersWithPlaceholders: renderAudit.rendersWithPlaceholders,
      placeholderTags: renderAudit.placeholderTags,
      rendersWithBlankRequired: renderAudit.rendersWithBlankRequired,
    },
    links: {
      partner: partnerCheck,
      demoVideo: videoCheck,
    },
    sender: {
      configured: missingMailConfig().length === 0,
      missing: missingMailConfig(),
    },
    suppressions: {
      tableReady,
      count: suppressions.length,
      note: tableReady
        ? "Bounce/unsubscribe suppression store is live."
        : "Migration 0063 not applied yet — suppression store missing; blocklist + do-not-contact still guard sends. Apply 0063 before launch.",
    },
    platformLimit: PLATFORM_LIMIT,
  });
}

export async function POST(req: NextRequest) {
  if (!isOutreachAuthed(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) {
    return NextResponse.json(
      { ok: false, error: "Test email isn't available — SUPABASE_SERVICE_ROLE_KEY isn't set." },
      { status: 503 }
    );
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Request body must be JSON." }, { status: 400 });
  }
  const ownerEmail =
    typeof body.ownerEmail === "string" ? body.ownerEmail.trim().toLowerCase() : "";
  const dryRun = body.dryRun === true;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
    return NextResponse.json(
      { ok: false, error: "Enter your own email address — the test goes only to the address you enter here." },
      { status: 400 }
    );
  }
  const { schools } = await loadAllSchools(sb);
  // Never email a school from this endpoint, even by typo: an entered
  // address that is a tracker contact is refused outright.
  if (schools.some((row) => row.contact_email.trim().toLowerCase() === ownerEmail)) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "That address is a school contact in the tracker — test emails go only to your own inbox, never to a school.",
      },
      { status: 400 }
    );
  }
  const sample = schools.find((row) => row.first_name && row.vip_code) ?? schools[0];
  if (!sample) {
    return NextResponse.json(
      { ok: false, error: "No tracker contact to use as the sample — import contacts first." },
      { status: 409 }
    );
  }
  const { templates: savedTemplates, saved } = await loadSavedTemplates(sb);
  const template = (saved && savedTemplates ? savedTemplates : DRIP_TEMPLATES).find(
    (t) => t.step === 1
  );
  if (!template) {
    return NextResponse.json({ ok: false, error: "Email 1 template is missing." }, { status: 409 });
  }
  const rendered = renderDripTemplate(template, sample, {
    partnerLink: partnerLink(),
    demoVideoUrl: demoVideoUrl(),
  });
  const unresolved = [
    ...unresolvedPlaceholders(rendered.subject),
    ...unresolvedPlaceholders(rendered.body),
  ];
  const preview = {
    to: ownerEmail,
    sampleSchool: sample.name,
    sampleContact: sample.contact_name || sample.contact_email,
    subject: `[TEST] ${rendered.subject}`,
    body: rendered.body,
    unresolvedPlaceholders: unresolved,
    templatesSaved: saved,
  };
  if (dryRun) {
    return NextResponse.json({
      ok: true,
      dryRun: true,
      sent: false,
      preview,
      note: "Dry-run preview only — nothing was sent.",
    });
  }
  const missing = missingMailConfig();
  if (missing.length > 0) {
    return NextResponse.json({
      ok: true,
      dryRun: true,
      sent: false,
      preview,
      error: `No mail sender configured — set ${missing.join(" and ")} in Vercel first. Nothing was sent; the preview above is exactly what would go to ${ownerEmail}.`,
    });
  }
  const result = await sendOutreachEmail({
    to: ownerEmail,
    subject: preview.subject,
    body: preview.body,
  });
  if (!result.sent) {
    return NextResponse.json({
      ok: false,
      sent: false,
      preview,
      error: result.reason,
    });
  }
  return NextResponse.json({
    ok: true,
    sent: true,
    to: ownerEmail,
    sampleSchool: sample.name,
    messageId: result.messageId,
    note: `Test email sent to ${ownerEmail} only (sample contact: ${sample.name}). No school was emailed.`,
  });
}
