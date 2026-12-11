import { NextRequest, NextResponse } from "next/server";
import { getSupabase, getSupabaseWithToken } from "@/lib/supabase";

/**
 * /api/silent-help — Silent Help alerts (Batch 3, item 8) + tab-switch
 * alerts from the test-day lockscreen (item 16).
 *
 * POST: a student quietly pings the teacher dashboard with their
 * name + the exact problem/step. GET: the teacher dashboard lists
 * recent alerts for a school. Both need migration 0017
 * (silent_help_alerts table); until it is applied live the route
 * says so honestly ({ stored: false } / { alerts: [], needsMigration:
 * true }) instead of failing or pretending the alert arrived.
 */
export type SilentHelpAlert = {
  id: string;
  student_name: string;
  problem: string;
  step: string | null;
  class_name: string | null;
  kind: string;
  /** Whether a teacher has resolved this alert (migration 0017).
   *  The nav badge counts alerts with resolved === false. */
  resolved?: boolean;
  created_at: string;
};

function isMissingRelation(error: { code?: string; message?: string }): boolean {
  return error?.code === "42P01" || /relation .* does not exist/i.test(error?.message ?? "");
}

export async function GET(req: NextRequest) {
  // Wave 35 Job D: forward the caller's session token when they
  // sent one (the teacher dashboard polls signed-in), so the RLS
  // staff branch sees a real auth.uid(). Without a token this is
  // the anon client exactly as before — school-less alerts only.
  // (The anon list also needs migration 0057: the policy's
  // school_memberships subquery 42501'd for anon, which had no
  // grant on that table — see the migration header.)
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const sb = getSupabaseWithToken(token || null);
  if (!sb) {
    return NextResponse.json({ alerts: [], needsMigration: true });
  }
  const schoolId = req.nextUrl.searchParams.get("schoolId");
  let query = sb
    .from("silent_help_alerts")
    .select("id, student_name, problem, step, class_name, kind, resolved, created_at")
    .order("created_at", { ascending: false })
    .limit(50);
  if (schoolId) query = query.eq("school_id", schoolId);
  const { data, error } = await query;
  if (error) {
    if (isMissingRelation(error)) return NextResponse.json({ alerts: [], needsMigration: true });
    console.error("[/api/silent-help] list failed:", error.message);
    return NextResponse.json({ error: "Could not load alerts." }, { status: 500 });
  }
  return NextResponse.json({ alerts: (data ?? []) as SilentHelpAlert[] });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { studentName, problem, step, className, schoolId, kind } = body as {
      studentName?: string;
      problem?: string;
      step?: string | null;
      className?: string | null;
      schoolId?: string | null;
      kind?: string;
    };
    if (typeof problem !== "string" || !problem.trim()) {
      return NextResponse.json({ error: "Say what you're stuck on." }, { status: 400 });
    }
    const sb = getSupabase();
    if (!sb) {
      return NextResponse.json({ stored: false, error: "Alerts aren't set up yet — please raise your hand instead." });
    }
    const { data, error } = await sb
      .from("silent_help_alerts")
      .insert({
        student_name: typeof studentName === "string" && studentName.trim() ? studentName.trim().slice(0, 120) : "A student",
        problem: problem.trim().slice(0, 500),
        step: typeof step === "string" && step.trim() ? step.trim().slice(0, 300) : null,
        class_name: typeof className === "string" && className.trim() ? className.trim().slice(0, 120) : null,
        school_id: typeof schoolId === "string" && schoolId.trim() ? schoolId.trim() : null,
        kind: kind === "tab-switch" ? "tab-switch" : "silent-help",
      })
      .select("id")
      .single();
    if (error) {
      if (isMissingRelation(error)) {
        return NextResponse.json({ stored: false, error: "Your teacher's alert inbox isn't set up yet — please raise your hand instead." });
      }
      console.error("[/api/silent-help] insert failed:", error.message);
      return NextResponse.json({ stored: false, error: "Couldn't send the alert. Try again, or raise your hand." });
    }
    return NextResponse.json({ stored: true, id: (data as { id?: string } | null)?.id ?? null });
  } catch (err) {
    console.error("[/api/silent-help] error:", err);
    return NextResponse.json({ stored: false, error: "Couldn't send the alert." }, { status: 500 });
  }
}
