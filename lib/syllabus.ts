/**
 * Syllabus Scanner (Batch 3, item 3) — pure logic.
 *
 * Extracts quiz / test / project dates from syllabus text. Only
 * dates that are actually written in the text are returned — never
 * guessed. A month+day with no year is resolved to the NEXT
 * occurrence of that date (so "Dec 12" scanned in November means
 * this Dec 12; scanned in January means next Dec 12) and flagged
 * `yearAssumed: true` so the UI can say so honestly. Dates with no
 * recognisable label are still returned (the date is real); the
 * label is "Assessment" when the surrounding text names no kind.
 *
 * The vision step (photo → text) happens in /api/syllabus-scan via
 * the reasoning (vision) provider chain; this module only parses
 * text, so it is testable without any provider.
 */

export type SyllabusDate = {
  /** ISO date YYYY-MM-DD. */
  date: string;
  /** The exact text the date was read from. */
  matchedText: string;
  /** quiz | test | exam | project | assignment | assessment */
  kind: string;
  /** True when the year was not written in the syllabus. */
  yearAssumed: boolean;
};

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
  may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8,
  september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11,
  december: 12, dec: 12,
};

function isoDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

function nextOccurrence(month: number, day: number, from: Date): string | null {
  let year = from.getFullYear();
  let iso = isoDate(year, month, day);
  if (!iso) return null;
  if (iso < from.toISOString().slice(0, 10)) {
    iso = isoDate(year + 1, month, day);
  }
  return iso;
}

function kindNear(text: string, index: number): string {
  // The kind whose keyword sits CLOSEST to the date wins — a later
  // "Quiz" 40 characters away must not override the "Midterm" right
  // next to this date.
  const kinds: Array<[RegExp, string]> = [
    [/\b(quiz|quizzes)\b/gi, "quiz"],
    [/\b(midterm|final|exam|test)\b/gi, "test"],
    [/\bproject\b/gi, "project"],
    [/\b(assignment|homework|hw)\b/gi, "assignment"],
  ];
  let best: { kind: string; dist: number } | null = null;
  for (const [re, kind] of kinds) {
    for (const m of text.matchAll(re)) {
      const dist = Math.abs((m.index ?? 0) - index);
      if (!best || dist < best.dist) best = { kind, dist };
    }
  }
  return best && best.dist <= 60 ? best.kind : "assessment";
}

/** Extract every explicit date from syllabus text. */
export function extractSyllabusDates(text: string, from = new Date()): SyllabusDate[] {
  const out: SyllabusDate[] = [];
  const seen = new Set<string>();
  const push = (date: string | null, matchedText: string, index: number, yearAssumed: boolean) => {
    if (!date) return;
    const key = `${date}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ date, matchedText: matchedText.trim(), kind: kindNear(text, index), yearAssumed });
  };

  // ISO: 2026-12-15
  for (const m of text.matchAll(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g)) {
    push(isoDate(Number(m[1]), Number(m[2]), Number(m[3])), m[0], m.index ?? 0, false);
  }
  // US numeric: 12/15/2026 or 12/15
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) {
    const month = Number(m[1]);
    const day = Number(m[2]);
    if (m[3]) {
      let y = Number(m[3]);
      if (y < 100) y += 2000;
      push(isoDate(y, month, day), m[0], m.index ?? 0, false);
    } else {
      push(nextOccurrence(month, day, from), m[0], m.index ?? 0, true);
    }
  }
  // Month name: December 15, 2026 / Dec 15 / 15 December 2026
  const monthNames = Object.keys(MONTHS).join("|");
  for (const m of text.matchAll(
    new RegExp(`\\b(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?\\b`, "gi")
  )) {
    const month = MONTHS[m[1].toLowerCase()];
    const day = Number(m[2]);
    if (m[3]) push(isoDate(Number(m[3]), month, day), m[0], m.index ?? 0, false);
    else push(nextOccurrence(month, day, from), m[0], m.index ?? 0, true);
  }
  for (const m of text.matchAll(
    new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthNames})(?:,?\\s+(20\\d{2}))?\\b`, "gi")
  )) {
    const month = MONTHS[m[2].toLowerCase()];
    const day = Number(m[1]);
    if (m[3]) push(isoDate(Number(m[3]), month, day), m[0], m.index ?? 0, false);
    else push(nextOccurrence(month, day, from), m[0], m.index ?? 0, true);
  }

  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Days from `from` until the date (negative = past). */
export function daysUntil(dateIso: string, from = new Date()): number {
  const fromKey = from.toISOString().slice(0, 10);
  const a = Date.parse(`${dateIso}T00:00:00Z`);
  const b = Date.parse(`${fromKey}T00:00:00Z`);
  return Math.round((a - b) / 86400000);
}

/** True when the text mentions assessments but no date could be read —
 *  the honest fallback case: the UI must say so, never guess a date. */
export function mentionsAssessmentWithoutDate(text: string, dates: SyllabusDate[]): boolean {
  if (dates.length > 0) return false;
  return /\b(quiz|test|exam|midterm|final|project|due|deadline)\b/i.test(text);
}
