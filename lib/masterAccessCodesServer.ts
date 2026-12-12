/**
 * Master Access Codes — server service (Wave 47). Service-role only.
 * Idempotent pilot-set generation for outreach schools, registered
 * schools, and Stripe-paid schools; expiry sweep; paid lift.
 * Pre-migration 0078 every call degrades to {ok:false,pending:true}
 * so legacy code paths keep working untouched.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "crypto";
import {
  generatePilotSet, pilotSetRows, type AccessCodeRow, type PilotSet,
} from "./masterAccessCodes";

const missing = (e: { message?: string } | null) =>
  !!e && /access_codes|code_redemptions|redeem_access_code|expire_access_codes|does not exist|schema cache/i
    .test(e.message ?? "");

export async function findPilotSet(
  sb: SupabaseClient, schoolName: string,
): Promise<AccessCodeRow[] | null> {
  const { data, error } = await sb.from("access_codes").select("*")
    .ilike("school_name", schoolName)
    .in("type", ["stu", "tch", "adm", "tech"])
    .in("status", ["active", "paid"]);
  if (error) return null;
  return (data ?? []) as AccessCodeRow[];
}

export function setToCodes(rows: AccessCodeRow[]):
  { student: string; teacher: string; admin: string; tech: string } | null {
  const get = (t: string) => rows.find((r) => r.type === t)?.code ?? "";
  const codes = { student: get("stu"), teacher: get("tch"),
                  admin: get("adm"), tech: get("tech") };
  return Object.values(codes).every(Boolean) ? codes : null;
}

/** Ensure one school's 4-code pilot set exists; returns its codes. */
export async function ensurePilotSet(sb: SupabaseClient, input: {
  schoolName: string; schoolId?: string | null;
  outreachSchoolId?: string | null; domain?: string | null;
  paid?: boolean;
}): Promise<{ ok: boolean; pending?: boolean;
  codes?: { student: string; teacher: string; admin: string; tech: string } }> {
  const existing = await findPilotSet(sb, input.schoolName);
  if (existing === null) return { ok: false, pending: true };
  const found = setToCodes(existing);
  if (found) {
    if (input.paid) await markSchoolPaid(sb, input.schoolName);
    return { ok: true, codes: found };
  }
  const codes: PilotSet = generatePilotSet(input.schoolName);
  const rows = pilotSetRows({ ...input, setId: randomUUID(), codes });
  const { error } = await sb.from("access_codes").insert(rows);
  if (error) {
    if (missing(error)) return { ok: false, pending: true };
    // Unique race: another request created the set — re-read.
    const retry = await findPilotSet(sb, input.schoolName);
    const retryCodes = retry ? setToCodes(retry) : null;
    return retryCodes ? { ok: true, codes: retryCodes }
                      : { ok: false, pending: true };
  }
  return { ok: true, codes: { student: codes.stu, teacher: codes.tch,
                              admin: codes.adm, tech: codes.tech } };
}

/** Pre-populate sets for every outreach school row (125 verified;
 *  contactless schools in the 150 list are seeded by script). */
export async function ensureOutreachPilotSets(sb: SupabaseClient):
  Promise<{ ok: boolean; pending?: boolean; schools: number; created: number }> {
  const { data, error } = await sb.from("outreach_schools")
    .select("id, name, domain").limit(500);
  if (error) return { ok: false, pending: true, schools: 0, created: 0 };
  let created = 0;
  for (const s of (data ?? []) as { id: string; name: string; domain: string }[]) {
    const before = await findPilotSet(sb, s.name);
    if (before === null) return { ok: false, pending: true, schools: 0, created };
    const r = await ensurePilotSet(sb, { schoolName: s.name,
      outreachSchoolId: s.id, domain: s.domain || null });
    if (r.ok && before.length === 0) created++;
  }
  return { ok: true, schools: (data ?? []).length, created };
}

/** Paid school: lift the 30-day limit permanently + ensure its set. */
export async function markSchoolPaid(sb: SupabaseClient, schoolName: string,
  schoolId?: string | null, domain?: string | null) {
  const ensured = await ensurePilotSet(sb,
    { schoolName, schoolId, domain, paid: true });
  const { error } = await sb.from("access_codes")
    .update({ status: "paid", expires_at: null,
              ...(schoolId ? { school_id: schoolId } : {}) })
    .ilike("school_name", schoolName)
    .in("type", ["stu", "tch", "adm", "tech"])
    .neq("status", "revoked");
  return { ok: !error && ensured.ok, pending: missing(error) };
}

/** Expiry sweep (daily cron + admin button; check-on-redeem is exact). */
export async function expireAccessCodes(sb: SupabaseClient) {
  const { data, error } = await sb.rpc("expire_access_codes");
  if (error) return { ok: false, pending: missing(error), expired: 0 };
  return { ok: true, expired: typeof data === "number" ? data : 0 };
}
