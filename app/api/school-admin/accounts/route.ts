import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import { authenticateSchoolCaller } from "@/lib/schoolAdminServer";
import { truncateUserId, type SchoolRole } from "@/lib/school";

/**
 * /api/school-admin/accounts — account search + management for the
 * Executive portal. School_admin only, same-school only.
 *
 * GET ?q=… → { ok, accounts: [{ userId, displayName, username,
 *   role, status }] } — matched on display name / username / email
 *   (email is matched server-side only and NEVER returned: the
 *   portal roster does not expose other members' emails). Empty q
 *   lists the whole roster (cap 200).
 *
 * POST { action, userId, role?, status? }:
 *   - "set-role" { role } — role must be a valid membership role
 *     incl. tech_department (migration 0037 widened the check).
 *     Refuses to demote the school's only School Admin.
 *   - "reset-enrollments" — deletes that student's
 *     class_enrollments at THIS school only.
 *   - "set-status" { status } — pending / approved / rejected.
 *     "Deactivate" in the UI sets rejected; "Reactivate" sets
 *     approved. Refuses to reject the only School Admin or the
 *     caller's own account.
 *   - There is NO "reassign student" action: no membership-level
 *     reassignment field exists — class assignment lives in
 *     class_enrollments and is changed by the student joining with
 *     a code (or reset-enrollments removing them).
 *
 * Every action writes a school_audit_logs row. Caller auth is a
 * Bearer session token; the school comes from the caller's
 * membership, NEVER from the request body.
 */

export const dynamic = "force-dynamic";

const MEMBERSHIP_ROLES: SchoolRole[] = [
  "school_admin",
  "teacher",
  "student",
  "tech_department",
];
const MEMBERSHIP_STATUSES = ["pending", "approved", "rejected"] as const;

// Caller auth lives in lib/schoolAdminServer.ts (Wave 16 Job A):
// user-client first, service role only as a fallback — the old
// service-only lookup folded ANY read failure into "You don't
// belong to a school yet", which is what hid a real approved admin
// from the executive roster in the Dec 8 re-test.
const authenticateCaller = authenticateSchoolCaller;

async function writeAuditLog(
  schoolId: string,
  actorId: string,
  action: string,
  detail: string
): Promise<void> {
  const sb = getSupabaseServiceRole();
  if (!sb) return;
  const { error } = await sb.from("school_audit_logs").insert({
    school_id: schoolId,
    actor_id: actorId,
    action,
    detail,
  });
  if (error) console.warn("[school-admin/accounts] audit log write failed:", error.message);
}

