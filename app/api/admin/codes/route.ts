import { NextRequest, NextResponse } from "next/server";
import { configuredPasscode, isOutreachAuthed } from "@/lib/outreachAuth";
import { getSupabaseServiceRole } from "@/lib/supabase";
import { isAdminCodeKind, type AdminCodeRow } from "@/lib/adminCodes";
import { generateScholarCode } from "@/lib/scholarCodes";
import { generateVipCodeBatch } from "@/lib/schoolCodes";
import { schoolCodePrefix } from "@/lib/school";
import {
  isOnboardingRole,
  principalCodeForSchool,
  roleCodeForSchool,
  ROLE_LABELS,
} from "@/lib/roleCodes";
import { classCodeFromName } from "@/lib/classCodes";
import { groupPilotSets, type AccessCodeRow } from "@/lib/masterAccessCodes";
import {
  ensureOutreachPilotSets, expireAccessCodes,
} from "@/lib/masterAccessCodesServer";

/**
 * /api/admin/codes — Founder Master Code & QR Manager backend
 * (Wave 38 Job D; checklist §1, previously missing entirely).
 *
 * Founder-gated with the SAME passcode cookie as /admin/outreach
 * and /admin/ai-lab (lib/outreachAuth.ts). All reads/writes go
 * through the service-role client over the four existing code
 * tables — no new table, no migration:
 *   scholar_access_codes (0046), school_vip_codes (0016),
 *   school_role_codes (0037/0053), class_codes (0038).
 *
 * Honest degradation: if a table is missing/unreadable its rows
 * are absent AND a warning naming the table is returned — the UI
 * shows it, so an empty list never pretends "no codes exist".
 * Without the service-role key the route says so (503) instead of
 * returning an empty manager.
 *
 * Revoke = delete the row, only while it is still unused /
 * unredeemed (scholar, VIP) or a live join key (role, classroom;
 * classroom enrolments cascade — the UI confirm says so). A
 * redeemed code is history and is never deletable here.
 *
 * Manual create:
 *   scholar   generated SCHOLAR-XXXX-XXXX, source 'owner' (the
 *             table's CHECK allows only owner/checkout; a founder-
 *             minted code is an owner code, labelled as such).
 *   vip       needs schoolId; PREFIX + random suffix + -VIP30,
 *             same generator as the outreach batch.
 *   role      needs schoolId + role (student/teacher/
 *             administration/tech_department/principal). One
 *             shared code per school+role (partial unique index):
 *             creating over a live one is refused with the reason
 *             — revoke the old code first.
 *   classroom needs schoolId + class name + teacherId (the
 *             teacher's account id; class_codes.teacher_id is
 *             NOT NULL, so a founder cannot mint an ownerless
 *             class — the form says so).
 */

const ROW_LIMIT = 500;

function gate(req: NextRequest): NextResponse | null {
  if (!configuredPasscode()) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        error:
          "The founder dashboards aren't configured yet — set OUTREACH_PASSCODE in the environment.",
      },
      { status: 503 }
    );
  }
  if (!isOutreachAuthed(req)) {
    return NextResponse.json(
      { ok: false, error: "Sign in with the founder passcode first." },
      { status: 401 }
    );
  }
  return null;
}

type SchoolRow = { id: string; name: string; domain: string };

