/**
 * Outreach launch prep — pure logic (Wave 43 Job U, Dec 12 2026).
 *
 * The Jan 12 2027 launch, as pure functions with no network, no
 * database and NO sender: this module can never send an email. It
 * holds the hard date floor, the three launch gates, the Email-1
 * cohort planner, the per-contact-step idempotency ledger rules,
 * bounce/unsubscribe suppression, threading headers, the contact
 * audit and the rendered-template placeholder audit. The drip route
 * (app/api/outreach/drip) and the pre-flight route
 * (app/api/outreach/preflight) wire these rules to real rows; the
 * tests (lib/outreachLaunch.test.ts) pin them with mocked data.
 *
 * OWNER RULES ENCODED HERE (Dec 12):
 * - Email 1 starts Tue Jan 12 2027, 7:30 AM recipient-local, spaced
 *   3–5 minutes (4), capped 40–50/day (45), weekdays only, rolling
 *   to later weekdays; time-zone waves run EST → CST → MST → PST.
 * - Email 2 is the Day-4 bump: the Jan 12 cohort gets it Fri
 *   Jan 15 (step-1 local date + 3 calendar days, weekend-rolled).
 * - Email 3 is the Day-9 final: the Jan 12 cohort gets it Thu
 *   Jan 21 (step-1 local date + 9 calendar days, weekend-rolled).
 * - NEVER send before Tue Jan 12 2027 7:30 AM recipient-local,
 *   under any clock — the floor below is checked in the planner,
 *   in slot assignment and again immediately before every send.
 * - GATES, all three required before any campaign send:
 *   (a) custom domain bought + wired, (b) owner clicks
 *   Start Campaign, (c) RESEND_API_KEY + OUTREACH_FROM_EMAIL set.
 *   The scheduler stays armed while a gate is unmet: Jan 12 arriving
 *   with a gate unmet means NO send, and the banner names the
 *   blocking gate. Dry-run is the default until every gate passes.
 * - Auto-stop: a reply or a pilot redemption cancels every remaining
 *   follow-up; a bounce or unsubscribe suppresses the address
 *   forever (never resent).
 * - Idempotency: one ledger entry per (contact, step) — a step that
 *   already has a 'sent' ledger row is never sent again.
 *
 * VERCEL HOBBY LIMIT (honest): one cron per day (vercel.json runs
 * the drip at 12:30 UTC daily = 7:30 AM Eastern). There is no
 * per-zone or per-slot cron on the free plan, so a CST/MST/PST
 * 7:30 AM local slot is picked up at the NEXT daily run, not at
 * 7:30 AM local that day, and the 4-minute spacing is the assigned
 * slot spacing, not a guaranteed wall-clock gap between provider
 * calls inside one daily sweep. Closest compliant design on Hobby:
 * slots are pre-assigned exactly (planner below), the daily sweep
 * sends everything due up to the 45/day cap in slot order, and the
 * remainder rolls to the next weekday sweep. Exact 7:30-local
 * delivery in every zone needs Vercel Pro (hourly crons) or an
 * external scheduler hitting the same endpoint hourly — neither is
 * wired, and nothing here pretends otherwise.
 */

import {
  canSendDripStep,
  isOutreachTimezone,
  renderDripTemplate,
  OUTREACH_TIMEZONE_IANA,
  type CampaignStatus,
  type DripTemplate,
  type OutreachTimezone,
} from "./outreach";
import {
  DAILY_SEND_CAP,
  localParts,
  nextStepSlot,
  PACING_MINUTES,
  zonedTimeToUtc,
} from "./outreachSchedule";

// ---------------------------------------------------------------------------
// Hard date floor — Tue Jan 12 2027, 7:30 AM recipient-local.
// ---------------------------------------------------------------------------

export const LAUNCH_YEAR = 2027;
export const LAUNCH_MONTH = 0; // January, 0-based like Date
export const LAUNCH_DAY = 12;
export const LAUNCH_LABEL = "Tue Jan 12, 2027, 7:30 AM recipient-local";

/** IANA zone for a campaign label; unknown labels fall back to EST
 *  (the import default), never to a guessed zone. */
export function ianaForLabel(label: string | null | undefined): string {
  return isOutreachTimezone(label)
    ? OUTREACH_TIMEZONE_IANA[label as OutreachTimezone]
    : OUTREACH_TIMEZONE_IANA.EST;
}

/** The earliest instant a campaign email may go to a recipient in
 *  `timezoneLabel`: Jan 12 2027 7:30 AM in their own zone. */