export async function GET(req: NextRequest) {
  const auth = await authenticateCaller(req);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status }
    );
  }
  const { caller } = auth;
  if (caller.role !== "school_admin") {
    return NextResponse.json(
      { ok: false, error: "Only your school's admin can search accounts." },
      { status: 403 }
    );
  }
  // Roster read (Wave 16 Job A): the caller's OWN client first —
  // RLS 0016 ("Members can view their school roster") lets a school
  // admin read the roster, and "Anyone can view profiles" covers
  // the display names — so a broken Preview service key can no
  // longer hide the roster. The service client is only the fallback
  // when the user-client read errors. Email matching still needs
  // the service client (auth.admin) and degrades to name/username
  // matching without it, as before.
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().toLowerCase();
  const readRoster = async (client: typeof auth.userClient) =>
    client
      .from("school_memberships")
      .select("user_id, role, status")
      .eq("school_id", caller.schoolId)
      .order("created_at", { ascending: true })
      .limit(200);
  let rosterRes = await readRoster(auth.userClient);
  if (rosterRes.error && auth.service) {
    rosterRes = await readRoster(auth.service);
  }
  const { data: members, error } = rosterRes;
  if (error) {
    return NextResponse.json(
      { ok: false, error: "Couldn't load the roster.", detail: error.message },
      { status: 500 }
    );
  }
  const rows = (members ?? []) as Array<{
    user_id: string;
    role: string;
    status: string;
  }>;
  const ids = rows.map((r) => r.user_id);
  const profiles = new Map<string, { displayName: string | null; username: string | null }>();
  if (ids.length > 0) {
    const readProfiles = async (client: typeof auth.userClient) =>
      client
        .from("profiles")
        .select("user_id, display_name, username")
        .in("user_id", ids);
    let profRes = await readProfiles(auth.userClient);
    if (profRes.error && auth.service) {
      profRes = await readProfiles(auth.service);
    }
    const { data: profRows } = profRes;
    for (const p of (profRows ?? []) as Array<{
      user_id: string;
      display_name: string | null;
      username: string | null;
    }>) {
      profiles.set(p.user_id, { displayName: p.display_name, username: p.username });
    }
  }
  // Email matching only: the admin can search by an email they
  // already know, but emails are never returned (the portal roster
  // does not expose other members' emails). If the auth-admin list
  // fails, name/username matching still works.
  const emails = new Map<string, string>();
  const sb = auth.service;
  if (q && sb) {
    try {
      const { data: users, error: uErr } = await sb.auth.admin.listUsers({
        perPage: 1000,
      });
      if (!uErr && users?.users) {
        for (const u of users.users) {
          if (u.email) emails.set(u.id, u.email.toLowerCase());
        }
      }
    } catch {
      // Fall through with name/username matching only.
    }
  }
  const accounts = rows
    .filter((r) => {
      if (!q) return true;
      const p = profiles.get(r.user_id);
      const hay = [
        p?.displayName ?? "",
        p?.username ?? "",
        emails.get(r.user_id) ?? "",
        r.user_id,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    })
    .map((r) => {
      const p = profiles.get(r.user_id);
      return {
        userId: r.user_id,
        displayName:
          p?.displayName?.trim() || p?.username?.trim() || truncateUserId(r.user_id),
        username: p?.username ?? null,
        role: r.role,
        status: r.status,
      };
    });
  return NextResponse.json({ ok: true, accounts });
}

