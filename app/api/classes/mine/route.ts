import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole, getSupabaseWithToken, isSupabaseConfigured } from "@/lib/supabase";

/**
 * GET /api/classes/mine — the signed-in student's joined classes
 * (Wave 8, Dec 6 2026 — Worker C).
 *
 * Auth: the caller's Supabase access token rides as
 * `Authorization: Bearer <token>` (same pattern as /api/checkout).
 * The route resolves the caller with that token, then reads the
 * caller's enrollments with the service-role client (migration
 * 0038) and joins the class rows + school names server-side.
 *
 * Returns { ok: true, classes: [{ id, code, name, schoolName,
 * joinedAt }] } — `id` is the class_codes row id. An empty array
 * when the student has joined no class yet is honest, not an
 * error. Never leaks other students' data: only the caller's own
 * enrollment rows are read.
 *
 * When migration 0038 has not been applied live yet (or the
 * service-role key is unset), the route answers 503 honestly.
 */

export const dynamic = "force-dynamic";

function bearerToken(req: NextRequest): string | null {
  const auth = req.headers.get("authorization") ?? "";
  return /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() ?? null;
}

export async function GET(req: NextRequest) {
  const token = bearerToken(req);
  if (!token || !isSupabaseConfigured()) {
    return NextResponse.json(
      { ok: false, error: "Sign in to see your classes." },
      { status: 401 },
    );
  }
  const sb = getSupabaseWithToken(token);
  if (!sb) {
    return NextResponse.json(
      { ok: false, error: "Sign in to see your classes." },
      { status: 401 },
    );
  }
  const { data, error } = await sb.auth.getUser(token);
  const user = !error ? data?.user ?? null : null;
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Sign in to see your classes." },
      { status: 401 },
    );
  }

  const service = getSupabaseServiceRole();
  if (!service) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Your classes aren't available yet — ask your teacher to check with StudySMART.",
      },
      { status: 503 },
    );
  }

  const { data: enrollments, error: enrollError } = await service
    .from("class_enrollments")
    .select("class_code_id, joined_at")
    .eq("student_id", user.id)
    .order("joined_at", { ascending: true });
  if (enrollError) {
    if (enrollError.code === "42P01") {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Your classes aren't available yet — ask your teacher to check with StudySMART.",
        },
        { status: 503 },
      );
    }
    return NextResponse.json(
      { ok: false, error: "Could not load your classes — try again." },
      { status: 500 },
    );
  }
  const rows = (enrollments as Array<{
    class_code_id: string;
    joined_at: string | null;
  }>) ?? [];
  if (rows.length === 0) return NextResponse.json({ ok: true, classes: [] });

  const classIds = [...new Set(rows.map((r) => r.class_code_id))];
  const { data: classRows, error: classError } = await service
    .from("class_codes")
    .select("id, school_id, code, name")
    .in("id", classIds);
  if (classError) {
    return NextResponse.json(
      { ok: false, error: "Could not load your classes — try again." },
      { status: 500 },
    );
  }
  const classesById = new Map(
    ((classRows as Array<{
      id: string;
      school_id: string;
      code: string;
      name: string;
    }>) ?? []).map((c) => [c.id, c]),
  );
  const schoolIds = [
    ...new Set(
      [...classesById.values()].map((c) => c.school_id).filter(Boolean),
    ),
  ];
  const schoolNameById = new Map<string, string>();
  if (schoolIds.length > 0) {
    const { data: schools } = await service
      .from("schools")
      .select("id, name")
      .in("id", schoolIds);
    for (const s of (schools as Array<{ id: string; name: string }>) ?? []) {
      schoolNameById.set(s.id, s.name);
    }
  }

  const classes = rows
    .map((r) => {
      const c = classesById.get(r.class_code_id);
      if (!c) return null;
      return {
        id: c.id,
        code: c.code,
        name: c.name,
        schoolName: schoolNameById.get(c.school_id) ?? null,
        joinedAt: r.joined_at,
      };
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  return NextResponse.json({ ok: true, classes });
}
