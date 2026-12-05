import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import {
  isOutreachStage,
  validateOutreachSchoolInput,
  type OutreachStage,
} from "@/lib/outreach";
import { isOutreachAuthed } from "@/lib/outreachAuth";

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
 * POST   → { name, contact_email, domain?, status?, notes? } → created row
 * PATCH  → { id, ...fields } → updated row (status must be a pipeline stage)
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
  return NextResponse.json({ ok: true, schools: data ?? [] });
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
  };
  const validationError = validateOutreachSchoolInput(input);
  if (validationError) {
    return NextResponse.json({ ok: false, error: validationError }, { status: 400 });
  }
  const { data, error } = await sb
    .from("outreach_schools")
    .insert({
      ...input,
      drip_step: 0,
      next_send_at: null,
    })
    .select()
    .single();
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
  if (body.status !== undefined) {
    if (!isOutreachStage(body.status)) {
      return NextResponse.json({ ok: false, error: "Unknown pipeline status." }, { status: 400 });
    }
    updates.status = body.status;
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
