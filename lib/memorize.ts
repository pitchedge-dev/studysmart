// Hardcore Memorize engine: deterministic from the student's own notes
// (no invented content). Desirable difficulties: heavy cloze, mutation
// traps, cold blank-page reconstruction grading.
export type ClozeItem = { prompt: string; answers: string[] };
export type TrapItem = { statement: string; isTrue: boolean; correction: string };
export type MemorizeDeck = { title: string; cloze: ClozeItem[]; traps: TrapItem[]; concepts: string[]; source: string };
const STOP = new Set("the a an and or of to in is are was were be been it its this that with for on as by at from into than then so such can will would has have had not but through used uses using within without between during before after about above below under over again further once here there when where which while each other some such only own same too very just also more most much many".split(" "));
export function keyTerms(text: string, max = 40): string[] {
  const freq = new Map<string, number>();
  for (const w of text.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []) if (!STOP.has(w)) freq.set(w, (freq.get(w) ?? 0) + 1);
  const nums = text.match(/\b\d+(?:\.\d+)?%?\b/g) ?? [];
  return [...new Set([...[...freq.entries()].sort((a, b) => b[1] - a[1]).map(([w]) => w), ...nums])].slice(0, max);
}
function sentences(text: string) { return text.replace(/\s+/g, " ").split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(s => s.length > 25); }
export function buildDeck(title: string, source: string): MemorizeDeck {
  const terms = keyTerms(source);
  const sents = sentences(source);
  const cloze: ClozeItem[] = sents.slice(0, 12).map(s => {
    const answers: string[] = [];
    // Occlude 60-80% of critical terms present in the sentence.
    const present = terms.filter(t => new RegExp(`\\b${t}\\b`, "i").test(s));
    const cut = present.slice(0, Math.max(1, Math.ceil(present.length * 0.7)));
    let prompt = s;
    for (const t of cut) { prompt = prompt.replace(new RegExp(`\\b${t}\\b`, "gi"), "_____"); answers.push(t); }
    return { prompt, answers };
  }).filter(c => c.answers.length > 0);
  const traps: TrapItem[] = sents.slice(0, 10).map((s, i) => {
    if (i % 2 === 0) return { statement: s, isTrue: true, correction: "True — exactly as your notes say." };
    const present = terms.filter(t => new RegExp(`\\b${t}\\b`, "i").test(s));
    const other = terms.find(t => !present.includes(t)) ?? "something else";
    const mutated = present[0] ? s.replace(new RegExp(`\\b${present[0]}\\b`, "i"), other) : s.replace(/\d+/, n => String(Number(n) + 1));
    return { statement: mutated, isTrue: false, correction: `Trap: it should be “${present[0] ?? "the original value"}”, not “${other}”. Original: ${s}` };
  });
  return { title: title || "Memorize deck", cloze, traps, concepts: terms.slice(0, 24), source };
}
export function gradeBlankPage(deck: MemorizeDeck, submission: string) {
  const low = submission.toLowerCase();
  const recalled = deck.concepts.filter(c => low.includes(c.toLowerCase()));
  const gaps = deck.concepts.filter(c => !low.includes(c.toLowerCase()));
  return { recalled, gaps, score: deck.concepts.length ? Math.round((recalled.length / deck.concepts.length) * 100) : 0 };
}
export function duelDamage(correct: boolean, msLeft: number, streak: number) {
  if (!correct) return { damage: 0, crit: false, counter: 18 };
  const crit = msLeft > 6000;
  return { damage: Math.round((10 + (crit ? 10 : 0)) * (1 + Math.min(streak, 5) * 0.2)), crit, counter: 0 };
}

/** Title for a Memorize deck built from the study-guide form input:
 *  first non-empty line, trimmed to a sane length. */
export function memorizeTitleFromInput(input: string): string {
  const first = input.split(/\n/).map(l => l.trim()).find(Boolean) ?? "";
  const clean = first.replace(/^---\s*From (file|Google Doc):\s*/i, "").replace(/\s*---$/, "");
  return (clean.length > 80 ? clean.slice(0, 80).trimEnd() + "…" : clean) || "Memorize guide";
}
