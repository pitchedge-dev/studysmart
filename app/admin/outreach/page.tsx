"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CAMPAIGN_STATUS_LABELS,
  OUTREACH_REGIONS,
  OUTREACH_ROLES,
  OUTREACH_STAGES,
  OUTREACH_TIMEZONES,
  outreachToCsv,
  parseCampaignCsv,
  parseOutreachCsv,
  regionForState,
  validateOutreachSchoolInput,
  type CampaignStatus,
  type DripTemplate,
  type OutreachSchool,
  type OutreachStage,
} from "@/lib/outreach";
import { generateVipCodeBatch } from "@/lib/schoolCodes";

/**
 * /admin/outreach — founder outreach dashboard + auto-email engine
 * (Dec 5).
 *
 * Password-gated: the passcode is checked by /api/outreach/auth
 * against the OUTREACH_PASSCODE env var. If that var is unset the
 * page shows one honest line ("Outreach dashboard isn't configured
 * yet") and nothing else — no form, no tracker, no fake data.
 *
 * Tracker rows come from the outreach_schools table (migrations
 * 0021 + 0030 + 0032) through /api/outreach/schools (service-role key,
 * server-side only — the table has no public RLS policies by
 * design). If a migration isn't applied yet, or the service-role
 * key isn't set, the page says so instead of showing an empty
 * table as if there were no schools.
 *
 * The campaign engine: the master Start/Pause switch lives here.
 * The hourly sender (Vercel Cron → GET /api/outreach/drip?
 * scheduled=1) sends at 7:30 AM in each recipient's local time
 * zone, weekdays only, 4 minutes apart, capped at 45/day. The
 * app has NO mail sender until RESEND_API_KEY +
 * OUTREACH_FROM_EMAIL are set in Vercel — until then every email
 * is QUEUED (never sent) and this page says so in the mail status
 * line. Nothing here ever claims an email went out when it didn't.
 *
 * Replies: the app cannot read Gmail. Replies are detected by the
 * founder's inbox watcher, which calls /api/outreach/replied; the
 * dashboard also lets the founder mark a reply by hand. Either way
 * the contact's remaining follow-ups are cancelled at once.
 *
 * The demo video link is unset until the ~4.5-minute walkthrough
 * video exists (it is recorded after the site publishes) — step-1
 * emails are HELD until OUTREACH_DEMO_VIDEO_URL is set (steps 2–3
 * are unaffected), and this page says so.
 */

type AuthState =
  | { phase: "loading" }
  | { phase: "unconfigured" }
  | { phase: "locked" }
  | { phase: "authed" };

type Draft = {
  schoolId: string;
  schoolName: string;
  to: string;
  step: number;
  subject: string;
  body: string;
};

type CampaignState = {
  running: boolean;
  daily_cap: number;
  started_at: string | null;
  paused_at: string | null;
};

type Metrics = {
  emailsSent: number;
  followUpsQueued: number;
  repliesReceived: number;
  activePilots: number;
  paidSchools: number;
  totalSchools: number;
  blockedEmails: number;
};

type BlockEntry = {
  id: string;
  email: string;
  domain: string;
  reason: string;
  created_at: string;
};

type MailStatus = {
  configured: boolean;
  missing: string[];
  demoVideoSet: boolean;
};

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Fill campaign columns for rows created before migration 0030. */
function normalizeSchool(raw: Partial<OutreachSchool> & Record<string, unknown>): OutreachSchool {
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    contact_email: String(raw.contact_email ?? ""),
    domain: String(raw.domain ?? ""),
    status: (raw.status as OutreachStage) ?? "contacted",
    notes: String(raw.notes ?? ""),
    drip_step: typeof raw.drip_step === "number" ? raw.drip_step : 0,
    next_send_at: (raw.next_send_at as string | null) ?? null,
    created_at: String(raw.created_at ?? ""),
    city: String(raw.city ?? ""),
    state: String(raw.state ?? ""),
    contact_name: String(raw.contact_name ?? ""),
    first_name: String(raw.first_name ?? ""),
    role: String(raw.role ?? ""),
    timezone: String(raw.timezone ?? "EST"),
    region: String(raw.region ?? ""),
    vip_code: String(raw.vip_code ?? ""),
    source_url: String(raw.source_url ?? ""),
    campaign_status: (raw.campaign_status as CampaignStatus) ?? "queued",
    thread_message_id: (raw.thread_message_id as string | null) ?? null,
    step1_sent_at: (raw.step1_sent_at as string | null) ?? null,
    step2_sent_at: (raw.step2_sent_at as string | null) ?? null,
    step3_sent_at: (raw.step3_sent_at as string | null) ?? null,
    replied_at: (raw.replied_at as string | null) ?? null,
    pilot_activated_at: (raw.pilot_activated_at as string | null) ?? null,
    paid_at: (raw.paid_at as string | null) ?? null,
    do_not_contact: Boolean(raw.do_not_contact ?? false),
  };
}

const TEMPLATE_TAGS = [
  "{{FirstName}}",
  "{{ContactName}}",
  "{{SchoolName}}",
  "{{Role}}",
  "{{VIPCode}}",
  "{{SchoolsPartnerURL}}",
  "{{DemoVideoURL}}",
] as const;

const inputCls =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-indigo-500";
const btnPrimary =
  "rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50";
const btnSecondary =
  "rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";

