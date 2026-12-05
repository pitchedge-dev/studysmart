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

export async function validateSchoolCode(rawCode: string): Promise<SchoolCodeResult> {  const code = normalizeVipCode(rawCode);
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

// ---------------------------------------------------------------------------
// Bulk generation (founder outreach dashboard, Dec 5).
//
// generateVipCodeBatch returns `count` unique codes in the SAME format
// the rest of this module validates (PREFIX-VIP30, PREFIX 2–12
// alphanumerics — see lib/school.ts VIP_CODE_RE). Each code is the
// caller's prefix plus a random 4-character suffix, so a batch for one
// school never collides with that school's derived code
// (vipCodeForSchool) or with another code in the batch.
//
// These are code VALUES only — this function never writes to the
// database. A generated code becomes redeemable only once it is
// inserted into `school_vip_codes` for a registered school
// (lib/schoolSupabase.ts createVipCode, used by /school-admin). Until
// then validateSchoolCode honestly reports it as not recognised.
// ---------------------------------------------------------------------------

const BATCH_SUFFIX_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const BATCH_SUFFIX_LEN = 4;
const BATCH_MAX_COUNT = 500;

function randomBatchSuffix(): string {
  const bytes = new Uint8Array(BATCH_SUFFIX_LEN);
  const cryptoObj =
    typeof globalThis !== "undefined"
      ? (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto
      : undefined;
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    // Fallback only where WebCrypto is unavailable (very old runtimes):
    // pilot codes are not secrets, so Math.random is acceptable here.
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let suffix = "";
  for (const b of bytes) suffix += BATCH_SUFFIX_CHARS[b % BATCH_SUFFIX_CHARS.length];
  return suffix;
}

export function generateVipCodeBatch(
  count: number,
  opts?: { prefix?: string }
): string[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error("generateVipCodeBatch: count must be a positive whole number.");
  }
  if (count > BATCH_MAX_COUNT) {
    throw new Error(`generateVipCodeBatch: count is capped at ${BATCH_MAX_COUNT} codes per batch.`);
  }
  const rawPrefix = (opts?.prefix ?? "SCHOOL")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  // Leave room for the 4-char suffix inside the 12-char prefix limit.
  const prefix = rawPrefix.slice(0, 12 - BATCH_SUFFIX_LEN) || "SCHOOL";
  const codes = new Set<string>();
  let guard = 0;
  while (codes.size < count) {
    if (++guard > count * 100 + 1000) {
      throw new Error("generateVipCodeBatch: could not generate enough unique codes — try a different prefix.");
    }
    const candidate = `${prefix}${randomBatchSuffix()}-VIP30`;
    // Reuse the existing format check — a batch code must validate
    // exactly like a school-derived code, or it is not emitted.
    if (normalizeVipCode(candidate)) codes.add(candidate);
  }
  return [...codes];
}
