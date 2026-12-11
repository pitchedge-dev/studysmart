import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import { checkNameAllowed } from "@/lib/nameFilter";
import { isOutreachAuthed } from "@/lib/outreachAuth";

/**
 * /api/name-flags — blocked-name attempts (Wave 38 Job C).
 *
 * POST { name, surface, userId? } — the server re-checks the name
 * with the same filter (lib/nameFilter.ts): an innocent name
 * records nothing, so the flag list cannot be spammed with fake
 * entries. Storage is name_filter_flags (migration 0059, service
 * role only); until it is applied live the answer is the honest
 * { ok: true, flagged: false, needsMigration: true } — the name
 * was still blocked in the UI either way.
 *
 * GET — founder only (same passcode cookie as /admin/outreach):
 * the latest 100 flags for /admin/name-flags.
 */

export const dynamic = "force-dynamic";

const SURFACES = [
  "signup-username",
  "signup-display-name",
  "profile",
  "arena-nickname",
] as const;

function isMissingTable(error: { code?: string; message?: string }): boolean {
  return (
    error.code === "42P01" ||
    /relation .* does not exist|name_filter_flags/i.test(error.message ?? "")
  );
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as {
      name?: unknown;
      surface?: unknown;
      userId?: unknown;
    } | null;
    const name = typeof body?.name === "string" ? body.name.slice(0, 100) : "";
    const surface = SURFACES.includes(body?.surface as (typeof SURFACES)[number])
      ? (body?.surface as string)
      : "profile";
    if (!name.trim()) {
      return NextResponse.json({ ok: false, error: "No name given." }, { status: 400 });
    }
    const check = checkNameAllowed(name);
    if (check.ok) {
      // Not actually blocked — record nothing.
      return NextResponse.json({ ok: true, flagged: false, reason: "name-allowed" });
    }
    const sb = getSupabaseServiceRole();
    if (!sb) {
      return NextResponse.json({ ok: true, flagged: false, needsMigration: true });
    }
    const { error } = await sb.from("name_filter_flags").insert({
      attempted_name: name,
      surface,
      bypass_attempt: check.bypassAttempt,
      user_id:
        typeof body?.userId === "string" && body.userId.trim()
          ? body.userId.trim()
          : null,
    });
    if (error) {
      if (isMissingTable(error)) {
        return NextResponse.json({ ok: true, flagged: false, needsMigration: true });
      }
      console.error("[/api/name-flags] insert failed:", error.message);
      return NextResponse.json({ ok: true, flagged: false, reason: "insert-failed" });
    }
    return NextResponse.json({ ok: true, flagged: true });
  } catch {
    return NextResponse.json({ ok: false, error: "Could not record that." }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  if (!isOutreachAuthed(req)) {
    return NextResponse.json(
      { ok: false, error: "Founder only — sign in on /admin/outreach first." },
      { status: 401 },
    );
  }
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json({ ok: true, flags: [], needsMigration: true });
  }
  const { data, error } = await sb
    .from("name_filter_flags")
    .select("id, attempted_name, surface, bypass_attempt, user_id, created_at")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    if (isMissingTable(error)) {
      return NextResponse.json({ ok: true, flags: [], needsMigration: true });
    }
    console.error("[/api/name-flags] list failed:", error.message);
    return NextResponse.json(
      { ok: false, error: "Could not load name flags." },
      { status: 500 },
    );
  }
  return NextResponse.json({ ok: true, flags: data ?? [] });
}
