/**
 * Class codes — the join key a student types to join a teacher's
 * class (Wave 8, Dec 6 2026). Stored in `class_codes` (migration
 * 0038); enrolment rows live in `class_enrollments`.
 *
 * A class code is a short upper-case token, e.g. ALGEBRA-P2 or
 * BIO-HONORS. Codes are join keys, not secrets — a student who
 * knows the code may join the class — so they are readable by any
 * signed-in user (see migration 0038), while creating them is a
 * teacher/server-route action only.
 *
 * Pure logic, no Supabase, no React — same convention as
 * lib/school.ts / lib/roleCodes.ts.
 */

/** Longest a class code may be (a typed join key must stay short
 *  enough to read off a board); shortest, so a 1–2 char code cannot
 *  be guessed by accident. */
export const CLASS_CODE_MIN_LENGTH = 3;
export const CLASS_CODE_MAX_LENGTH = 24;

const CLASS_CODE_RE = /^[A-Z0-9-]+$/;

/**
 * Normalise a typed class code: trim, upper-case. Returns the code
 * when it is 3–24 chars of A–Z, 0–9 and hyphens only, else null
 * (empty, too long, or illegal characters — spaces, underscores,
 * punctuation — are rejected, never silently fixed).
 */
export function normalizeClassCode(input: string): string | null {
  const code = input.trim().toUpperCase();
  if (
    code.length < CLASS_CODE_MIN_LENGTH ||
    code.length > CLASS_CODE_MAX_LENGTH
  ) {
    return null;
  }
  if (!CLASS_CODE_RE.test(code)) return null;
  return code;
}

/**
 * Build a class code from a teacher-typed class name: upper-case,
 * runs of whitespace become one hyphen, anything that is not a
 * letter, digit or hyphen is stripped, then normalizeClassCode
 * decides. Examples: "Algebra P2" → "ALGEBRA-P2",
 * "Bio Honors" → "BIO-HONORS". Returns null when nothing usable
 * is left (empty name, or a name with no letters/digits).
 */
export function classCodeFromName(name: string): string | null {
  const slug = name
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "-")
    .replace(/[^A-Z0-9-]/g, "");
  return normalizeClassCode(slug);
}
