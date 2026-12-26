import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import {
  isCampaignStatus,
  isOutreachStage,
  regionForState,
  validateOutreachSchoolInput,
  type CampaignStatus,
  type OutreachStage,
} from "@/lib/outreach";
import { isOutreachAuthed } from "@/lib/outreachAuth";
import { generateVipCodeBatch } from "@/lib/schoolCodes";

/**
 * /api/outreach/schools — CRUD for the outreach_schools tracker table.
 *
 * Why a server route instead of the browser Supabase client: migration
 * 0021 enables RLS on outreach_schools with NO public policies, so the
 * anon key can never read or write the founder's pipeline. This route
 * is the only access path, and it uses the SUPABASE_SERVICE_ROLE_KEY
 * (server-side env var only — never NEXT_PUBLIC_*, never in the repo).
 * Every method requires the founder cookie from /api/outreach/auth.
 *
 * If SUPABASE_SERVICE_ROLE_KEY is unset, every call fails honestly
 * with 503 ("service-role key isn't set") — never a fake success.
 *
 * GET    → { ok, schools: OutreachSchool[] }
 * POST   → { name, contact_email, domain?, status?, notes?, city?,
 *           state?, contact_name?, role?, timezone?, region?,
 *           vip_code? } → created row. Dedup: an email already in
 *           the tracker (case-insensitive) is refused with 409 — a
 *           school is never emailed twice because it was added
 *           twice. Blocklisted emails/domains are refused the same
 *           way. A missing vip_code is auto-generated (one code per
 *           school, SCHOOL-VIP30 format); the code only becomes
 *           redeemable once it is saved for a registered school in
 *           /school-admin.
 * PATCH  → { id, ...fields } → updated row (status must be a pipeline
 *           stage; campaign_status must be a campaign status).
 * DELETE → { id } → { ok: true }
 *
 * NOTE: there is no in-repo scheduler for the drip (no vercel.json,
 * no cron in this codebase). The drip route documents where the parent
 * should schedule it.
 */

export const dynamic = "force-dynamic";

function serviceRoleClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

function notAuthed() {
  return NextResponse.json(
    { ok: false, error: "Sign in to the outreach dashboard first (founder passcode)." },
    { status: 401 }
  );
}

function notConfigured() {
  return NextResponse.json(
    {
      ok: false,
      error:
        "Outreach tracker isn't wired up yet — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment, and migration 0021 must be applied in Supabase.",
    },
    { status: 503 }
  );
}

export async function GET(req: NextRequest) {
  if (!isOutreachAuthed(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) return notConfigured();
  const { data, error } = await sb
    .from("outreach_schools")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) {
    // Missing table (migration 0021 not applied yet) surfaces here.
    return NextResponse.json(
      {
        ok: false,
        error:
          "Couldn't load the tracker — the outreach_schools table isn't there yet. Apply migration 0021 in Supabase and try again.",
        detail: error.message,
      },
      { status: 503 }
    );
  }
  // Wave 73: attach each school's ONE school code (access_codes
  // type 'school') so the dashboard shows it prominently. Best
  // effort — pre-0099 rows simply read as "".
  const schools = (data ?? []) as Record<string, unknown>[];
  try {
    const { data: codeRows } = await sb
      .from("access_codes")
      .select("code, school_name, outreach_school_id")
      .eq("type", "school")
      .in("status", ["active", "paid"]);
    const byOutreachId = new Map<string, string>();
    const byName = new Map<string, string>();
    for (const r of (codeRows ?? []) as {
      code: string; school_name: string | null;
      outreach_school_id: string | null;
    }[]) {
      if (r.outreach_school_id) byOutreachId.set(r.outreach_school_id, r.code);
      if (r.school_name) byName.set(r.school_name.toLowerCase(), r.code);
    }
    for (const school of schools) {
      school.school_code =
        byOutreachId.get(String(school.id ?? "")) ??
        byName.get(String(school.name ?? "").toLowerCase()) ??
        "";
    }
  } catch {
    // Dashboard still loads without codes.
  }
  return NextResponse.json({ ok: true, schools });
}

