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
import { generateSchoolCode } from "./schoolCode";

const missing = (e: { message?: string } | null) =>
  !!e && /access_codes|code_redemptions|redeem_access_code|expire_access_codes|does not exist|schema cache/i
    .test(e.message ?? "");

export async function findPilotSet(
  sb: SupabaseClient, schoolName: string,
): Promise<AccessCodeRow[] | null> {
  const { data, error } = await sb.from("access_codes").select("*")
    .ilike("school_name", schoolName)
    .in("type", ["stu", "tch", "adm", "tech", "school"])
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

export function setToSchoolCode(rows: AccessCodeRow[]): string {
  return rows.find((r) => r.type === "school")?.code ?? "";
}

/** Insert the ONE school code (Wave 73) for a set that lacks one.
 *  Shares the pilot set's set_id/status so expiry + paid lift stay
 *  in sync. Pre-0099 the type check rejects it: degrade to "" —
 *  the 4 codes keep working, the email validator then blocks any
 *  send that would carry a blank school code. */
async function ensureSchoolCodeRow(
  sb: SupabaseClient,
  input: { schoolName: string; schoolId?: string | null;
    outreachSchoolId?: string | null; domain?: string | null;
    paid?: boolean },
  setRows: AccessCodeRow[],
): Promise<string> {
  const existing = setToSchoolCode(setRows);
  if (existing) return existing;
  const anchor = setRows[0];
  const code = generateSchoolCode(input.schoolName);
  const { error } = await sb.from("access_codes").insert({
    code,
    type: "school",
    set_id: anchor?.set_id ?? null,
    school_id: input.schoolId ?? anchor?.school_id ?? null,
    school_name: input.schoolName,
    outreach_school_id:
      input.outreachSchoolId ?? anchor?.outreach_school_id ?? null,
    status: input.paid || anchor?.status === "paid" ? "paid" : "active",
    activated_at: anchor?.activated_at ?? null,
    expires_at: anchor?.status === "paid" ? null : anchor?.expires_at ?? null,
    max_redemptions: null,
    metadata: { domain: input.domain ?? null, source: "wave73-school-code" },
  });
  if (!error) return code;
  // Unique race / pre-0099: re-read once, else honest "".
  const retry = await findPilotSet(sb, input.schoolName);
  return retry ? setToSchoolCode(retry) : "";
}

/** Ensure one school's 4-code pilot set + its ONE school code
 *  (Wave 73) exist; returns both. Existing sets are backfilled
 *  with a school code on first touch — already-issued 4 codes are
 *  never regenerated. */
export async function ensurePilotSet(sb: SupabaseClient, input: {
  schoolName: string; schoolId?: string | null;
  outreachSchoolId?: string | null; domain?: string | null;
  paid?: boolean;
}): Promise<{ ok: boolean; pending?: boolean;
  codes?: { student: string; teacher: string; admin: string; tech: string };
  schoolCode?: string }> {
  const existing = await findPilotSet(sb, input.schoolName);
  if (existing === null) return { ok: false, pending: true };
  const found = setToCodes(existing);
  if (found) {
    const schoolCode = await ensureSchoolCodeRow(sb, input, existing);
    return { ok: true, codes: found, schoolCode };
  }
  const codes: PilotSet = generatePilotSet(input.schoolName);
  const setId = randomUUID();
  const rows = pilotSetRows({ ...input, setId, codes });
  const { error } = await sb.from("access_codes").insert(rows);
  if (error) {
    if (missing(error)) return { ok: false, pending: true };
    // Unique race: another request created the set — re-read.
    const retry = await findPilotSet(sb, input.schoolName);
    const retryCodes = retry ? setToCodes(retry) : null;
    if (!retry || !retryCodes) return { ok: false, pending: true };
    const schoolCode = await ensureSchoolCodeRow(sb, input, retry);
    return { ok: true, codes: retryCodes, schoolCode };
  }
  const schoolCode = await ensureSchoolCodeRow(sb, input, [
    { set_id: setId, school_id: input.schoolId ?? null,
      outreach_school_id: input.outreachSchoolId ?? null,
      status: input.paid ? "paid" : "active",
      activated_at: null, expires_at: null } as AccessCodeRow,
  ]);
  return { ok: true, codes: { student: codes.stu, teacher: codes.tch,
                              admin: codes.adm, tech: codes.tech },
           schoolCode };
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
    .in("type", ["stu", "tch", "adm", "tech", "school"])
    .neq("status", "revoked");
  return { ok: !error && ensured.ok, pending: missing(error) };
}

/** Expiry sweep (daily cron + admin button; check-on-redeem is exact). */
export async function expireAccessCodes(sb: SupabaseClient) {
  const { data, error } = await sb.rpc("expire_access_codes");
  if (error) return { ok: false, pending: missing(error), expired: 0 };
  return { ok: true, expired: typeof data === "number" ? data : 0 };
}
