/**
 * Teacher invite codes — Supabase data layer (see the pure code
 * generation + validation in lib/teacherInviteCodes.ts).
 *
 * A School Admin generates a code (PREFIX-TCHR-XXXX) for their
 * school; a teacher redeems it and becomes an approved teacher at
 * once — the code IS the admin's pre-approval, so there is no pending
 * wait. Redemption runs through the SECURITY DEFINER function
 * redeem_teacher_invite (migration 0028): a teacher can never
 * self-grant teacher+approved through the membership RLS, and the
 * function validates the code and writes the membership + the
 * use-count in one transaction, so a code can never be spent twice.
 *
 * Every function degrades gracefully when migration 0028 has not
 * been applied live yet (missing-table / missing-function errors
 * return null / false / an honest message instead of throwing).
 * No fake codes, no fake rows: every value comes from a real row a
 * School Admin created.
 */
import { getSupabase, getSupabaseWithToken } from "./supabase";
import {
  generateTeacherInviteCode,
  normalizeTeacherInviteCode,
  validateTeacherInviteRow,
} from "./teacherInviteCodes";
import { schoolRowToRegistered } from "./schoolSupabase";
import type { RegisteredSchool } from "./school";
import type { SchoolRow } from "./schoolSupabase";

/** One row of public.school_teacher_invites as Supabase returns it. */
export type TeacherInviteRow = {
  id: string;
  school_id: string;
  code: string;
  role: string;
  created_by: string | null;
  created_at?: string;
  expires_at: string | null;
  used_by: string | null;
  used_at: string | null;
  max_uses: number;
  uses: number;
};

export type RedeemTeacherInviteResult = {
  ok: boolean;
  /** The school the code belongs to, when the redeem succeeded. */
  schoolId?: string;
  /** True when the caller was already an approved teacher here — the
   *  code was not spent. */
  alreadyMember?: boolean;
  message: string;
};

/**
 * Generate + store one teacher invite code for a school. The code
 * column is unique; a random 4-char suffix collides ~1-in-a-million,
 * but retry with a fresh code instead of failing the admin's click.
 * Returns the stored row, or null.
 */
export async function createTeacherInvite(
  schoolId: string,
  createdBy: string,
  opts: { prefix: string; expiresAt?: string | null; maxUses?: number },
  accessToken?: string | null
): Promise<TeacherInviteRow | null> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateTeacherInviteCode(opts.prefix);
    const { data, error } = await sb
      .from("school_teacher_invites")
      .insert({
        school_id: schoolId,
        code,
        role: "teacher",
        created_by: createdBy,
        expires_at: opts.expiresAt ?? null,
        max_uses: opts.maxUses ?? 1,
      })
      .select()
      .single();
    if (!error && data) return data as TeacherInviteRow;
    // Unique-violation on the code → fresh code, try again. Any other
    // error (table missing, RLS) → fail honestly, no retry.
    if (!/duplicate key|already exists/i.test(error?.message ?? "")) return null;
  }
  return null;
}

/**
 * All invite codes for a school, newest first. Returns null (not [])
 * when the table is not applied yet, so the UI can say the migration
 * is pending instead of pretending no codes exist.
 */
export async function listTeacherInvites(
  schoolId: string
): Promise<TeacherInviteRow[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from("school_teacher_invites")
    .select("*")
    .eq("school_id", schoolId)
    .order("created_at", { ascending: false });
  if (error || !data) return null;
  return data as TeacherInviteRow[];
}

/** Look a code up for redemption. Returns the row + its school, or null. */
export async function findTeacherInvite(
  code: string,
  accessToken?: string | null
): Promise<{ row: TeacherInviteRow; school: RegisteredSchool } | null> {
  const clean = normalizeTeacherInviteCode(code);
  const sb = getSupabaseWithToken(accessToken);
  if (!clean || !sb) return null;
  const { data, error } = await sb
    .from("school_teacher_invites")
    .select("*, schools(*)")
    .eq("code", clean)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as TeacherInviteRow & { schools: SchoolRow };
  if (!row.schools) return null;
  return { row, school: schoolRowToRegistered(row.schools) };
}

/**
 * Revoke a code: it expires immediately (the row stays, so the
 * used-by history is kept). Only a School Admin can do this (RLS).
 */
export async function revokeTeacherInvite(
  inviteId: string,
  accessToken?: string | null
): Promise<boolean> {
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) return false;
  const { error } = await sb
    .from("school_teacher_invites")
    .update({ expires_at: new Date().toISOString() })
    .eq("id", inviteId);
  return !error;
}

/**
 * Redeem a teacher invite code. Validates client-side first (format,
 * recognised, right school, usable) for a specific honest message,
 * then calls the DB function, which re-validates and writes the
 * approved teacher membership + the use-count atomically.
 * Fail-closed: any failure reads as not-redeemed with a reason.
 */
export async function redeemTeacherInvite(
  rawCode: string,
  userId: string,
  accessToken?: string | null,
  /** The school the caller is joining (known in /school-admin) — the
   *  code must belong to it. Omit only when the school is unknown. */
  expectedSchoolId?: string | null
): Promise<RedeemTeacherInviteResult> {
  const code = normalizeTeacherInviteCode(rawCode);
  if (!code) {
    return {
      ok: false,
      message: "That doesn't look like a teacher invite code — codes look like SCHOOL-TCHR-XXXX.",
    };
  }
  const found = await findTeacherInvite(code, accessToken);
  if (!found) {
    return {
      ok: false,
      message: "That invite code isn't recognised. Check it with your school — codes are case-insensitive.",
    };
  }
  if (expectedSchoolId) {
    const check = validateTeacherInviteRow(found.row, expectedSchoolId);
    if (!check.ok) return { ok: false, message: check.reason };
  }
  const sb = getSupabaseWithToken(accessToken);
  if (!sb) {
    return { ok: false, message: "Couldn't redeem that code right now — try again." };
  }
  const { data, error } = await sb.rpc("redeem_teacher_invite", {
    p_code: code,
    p_user_id: userId,
  });
  if (error) {
    // Missing function (migration 0028 not applied yet) or a raised
    // "already used" race: both read as honest, specific messages.
    if (/does not exist|function .* does not exist|42883|PGRST202/i.test(error.message ?? "")) {
      return {
        ok: false,
        message: "Teacher invite codes aren't set up yet — ask your School Admin to check back once the school update is applied.",
      };
    }
    if (/already been used|already used/i.test(error.message ?? "")) {
      return {
        ok: false,
        message: "That invite code has already been used. Ask your School Admin for a fresh code.",
      };
    }
    return { ok: false, message: "Couldn't redeem that code right now — try again." };
  }
  const result = data as {
    ok?: boolean;
    schoolId?: string;
    alreadyMember?: boolean;
    message?: string;
  } | null;
  if (!result || typeof result.ok !== "boolean") {
    return { ok: false, message: "Couldn't redeem that code right now — try again." };
  }
  return {
    ok: result.ok,
    schoolId: result.schoolId,
    alreadyMember: result.alreadyMember,
    message: result.message ?? (result.ok ? "Teacher access granted." : "That code couldn't be redeemed."),
  };
}
