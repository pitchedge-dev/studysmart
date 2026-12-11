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

/** One row of the class-codes list, as /api/classes/list returns it
 *  (the panel's row shape — kept here so the merge below is pure
 *  and testable without React). */
export type ClassCodeListRow = {
  id: string;
  code: string;
  name: string;
  teacherId: string;
  teacherName: string;
  studentCount: number | null;
  createdAt: string;
};

/**
 * Merge a just-created code into the list the panel shows (Wave 35
 * Job D). The Dec 10–11 re-test created RETEST-QR-1211 — the row
 * existed in class_codes — but it never appeared in the
 * /school-admin list, so its QR was unreachable. Two causes, both
 * fixed: the panel never sent its schoolId (the routes re-derived
 * the school from the caller's MOST RECENT membership, a different
 * school for a multi-school admin), and the panel trusted the
 * follow-up list fetch alone. The created row now joins the list
 * immediately (deduped by id, then by code), and the refresh merge
 * keeps it until the server list itself contains it — a stale or
 * wrong-scope refresh can no longer make a real code vanish.
 * Server rows win on conflict (they carry the real student count);
 * extra rows keep their place at the end, in creation order.
 */
export function mergeClassCodeRows(
  serverRows: ClassCodeListRow[],
  extraRows: ClassCodeListRow[]
): ClassCodeListRow[] {
  const seenIds = new Set(serverRows.map((r) => r.id));
  const seenCodes = new Set(serverRows.map((r) => r.code));
  const extras = extraRows.filter(
    (r) => !seenIds.has(r.id) && !seenCodes.has(r.code)
  );
  return extras.length === 0 ? serverRows : [...serverRows, ...extras];
}

/** The list endpoint for one school's codes. The schoolId is the
 *  panel's own school (the one in its heading) — the route
 *  verifies the caller is approved staff of THAT school instead
 *  of guessing from their most recent membership. */
export function classCodesListPath(schoolId: string): string {
  return `/api/classes/list?schoolId=${encodeURIComponent(schoolId)}`;
}