export async function POST(req: NextRequest) {
  if (!isOutreachAuthed(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) return notConfigured();
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Request body must be JSON." }, { status: 400 });
  }
  const input = {
    name: typeof body.name === "string" ? body.name.trim() : "",
    contact_email: typeof body.contact_email === "string" ? body.contact_email.trim() : "",
    domain: typeof body.domain === "string" ? body.domain.trim() : "",
    status: (isOutreachStage(body.status) ? body.status : "contacted") as OutreachStage,
    notes: typeof body.notes === "string" ? body.notes : "",
    city: typeof body.city === "string" ? body.city.trim() : "",
    state: typeof body.state === "string" ? body.state.trim() : "",
    contact_name: typeof body.contact_name === "string" ? body.contact_name.trim() : "",
    first_name: typeof body.first_name === "string" ? body.first_name.trim() : "",
    role: typeof body.role === "string" ? body.role.trim() : "",
    timezone: typeof body.timezone === "string" ? body.timezone.trim() : "EST",
    region:
      typeof body.region === "string" && body.region.trim() !== ""
        ? body.region.trim()
        : regionForState(typeof body.state === "string" ? body.state : ""),
    vip_code: typeof body.vip_code === "string" ? body.vip_code.trim().toUpperCase() : "",
    campaign_status: (isCampaignStatus(body.campaign_status)
      ? body.campaign_status
      : "queued") as CampaignStatus,
    source_url: typeof body.source_url === "string" ? body.source_url.trim() : "",
  };
  const validationError = validateOutreachSchoolInput(input);
  if (validationError) {
    return NextResponse.json({ ok: false, error: validationError }, { status: 400 });
  }
  // Dedup: the same email twice would mean the same contact gets the
  // drip twice. Refuse with 409 and name the existing school.
  const { data: existing } = await sb
    .from("outreach_schools")
    .select("id, name")
    .ilike("contact_email", input.contact_email)
    .limit(1)
    .maybeSingle();
  if (existing) {
    return NextResponse.json(
      {
        ok: false,
        error: `"${input.contact_email}" is already in the tracker as "${(existing as { name: string }).name}" — a school is never emailed twice.`,
      },
      { status: 409 }
    );
  }
  // Blocklist: never add (and therefore never email) a blocked
  // address or domain.
  const { data: blocked } = await sb.from("outreach_blocklist").select("email, domain");
  const emailLower = input.contact_email.toLowerCase();
  const domainLower = (input.domain || emailLower.split("@")[1] || "").toLowerCase();
  const isBlocked = ((blocked ?? []) as { email?: string; domain?: string }[]).some(
    (b) =>
      (b.email && b.email.toLowerCase() === emailLower) ||
      (b.domain && b.domain.toLowerCase() === domainLower)
  );
  if (isBlocked) {
    return NextResponse.json(
      { ok: false, error: `"${input.contact_email}" is on the do-not-contact list — it can't be added to the tracker.` },
      { status: 409 }
    );
  }
  // One VIP pilot code per school, auto-generated when the founder
  // didn't supply one. (The code becomes redeemable only once it is
  // saved for a registered school — see the dashboard note.)
  // Up to 3 contacts per school legitimately SHARE one code, so a
  // supplied code is never swapped for a fresh one on collision —
  // only an auto-generated code gets one retry.
  let vipCode = input.vip_code;
  const vipSupplied = vipCode.length > 0;
  if (!vipCode) {
    const prefix =
      input.name
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "")
        .slice(0, 8) || "SCHOOL";
    vipCode = generateVipCodeBatch(1, { prefix })[0];
  }
  // First name defaults to the first word of the contact name when
  // the importer didn't supply one (the {{FirstName}} tag needs it).
  if (!input.first_name && input.contact_name) {
    input.first_name = input.contact_name.split(/\s+/)[0] || "";
  }
  const row = {
    ...input,
    vip_code: vipCode,
    drip_step: 0,
    next_send_at: null,
  };
  let { data, error } = await sb.from("outreach_schools").insert(row).select().single();
  if (error && /vip_code|duplicate key/i.test(error.message) && !vipSupplied) {
    // Astronomically unlikely code collision (random 4-char suffix):
    // one fresh code and a single retry, then an honest error.
    const retryPrefix =
      input.name
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "")
        .slice(0, 8) || "SCHOOL";
    const retry = await sb
      .from("outreach_schools")
      .insert({ ...row, vip_code: generateVipCodeBatch(1, { prefix: retryPrefix })[0] })
      .select()
      .single();
    data = retry.data;
    error = retry.error;
  }
  if (error || !data) {
    return NextResponse.json(
      { ok: false, error: "Couldn't add that school.", detail: error?.message ?? "No row returned." },
      { status: 500 }
    );
  }
  return NextResponse.json({ ok: true, school: data });
}

