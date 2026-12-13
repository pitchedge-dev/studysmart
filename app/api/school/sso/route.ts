import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceRole } from "@/lib/supabase";
import {
  authenticateSchoolCaller,
  type SchoolAdminCaller,
} from "@/lib/schoolAdminServer";
import { truncateUserId } from "@/lib/school";
import {
  buildFirewallAllowlist,
  isSsoRoleMapping,
  isSsoStaffOverrideRole,
  SSO_ROLE_MAPPINGS,
  SSO_STAFF_OVERRIDE_ROLES,
  validateSsoDomain,
  type SsoRoleMapping,
} from "@/lib/sso";

/**
 * /api/school/sso — school SSO domain management (Wave 50 part A,
 * migration 0079 school_sso_domains, pure logic in lib/sso.ts).
 *
 * Caller auth is a Bearer session token (lib/schoolAdminServer.ts:
 * the signed-in user's own client first, service role as fallback);
 * the school comes from the caller's membership, NEVER from the
 * request body. Only approved school_admin / tech_department members
 * of that school may use any method here. Reads/writes then run on
 * the service-role client, like the other school-admin APIs
 * (/api/school-admin/settings, /api/school-admin/accounts).
 *
 * GET    → { ok, schoolId, callerRole, domains, staff,
 *            firewallAllowlist } — this school's SSO domains with
 *            their role mappings + verified flags, its member roster
 *            for staff overrides (every role, so a student can be
 *            promoted; display names only — emails are never
 *            returned), and the firewall
 *            allowlist to hand the school's tech department.
 * POST   { action: "add-domain", domain, roleMapping? }
 *          → claims a domain for this school, verified=false. A
 *            domain already claimed (by any school) is a 409; which
 *            school holds it is never revealed.
 *        { action: "staff-override", userId, role }
 *          → set a member of THIS school to teacher / school_admin /
 *            tech_department (status approved), or back to student
 *            (the revoke form the tech portal sends). Per-person
 *            overrides always win over domain mappings (lib/sso.ts).
 *        { action: "staff-override-revoke", userId }
 *          → revoke the override: role back to student, status stays
 *            approved (the account is demoted, never deleted).
 *          Both refuse to demote/revoke the school's only approved
 *          School Admin, and a caller cannot revoke their own
 *          admin/tech access.
 * PATCH  { id | domain, verified?, roleMapping? }
 *          → verify/unverify a domain and/or change its mapping
 *            (auto | student | teacher | school_admin |
 *            tech_department), this school's rows only.
 * DELETE ?id=… (or JSON body { id } / { domain })
 *          → remove one of this school's domains.
 *
 * Every change writes a school_audit_logs row (best-effort, like the
 * other school-admin routes). If migration 0079 has not been applied
 * yet, domain reads/writes fail honestly with that message — never
 * an empty list pretending SSO is set up.
 */

export const dynamic = "force-dynamic";

type SsoDomainRow = {
  id: string;
  school_id: string;
  domain: string;
  role_mapping: string;
  verified: boolean;
  created_by: string | null;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
};

const DOMAIN_COLUMNS =
  "id, school_id, domain, role_mapping, verified, created_by, verified_at, created_at, updated_at";

function domainToJson(row: SsoDomainRow) {
  return {
    id: row.id,
    schoolId: row.school_id,
    domain: row.domain,
    roleMapping: row.role_mapping,
    verified: row.verified,
    createdBy: row.created_by,
    verifiedAt: row.verified_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

type DbError = { message?: string; code?: string } | null;

function isMissingSsoTable(error: DbError): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  const message = error.message ?? "";
  return (
    /relation .* does not exist/i.test(message) ||
    /could not find the table .* in the schema cache/i.test(message)
  );
}

function dbFailure(error: DbError, fallback: string) {
  return NextResponse.json(
    {
      ok: false,
      error: isMissingSsoTable(error)
        ? "School SSO isn't set up yet — migration 0079 (school_sso_domains) must be applied in Supabase."
        : fallback,
      detail: error?.message,
    },
    { status: 500 }
  );
}

type SsoManager =
  | { ok: true; caller: SchoolAdminCaller; service: SupabaseClient }
  | { ok: false; response: NextResponse };

async function requireSsoManager(req: NextRequest): Promise<SsoManager> {
  const auth = await authenticateSchoolCaller(req);
  if (!auth.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: auth.error },
        { status: auth.status }
      ),
    };
  }
  const { caller } = auth;
  if (caller.role !== "school_admin" && caller.role !== "tech_department") {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error:
            "Only your school's admin or tech department can manage SSO domains.",
        },
        { status: 403 }
      ),
    };
  }
  const service = auth.service ?? getSupabaseServiceRole();
  if (!service) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          ok: false,
          error:
            "School SSO isn't wired up yet — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment.",
        },
        { status: 503 }
      ),
    };
  }
  return { ok: true, caller, service };
}

