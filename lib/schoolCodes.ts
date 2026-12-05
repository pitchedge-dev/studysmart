/**
 * School-code validation for the student-facing plan unlock
 * (Dec 1–3 mega-spec, item 15).
 *
 * A student enters their school's VIP pilot code and, when it matches
 * an UNREDEEMED row in `school_vip_codes` (Batch 2, migration 0016),
 * the School plan unlocks (everything included). Codes are issued to
 * pilot schools by the StudySMART team — this module never invents
 * one, and an unrecognised code is an honest "not recognised yet".
 *
 * This is validation ONLY (read-only). Marking a code redeemed and
 * starting the 30-day pilot countdown belongs to the school-admin
 * redemption flow (lib/school.ts / lib/schoolSupabase.ts, Batch 2) —
 * this module deliberately does not write redemption state, so the
 * two flows cannot disagree about a code.
 *
 * Fail-closed: any database error, missing table, or unconfigured
 * Supabase reads as "not recognised" with an explanation, never as
 * an unlock and never as a crash.
 */

import { getSupabase, isSupabaseConfigured } from "./supabase";
// Full-code normaliser (Batch 2, lib/school.ts): parseVipCode returns
// only the school prefix (e.g. MENLO), which can never match the full
// `code` column — normalizeVipCode returns the full MENLO-VIP30.
import { normalizeVipCode } from "./school";

export type SchoolCodeResult =
  | { ok: true; schoolName: string; code: string }
  | { ok: false; reason: string };

export async function validateSchoolCode(rawCode: string): Promise<SchoolCodeResult> {
  const code = normalizeVipCode(rawCode);
  if (!code) {
    return { ok: false, reason: "That doesn't look like a school code — codes look like SCHOOL-VIP30." };
  }
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      reason: "School codes can't be checked right now — the account connection isn't set up. Try again later.",
    };
  }
  try {
    const supabase = getSupabase();
    if (!supabase) {
      return { ok: false, reason: "School codes can't be checked right now — the account connection isn't set up. Try again later." };
    }
    const { data, error } = await supabase
      .from("school_vip_codes")
      .select("code, redeemed_at, schools(name)")
      .eq("code", code)
      .maybeSingle();
    if (error) {
      // Missing table (migration not applied yet) or RLS: fail closed.
      return {
        ok: false,
        reason: "School codes aren't set up yet — ask your school for your code, or check back soon.",
      };
    }
    if (!data) {
      return { ok: false, reason: "That code isn't recognised. Check it with your school — codes are case-insensitive." };
    }
    if ((data as { redeemed_at?: string | null }).redeemed_at) {
      return { ok: false, reason: "That code has already been redeemed. Ask your school admin for a fresh code." };
    }
    const schoolName =
      ((data as { schools?: { name?: string } | null }).schools?.name as string | undefined) || "Your school";
    return { ok: true, schoolName, code };
  } catch {
    return { ok: false, reason: "Couldn't check that code right now — please try again." };
  }
}
