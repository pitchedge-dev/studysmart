import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import { authenticateSchoolCaller } from "@/lib/schoolAdminServer";
import { hasSchoolPermission, truncateUserId, type SchoolRole } from "@/lib/school";

/**
 * GET /api/school-admin/audit-log
 *
 * The caller's school's recent audit rows (migration 0039),
 * newest first, limit 100. Actor shown as display name when
 * resolvable, else the truncated id — never an invented name.
 *
 * → { ok, rows: [{ id, action, detail, actorName, actorId,
 *      createdAt }] }
 *
 * Caller auth is a Bearer session token; the school comes from the
 * caller's membership, NEVER from a query param. Only school_admin
 * or tech_department members of that school may read it.
 */

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  // Caller auth lives in lib/schoolAdminServer.ts (Wave 16 Job A):
  // user-client first, service role only as a fallback — the old
  // service-only lookup folded ANY read failure into "You don't
  // belong to a school yet".
  const auth = await authenticateSchoolCaller(req);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status }
    );
  }
  const { schoolId, role } = auth.caller;
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Audit logs aren't wired up yet — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment.",
      },
      { status: 503 }
    );
  }
  if (
    !hasSchoolPermission(role, "viewExecutivePortal") &&
    !hasSchoolPermission(role, "viewTechPortal")
  ) {
    return NextResponse.json(
      { ok: false, error: "Only your school's admin or tech department can view the audit log." },
      { status: 403 }
    );
  }
  const { data: rows, error: rErr } = await sb
    .from("school_audit_logs")
    .select("id, actor_id, action, detail, created_at")
    .eq("school_id", schoolId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (rErr) {
    return NextResponse.json(
      {
        ok: false,
        error: /relation .* does not exist/i.test(rErr.message ?? "")
          ? "Audit logs aren't set up yet — migration 0039 must be applied in Supabase."
          : "Couldn't load the audit log.",
        detail: rErr.message,
      },
      { status: 500 }
    );
  }
  const logRows = (rows ?? []) as Array<{
    id: string;
    actor_id: string | null;
    action: string;
    detail: string | null;
    created_at: string;
  }>;
  const names = new Map<string, string>();
  const actorIds = [...new Set(logRows.map((r) => r.actor_id).filter(Boolean))] as string[];
  if (actorIds.length > 0) {
    const { data: profiles } = await sb
      .from("profiles")
      .select("user_id, display_name, username")
      .in("user_id", actorIds);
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
    rows: logRows.map((r) => ({
      id: r.id,
      action: r.action,
      detail: r.detail,
      actorId: r.actor_id,
      actorName: r.actor_id
        ? (names.get(r.actor_id) ?? truncateUserId(r.actor_id))
        : "System",
      createdAt: r.created_at,
    })),
  });
}
