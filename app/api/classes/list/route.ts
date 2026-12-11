import { NextRequest, NextResponse } from "next/server";
import {
  getSupabaseServiceRole,
  getSupabaseWithToken,
} from "@/lib/supabase";
import { truncateUserId } from "@/lib/school";
import type { SchoolRole } from "@/lib/school";
import {
  classCodeListScope,
  lookupApprovedMembership,
  resolveClassesCaller,
} from "@/lib/classCodesServer";

/**
 * GET /api/classes/list
 *
 * The caller's SCHOOL's class codes (school from their
 * membership, never from a query param). Teachers and the
 * school_admin alike see every code in the school, with the
 * owning teacher's display name when a profile exists — the
 * truncated user id otherwise, never an invented name. (Wave 19
 * Job A: teachers used to see only their own codes, so a teacher
 * with no code of their own saw an empty panel while the admin
 * view listed the school's codes.)
 *
 * → { ok, isAdmin, codes: [{ id, code, name, teacherId,
 *      teacherName, studentCount, createdAt }] }
 * studentCount = rows in class_enrollments for that code, or null
 * when the enrolment count could not be read (no service key) —
 * the panel omits the count then, instead of showing a wrong 0.
 *
 * Wave 13 Fix 2: the caller is resolved through the signed-in
 * user's OWN client first (lib/classCodesServer.ts) — RLS lets a
 * user read their own membership row, so no service key is needed
 * — with the service role only as a fallback. A lookup ERROR is a
 * 500, never folded into "you don't belong". The code + name reads
 * run on the user's client too (migration 0038: any signed-in user
 * may select class_codes); only the enrolment COUNTS still need
 * the service role (students may read only their own enrolments),
 * and they degrade to null when the key is missing.
 */

export const dynamic = "force-dynamic";

function bearerToken(req: NextRequest): string | null {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token === "" ? null : token;
}

export async function GET(req: NextRequest) {
  const token = bearerToken(req);
  const userClient = getSupabaseWithToken(token);
  if (!userClient) {
    return NextResponse.json(
      {
        ok: false,
        error: "Class codes aren't set up yet — the server isn't configured.",
      },
      { status: 503 },
    );
  }
  const service = getSupabaseServiceRole();
  // Wave 35 Job D: the panel names its school (?schoolId=) and the
  // membership check is for THAT school — a multi-school admin's
  // most-recent membership is a different school, whose codes are
  // not the ones this panel's heading promises (RETEST-QR-1211
  // was created in the panel's school and never listed).
  const requestedSchoolId =
    req.nextUrl.searchParams.get("schoolId")?.trim() || null;
  const caller = await resolveClassesCaller({
    token,
    getUserId: async (t) => {
      const { data, error } = await userClient.auth.getUser(t);
      return error || !data?.user ? null : data.user.id;
    },
    lookupMembership: (userId) =>
      lookupApprovedMembership(userClient, userId, requestedSchoolId),
    lookupMembershipViaService: service
      ? (userId) => lookupApprovedMembership(service, userId, requestedSchoolId)
      : undefined,
  });
  if (!caller.ok) {
    return NextResponse.json(
      { ok: false, error: caller.error },
      { status: caller.status },
    );
  }
  const { schoolId } = caller;
  const role = caller.role as SchoolRole;
  const isAdmin = role === "school_admin";
  if (role !== "teacher" && !isAdmin) {
    return NextResponse.json(
      { ok: false, error: "Only your school's teachers or admin can view class codes." },
      { status: 403 },
    );
  }

  // Wave 19 Job A: the whole school's codes for teachers and
  // admins alike (classCodeListScope) — never just the caller's
  // own. A teacher with no code of their own still sees the
  // school's codes; the panel auto-issues them one separately.
  let query = userClient
    .from("class_codes")
    .select("id, code, name, teacher_id, created_at")
    .eq("school_id", schoolId)
    .order("created_at", { ascending: true });
  if (classCodeListScope(role) === "own") query = query.eq("teacher_id", caller.userId);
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
      { status: 500 },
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
  // Service role only: a signed-in user may read only their OWN
  // enrolment rows (migration 0038), so the user's own client
  // cannot count a class. Without the key the counts are null and
  // the panel omits them — a wrong 0 is never shown.
  const counts = new Map<string, number>();
  let countsAvailable = false;
  if (rows.length > 0 && service) {
    const { data: enrollments, error: eErr } = await service
      .from("class_enrollments")
      .select("class_code_id")
      .in(
        "class_code_id",
        rows.map((r) => r.id),
      );
    if (!eErr) {
      countsAvailable = true;
      for (const e of (enrollments ?? []) as Array<{ class_code_id: string }>) {
        counts.set(e.class_code_id, (counts.get(e.class_code_id) ?? 0) + 1);
      }
    }
  }
  // Teacher display names from profiles (same source as the portal
  // roster) — truncated id when there is no profile, never invented.
  const names = new Map<string, string>();
  const teacherIds = [...new Set(rows.map((r) => r.teacher_id))];
  if (teacherIds.length > 0) {
    const { data: profiles } = await userClient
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
        p.display_name?.trim() || p.username?.trim() || truncateUserId(p.user_id),
      );
    }
  }
  return NextResponse.json(
    {
      ok: true,
      isAdmin,
      codes: rows.map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        teacherId: r.teacher_id,
        teacherName: names.get(r.teacher_id) ?? truncateUserId(r.teacher_id),
        studentCount: countsAvailable ? (counts.get(r.id) ?? 0) : null,
        createdAt: r.created_at,
      })),
    },
    // A just-created code must list immediately — never serve a
    // cached list (Wave 35 Job D).
    { headers: { "Cache-Control": "no-store" } },
  );
}