export async function PATCH(req: NextRequest) {
  if (!isOutreachAuthed(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) return notConfigured();
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Request body must be JSON." }, { status: 400 });
  }
  const id = typeof body.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ ok: false, error: "id is required." }, { status: 400 });
  const updates: Record<string, unknown> = {};
  if (typeof body.name === "string") updates.name = body.name.trim();
  if (typeof body.contact_email === "string") updates.contact_email = body.contact_email.trim();
  if (typeof body.domain === "string") updates.domain = body.domain.trim();
  if (typeof body.notes === "string") updates.notes = body.notes;
  if (typeof body.city === "string") updates.city = body.city.trim();
  if (typeof body.state === "string") updates.state = body.state.trim();
  if (typeof body.contact_name === "string") updates.contact_name = body.contact_name.trim();
  if (typeof body.first_name === "string") updates.first_name = body.first_name.trim();
  if (typeof body.role === "string") updates.role = body.role.trim();
  if (typeof body.source_url === "string") updates.source_url = body.source_url.trim();
  if (typeof body.timezone === "string") updates.timezone = body.timezone.trim();
  if (typeof body.region === "string") updates.region = body.region.trim();
  if (typeof body.vip_code === "string") updates.vip_code = body.vip_code.trim().toUpperCase();
  if (typeof body.do_not_contact === "boolean") updates.do_not_contact = body.do_not_contact;
  if (body.status !== undefined) {
    if (!isOutreachStage(body.status)) {
      return NextResponse.json({ ok: false, error: "Unknown pipeline status." }, { status: 400 });
    }
    updates.status = body.status;
  }
  if (body.campaign_status !== undefined) {
    if (!isCampaignStatus(body.campaign_status)) {
      return NextResponse.json({ ok: false, error: "Unknown campaign status." }, { status: 400 });
    }
    updates.campaign_status = body.campaign_status;
  }
  if (body.drip_step !== undefined) {
    const step = Number(body.drip_step);
    if (!Number.isInteger(step) || step < 0 || step > 3) {
      return NextResponse.json({ ok: false, error: "drip_step must be 0–3." }, { status: 400 });
    }
    updates.drip_step = step;
  }
  if (body.next_send_at !== undefined) {
    updates.next_send_at =
      body.next_send_at === null ? null : typeof body.next_send_at === "string" ? body.next_send_at : undefined;
  }
  if (updates.name !== undefined && String(updates.name).trim() === "") {
    return NextResponse.json({ ok: false, error: "School name can't be empty." }, { status: 400 });
  }
  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ ok: false, error: "Nothing to update." }, { status: 400 });
  }
  const { data, error } = await sb
    .from("outreach_schools")
    .update(updates)
    .eq("id", id)
    .select()
    .single();
  if (error || !data) {
    return NextResponse.json(
      { ok: false, error: "Couldn't update that school.", detail: error?.message ?? "No row returned." },
      { status: 500 }
    );
  }
  return NextResponse.json({ ok: true, school: data });
}

export async function DELETE(req: NextRequest) {
  if (!isOutreachAuthed(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) return notConfigured();
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Request body must be JSON." }, { status: 400 });
  }
  const id = typeof body.id === "string" ? body.id : "";
  if (!id) return NextResponse.json({ ok: false, error: "id is required." }, { status: 400 });
  const { error } = await sb.from("outreach_schools").delete().eq("id", id);
  if (error) {
    return NextResponse.json(
      { ok: false, error: "Couldn't delete that school.", detail: error.message },
      { status: 500 }
    );
  }
  return NextResponse.json({ ok: true });
}