export async function POST(req: NextRequest) {
  const auth = await authenticateCaller(req);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.error },
      { status: auth.status }
    );
  }
  const { caller } = auth;
  if (caller.role !== "school_admin") {
    return NextResponse.json(
      { ok: false, error: "Only your school's admin can change accounts." },
      { status: 403 }
    );
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be JSON." },
      { status: 400 }
    );
  }
  const action = typeof body.action === "string" ? body.action : "";
  const targetUserId = typeof body.userId === "string" ? body.userId : "";
  if (!targetUserId) {
    return NextResponse.json(
      { ok: false, error: "userId is required." },
      { status: 400 }
    );
  }
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Account tools aren't wired up yet — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment.",
      },
      { status: 503 }
    );
  }
  // Same-school only: the target must have a membership at the
  // caller's school.
  const { data: target, error: tErr } = await sb
    .from("school_memberships")
    .select("id, user_id, role, status")
    .eq("school_id", caller.schoolId)
    .eq("user_id", targetUserId)
    .maybeSingle();
  if (tErr || !target) {
    return NextResponse.json(
      { ok: false, error: "That account isn't a member of your school." },
      { status: 404 }
    );
  }
  const targetRow = target as {
    id: string;
    user_id: string;
    role: string;
    status: string;
  };

  async function countAdmins(client: NonNullable<ReturnType<typeof getSupabaseServiceRole>>): Promise<number> {
    const { data } = await client
      .from("school_memberships")
      .select("id")
      .eq("school_id", caller.schoolId)
      .eq("role", "school_admin")
      .eq("status", "approved");
    return (data ?? []).length;
  }

  if (action === "set-role") {
    const role = typeof body.role === "string" ? body.role : "";
    if (!(MEMBERSHIP_ROLES as string[]).includes(role)) {
      return NextResponse.json(
        {
          ok: false,
          error: `Unknown role: ${role}. Valid roles: ${MEMBERSHIP_ROLES.join(", ")}.`,
        },
        { status: 400 }
      );
    }
    if (targetRow.role === "school_admin" && role !== "school_admin") {
      if ((await countAdmins(sb)) <= 1) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "That account is your school's only School Admin — promote someone else first.",
          },
          { status: 400 }
        );
      }
    }
    const { error } = await sb
      .from("school_memberships")
      .update({ role })
      .eq("id", targetRow.id);
    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error: /check constraint|violates check/i.test(error.message ?? "")
            ? "That role isn't allowed yet — migration 0037 (which widens the membership role check) must be applied in Supabase."
            : "Couldn't change that role.",
          detail: error.message,
        },
        { status: 500 }
      );
    }
    await writeAuditLog(
      caller.schoolId,
      caller.userId,
      "account role changed",
      `Role changed from ${targetRow.role} to ${role} for ${truncateUserId(targetUserId)}.`
    );
    return NextResponse.json({ ok: true, userId: targetUserId, role });
  }

  if (action === "reset-enrollments") {
    if (targetRow.role !== "student") {
      return NextResponse.json(
        { ok: false, error: "Only a student's class enrollments can be reset." },
        { status: 400 }
      );
    }
    // Delete only enrollments in THIS school's classes — a student
    // in two schools keeps their other school's enrollments.
    const { data: codes } = await sb
      .from("class_codes")
      .select("id")
      .eq("school_id", caller.schoolId);
    const codeIds = ((codes ?? []) as Array<{ id: string }>).map((c) => c.id);
    if (codeIds.length === 0) {
      return NextResponse.json({ ok: true, userId: targetUserId, removed: 0 });
    }
    const { data: removed, error } = await sb
      .from("class_enrollments")
      .delete()
      .eq("student_id", targetUserId)
      .in("class_code_id", codeIds)
      .select("id");
    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error: /relation .* does not exist/i.test(error.message ?? "")
            ? "Class enrollments aren't set up yet — migration 0038 must be applied in Supabase."
            : "Couldn't reset those enrollments.",
          detail: error.message,
        },
        { status: 500 }
      );
    }
    const count = (removed ?? []).length;
    await writeAuditLog(
      caller.schoolId,
      caller.userId,
      "class enrollments reset",
      `Removed ${count} class enrollment(s) for ${truncateUserId(targetUserId)}.`
    );
    return NextResponse.json({ ok: true, userId: targetUserId, removed: count });
  }

  if (action === "set-status") {
    const status = typeof body.status === "string" ? body.status : "";
    if (!(MEMBERSHIP_STATUSES as readonly string[]).includes(status)) {
      return NextResponse.json(
        {
          ok: false,
          error: `Unknown status: ${status}. Valid statuses: ${MEMBERSHIP_STATUSES.join(", ")}.`,
        },
        { status: 400 }
      );
    }
    if (targetUserId === caller.userId && status === "rejected") {
      return NextResponse.json(
        { ok: false, error: "You can't deactivate your own admin account." },
        { status: 400 }
      );
    }
    if (targetRow.role === "school_admin" && status === "rejected") {
      if ((await countAdmins(sb)) <= 1) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "That account is your school's only School Admin — promote someone else first.",
          },
          { status: 400 }
        );
      }
    }
    const { error } = await sb
      .from("school_memberships")
      .update({ status })
      .eq("id", targetRow.id);
    if (error) {
      return NextResponse.json(
        { ok: false, error: "Couldn't change that account status.", detail: error.message },
        { status: 500 }
      );
    }
    await writeAuditLog(
      caller.schoolId,
      caller.userId,
      "account status changed",
      `Status changed from ${targetRow.status} to ${status} for ${truncateUserId(targetUserId)}.`
    );
    return NextResponse.json({ ok: true, userId: targetUserId, status });
  }

  return NextResponse.json(
    {
      ok: false,
      error: `Unknown action: ${action}. Valid actions: set-role, reset-enrollments, set-status.`,
    },
    { status: 400 }
  );
}
