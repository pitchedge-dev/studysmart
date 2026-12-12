/**
 * Outreach server helpers (Dec 5, auto-email engine).
 *
 * Shared by the /api/outreach/* routes: the service-role Supabase
 * client (outreach tables have RLS with no public policies, so the
 * service-role key is the only access path), the route authorisation
 * (founder cookie, or the cron secret for scheduled calls), and the
 * campaign-state + metrics loaders the dashboard reads.
 *
 * Server-only: imports @supabase/supabase-js and next/server. Never
 * import this file from client components.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";
import { isOutreachAuthed } from "./outreachAuth";
import { validDripTemplates } from "./outreach";
import type { CampaignStatus, DripTemplate, OutreachSchool } from "./outreach";
import { missingMailConfig } from "./outreachMail";
import {
  customDomainFromEnv,
  evaluateLaunchGates,
  type LaunchGateReport,
  type Suppression,
} from "./outreachLaunch";

export function serviceRoleClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

/**
 * Founder cookie, or the cron secret for scheduled (non-browser)
 * calls. Accepts OUTREACH_CRON_SECRET (the documented secret) and
 * CRON_SECRET (the one Vercel Cron sends automatically when it is
 * set in the project — Vercel adds
 * `Authorization: Bearer $CRON_SECRET` to cron invocations).
 */
export function isOutreachAuthorized(req: NextRequest): boolean {
  if (isOutreachAuthed(req)) return true;
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const token = header.slice("Bearer ".length);
  const secrets = [process.env.OUTREACH_CRON_SECRET, process.env.CRON_SECRET].filter(
    (s): s is string => Boolean(s && s.trim().length > 0)
  );
  return secrets.includes(token);
}

export type CampaignState = {
  running: boolean;
  daily_cap: number;
  started_at: string | null;
  paused_at: string | null;
  updated_at: string;
};

export const DEFAULT_CAMPAIGN_STATE: CampaignState = {
  running: false,
  daily_cap: 45,
  started_at: null,
  paused_at: null,
  updated_at: "",
};

export async function loadCampaignState(
  sb: SupabaseClient
): Promise<{ state: CampaignState; missingTable: boolean }> {
  const { data, error } = await sb
    .from("outreach_campaign_state")
    .select("*")
    .eq("id", 1)
    .maybeSingle();
  if (error || !data) {
    // Table missing (migration 0031 not applied yet) → treat as
    // "not started", never crash; the caller reports the honest
    // reason to the founder.
    return { state: DEFAULT_CAMPAIGN_STATE, missingTable: Boolean(error) };
  }
  return {
    state: {
      running: Boolean((data as { running?: boolean }).running),
      daily_cap:
        typeof (data as { daily_cap?: number }).daily_cap === "number"
          ? (data as { daily_cap: number }).daily_cap
          : 45,
      started_at: ((data as { started_at?: string | null }).started_at ?? null) as string | null,
      paused_at: ((data as { paused_at?: string | null }).paused_at ?? null) as string | null,
      updated_at: ((data as { updated_at?: string }).updated_at ?? "") as string,
    },
    missingTable: false,
  };
}

export type CampaignMetrics = {
  emailsSent: number;
  followUpsQueued: number;
  repliesReceived: number;
  activePilots: number;
  paidSchools: number;
  totalSchools: number;
  blockedEmails: number;
};

/**
 * The founder's SAVED drip wording, if they have saved any.
 * Returns { templates, saved: true } when outreach_templates holds
 * a valid 3-step set, otherwise { templates: null, saved: false }.
 * The drip engine MUST NOT send with the repo defaults: nothing
 * goes out until the founder pastes their own demo email and saves
 * it (Dec 5 contact-import rule). Callers use the defaults only
 * for dry-run previews, never for sending.
 */
export async function loadSavedTemplates(
  sb: SupabaseClient
): Promise<{ templates: DripTemplate[] | null; saved: boolean }> {
  const { data, error } = await sb
    .from("outreach_templates")
    .select("step, subject, body")
    .order("step", { ascending: true });
  if (error || !data) return { templates: null, saved: false };
  // Wave 8: steps 4 (pilot) + 5 (Stripe welcome) live in the same
  // table (migration 0040). The drip is still exactly steps 1–3 —
  // filter to them before validating, or a 5-row table would read
  // as "no saved templates" and block every drip send.
  const dripRows = data.filter(
    (r) => typeof r.step === "number" && r.step >= 1 && r.step <= 3
  );
  const parsed = validDripTemplates(dripRows);
  if (!parsed) return { templates: null, saved: false };
  return { templates: parsed, saved: true };
}

