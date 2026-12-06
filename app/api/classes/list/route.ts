import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import { truncateUserId } from "@/lib/school";
import type { SchoolRole } from "@/lib/school";

/**
 * GET /api/classes/list
 *
 * The caller's class codes for their school (school from their
 * membership, never from a query param). Teachers see only their
 * own codes; a school_admin sees every code in the school, with
 * the owning teacher's display name when a profile exists — the
 * truncated user id otherwise, never an invented name.
 *
 * → { ok, isAdmin, codes: [{ id, code, name, teacherId,
 *      teacherName, studentCount, createdAt }] }
 * studentCount = rows in class_enrollments for that code.
 */

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Class codes aren't wired up yet — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment.",
      },
      { status: 503 }
    );
  }
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ")
    ? header.slice("Bearer ".length).trim()
    : "";
  if (!token) {
    return NextResponse.json(
      { ok: false, error: "Sign in again — no session token was sent." },
      { status: 401 }
    );
  }
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) {
    return NextResponse.json(
      { ok: false, error: "That session isn't valid any more — sign in again." },
      { status: 401 }
    );
  }
  const userId = data.user.id;
  const { data: membership, error: mErr } = await sb
    .from("school_memberships")
    .select("school_id, role")
    .eq("user_id", userId)
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (mErr || !membership) {
    return NextResponse.json(
      { ok: false, error: "You don't belong to a school yet — join your school first." },
      { status: 403 }
    );
  }
  const schoolId = (membership as { school_id: string }).school_id;
  const role = (membership as { role: string }).role as SchoolRole;
  const isAdmin = role === "school_admin";
  if (role !== "teacher" && !isAdmin) {
    return NextResponse.json(
      { ok: false, error: "Only your school's teachers or admin can view class codes." },
      { status: 403 }
    );
  }

  let query = sb
    .from("class_codes")
    .select("id, code, name, teacher_id, created_at")
    .eq("school_id", schoolId)
    .order("created_at", { ascending: true });
  if (!isAdmin) query = query.eq("teacher_id", userId);
  const { data: codes, error: cErr } = await query;
  if (cErr) {
    return NextResponse.json(
      {
        ok: false,
        error: /relation .* does not exist/i.test(cErr.message ?? "")
          ? "Class codes aren't set up yet — migration 0038 must be applied in Supabase."
          : "Couldn't load your class codes.",
        detail: cErr.message,
      },
      { status: 500 }
    );
  }
  const rows = (codes ?? []) as Array<{
    id: string;
    code: string;
    name: string;
    teacher_id: string;
    created_at: string;
  }>;
  // Enrolled-student counts, counted in memory from the real rows.
  const counts = new Map<string, number>();
  if (rows.length > 0) {
    const { data: enrollments } = await sb
      .from("class_enrollments")
      .select("class_code_id")
      .in(
        "class_code_id",
        rows.map((r) => r.id)
      );
    for (const e of (enrollments ?? []) as Array<{ class_code_id: string }>) {
      counts.set(e.class_code_id, (counts.get(e.class_code_id) ?? 0) + 1);
    }
  }
  // Teacher display names from profiles (same source as the portal
  // roster) — truncated id when there is no profile, never invented.
  const names = new Map<string, string>();
  const teacherIds = [...new Set(rows.map((r) => r.teacher_id))];
  if (teacherIds.length > 0) {
    const { data: profiles } = await sb
      .from("profiles")
      .select("user_id, display_name, username")
      .in("user_id", teacherIds);
    for (const p of (profiles ?? []) as Array<{
      user_id: string;
      display_name: string | null;
      username: string | null;
    }>) {
      names.set(
        p.user_id,
        p.display_name?.trim() || p.username?.trim() || truncateUserId(p.user_id)
      );
    }
  }
  return NextResponse.json({
    ok: true,
    isAdmin,
    codes: rows.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      teacherId: r.teacher_id,
      teacherName: names.get(r.teacher_id) ?? truncateUserId(r.teacher_id),
      studentCount: counts.get(r.id) ?? 0,
      createdAt: r.created_at,
    })),
  });
}