export async function GET(req: NextRequest) {
  const blocked = gate(req);
  if (blocked) return blocked;
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        error:
          "Code tables can't be read — SUPABASE_SERVICE_ROLE_KEY isn't configured on the server.",
      },
      { status: 503 }
    );
  }

  const warnings: string[] = [];
  const rows: AdminCodeRow[] = [];

  const schoolsRes = await sb
    .from("schools")
    .select("id, name, domain")
    .order("name")
    .limit(ROW_LIMIT);
  const schools: SchoolRow[] = schoolsRes.error
    ? []
    : ((schoolsRes.data ?? []) as SchoolRow[]);
  if (schoolsRes.error) {
    warnings.push(`schools table unreadable: ${schoolsRes.error.message}`);
  }
  const schoolName = new Map(schools.map((s) => [s.id, s.name]));

  const scholar = await sb
    .from("scholar_access_codes")
    .select("id, code, status, source, created_at")
    .order("created_at", { ascending: false })
    .limit(ROW_LIMIT);
  if (scholar.error) {
    warnings.push(
      `scholar_access_codes unreadable: ${scholar.error.message}`
    );
  } else {
    for (const r of scholar.data ?? []) {
      rows.push({
        id: r.id,
        kind: "scholar",
        code: r.code,
        label: r.source === "checkout" ? "Stripe checkout" : "Owner-issued",
        status: r.status,
        schoolName: null,
        createdAt: r.created_at ?? null,
        revocable: r.status === "unused",
      });
    }
  }

  const vip = await sb
    .from("school_vip_codes")
    .select("id, code, school_id, redeemed_at, created_at")
    .order("created_at", { ascending: false })
    .limit(ROW_LIMIT);
  if (vip.error) {
    warnings.push(`school_vip_codes unreadable: ${vip.error.message}`);
  } else {
    for (const r of vip.data ?? []) {
      rows.push({
        id: r.id,
        kind: "vip",
        code: r.code,
        label: "30-day VIP pilot",
        status: r.redeemed_at ? "redeemed" : "unused",
        schoolName: schoolName.get(r.school_id) ?? null,
        createdAt: r.created_at ?? null,
        revocable: !r.redeemed_at,
      });
    }
  }

  const role = await sb
    .from("school_role_codes")
    .select("id, code, school_id, role, kind, expires_at, created_at")
    .order("created_at", { ascending: false })
    .limit(ROW_LIMIT);
  if (role.error) {
    warnings.push(`school_role_codes unreadable: ${role.error.message}`);
  } else {
    for (const r of role.data ?? []) {
      const roleLabel = isOnboardingRole(r.role)
        ? ROLE_LABELS[r.role]
        : String(r.role);
      rows.push({
        id: r.id,
        kind: "role",
        code: r.code,
        label: `${roleLabel} · ${r.kind}`,
        status:
          r.expires_at && new Date(r.expires_at).getTime() < Date.now()
            ? "expired"
            : "active",
        schoolName: schoolName.get(r.school_id) ?? null,
        createdAt: r.created_at ?? null,
        revocable: true,
      });
    }
  }

  const classroom = await sb
    .from("class_codes")
    .select("id, code, name, school_id, created_at")
    .order("created_at", { ascending: false })
    .limit(ROW_LIMIT);
  if (classroom.error) {
    warnings.push(`class_codes unreadable: ${classroom.error.message}`);
  } else {
    for (const r of classroom.data ?? []) {
      rows.push({
        id: r.id,
        kind: "classroom",
        code: r.code,
        label: r.name,
        status: "active",
        schoolName: schoolName.get(r.school_id) ?? null,
        createdAt: r.created_at ?? null,
        revocable: true,
      });
    }
  }

  // Wave 47 master pilot sets + linked counts (pre-0078: warning).
  let pilotSets: ReturnType<typeof groupPilotSets> = [];
  const access = await sb.from("access_codes").select("*")
    .in("type", ["stu", "tch", "adm", "tech", "school"]).limit(2000);
  if (access.error) {
    warnings.push(`access_codes unreadable (migration 0078?): ${access.error.message}`);
  } else {
    const { data: reds } = await sb.from("code_redemptions")
      .select("code_id").limit(10000);
    const counts = new Map<string, number>();
    for (const r of reds ?? [])
      counts.set(r.code_id, (counts.get(r.code_id) ?? 0) + 1);
    pilotSets = groupPilotSets(((access.data ?? []) as AccessCodeRow[])
      .map((r) => ({ ...r, linked_count: counts.get(r.id) ?? 0 })));
  }
  return NextResponse.json({ ok: true, rows, schools, warnings, pilotSets });
}

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const body = (await req.json()) as unknown;
    return body && typeof body === "object"
      ? (body as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function fail(error: string, status = 400) {
  return NextResponse.json({ ok: false, error }, { status });
}

export async function POST(req: NextRequest) {
  const blocked = gate(req);
  if (blocked) return blocked;
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return fail(
      "Codes can't be created — SUPABASE_SERVICE_ROLE_KEY isn't configured on the server.",
      503
    );
  }
  const body = await readBody(req);
  // Wave 47 pilot-set controls.
  const action = typeof body.action === "string" ? body.action : "";
  if (action === "generate-outreach") {
    const r = await ensureOutreachPilotSets(sb);
    return r.ok ? NextResponse.json({ ...r, ok: true })
      : fail("access_codes isn't live yet — apply migration 0078 first.", 503);
  }
  if (action === "expire-sweep") {
    const r = await expireAccessCodes(sb);
    return NextResponse.json({ ok: r.ok, expired: r.expired });
  }
  if (["extend", "renew", "revoke-set"].includes(action)) {
    const setId = typeof body.setId === "string" ? body.setId : "";
    if (!setId) return fail("Say which school set.");
    const patch = action === "revoke-set"
      ? { status: "revoked" }
      : action === "extend"
        ? { status: "active",
            expires_at: new Date(Date.now() + 30 * 864e5).toISOString() }
        : { status: "active", activated_at: null, expires_at: null };
    const { error } = await sb.from("access_codes")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("set_id", setId);
    if (error) return fail(error.message, 500);
    return NextResponse.json({ ok: true, action });
  }
  const kind = body.kind;
  if (!isAdminCodeKind(kind)) return fail("Choose a code type to create.");

  if (kind === "scholar") {
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateScholarCode();
      const { error } = await sb.from("scholar_access_codes").insert({
        code,
        plan: "scholar",
        status: "unused",
        source: "owner",
      });
      if (!error) return NextResponse.json({ ok: true, code });
      if (error.code !== "23505") return fail(error.message, 500);
    }
    return fail("Couldn't generate a unique Scholar code — try again.", 500);
  }

  const schoolId = typeof body.schoolId === "string" ? body.schoolId : "";
  if (!schoolId) return fail("Choose the school this code belongs to.");
  const { data: school, error: schoolErr } = await sb
    .from("schools")
    .select("id, name, domain")
    .eq("id", schoolId)
    .maybeSingle();
  if (schoolErr) return fail(schoolErr.message, 500);
  if (!school) return fail("That school wasn't found.", 404);
  const prefix = schoolCodePrefix(school.name, school.domain);

  if (kind === "vip") {
    for (let attempt = 0; attempt < 5; attempt++) {
      const [code] = generateVipCodeBatch(1, { prefix });
      const { error } = await sb
        .from("school_vip_codes")
        .insert({ school_id: schoolId, code });
      if (!error) return NextResponse.json({ ok: true, code });
      if (error.code !== "23505") return fail(error.message, 500);
    }
    return fail("Couldn't generate a unique VIP code — try again.", 500);
  }

  if (kind === "role") {
    const roleInput = body.role;
    const isPrincipal = roleInput === "principal";
    if (!isPrincipal && !isOnboardingRole(roleInput)) {
      return fail("Choose which role this code is for.");
    }
    const role = isPrincipal ? "administration" : roleInput;
    const rowKind = isPrincipal ? "principal" : "shared";
    const { data: existing, error: existErr } = await sb
      .from("school_role_codes")
      .select("code")
      .eq("school_id", schoolId)
      .eq("role", role)
      .eq("kind", rowKind)
      .maybeSingle();
    if (existErr) return fail(existErr.message, 500);
    if (existing?.code) {
      return fail(
        `This school already has a live ${isPrincipal ? "Principal" : ROLE_LABELS[role]} code (${existing.code}). Revoke it first, then create a new one.`,
        409
      );
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = isPrincipal
        ? principalCodeForSchool(prefix)
        : roleCodeForSchool(prefix, role);
      const { error } = await sb.from("school_role_codes").insert({
        school_id: schoolId,
        role,
        code,
        kind: rowKind,
      });
      if (!error) return NextResponse.json({ ok: true, code });
      if (error.code !== "23505") return fail(error.message, 500);
    }
    return fail("Couldn't generate a unique role code — try again.", 500);
  }

  // classroom
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const teacherId =
    typeof body.teacherId === "string" ? body.teacherId.trim() : "";
  if (!name) return fail("Give the class a name (e.g. Algebra P2).");
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      teacherId
    )
  ) {
    return fail(
      "A classroom code needs its teacher's account id (a UUID) — classes always belong to a teacher account."
    );
  }
  const code = classCodeFromName(name);
  if (!code) {
    return fail("That class name doesn't make a usable code — use letters/numbers.");
  }
  const { error } = await sb.from("class_codes").insert({
    school_id: schoolId,
    teacher_id: teacherId,
    code,
    name,
  });
  if (error) {
    return fail(
      error.code === "23505"
        ? `Code ${code} already exists at this school — pick a different class name.`
        : error.message,
      error.code === "23505" ? 409 : 500
    );
  }
  return NextResponse.json({ ok: true, code });
}