async function writeAuditLog(
  service: SupabaseClient,
  schoolId: string,
  actorId: string,
  action: string,
  detail: string
): Promise<void> {
  // Best-effort, like the other school-admin routes: a missing
  // school_audit_logs table must not fail the SSO change itself.
  const { error } = await service.from("school_audit_logs").insert({
    school_id: schoolId,
    actor_id: actorId,
    action,
    detail,
  });
  if (error) {
    console.warn("[school/sso] audit log write failed:", error.message);
  }
}

async function readJsonBody(
  req: NextRequest
): Promise<Record<string, unknown> | null> {
  try {
    const body = (await req.json()) as unknown;
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function badRequest(error: string) {
  return NextResponse.json({ ok: false, error }, { status: 400 });
}

export async function GET(req: NextRequest) {
  const auth = await requireSsoManager(req);
  if (!auth.ok) return auth.response;
  const { caller, service } = auth;

  const { data: domainRows, error: domainError } = await service
    .from("school_sso_domains")
    .select(DOMAIN_COLUMNS)
    .eq("school_id", caller.schoolId)
    .order("domain", { ascending: true });
  if (domainError) {
    return dbFailure(domainError, "Couldn't load your school's SSO domains.");
  }

  const { data: staffRows, error: staffError } = await service
    .from("school_memberships")
    .select("user_id, role, status")
    .eq("school_id", caller.schoolId)
    .order("created_at", { ascending: true })
    .limit(200);
  if (staffError) {
    return dbFailure(staffError, "Couldn't load your school's staff list.");
  }
  const members = (staffRows ?? []) as Array<{
    user_id: string;
    role: string;
    status: string;
  }>;
  const profiles = new Map<
    string,
    { displayName: string | null; username: string | null }
  >();
  if (members.length > 0) {
    const { data: profileRows } = await service
      .from("profiles")
      .select("user_id, display_name, username")
      .in(
        "user_id",
        members.map((m) => m.user_id)
      );
    for (const p of (profileRows ?? []) as Array<{
      user_id: string;
      display_name: string | null;
      username: string | null;
    }>) {
      profiles.set(p.user_id, {
        displayName: p.display_name,
        username: p.username,
      });
    }
  }

  return NextResponse.json({
    ok: true,
    schoolId: caller.schoolId,
    callerRole: caller.role,
    domains: ((domainRows ?? []) as SsoDomainRow[]).map(domainToJson),
    staff: members.map((m) => {
      const profile = profiles.get(m.user_id);
      return {
        userId: m.user_id,
        displayName:
          profile?.displayName?.trim() ||
          profile?.username?.trim() ||
          truncateUserId(m.user_id),
        username: profile?.username ?? null,
        role: m.role,
        status: m.status,
      };
    }),
    firewallAllowlist: buildFirewallAllowlist({
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    }),
  });
}

async function addDomain(
  auth: Extract<SsoManager, { ok: true }>,
  body: Record<string, unknown>
) {
  const { caller, service } = auth;
  const validated = validateSsoDomain(
    typeof body.domain === "string" ? body.domain : null
  );
  if (!validated.ok) return badRequest(validated.error);
  const roleMapping: SsoRoleMapping =
    body.roleMapping === undefined ? "auto" : (body.roleMapping as SsoRoleMapping);
  if (!isSsoRoleMapping(roleMapping)) {
    return badRequest(
      `Unknown role mapping: ${String(body.roleMapping)}. Valid mappings: ${SSO_ROLE_MAPPINGS.join(", ")}.`
    );
  }
  const { data, error } = await service
    .from("school_sso_domains")
    .insert({
      school_id: caller.schoolId,
      domain: validated.domain,
      role_mapping: roleMapping,
      verified: false,
      created_by: caller.userId,
    })
    .select(DOMAIN_COLUMNS)
    .single();
  if (error) {
    if (error.code === "23505") {
      return NextResponse.json(
        {
          ok: false,
          error: `${validated.domain} is already claimed as an SSO domain. If it belongs to your school, ask whoever claimed it to remove it first.`,
        },
        { status: 409 }
      );
    }
    return dbFailure(error, "Couldn't add that SSO domain.");
  }
  await writeAuditLog(
    service,
    caller.schoolId,
    caller.userId,
    "sso domain added",
    `Added ${validated.domain} (mapping: ${roleMapping}, unverified).`
  );
  return NextResponse.json(
    { ok: true, domain: domainToJson(data as SsoDomainRow) },
    { status: 201 }
  );
}

async function staffOverride(
  auth: Extract<SsoManager, { ok: true }>,
  body: Record<string, unknown>,
  revoke: boolean
) {
  const { caller, service } = auth;
  const targetUserId = typeof body.userId === "string" ? body.userId : "";
  if (!targetUserId) return badRequest("userId is required.");
  const nextRole = revoke ? "student" : body.role;
  if (!revoke && nextRole !== "student" && !isSsoStaffOverrideRole(nextRole)) {
    return badRequest(
      `Unknown staff role: ${String(body.role)}. Valid roles: student (revoke), ${SSO_STAFF_OVERRIDE_ROLES.join(", ")}.`
    );
  }
  const revoking = revoke || nextRole === "student";
  if (revoking && targetUserId === caller.userId) {
    return badRequest(
      "You can't revoke your own admin/tech access — another admin or tech member has to do it."
    );
  }

  // Same-school only: the target must be a member of the caller's
  // school (the school is never taken from the body).
  const { data: target, error: targetError } = await service
    .from("school_memberships")
    .select("id, user_id, role, status")
    .eq("school_id", caller.schoolId)
    .eq("user_id", targetUserId)
    .maybeSingle();
  if (targetError) {
    return dbFailure(targetError, "Couldn't load that member.");
  }
  if (!target) {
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

  // Never strand the school without an approved School Admin.
  if (targetRow.role === "school_admin" && nextRole !== "school_admin") {
    const { data: admins, error: adminsError } = await service
      .from("school_memberships")
      .select("id")
      .eq("school_id", caller.schoolId)
      .eq("role", "school_admin")
      .eq("status", "approved");
    if (adminsError) {
      return dbFailure(adminsError, "Couldn't check your school's admins.");
    }
    if ((admins ?? []).length <= 1) {
      return badRequest(
        "That account is your school's only School Admin — promote someone else first."
      );
    }
  }

  const { data: updated, error } = await service
    .from("school_memberships")
    .update({ role: nextRole, status: "approved" })
    .eq("id", targetRow.id)
    .select("user_id, role, status")
    .single();
  if (error) {
    return NextResponse.json(
      {
        ok: false,
        error: /check constraint|violates check/i.test(error.message ?? "")
          ? "That role isn't allowed yet — migration 0037 (which allows tech_department memberships) must be applied in Supabase."
          : "Couldn't update that member's role.",
        detail: error.message,
      },
      { status: 500 }
    );
  }
  await writeAuditLog(
    service,
    caller.schoolId,
    caller.userId,
    revoking ? "sso staff override revoked" : "sso staff override granted",
    `${revoking ? "Revoked staff override for" : "Granted staff override to"} ${truncateUserId(targetUserId)}: ${targetRow.role} → ${String(nextRole)}.`
  );
  const row = updated as { user_id: string; role: string; status: string };
  return NextResponse.json({
    ok: true,
    member: { userId: row.user_id, role: row.role, status: row.status },
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireSsoManager(req);
  if (!auth.ok) return auth.response;
  const body = await readJsonBody(req);
  if (!body) return badRequest("Request body must be JSON.");
  const action = typeof body.action === "string" ? body.action : "add-domain";
  if (action === "add-domain") return addDomain(auth, body);
  if (action === "staff-override") return staffOverride(auth, body, false);
  if (action === "staff-override-revoke") return staffOverride(auth, body, true);
  return badRequest(
    `Unknown action: ${action}. Valid actions: add-domain, staff-override, staff-override-revoke.`
  );
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSsoManager(req);
  if (!auth.ok) return auth.response;
  const { caller, service } = auth;
  const body = await readJsonBody(req);
  if (!body) return badRequest("Request body must be JSON.");

  const id = typeof body.id === "string" ? body.id.trim() : "";
  let domain = "";
  if (!id) {
    const validated = validateSsoDomain(
      typeof body.domain === "string" ? body.domain : null
    );
    if (!validated.ok) {
      return badRequest("id or domain is required to update an SSO domain.");
    }
    domain = validated.domain;
  }

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (body.verified !== undefined) {
    if (typeof body.verified !== "boolean") {
      return badRequest("verified must be true or false.");
    }
    patch.verified = body.verified;
    patch.verified_at = body.verified ? new Date().toISOString() : null;
  }
  if (body.roleMapping !== undefined) {
    if (!isSsoRoleMapping(body.roleMapping)) {
      return badRequest(
        `Unknown role mapping: ${String(body.roleMapping)}. Valid mappings: ${SSO_ROLE_MAPPINGS.join(", ")}.`
      );
    }
    patch.role_mapping = body.roleMapping;
  }
  if (patch.verified === undefined && patch.role_mapping === undefined) {
    return badRequest("Nothing to update — send verified and/or roleMapping.");
  }

  let query = service
    .from("school_sso_domains")
    .update(patch)
    .eq("school_id", caller.schoolId);
  query = id ? query.eq("id", id) : query.eq("domain", domain);
  const { data, error } = await query.select(DOMAIN_COLUMNS).maybeSingle();
  if (error) return dbFailure(error, "Couldn't update that SSO domain.");
  if (!data) {
    return NextResponse.json(
      { ok: false, error: "That SSO domain isn't on your school." },
      { status: 404 }
    );
  }
  const row = data as SsoDomainRow;
  await writeAuditLog(
    service,
    caller.schoolId,
    caller.userId,
    "sso domain updated",
    `Updated ${row.domain}: verified=${row.verified}, mapping=${row.role_mapping}.`
  );
  return NextResponse.json({ ok: true, domain: domainToJson(row) });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireSsoManager(req);
  if (!auth.ok) return auth.response;
  const { caller, service } = auth;

  let id = (req.nextUrl.searchParams.get("id") ?? "").trim();
  let domain = "";
  const domainParam = req.nextUrl.searchParams.get("domain");
  if (!id && !domainParam) {
    const body = await readJsonBody(req);
    if (body) {
      if (typeof body.id === "string") id = body.id.trim();
      if (!id && typeof body.domain === "string") {
        const validated = validateSsoDomain(body.domain);
        if (validated.ok) domain = validated.domain;
      }
    }
  } else if (!id && domainParam) {
    const validated = validateSsoDomain(domainParam);
    if (validated.ok) domain = validated.domain;
  }
  if (!id && !domain) {
    return badRequest("id or domain is required to delete an SSO domain.");
  }

  let query = service
    .from("school_sso_domains")
    .delete()
    .eq("school_id", caller.schoolId);
  query = id ? query.eq("id", id) : query.eq("domain", domain);
  const { data, error } = await query.select(DOMAIN_COLUMNS).maybeSingle();
  if (error) return dbFailure(error, "Couldn't delete that SSO domain.");
  if (!data) {
    return NextResponse.json(
      { ok: false, error: "That SSO domain isn't on your school." },
      { status: 404 }
    );
  }
  const row = data as SsoDomainRow;
  await writeAuditLog(
    service,
    caller.schoolId,
    caller.userId,
    "sso domain deleted",
    `Deleted ${row.domain} (was verified=${row.verified}, mapping=${row.role_mapping}).`
  );
  return NextResponse.json({ ok: true, deleted: domainToJson(row) });
}
