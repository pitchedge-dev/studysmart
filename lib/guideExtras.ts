/**
 * Guide extras helpers (Batch 4, B1 + A3/A4) — pure logic.
 *
 * Key-term extraction reads the guide's own keyTerms first, then
 * falls back to **bolded** terms in the guide markdown — never
 * invented terms. The night-before check is pure date math on the
 * guide's own test date.
 */

/** Extract key terms: the guide's keyTerms list, or **bold** terms in
 *  the markdown (up to 24, de-duplicated, in first-seen order). */
export function extractKeyTerms(
  keyTerms: Array<{ term: string; definition: string }> | undefined,
  guideMarkdown: string
): string[] {
  if (keyTerms && keyTerms.length > 0) {
    return keyTerms.map((k) => k.term).filter((t) => t.trim().length > 0).slice(0, 24);
  }
  const found: string[] = [];
  const seen = new Set<string>();
  for (const m of guideMarkdown.matchAll(/\*\*([^*]{2,60})\*\*/g)) {
    const term = m[1].trim();
    const key = term.toLowerCase();
    if (!seen.has(key) && term.length >= 2) {
      seen.add(key);
      found.push(term);
    }
    if (found.length >= 24) break;
  }
  return found;
}

/** Is the test tomorrow, and is it after 8pm local right now?
 *  When both are true the guide switches to Smart Night-Before Mode
 *  (high-yield summaries + a 15-minute morning warmup, not a 3-hour
 *  late-night session). */
export function isNightBeforeMode(testDate: string | undefined, now = new Date()): boolean {
  if (!testDate) return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(testDate.trim());
  if (!match) return false;
  const test = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const sameDay =
    test.getFullYear() === tomorrow.getFullYear() &&
    test.getMonth() === tomorrow.getMonth() &&
    test.getDate() === tomorrow.getDate();
  return sameDay && now.getHours() >= 20;
}

/** Days from today until the test date (negative = past). Null when
 *  the date is missing or malformed. */
export function daysUntilTest(testDate: string | undefined, now = new Date()): number | null {
  if (!testDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(testDate.trim());
  if (!match) return null;
  const test = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((test.getTime() - today.getTime()) / 86400000);
}

/** Build the guide text sent to the AI for extras (spot-the-lie,
 *  career connector, dinner quiz…). Capped so the request stays
 *  small; the guide itself is the only source. */
export function guideContextText(
  studyGuide: string,
  keyConcepts: string[],
  maxChars = 6000
): string {
  const concepts = keyConcepts.length > 0 ? `Key concepts: ${keyConcepts.join("; ")}.\n\n` : "";
  return (concepts + studyGuide).slice(0, maxChars);
}
