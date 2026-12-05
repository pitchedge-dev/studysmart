import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import {
  DRIP_TEMPLATES,
  isDripDue,
  nextDripStep,
  renderDripTemplate,
  type DripTemplate,
  type OutreachSchool,
} from "@/lib/outreach";
import { isOutreachAuthed } from "@/lib/outreachAuth";

/**
 * /api/outreach/drip — 3-step email drip, dry-run list + send attempt.
 *
 * GET  → the due drafts as JSON (dry-run list, nothing is sent):
 *         { ok, dryRun: true, sent: false, drafts: [...] } where each
 *         draft is { schoolId, schoolName, to, step, subject, body }.
 *         Auth: founder cookie, or Authorization: Bearer
 *         OUTREACH_CRON_SECRET (for a future scheduler — see below).
 *
 * POST → attempts to send the due drafts. TODAY THIS ALWAYS ANSWERS
 *         501: there is NO in-app mail sender in this codebase
 *         (checked Dec 5: no nodemailer, Resend, SendGrid, or Gmail
 *         send call anywhere in lib/ or app/). The route MUST NOT
 *         pretend to send — it returns the drafts it would have sent
 *         and says plainly that delivery is not wired. drip_step is
 *         never advanced until a real send succeeds, so nothing is
 *         lost: the same drafts come back due on the next call.
 *
 * Templates: GET renders the repo defaults (DRIP_TEMPLATES in
 * lib/outreach.ts). POST accepts { templates } — the dashboard's
 * edited templates — so a send uses the founder's current wording.
 * Template edits made in the dashboard are NOT persisted server-side
 * yet (there is no templates table); until one exists, the scheduled
 * sender will use the repo defaults. That is a known gap, not a
 * silent fallback.
 *
 * SCHEDULING — there is no scheduler in this repo (no vercel.json,
 * no cron job anywhere in the codebase). To run the drip on a
 * schedule the parent must add one, e.g. a Vercel Cron entry in a new
 * vercel.json hitting GET /api/outreach/drip with
 * `Authorization: Bearer $OUTREACH_CRON_SECRET`, plus a real mail
 * sender wired into POST. Until then this route is a manual dry-run
 * list the founder opens from the dashboard.
 */

export const dynamic = "force-dynamic";

function serviceRoleClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

/** Founder cookie, or the cron secret for scheduled (non-browser) calls. */
function isAuthorized(req: NextRequest): boolean {
  if (isOutreachAuthed(req)) return true;
  const secret = process.env.OUTREACH_CRON_SECRET;
  if (!secret) return false;
  const header = req.headers.get("authorization") ?? "";
  return header === `Bearer ${secret}`;
}

type Draft = {
  schoolId: string;
  schoolName: string;
  to: string;
  step: 1 | 2 | 3;
  subject: string;
  body: string;
};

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

async function dueDrafts(
  templates: DripTemplate[]
): Promise<{ drafts: Draft[]; error?: string; status?: number }> {
  const sb = serviceRoleClient();
  if (!sb) {
    return {
      drafts: [],
      error:
        "Drip list isn't available — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment, and migration 0021 must be applied in Supabase.",
      status: 503,
    };
  }
  const { data, error } = await sb
    .from("outreach_schools")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) {
    return {
      drafts: [],
      error:
        "Couldn't load the tracker — the outreach_schools table isn't there yet. Apply migration 0021 in Supabase and try again.",
      status: 503,
    };
  }
  const now = new Date();
  const drafts: Draft[] = [];
  for (const row of (data ?? []) as OutreachSchool[]) {
    if (!isDripDue(row, now)) continue;
    const step = nextDripStep(row.drip_step);
    if (step === null) continue;
    const template = templates.find((t) => t.step === step);
    if (!template) continue;
    const rendered = renderDripTemplate(template, row);
    drafts.push({
      schoolId: row.id,
      schoolName: row.name,
      to: row.contact_email,
      step,
      subject: rendered.subject,
      body: rendered.body,
    });
  }
  return { drafts };
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json(
      { ok: false, error: "Sign in to the outreach dashboard first (founder passcode)." },
      { status: 401 }
    );
  }
  const { drafts, error, status } = await dueDrafts(DRIP_TEMPLATES);
  if (error) {
    return NextResponse.json({ ok: false, error }, { status: status ?? 503 });
  }
  return NextResponse.json({
    ok: true,
    dryRun: true,
    sent: false,
    drafts,
    note: "Dry-run list only — nothing was sent. No in-app mail sender exists yet; see /api/outreach/drip route header for what the parent must wire before POST can send.",
  });
}

export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json(
      { ok: false, error: "Sign in to the outreach dashboard first (founder passcode)." },
      { status: 401 }
    );
  }
  let templates = DRIP_TEMPLATES;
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
    // Empty / non-JSON body: fall through with the repo defaults.
  }
  const { drafts, error, status } = await dueDrafts(templates);
  if (error) {
    return NextResponse.json({ ok: false, sent: false, error }, { status: status ?? 503 });
  }
  // No in-app mail sender exists (verified Dec 5 — no nodemailer,
  // Resend, SendGrid, or Gmail send anywhere in the codebase), so
  // this route refuses to claim a send. The drafts are returned so
  // the founder can send them manually, and drip_step is NOT advanced.
  return NextResponse.json(
    {
      ok: false,
      sent: false,
      drafts,
      error:
        "No in-app mail sender exists, so nothing was sent. Wire a mail provider (e.g. Resend) into this route and re-run — the drafts above are exactly what would go out, and drip_step has not been advanced.",
    },
    { status: 501 }
  );
}