/** Live metrics for the dashboard bar — counted from real rows only. */
export async function loadCampaignMetrics(
  sb: SupabaseClient
): Promise<CampaignMetrics> {
  const empty: CampaignMetrics = {
    emailsSent: 0,
    followUpsQueued: 0,
    repliesReceived: 0,
    activePilots: 0,
    paidSchools: 0,
    totalSchools: 0,
    blockedEmails: 0,
  };
  const { data: schools, error: schoolsError } = await sb
    .from("outreach_schools")
    .select("campaign_status, pilot_activated_at");
  if (schoolsError || !schools) return empty;
  const rows = schools as { campaign_status?: string; pilot_activated_at?: string | null }[];
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const metrics: CampaignMetrics = { ...empty, totalSchools: rows.length };
  for (const row of rows) {
    const status = row.campaign_status as CampaignStatus | undefined;
    if (status === "replied") metrics.repliesReceived++;
    if (status === "pilot_activated") {
      const at = row.pilot_activated_at ? new Date(row.pilot_activated_at).getTime() : NaN;
      if (!Number.isNaN(at) && at >= thirtyDaysAgo) metrics.activePilots++;
    }
    if (status === "paid") metrics.paidSchools++;
    if (status === "queued" || status === "email1_sent" || status === "day4_sent") {
      metrics.followUpsQueued++;
    }
  }
  const { count: sentCount } = await sb
    .from("outreach_send_log")
    .select("id", { count: "exact", head: true })
    .eq("status", "sent");
  metrics.emailsSent = sentCount ?? 0;
  const { count: blockedCount } = await sb
    .from("outreach_blocklist")
    .select("id", { count: "exact", head: true });
  metrics.blockedEmails = blockedCount ?? 0;
  return metrics;
}

/** All tracker rows (service-role read). */
export async function loadAllSchools(
  sb: SupabaseClient
): Promise<{ schools: OutreachSchool[]; error?: string }> {
  const { data, error } = await sb
    .from("outreach_schools")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) {
    return {
      schools: [],
      error:
        "Couldn't load the tracker — the outreach_schools table isn't there yet. Apply migration 0021 in Supabase and try again.",
    };
  }
  return { schools: (data ?? []) as OutreachSchool[] };
}

// ---------------------------------------------------------------------------
// Launch gates + pre-flight link checks (Wave 43 Job U).
// ---------------------------------------------------------------------------

/** The three launch gates, evaluated from live env + campaign state.
 *  Recomputed on every call — Jan 12 arriving with a gate unmet
 *  yields canSend=false and a summary naming the blocking gate. */
export function launchGateReport(ownerStarted: boolean): LaunchGateReport {
  return evaluateLaunchGates({
    customDomain: customDomainFromEnv(process.env),
    ownerStarted,
    missingMailConfig: missingMailConfig(),
  });
}

/**
 * Bounce/unsubscribe suppressions (migration 0073). When the table
 * does not exist yet the read fails and this returns
 * { suppressions: [], tableReady: false } — the pre-flight banner
 * reports that plainly, and the existing blocklist + do_not_contact
 * checks still guard every send in the meantime.
 */
export async function loadSuppressions(
  sb: SupabaseClient
): Promise<{ suppressions: Suppression[]; tableReady: boolean }> {
  const { data, error } = await sb
    .from("outreach_suppressions")
    .select("email, reason");
  if (error || !data) return { suppressions: [], tableReady: false };
  return {
    suppressions: (data as { email?: string; reason?: string }[])
      .filter((r) => r.email)
      .map((r) => ({
        email: String(r.email),
        reason: (r.reason as Suppression["reason"]) ?? "blocklist",
      })),
    tableReady: true,
  };
}

export type LinkCheck = {
  url: string;
  /** true = Passed (2xx/3xx), false = Failed. Never hardcoded —
   *  always the result of a live fetch at check time. */
  passed: boolean;
  status: number | null;
  detail: string;
};

/**
 * Live-check one URL at pre-flight / send time. HEAD first, GET
 * fallback (some hosts refuse HEAD); 8s timeout. A blank URL fails
 * plainly. The result is reported as Passed/Failed in the banner
 * and blocks campaign sends while either link fails, so an email
 * can never go out pointing at a dead partner page or video.
 */
export async function checkLinkLive(url: string): Promise<LinkCheck> {
  const target = url.trim();
  if (!target) {
    return { url: target, passed: false, status: null, detail: "No URL set." };
  }
  for (const method of ["HEAD", "GET"] as const) {
    try {
      const res = await fetch(target, {
        method,
        redirect: "follow",
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        return {
          url: target,
          passed: true,
          status: res.status,
          detail: `Passed — HTTP ${res.status}.`,
        };
      }
      if (method === "GET") {
        return {
          url: target,
          passed: false,
          status: res.status,
          detail: `Failed — HTTP ${res.status}.`,
        };
      }
    } catch (err) {
      if (method === "GET") {
        return {
          url: target,
          passed: false,
          status: null,
          detail: `Failed — ${err instanceof Error ? err.message : "couldn't reach the URL"}.`,
        };
      }
    }
  }
  return { url: target, passed: false, status: null, detail: "Failed." };
}
