import { NextRequest, NextResponse } from "next/server";
import { isOutreachAuthed } from "@/lib/outreachAuth";
import { getSupabaseServiceRole } from "@/lib/supabase";
import { validateAnnouncementInput } from "@/lib/changelog";
import {
  listAllAnnouncements,
  rowToAnnouncement,
} from "@/lib/announcementsServer";

/**
 * /api/admin/announcements — founder control for the announcements
 * bar (Wave 61), gated with the same passcode cookie as the other
 * /admin tabs (lib/outreachAuth.ts). Writes via service role.
 * Honest degradation: no service key / migration not applied yet
 * returns 503 saying so, never a fake success.
 */
export const dynamic = "force-dynamic";

function unauthed() {
  return NextResponse.json(
    { ok: false, error: "Founder passcode required." },
    { status: 401 },
  );
}

function unavailable() {
  return NextResponse.json(
    {
      ok: false,
      error:
        "Announcements storage isn't available yet — apply migration 0088_announcements.sql in Supabase (and check the service-role key).",
    },
    { status: 503 },
  );
}

export async function GET(req: NextRequest) {
  if (!isOutreachAuthed(req)) return unauthed();
  const announcements = await listAllAnnouncements();
  if (announcements === null) return unavailable();
  return NextResponse.json({ ok: true, announcements });
}

export async function POST(req: NextRequest) {
  if (!isOutreachAuthed(req)) return unauthed();
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const parsed = validateAnnouncementInput(
    (body ?? {}) as Record<string, unknown>,
  );
  if (!parsed.ok) {
    return NextResponse.json(
      { ok: false, error: parsed.error },
      { status: 400 },
    );
  }
  const sb = getSupabaseServiceRole();
  if (!sb) return unavailable();
  const v = parsed.value;
  const { data, error } = await sb
    .from("site_announcements")
    .insert({
      message: v.message,
      link_url: v.linkUrl,
      link_label: v.linkLabel,
      priority: v.priority,
      starts_at: v.startsAt,
      ends_at: v.endsAt,
      is_active: true,
    })
    .select(
      "id, message, link_url, link_label, priority, starts_at, ends_at, is_active, created_at",
    )
    .single();
  if (error || !data) return unavailable();
  return NextResponse.json({
    ok: true,
    announcement: rowToAnnouncement(data),
  });
}

/** PATCH { id, isActive } — pause/resume without deleting history. */
export async function PATCH(req: NextRequest) {
  if (!isOutreachAuthed(req)) return unauthed();
  let body: { id?: unknown; isActive?: unknown } = {};
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }
  if (typeof body.id !== "string" || typeof body.isActive !== "boolean") {
    return NextResponse.json(
      { ok: false, error: "id and isActive are required." },
      { status: 400 },
    );
  }
  const sb = getSupabaseServiceRole();
  if (!sb) return unavailable();
  const { error } = await sb
    .from("site_announcements")
    .update({ is_active: body.isActive })
    .eq("id", body.id);
  if (error) return unavailable();
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  if (!isOutreachAuthed(req)) return unauthed();
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json(
      { ok: false, error: "id is required." },
      { status: 400 },
    );
  }
  const sb = getSupabaseServiceRole();
  if (!sb) return unavailable();
  const { error } = await sb
    .from("site_announcements")
    .delete()
    .eq("id", id);
  if (error) return unavailable();
  return NextResponse.json({ ok: true });
}