const TABLE_BY_KIND = {
  scholar: "scholar_access_codes",
  vip: "school_vip_codes",
  role: "school_role_codes",
  classroom: "class_codes",
} as const;

export async function DELETE(req: NextRequest) {
  const blocked = gate(req);
  if (blocked) return blocked;
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return fail(
      "Codes can't be revoked — SUPABASE_SERVICE_ROLE_KEY isn't configured on the server.",
      503
    );
  }
  const body = await readBody(req);
  // Wave 47 pilot-set controls.
  const action = typeof body.action === "string" ? body.action : "";
  if (action === "generate-outreach") {
    const r = await ensureOutreachPilotSets(sb);
    return r.ok ? NextResponse.json({ ...r, ok: true })
      : fail("access_codes isn't live yet — apply migration 0078 first.", 503);
  }
  if (action === "expire-sweep") {
    const r = await expireAccessCodes(sb);
    return NextResponse.json({ ok: r.ok, expired: r.expired });
  }
  if (["extend", "renew", "revoke-set"].includes(action)) {
    const setId = typeof body.setId === "string" ? body.setId : "";
    if (!setId) return fail("Say which school set.");
    const patch = action === "revoke-set"
      ? { status: "revoked" }
      : action === "extend"
        ? { status: "active",
            expires_at: new Date(Date.now() + 30 * 864e5).toISOString() }
        : { status: "active", activated_at: null, expires_at: null };
    const { error } = await sb.from("access_codes")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("set_id", setId);
    if (error) return fail(error.message, 500);
    return NextResponse.json({ ok: true, action });
  }
  const kind = body.kind;
  const id = typeof body.id === "string" ? body.id : "";
  if (!isAdminCodeKind(kind) || !id) {
    return fail("Say which code to revoke.");
  }

  // Redeemed Scholar/VIP codes are history — refuse, never delete.
  if (kind === "scholar" || kind === "vip") {
    const { data, error } = await sb
      .from(TABLE_BY_KIND[kind])
      .select(kind === "scholar" ? "status" : "redeemed_at")
      .eq("id", id)
      .maybeSingle();
    if (error) return fail(error.message, 500);
    if (!data) return fail("That code wasn't found.", 404);
    const redeemed =
      kind === "scholar"
        ? (data as { status?: string }).status !== "unused"
        : Boolean((data as { redeemed_at?: string | null }).redeemed_at);
    if (redeemed) {
      return fail(
        "That code has already been redeemed — redeemed codes are kept as the record of who got access and can't be revoked.",
        409
      );
    }
  }

  const { error } = await sb.from(TABLE_BY_KIND[kind]).delete().eq("id", id);
  if (error) return fail(error.message, 500);
  return NextResponse.json({ ok: true });
}