export default function OutreachDashboardPage() {
  const [auth, setAuth] = useState<AuthState>({ phase: "loading" });
  const [passcode, setPasscode] = useState("");
  const [authError, setAuthError] = useState("");

  const [schools, setSchools] = useState<OutreachSchool[]>([]);
  const [trackerError, setTrackerError] = useState("");
  const [trackerLoading, setTrackerLoading] = useState(false);

  const [campaign, setCampaign] = useState<CampaignState | null>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [mail, setMail] = useState<MailStatus | null>(null);
  const [campaignMessage, setCampaignMessage] = useState("");
  const [campaignBusy, setCampaignBusy] = useState(false);

  const [search, setSearch] = useState("");
  const [regionFilter, setRegionFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [newSchool, setNewSchool] = useState({
    name: "",
    contact_email: "",
    domain: "",
    status: "contacted" as OutreachStage,
    notes: "",
    city: "",
    state: "",
    contact_name: "",
    first_name: "",
    role: "",
    timezone: "EST",
    region: "",
    vip_code: "",
    source_url: "",
  });
  const [formError, setFormError] = useState("");
  const [formBusy, setFormBusy] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({
    name: "",
    contact_email: "",
    domain: "",
    notes: "",
    city: "",
    state: "",
    contact_name: "",
    first_name: "",
    role: "",
    timezone: "EST",
    region: "",
    vip_code: "",
    source_url: "",
  });

  const [csvMessage, setCsvMessage] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [bulkMessage, setBulkMessage] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [templates, setTemplates] = useState<DripTemplate[] | null>(null);
  const [templatesSaved, setTemplatesSaved] = useState(false);
  const [templateMessage, setTemplateMessage] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [dripMessage, setDripMessage] = useState("");
  const [dripBusy, setDripBusy] = useState(false);
  const templateSubjectRefs = useRef<(HTMLInputElement | null)[]>([]);
  const templateBodyRefs = useRef<(HTMLTextAreaElement | null)[]>([]);

  const [blocklist, setBlocklist] = useState<BlockEntry[]>([]);
  const [blockEmail, setBlockEmail] = useState("");
  const [blockDomain, setBlockDomain] = useState("");
  const [blockReason, setBlockReason] = useState("");
  const [blockMessage, setBlockMessage] = useState("");

  const [vipCount, setVipCount] = useState(10);
  const [vipPrefix, setVipPrefix] = useState("SCHOOL");
  const [vipCodes, setVipCodes] = useState<string[]>([]);
  const [vipError, setVipError] = useState("");
  const [copied, setCopied] = useState(false);

  const loadSchools = useCallback(async () => {
    setTrackerLoading(true);
    setTrackerError("");
    try {
      const res = await fetch("/api/outreach/schools");
      const body = await readJson(res);
      if (!res.ok || body.ok !== true) {
        setSchools([]);
        setTrackerError(
          typeof body.error === "string" ? body.error : "Couldn't load the tracker."
        );
        return;
      }
      const raw = Array.isArray(body.schools) ? body.schools : [];
      setSchools(raw.map((r: unknown) => normalizeSchool(r as Record<string, unknown>)));
    } catch {
      setSchools([]);
      setTrackerError("Couldn't reach the tracker — check your connection and try again.");
    } finally {
      setTrackerLoading(false);
    }
  }, []);

  const loadCampaign = useCallback(async () => {
    try {
      const res = await fetch("/api/outreach/campaign");
      const body = await readJson(res);
      if (!res.ok || body.ok !== true) return;
      if (body.state) setCampaign(body.state as CampaignState);
      if (body.metrics) setMetrics(body.metrics as Metrics);
      if (body.mail) setMail(body.mail as MailStatus);
      if (typeof body.templatesSaved === "boolean") setTemplatesSaved(body.templatesSaved);
    } catch {
      // Metrics are a nice-to-have; the tracker error line covers failures.
    }
  }, []);

  const loadTemplates = useCallback(async () => {
    try {
      const res = await fetch("/api/outreach/templates");
      const body = await readJson(res);
      if (res.ok && body.ok === true && Array.isArray(body.templates)) {
        setTemplates(body.templates as DripTemplate[]);
        setTemplatesSaved(body.saved === true);
      }
    } catch {
      // Fall back to the repo defaults imported below is not possible
      // in this component; the drip section handles a null template
      // list by disabling the editor until it loads.
    }
  }, []);

  const loadBlocklist = useCallback(async () => {
    try {
      const res = await fetch("/api/outreach/blocklist");
      const body = await readJson(res);
      if (res.ok && body.ok === true && Array.isArray(body.entries)) {
        setBlocklist(body.entries as BlockEntry[]);
      }
    } catch {
      // Blocklist load failure shows in its own section message.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/outreach/auth");
        const body = await readJson(res);
        if (cancelled) return;
        if (body.configured !== true) {
          setAuth({ phase: "unconfigured" });
          return;
        }
        if (body.authed === true) {
          setAuth({ phase: "authed" });
          return;
        }
        setAuth({ phase: "locked" });
      } catch {
        if (!cancelled) setAuth({ phase: "locked" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (auth.phase === "authed") {
      void loadSchools();
      void loadCampaign();
      void loadTemplates();
      void loadBlocklist();
    }
  }, [auth.phase, loadSchools, loadCampaign, loadTemplates, loadBlocklist]);

  async function submitPasscode(e: React.FormEvent) {
    e.preventDefault();
    setAuthError("");
    const res = await fetch("/api/outreach/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode }),
    });
    const body = await readJson(res);
    if (res.ok && body.authed === true) {
      setPasscode("");
      setAuth({ phase: "authed" });
      return;
    }
    setAuthError(typeof body.error === "string" ? body.error : "That passcode isn't right.");
  }

  async function logout() {
    await fetch("/api/outreach/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    });
    setAuth({ phase: "locked" });
    setSchools([]);
  }

  async function toggleCampaign(action: "start" | "pause") {
    setCampaignBusy(true);
    setCampaignMessage("");
    try {
      const res = await fetch("/api/outreach/campaign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const body = await readJson(res);
      if (!res.ok || body.ok !== true) {
        setCampaignMessage(typeof body.error === "string" ? body.error : "Couldn't flip the campaign switch.");
        return;
      }
      if (body.state) setCampaign(body.state as CampaignState);
      if (body.metrics) setMetrics(body.metrics as Metrics);
      setCampaignMessage(typeof body.note === "string" ? body.note : "");
      await loadSchools();
    } catch {
      setCampaignMessage("Couldn't reach the campaign switch — check your connection and try again.");
    } finally {
      setCampaignBusy(false);
    }
  }

  async function addSchool(e: React.FormEvent) {
    e.preventDefault();
    setFormError("");
    const validationError = validateOutreachSchoolInput(newSchool);
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setFormBusy(true);
    try {
      const res = await fetch("/api/outreach/schools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newSchool),
      });
      const body = await readJson(res);
      if (!res.ok || body.ok !== true) {
        setFormError(typeof body.error === "string" ? body.error : "Couldn't add that school.");
        return;
      }
      setNewSchool({
        name: "",
        contact_email: "",
        domain: "",
        status: "contacted",
        notes: "",
        city: "",
        state: "",
        contact_name: "",
        first_name: "",
        role: "",
        timezone: "EST",
        region: "",
        vip_code: "",
        source_url: "",
      });
      await loadSchools();
      await loadCampaign();
    } catch {
      setFormError("Couldn't reach the tracker — check your connection and try again.");
    } finally {
      setFormBusy(false);
    }
  }

  async function updateSchool(id: string, updates: Partial<OutreachSchool>) {
    const res = await fetch("/api/outreach/schools", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...updates }),
    });
    const body = await readJson(res);
    if (!res.ok || body.ok !== true) {
      setTrackerError(typeof body.error === "string" ? body.error : "Couldn't update that school.");
      return;
    }
    await loadSchools();
  }

  async function markReplied(id: string, email: string) {
    const res = await fetch("/api/outreach/replied", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const body = await readJson(res);
    if (!res.ok || body.ok !== true) {
      setTrackerError(typeof body.error === "string" ? body.error : "Couldn't mark that reply.");
      return;
    }
    await loadSchools();
    await loadCampaign();
  }

  async function deleteSchool(id: string, name: string) {
    if (!window.confirm(`Remove ${name} from the tracker? This can't be undone.`)) return;
    const res = await fetch("/api/outreach/schools", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const body = await readJson(res);
    if (!res.ok || body.ok !== true) {
      setTrackerError(typeof body.error === "string" ? body.error : "Couldn't delete that school.");
      return;
    }
    await loadSchools();
    await loadCampaign();
  }

  function exportCsv() {
    const blob = new Blob([outreachToCsv(schools)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `studysmart-outreach-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setCsvMessage(`Exported ${schools.length} school${schools.length === 1 ? "" : "s"} to CSV.`);
  }

  async function importCsv(file: File) {
    setCsvMessage("");
    const text = await file.text();
    const { rows, errors } = parseOutreachCsv(text);
    const messages: string[] = [];
    let added = 0;
    for (const row of rows) {
      const res = await fetch("/api/outreach/schools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(row),
      });
      const body = await readJson(res);
      if (res.ok && body.ok === true) added++;
      else messages.push(`"${row.name}": ${typeof body.error === "string" ? body.error : "couldn't be added."}`);
    }
    messages.push(...errors);
    setCsvMessage(
      `Imported ${added} of ${rows.length} row${rows.length === 1 ? "" : "s"}` +
        (messages.length > 0 ? ` — ${messages.length} problem${messages.length === 1 ? "" : "s"}: ${messages.join(" ")}` : ".")
    );
    await loadSchools();
    await loadCampaign();
  }

  async function importBulk() {
    setBulkMessage("");
    const { rows, errors } = parseCampaignCsv(bulkText);
    const messages: string[] = [...errors];
    let added = 0;
    let skipped = 0;
    setBulkBusy(true);
    try {
      for (const row of rows) {
        const res = await fetch("/api/outreach/schools", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: row.name,
            city: row.city,
            state: row.state,
            contact_name: row.contact_name,
            first_name: row.first_name,
            role: row.role,
            contact_email: row.contact_email,
            timezone: row.timezone,
            region: row.region,
            vip_code: row.vip_code,
            campaign_status: row.campaign_status || undefined,
            source_url: row.source_url,
          }),
        });
        const body = await readJson(res);
        if (res.ok && body.ok === true) added++;
        else {
          skipped++;
          messages.push(`"${row.name}": ${typeof body.error === "string" ? body.error : "couldn't be added."}`);
        }
      }
      setBulkMessage(
        `Bulk import: ${added} added, ${skipped} skipped` +
          (messages.length > 0 ? ` — ${messages.join(" ")}` : ".")
      );
      if (added > 0) setBulkText("");
      await loadSchools();
      await loadCampaign();
    } finally {
      setBulkBusy(false);
    }
  }

  async function saveTemplates() {
    if (!templates) return;
    setTemplateMessage("");
    const res = await fetch("/api/outreach/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ templates }),
    });
    const body = await readJson(res);
    if (!res.ok || body.ok !== true) {
      setTemplateMessage(typeof body.error === "string" ? body.error : "Couldn't save the templates.");
      return;
    }
    setTemplatesSaved(true);
    setTemplateMessage("Templates saved — the scheduled sender will use this wording from now on.");
  }

  /** Insert a {{tag}} at the cursor in one template body (demo-email chips). */
  function insertTemplateTag(index: number, tag: string) {
    if (!templates) return;
    const el = templateBodyRefs.current[index];
    if (!el) return;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const next = el.value.slice(0, start) + tag + el.value.slice(end);
    setTemplates(templates.map((t, j) => (j === index ? { ...t, body: next } : t)));
    const caret = start + tag.length;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  async function previewDrip() {
    setDripBusy(true);
    setDripMessage("");
    try {
      const res = await fetch("/api/outreach/drip");
      const body = await readJson(res);
      if (!res.ok || body.ok !== true) {
        setDrafts([]);
        setDripMessage(typeof body.error === "string" ? body.error : "Couldn't load the due emails.");
        return;
      }
      setDrafts(Array.isArray(body.drafts) ? (body.drafts as Draft[]) : []);
      setDripMessage(
        (body.drafts as Draft[] | undefined)?.length === 0
          ? "Nothing is due right now — every school is either finished with the drip or waiting for its next send date."
          : "Dry-run list only — nothing was sent."
      );
    } catch {
      setDrafts([]);
      setDripMessage("Couldn't reach the drip route — check your connection and try again.");
    } finally {
      setDripBusy(false);
    }
  }

  async function sendDrip() {
    if (!templates) return;
    setDripBusy(true);
    setDripMessage("");
    try {
      const res = await fetch("/api/outreach/drip", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-outreach-manual": "1" },
        body: JSON.stringify({ templates }),
      });
      const body = await readJson(res);
      setDrafts(Array.isArray(body.drafts) ? (body.drafts as Draft[]) : []);
      if (res.ok && body.ok === true && typeof body.sent === "number") {
        setDripMessage(
          `Sent ${body.sent} email${body.sent === 1 ? "" : "s"}` +
            (typeof body.queued === "number" && body.queued > 0 ? `, ${body.queued} still queued` : "") +
            (typeof body.failed === "number" && body.failed > 0 ? `, ${body.failed} failed — see the details below` : "") +
            "."
        );
      } else {
        // Queued (no provider) or failed: the route's own message says why.
        setDripMessage(
          typeof body.error === "string" ? body.error : "Nothing was sent."
        );
      }
      await loadSchools();
      await loadCampaign();
    } catch {
      setDripMessage("Couldn't reach the drip route — check your connection and try again.");
    } finally {
      setDripBusy(false);
    }
  }

  async function addBlock() {
    setBlockMessage("");
    const res = await fetch("/api/outreach/blocklist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: blockEmail, domain: blockDomain, reason: blockReason }),
    });
    const body = await readJson(res);
    if (!res.ok || body.ok !== true) {
      setBlockMessage(typeof body.error === "string" ? body.error : "Couldn't add that blocklist entry.");
      return;
    }
    setBlockEmail("");
    setBlockDomain("");
    setBlockReason("");
    await loadBlocklist();
    await loadCampaign();
  }

  async function removeBlock(id: string) {
    const res = await fetch("/api/outreach/blocklist", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const body = await readJson(res);
    if (!res.ok || body.ok !== true) {
      setBlockMessage(typeof body.error === "string" ? body.error : "Couldn't remove that entry.");
      return;
    }
    await loadBlocklist();
    await loadCampaign();
  }

  function generateCodes() {
    setVipError("");
    setCopied(false);
    try {
      setVipCodes(generateVipCodeBatch(vipCount, { prefix: vipPrefix }));
    } catch (err) {
      setVipCodes([]);
      setVipError(err instanceof Error ? err.message : "Couldn't generate codes.");
    }
  }

  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(vipCodes.join("\n"));
      setCopied(true);
    } catch {
      setVipError("Copy didn't work in this browser — select the codes and copy them manually.");
    }
  }

  if (auth.phase === "loading") {
    return (
      <main className="mx-auto max-w-5xl px-4 py-10">
        <p className="text-sm text-gray-600">Loading the outreach dashboard…</p>
      </main>
    );
  }

  if (auth.phase === "unconfigured") {
    return (
      <main className="mx-auto max-w-5xl px-4 py-10">
        <p className="text-sm text-gray-700">Outreach dashboard isn&apos;t configured yet.</p>
      </main>
    );
  }

  if (auth.phase === "locked") {
    return (
      <main className="mx-auto max-w-md px-4 py-16">
        <h1 className="text-xl font-bold text-gray-900">Founder outreach</h1>
        <p className="mt-1 text-sm text-gray-600">
          This dashboard is for the StudySMART founder only. Enter the outreach passcode.
        </p>
        <form onSubmit={submitPasscode} className="mt-6 space-y-3">
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="Outreach passcode"
            autoComplete="off"
            className={inputCls}
          />
          {authError && <p className="text-sm text-red-600">{authError}</p>}
          <button type="submit" className={btnPrimary} disabled={!passcode.trim()}>
            Unlock dashboard
          </button>
        </form>
      </main>
    );
  }

  const filteredSchools = schools.filter((s) => {
    if (regionFilter && s.region !== regionFilter) return false;
    if (statusFilter && s.campaign_status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const hay = `${s.name} ${s.contact_email} ${s.contact_name} ${s.city} ${s.state} ${s.vip_code}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Founder outreach</h1>
          <p className="mt-1 text-sm text-gray-600">
            School campaign, 3-step email drip, and School Code generator. Rows come from the
            outreach tracker — nothing here is sample data.
          </p>
        </div>
        <button type="button" onClick={logout} className={btnSecondary}>
          Lock dashboard
        </button>
      </div>

      {trackerError && (
        <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {trackerError}
        </p>
      )}

      {/* Campaign master switch + live metrics */}
      <section className="mt-6 rounded-lg border border-gray-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Email campaign</h2>
            <p className="text-sm text-gray-600">
              {campaign
                ? campaign.running
                  ? "Running — the hourly sender picks up each school at 7:30 AM in its own time zone, weekdays only."
                  : "Paused — the scheduled sender is sending nothing. Manual sends from below still work."
                : "Campaign state is loading…"}
            </p>
          </div>
          {campaign && (
            <button
              type="button"
              onClick={() => void toggleCampaign(campaign.running ? "pause" : "start")}
              className={
                campaign.running
                  ? "rounded-lg bg-red-600 px-5 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  : "rounded-lg bg-green-600 px-5 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
              }
              disabled={campaignBusy}
            >
              {campaignBusy ? "Working…" : campaign.running ? "Pause Campaign" : "Start Campaign"}
            </button>
          )}
        </div>
        {campaignMessage && <p className="mt-2 text-sm text-gray-700">{campaignMessage}</p>}
        {campaign && !campaign.running && !templatesSaved && (
          <p className="mt-2 text-sm text-amber-700">
            Save your demo email template below first — Start Campaign is blocked until your
            email text is saved.
          </p>
        )}
        {metrics && (
          <div className="mt-3 flex flex-wrap gap-2">
            {[
              ["Emails sent", metrics.emailsSent],
              ["Follow-ups queued", metrics.followUpsQueued],
              ["Replies received", metrics.repliesReceived],
              ["Active 30-day pilots", metrics.activePilots],
              ["Paid $299/mo schools", metrics.paidSchools],
              ["Schools in tracker", metrics.totalSchools],
              ["Blocked emails", metrics.blockedEmails],
            ].map(([label, value]) => (
              <span
                key={label as string}
                className="rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-sm text-gray-700"
              >
                {label}: <strong>{value as number}</strong>
              </span>
            ))}
          </div>
        )}
        {mail && (
          <p className="mt-3 text-sm text-gray-600">
            {mail.configured
              ? "Mail sender is configured — emails go out live through Resend."
              : `Mail sender is NOT configured — set ${mail.missing.join(" and ")} in Vercel to enable live sending. Until then every email is queued, never sent.`}
            {!mail.demoVideoSet &&
              " The demo video link isn't set yet (OUTREACH_DEMO_VIDEO_URL) — step-1 emails are held until the video link is set; steps 2–3 are unaffected."}
          </p>
        )}
      </section>

      {/* Tracker */}
      <section className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">School tracker</h2>
          <div className="flex gap-2">
            <button type="button" onClick={exportCsv} className={btnSecondary} disabled={schools.length === 0}>
              Export CSV
            </button>
            <button type="button" onClick={() => fileInputRef.current?.click()} className={btnSecondary}>
              Import CSV
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void importCsv(file);
              }}
            />
          </div>
        </div>
        {csvMessage && <p className="mt-2 text-sm text-gray-600">{csvMessage}</p>}

        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search school, contact, city, or code…"
            className={`${inputCls} max-w-xs`}
          />
          <select value={regionFilter} onChange={(e) => setRegionFilter(e.target.value)} className={`${inputCls} w-auto`}>
            <option value="">All regions</option>
            {OUTREACH_REGIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${inputCls} w-auto`}>
            <option value="">All campaign statuses</option>
            {(Object.keys(CAMPAIGN_STATUS_LABELS) as CampaignStatus[]).map((s) => (
              <option key={s} value={s}>
                {CAMPAIGN_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </div>

        {trackerLoading ? (
          <p className="mt-3 text-sm text-gray-600">Loading schools…</p>
        ) : schools.length === 0 && !trackerError ? (
          <p className="mt-3 text-sm text-gray-600">
            No schools yet — add your first school below, or bulk-import a list. (If you expected
            schools here, the tracker may not be wired up; any error above says why.)
          </p>
        ) : filteredSchools.length === 0 ? (
          <p className="mt-3 text-sm text-gray-600">No schools match those filters.</p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-lg border border-gray-200">
            <table className="w-full min-w-[1080px] text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                <tr>
                  <th className="px-3 py-2">School</th>
                  <th className="px-3 py-2">City / State</th>
                  <th className="px-3 py-2">Contact</th>
                  <th className="px-3 py-2">Role</th>
                  <th className="px-3 py-2">Email</th>
                  <th className="px-3 py-2">Time zone</th>
                  <th className="px-3 py-2">Region</th>
                  <th className="px-3 py-2">VIP code</th>
                  <th className="px-3 py-2">Campaign</th>
                  <th className="px-3 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredSchools.map((school) => (
                  <tr key={school.id} className="border-t border-gray-100 align-top">
                    <td className="px-3 py-2 font-medium text-gray-900">
                      {editingId === school.id ? (
                        <input
                          value={editDraft.name}
                          onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })}
                          className={inputCls}
                        />
                      ) : (
                        school.name
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      {editingId === school.id ? (
                        <span className="flex gap-1">
                          <input
                            value={editDraft.city}
                            onChange={(e) => setEditDraft({ ...editDraft, city: e.target.value })}
                            placeholder="City"
                            className={inputCls}
                          />
                          <input
                            value={editDraft.state}
                            onChange={(e) => setEditDraft({ ...editDraft, state: e.target.value })}
                            placeholder="ST"
                            className={`${inputCls} w-16`}
                          />
                        </span>
                      ) : (
                        [school.city, school.state].filter(Boolean).join(", ") || "—"
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      {editingId === school.id ? (
                        <input
                          value={editDraft.contact_name}
                          onChange={(e) => setEditDraft({ ...editDraft, contact_name: e.target.value })}
                          placeholder="Contact name"
                          className={inputCls}
                        />
                      ) : (
                        school.contact_name || school.contact_email.split("@")[0] || "—"
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      {editingId === school.id ? (
                        <input
                          value={editDraft.role}
                          onChange={(e) => setEditDraft({ ...editDraft, role: e.target.value })}
                          placeholder="Role (exact title)"
                          list="outreach-roles"
                          className={inputCls}
                        />
                      ) : (
                        school.role || "—"
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      {editingId === school.id ? (
                        <input
                          value={editDraft.contact_email}
                          onChange={(e) => setEditDraft({ ...editDraft, contact_email: e.target.value })}
                          className={inputCls}
                        />
                      ) : (
                        school.contact_email
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      {editingId === school.id ? (
                        <select
                          value={editDraft.timezone}
                          onChange={(e) => setEditDraft({ ...editDraft, timezone: e.target.value })}
                          className={inputCls}
                        >
                          {OUTREACH_TIMEZONES.map((tz) => (
                            <option key={tz} value={tz}>
                              {tz}
                            </option>
                          ))}
                        </select>
                      ) : (
                        school.timezone || "EST"
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      {editingId === school.id ? (
                        <select
                          value={editDraft.region}
                          onChange={(e) => setEditDraft({ ...editDraft, region: e.target.value })}
                          className={inputCls}
                        >
                          <option value="">—</option>
                          {OUTREACH_REGIONS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      ) : (
                        school.region || "—"
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-gray-700">
                      {editingId === school.id ? (
                        <input
                          value={editDraft.vip_code}
                          onChange={(e) => setEditDraft({ ...editDraft, vip_code: e.target.value })}
                          className={inputCls}
                        />
                      ) : (
                        school.vip_code || "—"
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-700">
                      {CAMPAIGN_STATUS_LABELS[school.campaign_status] ?? school.campaign_status}
                      <span className="block text-xs text-gray-500">
                        step {school.drip_step} of 3
                        {school.next_send_at ? ` · next ${new Date(school.next_send_at).toLocaleDateString()}` : ""}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {editingId === school.id ? (
                        <div className="flex gap-1">
                          <button
                            type="button"
                            className={btnSecondary}
                            onClick={() => {
                              void updateSchool(school.id, {
                                name: editDraft.name.trim() || school.name,
                                contact_email: editDraft.contact_email.trim() || school.contact_email,
                                domain: editDraft.domain.trim(),
                                notes: editDraft.notes,
                                city: editDraft.city.trim(),
                                state: editDraft.state.trim(),
                                contact_name: editDraft.contact_name.trim(),
                                first_name: editDraft.first_name.trim(),
                                role: editDraft.role,
                                timezone: editDraft.timezone,
                                region: editDraft.region,
                                vip_code: editDraft.vip_code.trim().toUpperCase(),
                                source_url: editDraft.source_url.trim(),
                              });
                              setEditingId(null);
                            }}
                          >
                            Save
                          </button>
                          <button type="button" className={btnSecondary} onClick={() => setEditingId(null)}>
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          <button
                            type="button"
                            className={btnSecondary}
                            onClick={() => {
                              setEditingId(school.id);
                              setEditDraft({
                                name: school.name,
                                contact_email: school.contact_email,
                                domain: school.domain,
                                notes: school.notes,
                                city: school.city,
                                state: school.state,
                                contact_name: school.contact_name,
                                first_name: school.first_name,
                                role: school.role,
                                timezone: school.timezone || "EST",
                                region: school.region,
                                vip_code: school.vip_code,
                                source_url: school.source_url,
                              });
                            }}
                          >
                            Edit
                          </button>
                          {school.campaign_status !== "replied" && (
                            <button
                              type="button"
                              className={btnSecondary}
                              onClick={() => void markReplied(school.id, school.contact_email)}
                            >
                              Mark replied
                            </button>
                          )}
                          <button
                            type="button"
                            className={btnSecondary}
                            onClick={() => void deleteSchool(school.id, school.name)}
                          >
                            Delete
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Add school */}
        <form onSubmit={addSchool} className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
          <h3 className="text-sm font-semibold text-gray-900">Add a school</h3>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <input
              value={newSchool.name}
              onChange={(e) => setNewSchool({ ...newSchool, name: e.target.value })}
              placeholder="School name"
              className={inputCls}
            />
            <input
              value={newSchool.contact_email}
              onChange={(e) => setNewSchool({ ...newSchool, contact_email: e.target.value })}
              placeholder="Contact email"
              type="email"
              className={inputCls}
            />
            <input
              value={newSchool.contact_name}
              onChange={(e) => setNewSchool({ ...newSchool, contact_name: e.target.value })}
              placeholder="Contact name"
              className={inputCls}
            />
            <input
              value={newSchool.first_name}
              onChange={(e) => setNewSchool({ ...newSchool, first_name: e.target.value })}
              placeholder="First name (for {{FirstName}})"
              className={inputCls}
            />
            <input
              value={newSchool.role}
              onChange={(e) => setNewSchool({ ...newSchool, role: e.target.value })}
              placeholder="Role (exact title, e.g. Director of Academic Technology)"
              list="outreach-roles"
              className={inputCls}
            />
            <datalist id="outreach-roles">
              {OUTREACH_ROLES.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
            <input
              value={newSchool.city}
              onChange={(e) => setNewSchool({ ...newSchool, city: e.target.value })}
              placeholder="City"
              className={inputCls}
            />
            <input
              value={newSchool.state}
              onChange={(e) =>
                setNewSchool({
                  ...newSchool,
                  state: e.target.value,
                  region: newSchool.region || regionForState(e.target.value),
                })
              }
              placeholder="State (e.g. MA)"
              className={inputCls}
            />
            <input
              value={newSchool.domain}
              onChange={(e) => setNewSchool({ ...newSchool, domain: e.target.value })}
              placeholder="Domain (e.g. rivers.org)"
              className={inputCls}
            />
            <select
              value={newSchool.timezone}
              onChange={(e) => setNewSchool({ ...newSchool, timezone: e.target.value })}
              className={inputCls}
            >
              {OUTREACH_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
            <select
              value={newSchool.region}
              onChange={(e) => setNewSchool({ ...newSchool, region: e.target.value })}
              className={inputCls}
            >
              <option value="">Region (auto from state if blank)</option>
              {OUTREACH_REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <input
              value={newSchool.vip_code}
              onChange={(e) => setNewSchool({ ...newSchool, vip_code: e.target.value })}
              placeholder="VIP code (auto-generated if blank)"
              className={inputCls}
            />
            <input
              value={newSchool.source_url}
              onChange={(e) => setNewSchool({ ...newSchool, source_url: e.target.value })}
              placeholder="Source URL (directory page where the email was found)"
              className={inputCls}
            />
            <select
              value={newSchool.status}
              onChange={(e) => setNewSchool({ ...newSchool, status: e.target.value as OutreachStage })}
              className={inputCls}
            >
              {OUTREACH_STAGES.map((stage) => (
                <option key={stage} value={stage}>
                  {stage}
                </option>
              ))}
            </select>
            <input
              value={newSchool.notes}
              onChange={(e) => setNewSchool({ ...newSchool, notes: e.target.value })}
              placeholder="Notes (optional)"
              className={`${inputCls} sm:col-span-2`}
            />
          </div>
          {formError && <p className="mt-2 text-sm text-red-600">{formError}</p>}
          <button type="submit" className={`${btnPrimary} mt-3`} disabled={formBusy}>
            {formBusy ? "Adding…" : "Add school"}
          </button>
        </form>

        {/* Bulk import */}
        <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
          <h3 className="text-sm font-semibold text-gray-900">Bulk import — paste rows or upload a CSV</h3>
          <p className="mt-1 text-xs text-gray-600">
            Columns: school_name, city, state, contact_name, first_name, role, email, timezone,
            region, vip_code, campaign_status, source_url. Role is the exact title as published
            on the school&apos;s site (e.g. Director of Academic Technology); campaign_status
            can be &ldquo;Ready (Waiting for Email Template)&rdquo; (blank means Queued);
            timezone EST, CST, MST, or PST; region is filled in from the state when blank.
            source_url is the directory page the email was found on. Rows with a duplicate email
            (in this import or already in the tracker) are skipped and reported, never sent
            twice.
          </p>
          <textarea
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            rows={5}
            placeholder={"school_name,city,state,contact_name,first_name,role,email,timezone,region,vip_code,campaign_status,source_url\nMenlo School,Atherton,CA,Jane Smith,Jane,Director of Academic Technology,jane@menloschool.org,PST,West Coast,MENLO-VIP30,Ready (Waiting for Email Template),https://menloschool.org/directory"}
            className={`${inputCls} mt-2 font-mono`}
          />
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={importBulk} className={btnPrimary} disabled={bulkBusy || !bulkText.trim()}>
              {bulkBusy ? "Importing…" : "Import pasted rows"}
            </button>
          </div>
          {bulkMessage && <p className="mt-2 text-sm text-gray-700">{bulkMessage}</p>}
        </div>
      </section>

      {/* Drip */}
      <section className="mt-8">
        <h2 className="text-lg font-semibold text-gray-900">3-step email drip</h2>
        <p className="mt-1 text-sm text-gray-600">
          Step 1 is your demo email — paste your own text in the box below. Click a chip to
          drop its tag into the email at your cursor; each tag fills in from the saved contact
          when the campaign runs ({"{{FirstName}}"} is the casual greeting, {"{{ContactName}}"}{" "}
          the full name). Tags: {"{{FirstName}} {{ContactName}} {{SchoolName}} {{Role}} {{VIPCode}} {{PartnerLink}} "}
          (also {"{{SchoolsPartnerURL}}"}) and {"{{DemoVideoLine}}"} (the walkthrough line, shown only once the video link is
          set; {"{{DemoVideoURL}}"} is the bare video link). Step-1 emails are held until the demo video link is set. Step 1 goes on day 1, step 2 is a bump in the same thread 4 days later, step 3
          is the final note in the same thread 5 days after that. Every send is at 7:30 AM in
          the recipient&apos;s time zone, weekdays only. Nothing can send until you save a
          template below — the sender stays silent and Start Campaign is blocked until then.
        </p>
        {templates === null ? (
          <p className="mt-3 text-sm text-gray-600">Loading templates…</p>
        ) : (
          <>
            <p className="mt-2 text-sm text-gray-600">
              {templatesSaved
                ? "Using your saved templates — the scheduled sender uses this wording."
                : "No saved templates yet — NOTHING can send until you press Save templates below. The defaults shown here are preview-only."}
            </p>
            <div className="mt-3 space-y-4">
              {templates.map((template, i) => (
                <div
                  key={template.step}
                  className={`rounded-lg border p-4 ${i === 0 ? "border-indigo-300 bg-indigo-50/40" : "border-gray-200"}`}
                >
                  <h3 className="text-sm font-semibold text-gray-900">
                    {i === 0 ? "Demo email template — Step 1 (Day 1 pitch)" : `Step ${template.step}`}
                  </h3>
                  {i === 0 && (
                    <p className="mt-1 text-xs text-gray-600">
                      Paste your demo email here. Click a chip to insert its tag at your cursor
                      in the body — it fills in for every saved contact when you launch the
                      campaign.
                    </p>
                  )}
                  <label className="mt-2 block text-xs font-medium text-gray-500">Subject</label>
                  <input
                    ref={(el) => {
                      templateSubjectRefs.current[i] = el;
                    }}
                    value={template.subject}
                    onChange={(e) =>
                      setTemplates(templates.map((t, j) => (j === i ? { ...t, subject: e.target.value } : t)))
                    }
                    className={`${inputCls} mt-1`}
                  />
                  <label className="mt-2 block text-xs font-medium text-gray-500">Body</label>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {TEMPLATE_TAGS.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => insertTemplateTag(i, tag)}
                        className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-xs text-indigo-700 hover:bg-indigo-100"
                        title={`Insert ${tag} at the cursor in the body`}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                  <textarea
                    ref={(el) => {
                      templateBodyRefs.current[i] = el;
                    }}
                    value={template.body}
                    rows={10}
                    onChange={(e) =>
                      setTemplates(templates.map((t, j) => (j === i ? { ...t, body: e.target.value } : t)))
                    }
                    className={`${inputCls} mt-1`}
                  />
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={saveTemplates} className={btnPrimary}>
                Save templates
              </button>
              <button type="button" onClick={previewDrip} className={btnSecondary} disabled={dripBusy}>
                Preview due emails
              </button>
              <button type="button" onClick={sendDrip} className={btnPrimary} disabled={dripBusy}>
                {dripBusy ? "Working…" : "Send due now"}
              </button>
            </div>
            {templateMessage && <p className="mt-2 text-sm text-gray-700">{templateMessage}</p>}
          </>
        )}
        {dripMessage && <p className="mt-2 text-sm text-gray-700">{dripMessage}</p>}
        {drafts.length > 0 && (
          <div className="mt-3 space-y-3">
            {drafts.map((draft) => (
              <article key={draft.schoolId} className="rounded-lg border border-gray-200 p-4">
                <p className="text-sm font-semibold text-gray-900">
                  Step {draft.step} → {draft.schoolName} ({draft.to})
                </p>
                <p className="mt-1 text-sm text-gray-700">
                  <strong>Subject:</strong> {draft.subject}
                </p>
                <pre className="mt-2 whitespace-pre-wrap text-sm text-gray-700">{draft.body}</pre>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Do-not-contact blocklist */}
      <section className="mt-8">
        <h2 className="text-lg font-semibold text-gray-900">Do-not-contact blocklist</h2>
        <p className="mt-1 text-sm text-gray-600">
          Blocked emails and domains are never added to the tracker and never emailed — the send
          route checks this list on every run.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="text-xs font-medium text-gray-500">Email</span>
            <input
              value={blockEmail}
              onChange={(e) => setBlockEmail(e.target.value)}
              placeholder="person@school.org"
              className={`${inputCls} mt-1 w-56`}
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-gray-500">Domain</span>
            <input
              value={blockDomain}
              onChange={(e) => setBlockDomain(e.target.value)}
              placeholder="school.org"
              className={`${inputCls} mt-1 w-44`}
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-gray-500">Reason</span>
            <input
              value={blockReason}
              onChange={(e) => setBlockReason(e.target.value)}
              placeholder="Asked not to be contacted"
              className={`${inputCls} mt-1 w-56`}
            />
          </label>
          <button type="button" onClick={addBlock} className={btnPrimary}>
            Block
          </button>
        </div>
        {blockMessage && <p className="mt-2 text-sm text-gray-700">{blockMessage}</p>}
        {blocklist.length > 0 && (
          <ul className="mt-3 space-y-1">
            {blocklist.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                <span className="font-mono">{entry.email || entry.domain}</span>
                {entry.reason && <span className="text-gray-500">— {entry.reason}</span>}
                <button
                  type="button"
                  className="text-indigo-600 underline"
                  onClick={() => void removeBlock(entry.id)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* VIP codes */}
      <section className="mt-8">
        <h2 className="text-lg font-semibold text-gray-900">School Code generator</h2>
        <p className="mt-1 text-sm text-gray-600">
          Generates unique codes in the existing SCHOOL-VIP30 format. A code added to a tracker
          row is generated automatically; these extra codes only work once they are saved for a
          registered school — create them in /school-admin (VIP codes) after generating them here.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="text-xs font-medium text-gray-500">How many</span>
            <input
              type="number"
              min={1}
              max={500}
              value={vipCount}
              onChange={(e) => setVipCount(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
              className={`${inputCls} mt-1 w-24`}
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-gray-500">Prefix</span>
            <input
              value={vipPrefix}
              onChange={(e) => setVipPrefix(e.target.value)}
              placeholder="SCHOOL"
              className={`${inputCls} mt-1 w-40`}
            />
          </label>
          <button type="button" onClick={generateCodes} className={btnPrimary}>
            Generate codes
          </button>
          {vipCodes.length > 0 && (
            <button type="button" onClick={copyCodes} className={btnSecondary}>
              {copied ? "Copied!" : "Copy all"}
            </button>
          )}
        </div>
        {vipError && <p className="mt-2 text-sm text-red-600">{vipError}</p>}
        {vipCodes.length > 0 && (
          <ul className="mt-3 columns-2 gap-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm font-mono text-gray-900 sm:columns-3">
            {vipCodes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
