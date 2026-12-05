import { NextRequest, NextResponse } from "next/server";
import { serviceRoleClient } from "@/lib/outreachServer";
import { isOutreachAuthed } from "@/lib/outreachAuth";

/**
 * /api/outreach/blocklist — do-not-contact list.
 *
 * GET    → { ok, entries: [{ id, email, domain, reason, created_at }] }
 * POST   → { email?, domain?, reason? } — at least one of email /
 *          domain is required. Matching is case-insensitive and by
 *          exact email or exact domain.
 * DELETE → { id } → removes the entry.
 * Founder cookie required. The send route refuses to email anything
 * matching an entry (and the schools route refuses to add it).
 */

export const dynamic = "force-dynamic";

function notAuthed() {
  return NextResponse.json(
    { ok: false, error: "Sign in to the outreach dashboard first (founder passcode)." },
    { status: 401 }
  );
}

function notConfigured() {
  return NextResponse.json(
    { ok: false, error: "Blocklist isn't available — SUPABASE_SERVICE_ROLE_KEY isn't set." },
    { status: 503 }
  );
}

export async function GET(req: NextRequest) {
  if (!isOutreachAuthed(req)) return notAuthed();
  const sb = serviceRoleClient();
  if (!sb) return notConfigured();
  const { data, error } = await sb
    .from("outreach_blocklist")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) {
    return NextResponse.json(
      { ok: false, error: "Couldn't load the blocklist — migration 0031 may not be applied yet.", detail: error.message },
      { status: 503 }
    );
  }
  return NextResponse.json({ ok: true, entries: data ?? [] });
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
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const domain = typeof body.domain === "string" ? body.domain.trim().toLowerCase() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!email && !domain) {
    return NextResponse.json(
      { ok: false, error: "An email address or a domain is required." },
      { status: 400 }
    );
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ ok: false, error: "That email doesn't look like an email address." }, { status: 400 });
  }
  const { data, error } = await sb
    .from("outreach_blocklist")
    .insert({ email, domain, reason })
    .select()
    .single();
  if (error || !data) {
    return NextResponse.json(
      { ok: false, error: "Couldn't add that blocklist entry.", detail: error?.message ?? "No row returned." },
      { status: 500 }
    );
  }
  return NextResponse.json({ ok: true, entry: data });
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
  const { error } = await sb.from("outreach_blocklist").delete().eq("id", id);
  if (error) {
    return NextResponse.json(
      { ok: false, error: "Couldn't remove that blocklist entry.", detail: error.message },
      { status: 500 }
    );
  }
  return NextResponse.json({ ok: true });
}