export function launchFloorUtc(timezoneLabel: string | null | undefined): Date {
  return zonedTimeToUtc(
    LAUNCH_YEAR,
    LAUNCH_MONTH,
    LAUNCH_DAY,
    7,
    30,
    ianaForLabel(timezoneLabel)
  );
}

/** The earliest launch instant anywhere (EST wave, 12:30 UTC). */
export function earliestLaunchUtc(): Date {
  return launchFloorUtc("EST");
}

/** True when `at` is before the recipient-local launch floor. */
export function isBeforeLaunchFloor(
  at: Date,
  timezoneLabel: string | null | undefined
): boolean {
  return at.getTime() < launchFloorUtc(timezoneLabel).getTime();
}

/**
 * Clamp a proposed slot to the launch floor: a slot before
 * Jan 12 7:30 AM recipient-local moves to the floor itself. Used by
 * every slot-assignment path so a pre-launch Start Campaign arms
 * January slots instead of sending in December.
 */
export function clampSlotToLaunchFloor(
  slot: Date,
  timezoneLabel: string | null | undefined
): Date {
  const floor = launchFloorUtc(timezoneLabel);
  return slot.getTime() < floor.getTime() ? floor : slot;
}

/** Milliseconds until the EST launch wave (negative once passed). */
export function msUntilLaunch(now: Date): number {
  return earliestLaunchUtc().getTime() - now.getTime();
}

// ---------------------------------------------------------------------------
// Launch gates (a) custom domain, (b) owner Start, (c) sender config.
// ---------------------------------------------------------------------------

export type LaunchGateId = "custom-domain" | "owner-start" | "sender-config";

export type LaunchGate = {
  id: LaunchGateId;
  label: string;
  passed: boolean;
  /** Plain-language state, shown verbatim in the pre-flight banner. */
  detail: string;
};

export type LaunchGateInput = {
  /** Hostname of the wired custom domain, or null when none is wired. */
  customDomain: string | null;
  /** outreach_campaign_state.running — the owner clicked Start. */
  ownerStarted: boolean;
  /** Missing mail env vars (lib/outreachMail missingMailConfig). */
  missingMailConfig: string[];
};

export type LaunchGateReport = {
  gates: LaunchGate[];
  /** Gates still blocking a send, in gate order. */
  blocking: LaunchGate[];
  /** True only when every gate passes. */
  canSend: boolean;
  /** Dry-run stays ON until every gate passes. */
  dryRun: boolean;
  /** One plain sentence naming every blocking gate (banner + logs). */
  summary: string;
};

/**
 * Evaluate the three launch gates. The scheduler is ARMED gated:
 * this report is recomputed on every run, so Jan 12 arriving with a
 * gate unmet yields canSend=false and a summary naming the blocker —
 * never a send, never a silent skip.
 */
export function evaluateLaunchGates(input: LaunchGateInput): LaunchGateReport {
  const gates: LaunchGate[] = [
    {
      id: "custom-domain",
      label: "Custom domain bought + wired",
      passed: Boolean(input.customDomain),
      detail: input.customDomain
        ? `Custom domain wired: ${input.customDomain}.`
        : "No custom domain wired yet — buy the domain, add it in Vercel, point DNS at it, and set NEXT_PUBLIC_SITE_URL (or OUTREACH_CUSTOM_DOMAIN) to it. The vercel.app address does not count.",
    },
    {
      id: "owner-start",
      label: "Owner clicks Start Campaign",
      passed: input.ownerStarted,
      detail: input.ownerStarted
        ? "Start Campaign has been clicked — the scheduler is armed."
        : "Start Campaign has not been clicked — the scheduler is armed but gated, and sends nothing.",
    },
    {
      id: "sender-config",
      label: "Mail sender configured (RESEND_API_KEY + OUTREACH_FROM_EMAIL)",
      passed: input.missingMailConfig.length === 0,
      detail:
        input.missingMailConfig.length === 0
          ? "RESEND_API_KEY and OUTREACH_FROM_EMAIL are set."
          : `Sender not configured — set ${input.missingMailConfig.join(" and ")} in Vercel. Until then every email stays queued, never sent.`,
    },
  ];
  const blocking = gates.filter((g) => !g.passed);
  const canSend = blocking.length === 0;
  return {
    gates,
    blocking,
    canSend,
    dryRun: !canSend,
    summary: canSend
      ? "All launch gates pass — campaign sends may go out on schedule."
      : `No campaign email will send — blocked by: ${blocking
          .map((g) => g.label)
          .join("; ")}. Dry-run stays on.`,
  };
}

