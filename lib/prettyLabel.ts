/** Raw enum -> clean pill label: multiple_choice -> Multiple Choice. */
export function prettyLabel(raw: string): string {
  const map: Record<string, string> = {
    multiple_choice: "Multiple Choice", mc: "Multiple Choice",
    short_answer: "Short Answer", short: "Short Answer",
    fill_in_blank: "Fill in Blank", fill: "Fill in Blank",
    "grade-level": "Grade Level", true_false: "True / False",
    application: "Application", mixed: "Mixed",
  };
  const k = (raw || "").trim().toLowerCase();
  if (map[k]) return map[k];
  return k.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
