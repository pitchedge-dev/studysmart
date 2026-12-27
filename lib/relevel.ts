/** Wave 85 — ELI5 ↔ Professor explanation slider (idea 10).
 * Re-levels the guide's explanation text only. Practice/final-test
 * questions are never touched, so the 1.2x above-test question
 * intensity rule is unaffected; "professor" is the 1.2x deepen. */
export type RelevelLevel = "eli5" | "grade" | "professor";
export const RELEVEL_LEVELS: RelevelLevel[] = ["eli5", "grade", "professor"];
export function normalizeRelevelLevel(v: unknown): RelevelLevel {
  return v === "eli5" || v === "professor" || v === "grade" ? v : "professor";
}
export function relevelPrompt(level: RelevelLevel): string {
  if (level === "eli5")
    return "explain-like-I'm-5 level: very simple everyday words, short sentences, one concrete real-life analogy per idea, define every hard word in plain words the first time it appears — but keep every fact and concept from the original, drop nothing";
  if (level === "grade")
    return "clear grade-level wording: plain academic language a student at grade level reads easily, key terms defined, no dumbing down and no extra depth beyond the original";
  return "1.2x above-test Honors/AP professor depth (precise academic language, edge cases, causal mechanisms) — never simplified or watered down";
}
export const RELEVEL_LABELS: Record<RelevelLevel, string> = {
  eli5: "ELI5",
  grade: "My grade",
  professor: "Professor",
};