/**
 * The wired custom domain, from env, or null. Explicit
 * OUTREACH_CUSTOM_DOMAIN wins; otherwise NEXT_PUBLIC_SITE_URL counts
 * only when its host is a real custom domain — the default
 * *.vercel.app address and localhost never count, so the gate cannot
 * pass by accident before the domain is bought and wired.
 */
export function customDomainFromEnv(
  env: Record<string, string | undefined>
): string | null {
  const explicit = (env.OUTREACH_CUSTOM_DOMAIN ?? "").trim().toLowerCase();
  if (explicit) {
    const host = explicit.replace(/^https?:\/\//, "").split("/")[0];
    if (host && host.includes(".") && !host.endsWith(".vercel.app")) return host;
    return null;
  }
  const site = (env.NEXT_PUBLIC_SITE_URL ?? "").trim();
  if (!site) return null;
  try {
    const host = new URL(site).hostname.toLowerCase();
    if (!host.includes(".")) return null;
    if (host.endsWith(".vercel.app") || host === "localhost") return null;
    return host;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Cohort planner — Email 1 slots, then Day-4 / Day-9 follow-ups.
// ---------------------------------------------------------------------------

export type LaunchContact = {
  id: string;
  email: string;
  timezone: string;
};

export type PlannedSend = {
  contactId: string;
  email: string;
  timezone: string;
  step: 1 | 2 | 3;
  /** Assigned slot (UTC instant). */
  slot: Date;
  /** 0-based weekday cohort index for Email 1 (0 = Jan 12). */
  cohortDay: number;
};

const WAVE_ORDER: Record<string, number> = { EST: 0, CST: 1, MST: 2, PST: 3 };

/** Wave rank for a label (EST first … PST last; unknown = EST wave). */
export function waveRank(timezoneLabel: string): number {
  return WAVE_ORDER[timezoneLabel] ?? 0;
}

/** The weekday dates of the launch roll, starting Tue Jan 12 2027.
 *  Returns local calendar dates as {year, month, day}. */
export function launchWeekdays(count: number): { year: number; month: number; day: number }[] {
  const out: { year: number; month: number; day: number }[] = [];
  let cursor = { year: LAUNCH_YEAR, month: LAUNCH_MONTH, day: LAUNCH_DAY };
  while (out.length < count) {
    // Noon UTC keeps the calendar date stable for weekday math.
    const probe = new Date(Date.UTC(cursor.year, cursor.month, cursor.day, 12));
    const wd = probe.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push({ ...cursor });
    const next = new Date(Date.UTC(cursor.year, cursor.month, cursor.day + 1, 12));
    cursor = { year: next.getUTCFullYear(), month: next.getUTCMonth(), day: next.getUTCDate() };
  }
  return out;
}

/**
 * Plan Email-1 slots for a contact list.
 *
 * Policy (pinned by tests): contacts are ordered by time-zone wave
 * EST → CST → MST → PST (stable within a wave, input order kept),
 * then filled into weekday cohorts of at most `dailyCap` (45)
 * starting Tue Jan 12 2027. Within one zone on one day, slots start
 * at 7:30 AM recipient-local and space PACING_MINUTES (4) apart —
 * inside the owner's 3–5 minute rule. No slot is ever before the
 * recipient-local launch floor, and no slot falls on a weekend.
 *
 * Honest consequence of wave-fill + a 45/day cap: with ~227 EST
 * contacts the EST wave alone fills the first five weekdays, so
 * later waves start later in January. The cap is global (one sender),
 * never per-zone, so the daily total can never exceed 45.
 */
export function planEmail1Schedule(
  contacts: LaunchContact[],
  opts?: { dailyCap?: number; pacingMinutes?: number }
): PlannedSend[] {
  const cap = Math.min(50, Math.max(40, opts?.dailyCap ?? DAILY_SEND_CAP));
  const pacing = Math.min(5, Math.max(3, opts?.pacingMinutes ?? PACING_MINUTES));
  const ordered = contacts
    .map((c, i) => ({ c, i }))
    .sort((a, b) => waveRank(a.c.timezone) - waveRank(b.c.timezone) || a.i - b.i)
    .map((x) => x.c);
  const cohortCount = Math.max(1, Math.ceil(ordered.length / cap));
  const days = launchWeekdays(cohortCount);
  // Per (cohortDay, zone) counter drives the 7:30 + n*pacing spacing.
  const zoneCounters = new Map<string, number>();
  return ordered.map((contact, index) => {
    const cohortDay = Math.floor(index / cap);
    const date = days[cohortDay];
    const zone = isOutreachTimezone(contact.timezone) ? contact.timezone : "EST";
    const key = `${cohortDay}:${zone}`;
    const n = zoneCounters.get(key) ?? 0;
    zoneCounters.set(key, n + 1);
    const base = zonedTimeToUtc(
      date.year,
      date.month,
      date.day,
      7,
      30,
      ianaForLabel(zone)
    );
    const slot = clampSlotToLaunchFloor(
      new Date(base.getTime() + n * pacing * 60 * 1000),
      zone
    );
    return {
      contactId: contact.id,
      email: contact.email,
      timezone: zone,
      step: 1 as const,
      slot,
      cohortDay,
    };
  });
}

/**
 * Follow-up slot from the STEP-1 slot: Email 2 at step-1 local
 * date + 3 (Day 4 — Jan 12 cohort → Fri Jan 15), Email 3 at
 * step-1 local date + 9 (Day 9 — Jan 12 cohort → Thu Jan 21), each
 * 7:30 AM recipient-local, pushed past weekends. Anchoring on
 * step 1 (not on whenever step 2 actually went out) keeps the
 * cohort dates exact even if a daily sweep runs late.
 */
export function followUpSlot(
  step1Slot: Date,
  step: 2 | 3,
  timezoneLabel: string
): Date {
  return nextStepSlot(step1Slot, step === 2 ? 3 : 9, ianaForLabel(timezoneLabel));
}

/** Full 3-step plan for a contact list (Email 1 + Day 4 + Day 9). */
export function planLaunchSchedule(
  contacts: LaunchContact[],
  opts?: { dailyCap?: number; pacingMinutes?: number }
): PlannedSend[] {
  const step1 = planEmail1Schedule(contacts, opts);
  const out: PlannedSend[] = [];
  for (const p of step1) {
    out.push(p);
    out.push({
      ...p,
      step: 2,
      slot: followUpSlot(p.slot, 2, p.timezone),
    });
    out.push({
      ...p,
      step: 3,
      slot: followUpSlot(p.slot, 3, p.timezone),
    });
  }
  return out.sort((a, b) => a.slot.getTime() - b.slot.getTime());
}

// ---------------------------------------------------------------------------
// Auto-stop, suppression, idempotency, threading.
// ---------------------------------------------------------------------------

export type SuppressionReason = "bounce" | "unsubscribe" | "blocklist" | "do-not-contact";

export type Suppression = { email: string; reason: SuppressionReason };

/** True when an address is suppressed (bounce / unsubscribe /
 *  blocklist / do-not-contact) — suppressed addresses are never
 *  emailed again, at any step. Case-insensitive exact email match. */
export function isSuppressed(email: string, suppressions: Suppression[]): boolean {
  const key = email.trim().toLowerCase();
  return suppressions.some((s) => s.email.trim().toLowerCase() === key);
}

/**
 * The full pre-send decision for one contact-step, combining every
 * stop rule in one place so the planner, the dry-run list and the
 * send engine can never disagree. Returns the plain reason a send
 * is stopped, or null when it may go out (gates + floor are checked
 * separately by the caller, immediately before sending).
 */
export function sendStopReason(input: {
  campaignStatus: CampaignStatus;
  dripStep: number;
  repliedAt?: string | null;
  pilotActivatedAt?: string | null;
  doNotContact?: boolean;
  email: string;
  suppressions: Suppression[];
  step: 1 | 2 | 3;
  ledger: SendLedgerEntry[];
}): string | null {
  if (input.doNotContact) return "do-not-contact";
  if (isSuppressed(input.email, input.suppressions)) return "suppressed";
  if (
    !canSendDripStep(
      {
        campaign_status: input.campaignStatus,
        drip_step: input.dripStep,
        replied_at: input.repliedAt ?? null,
        pilot_activated_at: input.pilotActivatedAt ?? null,
      },
      input.step
    )
  ) {
    return "auto-stop";
  }
  if (ledgerHasSent(input.ledger, input.email, input.step)) {
    return "already-sent";
  }
  return null;
}

/** One row of the per-contact-step send ledger
 *  (public.outreach_send_log). Only status 'sent' proves a send. */
export type SendLedgerEntry = {
  email: string;
  step: 1 | 2 | 3;
  status: "sent" | "failed" | "queued";
  messageId?: string | null;
};

/** Idempotency key for one contact-step. */
export function ledgerKey(email: string, step: 1 | 2 | 3): string {
  return `${email.trim().toLowerCase()}#${step}`;
}

/** True when the ledger already proves this contact-step was sent. */
export function ledgerHasSent(
  ledger: SendLedgerEntry[],
  email: string,
  step: 1 | 2 | 3
): boolean {
  const key = ledgerKey(email, step);
  return ledger.some(
    (e) => e.status === "sent" && ledgerKey(e.email, e.step) === key
  );
}

/**
 * Dedupe a draft list against the ledger and within itself: the
 * first draft per (contact, step) wins, later duplicates and
 * already-sent steps are dropped. This is the code-level twin of
 * the partial unique index in migration 0073.
 */
export function dedupeDrafts<T extends { email: string; step: 1 | 2 | 3 }>(
  drafts: T[],
  ledger: SendLedgerEntry[]
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const draft of drafts) {
    const key = ledgerKey(draft.email, draft.step);
    if (seen.has(key)) continue;
    seen.add(key);
    if (ledgerHasSent(ledger, draft.email, draft.step)) continue;
    out.push(draft);
  }
  return out;
}

/**
 * Threading headers for a drip step. Steps 2–3 reply in the step-1
 * thread: In-Reply-To and References both carry the step-1
 * Message-ID, and nothing else. Step 1 starts the thread (no
 * headers). A missing step-1 Message-ID yields no headers rather
 * than an invented one — the email still sends, unthreaded.
 */
export function threadingHeaders(
  step: 1 | 2 | 3,
  threadMessageId: string | null | undefined
): { inReplyTo?: string; references?: string } {
  if (step === 1) return {};
  const id = (threadMessageId ?? "").trim();
  if (!id) return {};
  return { inReplyTo: id, references: id };
}

// ---------------------------------------------------------------------------
// Contact audit + rendered-template placeholder audit (pure).
// ---------------------------------------------------------------------------

export type AuditContact = {
  schoolName: string;
  contactName: string;
  firstName: string;
  role: string;
  email: string;
  timezone: string;
  region: string;
  vipCode: string;
  /** Wave 73 one school code (blank = render audit flags it). */
  schoolCode?: string;
  sourceUrl: string;
  roleCodes?: { student: string; teacher: string;
                admin: string; tech: string };
};

export type ContactAudit = {
  contacts: number;
  schoolsCovered: number;
  blankFirstName: number;
  blankSchoolName: number;
  blankRole: number;
  blankEmail: number;
  invalidEmail: number;
  invalidTimezone: number;
  blankRegion: number;
  blankVipCode: number;
  duplicateEmails: string[];
  /** VIP codes shared by more than one SCHOOL (per-school sharing
   *  across that school's contacts is by design; cross-school
   *  sharing would unlock the wrong school's pilot). */
  vipCodesAcrossSchools: string[];
  distinctVipCodes: number;
  riversPresent: boolean;
  timezoneCounts: Record<string, number>;
  contactlessSchools: string[];
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Audit a contact list against the 150-school list. Pure counting —
 * nothing is invented, fixed or dropped here; the report says
 * exactly what the data holds.
 */
export function auditContacts(
  contacts: AuditContact[],
  schoolListNames: string[]
): ContactAudit {
  const emailCounts = new Map<string, number>();
  const vipSchools = new Map<string, Set<string>>();
  const timezoneCounts: Record<string, number> = {};
  const covered = new Set<string>();
  let blankFirstName = 0;
  let blankSchoolName = 0;
  let blankRole = 0;
  let blankEmail = 0;
  let invalidEmail = 0;
  let invalidTimezone = 0;
  let blankRegion = 0;
  let blankVipCode = 0;
  let riversPresent = false;
  for (const c of contacts) {
    if (!c.firstName.trim()) blankFirstName++;
    if (!c.schoolName.trim()) blankSchoolName++;
    else covered.add(c.schoolName.trim());
    if (!c.role.trim()) blankRole++;
    const email = c.email.trim().toLowerCase();
    if (!email) blankEmail++;
    else if (!EMAIL_RE.test(email)) invalidEmail++;
    if (email) emailCounts.set(email, (emailCounts.get(email) ?? 0) + 1);
    if (!isOutreachTimezone(c.timezone.trim())) invalidTimezone++;
    timezoneCounts[c.timezone.trim()] = (timezoneCounts[c.timezone.trim()] ?? 0) + 1;
    if (!c.region.trim()) blankRegion++;
    const vip = c.vipCode.trim();
    if (!vip) blankVipCode++;
    else {
      if (!vipSchools.has(vip)) vipSchools.set(vip, new Set());
      vipSchools.get(vip)?.add(c.schoolName.trim());
    }
    if (
      c.schoolName.toLowerCase().includes("rivers") ||
      email.endsWith("@rivers.org")
    ) {
      riversPresent = true;
    }
  }
  return {
    contacts: contacts.length,
    schoolsCovered: covered.size,
    blankFirstName,
    blankSchoolName,
    blankRole,
    blankEmail,
    invalidEmail,
    invalidTimezone,
    blankRegion,
    blankVipCode,
    duplicateEmails: [...emailCounts.entries()]
      .filter(([, n]) => n > 1)
      .map(([email]) => email),
    vipCodesAcrossSchools: [...vipSchools.entries()]
      .filter(([, schools]) => schools.size > 1)
      .map(([vip]) => vip),
    distinctVipCodes: vipSchools.size,
    riversPresent,
    timezoneCounts,
    contactlessSchools: schoolListNames.filter((name) => !covered.has(name)),
  };
}

/** Unresolved {{Placeholder}} tags left in rendered text. */
export function unresolvedPlaceholders(text: string): string[] {
  return [...new Set(text.match(/\{\{[A-Za-z]+\}\}/g) ?? [])];
}

export type RenderAudit = {
  contactsChecked: number;
  rendersChecked: number;
  /** Renders with at least one unresolved placeholder. */
  rendersWithPlaceholders: number;
  placeholderTags: string[];
  /** Renders where a required value rendered empty (blank greeting,
   *  blank VIP code, blank link) even though the tag resolved. */
  rendersWithBlankRequired: number;
};

/**
 * Dry-run render EVERY contact through EVERY template and report
 * unresolved placeholders. Sends nothing, writes nothing. The
 * partner/video URLs are the live-at-send-time values the caller
 * resolved; blank URLs are reported as blank-required renders, so a
 * missing video link can never slip into a real send unnoticed.
 */
export function auditRenderedTemplates(
  contacts: AuditContact[],
  templates: DripTemplate[],
  urls: { partnerLink: string; demoVideoUrl: string }
): RenderAudit {
  let rendersChecked = 0;
  let rendersWithPlaceholders = 0;
  let rendersWithBlankRequired = 0;
  const tags = new Set<string>();
  for (const contact of contacts) {
    for (const template of templates) {
      const rendered = renderDripTemplate(
        template,
        {
          name: contact.schoolName,
          contact_email: contact.email,
          contact_name: contact.contactName,
          first_name: contact.firstName,
          role: contact.role,
          vip_code: contact.vipCode,
          schoolCode: contact.schoolCode,
          roleCodes: contact.roleCodes,
        },
        { partnerLink: urls.partnerLink, demoVideoUrl: urls.demoVideoUrl }
      );
      rendersChecked++;
      const unresolved = [
        ...unresolvedPlaceholders(rendered.subject),
        ...unresolvedPlaceholders(rendered.body),
      ];
      if (unresolved.length > 0) {
        rendersWithPlaceholders++;
        for (const tag of unresolved) tags.add(tag);
      }
      const blankRequired =
        !contact.firstName.trim() ||
        !contact.schoolName.trim() ||
        !(contact.schoolCode ?? "").trim() ||
        !urls.partnerLink.trim() ||
        (template.step <= 2 && !urls.demoVideoUrl.trim());
      if (blankRequired) rendersWithBlankRequired++;
    }
  }
  return {
    contactsChecked: contacts.length,
    rendersChecked,
    rendersWithPlaceholders,
    placeholderTags: [...tags],
    rendersWithBlankRequired,
  };
}

/** Local wall-clock label for a slot, for banner/report display. */
export function slotLocalLabel(slot: Date, timezoneLabel: string): string {
  const p = localParts(slot, ianaForLabel(timezoneLabel));
  const hh = String(p.hour).padStart(2, "0");
  const mm = String(p.minute).padStart(2, "0");
  return `${p.year}-${String(p.month + 1).padStart(2, "0")}-${String(p.day).padStart(2, "0")} ${hh}:${mm} ${timezoneLabel}`;
}
