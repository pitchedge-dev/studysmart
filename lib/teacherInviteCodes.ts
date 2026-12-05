/**
 * Teacher invite codes — pure code generation + validation (no
 * Supabase, no React).
 *
 * Format: PREFIX-TCHR-XXXX, e.g. MENLO-TCHR-A3F9. PREFIX is the
 * school's code prefix (same schoolCodePrefix family as VIP codes,
 * lib/school.ts); XXXX is 4 random unambiguous characters — never
 * sequential, never guessable. A code only exists once a School Admin
 * generates it for a registered school (lib/teacherInvites.ts
 * createTeacherInvite); this module never invents a redeemable code.
 *
 * Redemption is NOT here: it runs through the SECURITY DEFINER
 * function redeem_teacher_invite (migration 0028), which validates
 * the code and writes the membership + the use-count in one
 * transaction. This module's validateTeacherInviteRow is the
 * client-side message layer for the same rules, so a teacher gets a
 * specific honest reason before the server call.
 */

const TEACHER_INVITE_SUFFIX_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const TEACHER_INVITE_SUFFIX_LEN = 4;

const TEACHER_INVITE_CODE_RE = /^([A-Z0-9]{2,12})-TCHR-([A-Z0-9]{4})$/;

function randomInviteSuffix(): string {
  const bytes = new Uint8Array(TEACHER_INVITE_SUFFIX_LEN);
  const cryptoObj =
    typeof globalThis !== "undefined"
      ? (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto
      : undefined;
  if (cryptoObj?.getRandomValues) {
    cryptoObj.getRandomValues(bytes);
  } else {
    // Fallback only where WebCrypto is unavailable (very old runtimes):
    // invite codes are not secrets, so Math.random is acceptable here.
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let suffix = "";
  for (const b of bytes) suffix += TEACHER_INVITE_SUFFIX_CHARS[b % TEACHER_INVITE_SUFFIX_CHARS.length];
  return suffix;
}

/**
 * Generate one teacher invite code for a school prefix, e.g.
 * generateTeacherInviteCode("MENLO") → "MENLO-TCHR-A3F9". The caller
 * passes schoolCodePrefix(school.name, school.domain).
 */
export function generateTeacherInviteCode(prefix: string): string {
  const base =
    prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) ||
    "SCHOOL";
  return `${base}-TCHR-${randomInviteSuffix()}`;
}

/** Parse a teacher invite code into prefix + suffix, or null. */
export function parseTeacherInviteCode(
  code: string | null | undefined
): { prefix: string; suffix: string } | null {
  if (!code) return null;
  const match = code.trim().toUpperCase().match(TEACHER_INVITE_CODE_RE);
  return match ? { prefix: match[1], suffix: match[2] } : null;
}

/** Normalise a teacher invite code to its full form, or null. */
export function normalizeTeacherInviteCode(
  code: string | null | undefined
): string | null {
  const parsed = parseTeacherInviteCode(code);
  return parsed ? `${parsed.prefix}-TCHR-${parsed.suffix}` : null;
}

// ---------------------------------------------------------------------------
// Row validation (pure) — the same rules the DB redeem function
// enforces server-side. Fail-closed: anything unrecognised, expired,
// used up, or for another school reads as unusable with a reason.
// ---------------------------------------------------------------------------

/** The invite-row fields the validation needs (DB row shape). */
export type TeacherInviteRowInput = {
  school_id: string;
  code: string;
  role: string;
  expires_at: string | null;
  uses: number;
  max_uses: number;
};

export type TeacherInviteValidation =
  | { ok: true }
  | { ok: false; reason: string };

export function validateTeacherInviteRow(
  row: TeacherInviteRowInput | null | undefined,
  schoolId: string,
  now: Date = new Date()
): TeacherInviteValidation {
  if (!row) {
    return {
      ok: false,
      reason: "That invite code isn't recognised. Check it with your school — codes are case-insensitive.",
    };
  }
  if (row.role !== "teacher") {
    return { ok: false, reason: "That invite code isn't a teacher invite." };
  }
  if (row.school_id !== schoolId) {
    return {
      ok: false,
      reason: "That invite code is for a different school.",
    };
  }
  if (row.expires_at && new Date(row.expires_at).getTime() <= now.getTime()) {
    return {
      ok: false,
      reason: "That invite code has expired. Ask your School Admin for a fresh code.",
    };
  }
  if (row.uses >= row.max_uses) {
    return {
      ok: false,
      reason: "That invite code has already been used. Ask your School Admin for a fresh code.",
    };
  }
  return { ok: true };
}
