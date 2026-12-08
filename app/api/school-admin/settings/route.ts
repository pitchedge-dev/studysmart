import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import { authenticateSchoolCaller } from "@/lib/schoolAdminServer";
import {
  dbRowToSettings,
  diffSchoolSettings,
  settingsToDbRow,
  validateSchoolSettings,
  type SchoolSettings,
} from "@/lib/schoolSettings";
import { hasSchoolPermission, type SchoolRole } from "@/lib/school";

/**
 * /api/school-admin/settings — the school's saved settings
 * (migration 0039, lib/schoolSettings.ts).
 *
 * GET  → { ok, settings, stored } — DEFAULT_SCHOOL_SETTINGS merged
 *         over the stored row; a missing row means defaults.
 * POST → { ...full settings object } → validated with
 *         validateSchoolSettings, upserted, and the changed keys
 *         written to school_audit_logs.
 *
 * Caller auth is a Bearer session token; the school comes from the
 * caller's membership, NEVER from the request body. Only
 * school_admin or tech_department members of that school may read
 * or save settings.
 */

export const dynamic = "force-dynamic";

// Caller auth lives in lib/schoolAdminServer.ts (Wave 16 Job A):
// user-client first, service role only as a fallback — the old
// service-only lookup folded ANY read failure into "You don't
// belong to a school yet".
const authenticateCaller = authenticateSchoolCaller;

async function writeAuditLog(
  schoolId: string,
  actorId: string,
  action: string,
  detail: string
): Promise<void> {
  const sb = getSupabaseServiceRole();
  if (!sb) return;
  // A missing school_audit_logs table (migration 0039 not applied
  // yet) must not fail the settings save — the log is best-effort
  // until the migration lands.
  const { error } = await sb.from("school_audit_logs").insert({
    school_id: schoolId,
    actor_id: actorId,
    action,
    detail,
  });
  if (error) console.warn("[school-admin/settings] audit log write failed:", error.message);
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
  if (!hasSchoolPermission(caller.role, "manageTechSettings")) {
    return NextResponse.json(
      { ok: false, error: "Only your school's admin or tech department can view school settings." },
      { status: 403 }
    );
  }
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "School settings aren't wired up yet — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment.",
      },
      { status: 503 }
    );
  }
  const { data, error } = await sb
    .from("school_settings")
    .select("*")
    .eq("school_id", caller.schoolId)
    .maybeSingle();
  if (error) {
    return NextResponse.json(
      {
        ok: false,
        error: /relation .* does not exist/i.test(error.message ?? "")
          ? "School settings aren't set up yet — migration 0039 must be applied in Supabase."
          : "Couldn't load your school's settings.",
        detail: error.message,
      },
      { status: 500 }
    );
  }
  return NextResponse.json({
    ok: true,
    settings: dbRowToSettings(
      (data as Parameters<typeof dbRowToSettings>[0] | null) ?? null
    ),
    stored: data !== null,
  });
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
  if (!hasSchoolPermission(caller.role, "manageTechSettings")) {
    return NextResponse.json(
      { ok: false, error: "Only your school's admin or tech department can save school settings." },
      { status: 403 }
    );
  }
  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Request body must be JSON." },
      { status: 400 }
    );
  }
  const validated = validateSchoolSettings(body);
  if (!validated.ok) {
    return NextResponse.json(
      { ok: false, error: validated.reason },
      { status: 400 }
    );
  }
  const next: SchoolSettings = validated.settings;
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "School settings aren't wired up yet — SUPABASE_SERVICE_ROLE_KEY isn't set in the environment.",
      },
      { status: 503 }
    );
  }
  const { data: existing } = await sb
    .from("school_settings")
    .select("*")
    .eq("school_id", caller.schoolId)
    .maybeSingle();
  const previous = dbRowToSettings(
    (existing as Parameters<typeof dbRowToSettings>[0] | null) ?? null
  );
  const changed = diffSchoolSettings(previous, next);
  const { error } = await sb.from("school_settings").upsert(
    {
      school_id: caller.schoolId,
      ...settingsToDbRow(next),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "school_id" }
  );
  if (error) {
    return NextResponse.json(
      {
        ok: false,
        error: /relation .* does not exist/i.test(error.message ?? "")
          ? "School settings aren't set up yet — migration 0039 must be applied in Supabase."
          : "Couldn't save those settings.",
        detail: error.message,
      },
      { status: 500 }
    );
  }
  await writeAuditLog(
    caller.schoolId,
    caller.userId,
    "school settings updated",
    changed.length > 0
      ? `Changed: ${changed.join(", ")}.`
      : "Saved with no changes."
  );
  return NextResponse.json({
    ok: true,
    settings: next,
    changed,
    note: "Settings saved. Some controls are saved-only until their enforcement lands — see the label next to each control.",
  });
}
