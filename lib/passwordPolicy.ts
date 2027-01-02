/**
 * Wave 121 — Supabase security email (Jan 1): leaked/common-password
 * protection readiness, in code. Applies ONLY when creating a new
 * password (sign-up / reset) — sign-in is never blocked by this, so
 * existing accounts (including Muse's test accounts) keep working.
 * The dashboard "leaked password protection" toggle (HaveIBeenPwned)
 * is the server-side twin; see docs/supabase-security.md.
 */
const COMMON = new Set([
  "password", "password1", "password123", "123456", "12345678", "123456789",
  "1234567890", "qwerty", "qwerty123", "abc123", "111111", "123123",
  "letmein", "welcome", "monkey", "dragon", "football", "iloveyou",
  "admin", "login", "princess", "solo", "starwars", "freedom",
  "whatever", "trustno1", "sunshine", "master", "shadow", "superman",
  "michael", "ninja", "mustang", "charlie", "jordan", "tigger",
  "studysmart", "study123", "school123", "student1",
]);

export const MIN_NEW_PASSWORD_LENGTH = 8;

export function checkNewPassword(pw: string): { ok: boolean; message: string | null; strength: 0 | 1 | 2 | 3 } {
  if (pw.length < MIN_NEW_PASSWORD_LENGTH)
    return { ok: false, message: `Use at least ${MIN_NEW_PASSWORD_LENGTH} characters — a short phrase works great.`, strength: 0 };
  if (COMMON.has(pw.toLowerCase()))
    return { ok: false, message: "That password is one attackers try first. Pick something only you would think of.", strength: 0 };
  let score = 1;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw)) score++;
  return { ok: true, message: null, strength: Math.min(3, score) as 1 | 2 | 3 };
}
