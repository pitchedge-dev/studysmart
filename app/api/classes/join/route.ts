import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole, getSupabaseWithToken, isSupabaseConfigured } from "@/lib/supabase";
import { normalizeClassCode } from "@/lib/classCodes";

/**
 * POST /api/classes/join — a school student joins a class with the
 * Class Code their teacher gave them (Wave 8, Dec 6 2026 — Worker C).
 *
 * Auth: the caller's Supabase access token rides as
 * `Authorization: Bearer <token>` (same pattern as
 * /api/checkout — see lib/authedFetch on the client). The route
 * resolves the caller with that token, then does the class lookup
 * and the insert with the service-role client (migration 0038:
 * class_codes has no write policy for authenticated users — writes
 * go through this route only; the route does its own auth check).
 *
 * Body: { code } → the code is normalized first (upper-case,
 * A-Z0-9/hyphens, 3–24 chars — lib/classCodes.ts, Worker A).
 *   - invalid format → 400 { ok: false, reason }.
 *   - no class uses the code → 200 { ok: false, reason:
 *     "No class uses that code yet — check it with your teacher." }.
 *   - already enrolled → 200 { ok: false, reason:
 *     "You're already in that class." } (including the
 *     unique-violation race: two taps at once join once).
 *   - success → 200 { ok: true, className, classCode }.
 *
 * Class codes are unique per school, not globally — the same code
 * can exist at two schools. When several rows share a code, the one
 * at a school where the caller already holds an approved membership
 * wins; when that still leaves several, the join is refused honestly
 * instead of silently picking a school. Never leaks other students'
 * data: the only rows read are the class row and the caller's own
 * enrollment row.
 *
 * When migration 0038 has not been applied live yet (or the
 * service-role key is unset), the route answers 503 honestly —
 * never a fake success.
 */

export const dynamic = "force-dynamic";

function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}

function notAuthed() {
  return NextResponse.json(
    { ok: false, error: "Sign in to join a class." },
    { status: 401 },
  );
}

function notConfigured() {
  return NextResponse.json(
    {
      ok: false,
      reason:
        "Joining a class isn't set up yet — ask your teacher to check with StudySMART.",
    },
    { status: 503 },
  );
}

export async function POST(req: NextRequest) {
  const token = bearerToken(req);
  if (!token || !isSupabaseConfigured()) return notAuthed();
  const sb = getSupabaseWithToken(token);
  if (!sb) return notAuthed();
  const { data, error } = await sb.auth.getUser(token);
  const user = !error ? data?.user ?? null : null;
  if (!user) return notAuthed();

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, reason: "Send a Class Code to join." },
      { status: 400 },
    );
  }
  const code = normalizeClassCode(
    typeof body?.code === "string" ? body.code : "",
  );
  if (!code) {
    return NextResponse.json(
      {
        ok: false,
        reason:
          "That code doesn't look right — Class Codes are 3–24 letters, numbers and hyphens (e.g. ALGEBRA-P2).",
      },
      { status: 400 },
    );
  }

  const service = getSupabaseServiceRole();
  if (!service) return notConfigured();

  const { data: classRows, error: classError } = await service
    .from("class_codes")
    .select("id, school_id, code, name")
    .eq("code", code);
  if (classError) {
    // 42P01 = the table does not exist yet (migration 0038 not
    // applied live) — an honest 503, never a fake "no such class".
    if (classError.code === "42P01") return notConfigured();
    return NextResponse.json(
      { ok: false, reason: "Could not look up that class — try again." },
      { status: 500 },
    );
  }
  const rows = (classRows as Array<{
    id: string;
    school_id: string;
    code: string;
    name: string;
  }>) ?? [];
  if (rows.length === 0) {
    return NextResponse.json({
      ok: false,
      reason: "No class uses that code yet — check it with your teacher.",
    });
  }
  let classRow = rows[0] as (typeof rows)[number];
  if (rows.length > 1) {
    // Same code at several schools: prefer the one at a school the
    // caller is already a member of; refuse honestly when that
    // still leaves several instead of guessing a school.
    const { data: memberships } = await service
      .from("school_memberships")
      .select("school_id")
      .eq("user_id", user.id)
      .eq("status", "approved");
    const memberSchoolIds = new Set(
      ((memberships as Array<{ school_id: string }> | null) ?? []).map(
        (m) => m.school_id,
      ),
    );
    const memberRows = rows.filter((r) => memberSchoolIds.has(r.school_id));
    if (memberRows.length === 1) {
      classRow = memberRows[0] as (typeof rows)[number];
    } else {
      return NextResponse.json({
        ok: false,
        reason:
          "More than one class uses that code — check the code with your teacher.",
      });
    }
  }

  const { data: existing } = await service
    .from("class_enrollments")
    .select("id")
    .eq("class_code_id", classRow.id)
    .eq("student_id", user.id)
    .maybeSingle();
  if (existing) {
    return NextResponse.json({
      ok: false,
      reason: "You're already in that class.",
    });
  }

  const { error: insertError } = await service
    .from("class_enrollments")
    .insert({ class_code_id: classRow.id, student_id: user.id });
  if (insertError) {
    // 23505 = the unique (class_code_id, student_id) pair fired —
    // a second tap racing the first: the student is already in.
    if (insertError.code === "23505") {
      return NextResponse.json({
        ok: false,
        reason: "You're already in that class.",
      });
    }
    return NextResponse.json(
      { ok: false, reason: "Could not join that class — try again." },
      { status: 500 },
    );
  }

  return NextResponse.json({
    ok: true,
    className: classRow.name,
    classCode: classRow.code,
  });
}
