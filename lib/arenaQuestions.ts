/**
 * Arena question hygiene — shared by /api/generate-game (server) and
 * BattleArena (client).
 *
 * The generator is a language model, and its `correctAnswer` field is
 * free text: nothing in the schema forces it to be exactly one of the
 * options. In the wild it comes back as a paraphrase, with different
 * punctuation/casing, or — worst — naming the wrong option while the
 * explanation describes the right one. That is how a player can pick
 * the factually correct answer and still be marked wrong.
 *
 * Everything here is a LOCAL text check — no AI call, no network.
 * The server repairs/drops bad questions at generation time; the
 * client applies the same checks defensively to any game it loads
 * (including games saved before this fix, and games from Browse).
 */

export type ArenaQuestionLike = {
  question: string;
  options: string[];
  correctAnswer: string;
  /** May be absent on template preview questions. */
  explanation?: string;
};

/** Words that carry no signal when comparing answers/explanations. */
const STOPWORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
  "of", "to", "in", "on", "for", "with", "by", "and", "or", "as", "at",
  "from", "into", "that", "this", "it", "its", "which", "when", "where",
  "how", "what", "why", "who", "whom", "not", "no", "do", "does", "did",
  "can", "could", "will", "would", "should", "has", "have", "had", "per",
  "via", "than", "then", "also", "such", "one", "two", "more", "most",
  "other", "others", "each", "all", "any", "some", "about", "over",
  "under", "between", "through", "during", "after", "before",
]);

/**
 * Canonical form for comparing answer/question text: case, punctuation,
 * whitespace, and curly quotes/dashes no longer matter, so "Liquid
 * water changes to gas via solar energy" and "liquid water changes to
 * gas via solar energy." compare equal.
 */
export function normalizeAnswer(value: string): string {
  return (value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, "-")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalized-equality of two answers (never true for empty text). */
export function sameAnswer(a: string, b: string): boolean {
  const na = normalizeAnswer(a);
  const nb = normalizeAnswer(b);
  return na.length > 0 && na === nb;
}

/** Distinctive words of a text: normalized, stopwords and short words out. */
function contentWords(text: string): string[] {
  const words = normalizeAnswer(text).split(" ").filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of words) {
    if (w.length < 3 || STOPWORDS.has(w) || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
  }
  return out;
}

/**
 * How much of `shortText`'s distinctive words appear in `longText`
 * (0–1). Used to ask "does this explanation describe this option?":
 * the explanation is the long text, the option is the short one.
 */
function coverage(shortText: string, longText: string): number {
  const short = contentWords(shortText);
  if (short.length === 0) return 0;
  const long = new Set(contentWords(longText));
  let hits = 0;
  for (const w of short) if (long.has(w)) hits += 1;
  return hits / short.length;
}

/** Best explanation match among options (excluding one index, if given). */
function bestExplanationMatch(
  options: string[],
  explanation: string,
  excludeIdx: number
): { index: number; score: number } | null {
  if (!explanation || !explanation.trim()) return null;
  let best: { index: number; score: number } | null = null;
  for (let i = 0; i < options.length; i++) {
    if (i === excludeIdx) continue;
    const score = coverage(options[i], explanation);
    if (score > 0 && (!best || score > best.score)) best = { index: i, score };
  }
  return best;
}

/**
 * Best match of the stored correct-answer text against the options, by
 * shared distinctive words — catches a paraphrase ("Liquid water turns
 * into gas") of an option ("Liquid water changes to gas via solar
 * energy"). Score is the fraction of the stored answer's words that
 * appear in the option.
 */
function bestAnswerMatch(
  options: string[],
  correctAnswer: string
): { index: number; score: number } | null {
  const answerWords = contentWords(correctAnswer);
  if (answerWords.length === 0) return null;
  let best: { index: number; score: number } | null = null;
  for (let i = 0; i < options.length; i++) {
    const optionWords = new Set(contentWords(options[i]));
    let hits = 0;
    for (const w of answerWords) if (optionWords.has(w)) hits += 1;
    const score = hits / answerWords.length;
    if (score > 0 && (!best || score > best.score)) best = { index: i, score };
  }
  return best;
}

/**
 * The trait a "known for / known as" question claims about its
 * answer — the distinctive words after "known for" or "known as",
 * up to the end of the question. "Which moon of Saturn is known
 * for its unique ring system?" claims ["unique", "ring", "system"];
 * a question with no such claim returns [].
 */
export function claimedKnownForTrait(question: string): string[] {
  const m = (question ?? "").match(/known\s+(?:for|as)\s+([^?]+)/i);
  if (!m) return [];
  return contentWords(m[1] ?? "");
}

/**
 * True when a "known for / known as" question's own explanation
 * contradicts its key — the Dec 9 re-test's Q12 keyed "Titan" for
 * "Which moon of Saturn is known for its unique ring system?"
 * (factually wrong: Titan has no ring system) while its
 * explanation said Titan "is known for its thick orange
 * atmosphere". The scrub cannot fact-check the world, so it asks
 * whether the explanation itself attributes a DIFFERENT "known
 * for" trait to the answer: when the explanation makes its own
 * "known for/as" claim whose trait shares no word with the
 * question's claimed trait, the model disagrees with itself and
 * the question is dropped. An explanation that makes no rival
 * claim — including a thin one ("The answer is Mars.") — is not
 * a contradiction: dropping on mere absence of support would
 * drop good questions for thin explanations. A model that
 * confidently asserts the false trait in the explanation too
 * cannot be caught by a local text check; the generation prompt
 * is the defence there.
 */
export function hasUnsupportedKnownForClaim<T extends ArenaQuestionLike>(
  q: T
): boolean {
  const trait = claimedKnownForTrait(q?.question ?? "");
  if (trait.length === 0) return false;
  const explainedTrait = claimedKnownForTrait(q?.explanation ?? "");
  if (explainedTrait.length === 0) return false;
  const traitSet = new Set(trait);
  return !explainedTrait.some((w) => traitSet.has(w));
}

/** Words that single one member of a category out — a superlative
 *  or an "only/first/main" qualifier. A question carrying one of
 *  these asks for THE distinguished member, not just any member,
 *  so another option merely belonging to the category is not also
 *  correct. */
const DISTINGUISHING_WORDS = new Set([
  "largest", "smallest", "biggest", "fastest", "slowest", "hottest",
  "coldest", "closest", "farthest", "furthest", "first", "last",
  "only", "main", "primary", "longest", "shortest", "highest",
  "lowest", "most", "least", "best", "brightest", "densest",
  "oldest", "youngest", "strongest", "heaviest", "lightest",
  "deepest", "tallest", "widest",
]);

/** Markers that an explanation is conceding another option also
 *  qualifies: "also", "one of several", "another", "including". */
const ALSO_MARKERS = [
  "also",
  "too",
  "as well",
  "one of",
  "another",
  "likewise",
  "similarly",
  "including",
];

/**
 * True when a question asks for ONE member of a category with
 * nothing that would single one member out — "Which of these is a
 * moon of Jupiter?", "Which dwarf planet is in the Kuiper Belt?".
 * A "known for / known as" question is never bare membership: its
 * criterion is the distinctive trait, handled by
 * hasUnsupportedKnownForClaim instead. A question with a
 * superlative or an only/first/main qualifier is not bare either:
 * "Which is the largest moon of Jupiter?" stays fair even when
 * its explanation mentions that Europa is also a moon.
 */
export function isBareMembershipQuestion(question: string): boolean {
  const text = (question ?? "").trim();
  if (!/^\s*which\b/i.test(text)) return false;
  if (/known\s+(?:for|as)\b/i.test(text)) return false;
  const words = normalizeAnswer(text).split(" ").filter(Boolean);
  if (words.some((w) => DISTINGUISHING_WORDS.has(w))) return false;
  return true;
}

/**
 * True when a bare membership question has MORE THAN ONE correct
 * option — the Dec 9 re-test's Q10 "Which of these is a moon of
 * Jupiter?" keyed Ganymede while Europa and Callisto (also options)
 * are moons of Jupiter too, and Q26 "dwarf planet in the Kuiper
 * Belt" (Pluto, Eris, Makemake all qualify). The scrub cannot
 * know the world, so it listens to the question's own explanation:
 * when the explanation concedes another option also qualifies
 * (an also-family marker plus at least half that option's
 * distinctive words in the explanation), the question is dropped.
 * A bare membership question whose explanation never concedes
 * another option cannot be caught here — the generation prompt is
 * the defence there, and it must check every "which of these"
 * question for exactly one member of the category before
 * returning it.
 */
export function explanationClaimsAnotherOption<T extends ArenaQuestionLike>(
  q: T
): boolean {
  if (!isBareMembershipQuestion(q?.question ?? "")) return false;
  const explanation = (q?.explanation ?? "").toLowerCase();
  if (!explanation) return false;
  if (!ALSO_MARKERS.some((m) => explanation.includes(m))) return false;
  for (const opt of q?.options ?? []) {
    if (sameAnswer(opt, q.correctAnswer)) continue;
    if (coverage(opt, explanation) >= 0.5) return true;
  }
  return false;
}

/**
 * Repair one generated question, or return null when it cannot be
 * trusted and must be dropped (the caller generates a replacement).
 *
 * 1. The stored correct answer matches an option (normalized)? Keep it
 *    — but if the explanation describes a DIFFERENT option far more
 *    strongly (≥0.3 better, ≥0.6 absolute) while barely supporting the
 *    stored one, the stored answer is the model's mistake and the
 *    explanation is the model's own definition: switch to the option
 *    the explanation describes.
 * 2. No option matches the stored answer? Trust the explanation: the
 *    option it describes (≥ half its distinctive words in it) is the
 *    answer.
 * 3. Otherwise trust the stored answer's own words, if they clearly
 *    point at one option (≥ 60% of its words).
 * 4. Otherwise the question is unanswerable — drop it.
 * 5. (Wave 22 Job C) Whatever the answer resolved to, the question
 *    is dropped when its own explanation shows it cannot be
 *    trusted: a "known for" claim the explanation contradicts with
 *    a rival trait (hasUnsupportedKnownForClaim — the Dec 9
 *    Titan/ring-system key, whose explanation said Titan is known
 *    for its thick atmosphere), or a bare membership question
 *    whose explanation admits another option is also right
 *    (explanationClaimsAnotherOption — the Dec 9
 *    three-moons-of-Jupiter and Kuiper dwarf-planet questions).
 *    Where the scrub cannot verify a fact from the question alone,
 *    dropping is the safe failure — the server refills dropped
 *    slots in its top-up loop.
 *
 * The correct answer is always rewritten to the EXACT text of the
 * option it names, so client-side exact matching can never disagree
 * with it.
 */
export function repairQuestion<T extends ArenaQuestionLike>(
  q: T
): T | null {
  const question = (q?.question ?? "").trim();
  if (!question) return null;
  const options = (q?.options ?? []).map((o) => (o ?? "").trim()).filter(Boolean);
  if (options.length < 2) return null;
  // Degenerate: two options that are the same answer in different
  // clothes — no fair way to grade it, so drop the question.
  const seenOptions = new Set<string>();
  for (const o of options) {
    const n = normalizeAnswer(o);
    if (!n || seenOptions.has(n)) return null;
    seenOptions.add(n);
  }
  const explanation = q?.explanation ?? "";

  // Wave 22 Job C — a repaired question is only playable when its
  // single correct answer is actually single (a "which of these"
  // question whose explanation admits another option is also right
  // has two correct answers) and when its "known for" claim is not
  // contradicted by its own explanation (a rival "known for"
  // trait for the same answer). Either failure drops the question:
  // the server refills dropped slots in its top-up loop, so a
  // dropped question costs one slot, never a wrong grade. The
  // checks run on the RESOLVED answer (after the explanation
  // switch above), never on the model's raw key.
  const accept = (idx: number): T | null => {
    const resolved = { ...q, options, correctAnswer: options[idx] };
    if (hasUnsupportedKnownForClaim(resolved)) return null;
    if (explanationClaimsAnotherOption(resolved)) return null;
    return resolved;
  };

  let correctIdx = options.findIndex((o) => sameAnswer(o, q.correctAnswer));
  if (correctIdx >= 0) {
    const candidateScore = coverage(options[correctIdx], explanation);
    const other = bestExplanationMatch(options, explanation, correctIdx);
    if (
      other &&
      other.score >= 0.6 &&
      other.score - candidateScore >= 0.3
    ) {
      correctIdx = other.index;
    }
    return accept(correctIdx);
  }

  const byExplanation = bestExplanationMatch(options, explanation, -1);
  if (byExplanation && byExplanation.score >= 0.5) {
    return accept(byExplanation.index);
  }

  const byAnswer = bestAnswerMatch(options, q.correctAnswer);
  if (byAnswer && byAnswer.score >= 0.6) {
    return accept(byAnswer.index);
  }

  return null;
}

/**
 * Clean a batch of generated questions: drop exact duplicates by
 * normalized question text (case/whitespace/punctuation-insensitive,
 * keep the first), repair each surviving question, and drop any that
 * cannot be trusted. `seen` persists across batches of one game, so a
 * question repeated in a later batch is dropped too. Returns only
 * playable questions.
 */
export function cleanQuestions<T extends ArenaQuestionLike>(
  questions: T[],
  seen: Set<string> = new Set<string>()
): T[] {
  const out: T[] = [];
  for (const q of questions ?? []) {
    const key = normalizeAnswer(q?.question ?? "");
    if (!key || seen.has(key)) continue;
    const fixed = repairQuestion(q);
    if (!fixed) continue;
    seen.add(key);
    out.push(fixed);
  }
  return out;
}

/** Dedupe + repair one self-contained question list (single batch). */
export function dedupeQuestions<T extends ArenaQuestionLike>(
  questions: T[]
): T[] {
  return scrubGameQuestions(questions);
}

// ---------------------------------------------------------------------------
// Same-fact / contradiction scrub (Wave 21 Job C).
//
// The Dec 8 re-test caught one Arena 3D game contradicting itself:
// tile 12 accepted Saturn for "most moons", tile 15 marked Saturn
// WRONG with correct answer Jupiter. (Saturn is correct — 274
// confirmed moons vs Jupiter's 95.) The two questions were
// paraphrases of the same fact, so the exact-text dedupe in
// cleanQuestions never saw them as duplicates, and nothing else
// compared their answers.
//
// A prompt tweak alone cannot guarantee this — the model can always
// rephrase. So the built question bank is scrubbed AFTER generation
// and BEFORE the game starts (a post-build validation step, not a
// prompt): any later question that asks the same fact as an earlier
// one is dropped, whether its answer agrees (a boring repeat) or
// disagrees (a contradiction — the game would grade the same fact
// two ways). The first occurrence always wins: it is the one that
// was already repaired and validated.
//
// "Same fact" is a word-overlap rule on the question text's
// distinctive words (stopwords out, see contentWords): two
// questions are the same fact when they share at least 2
// distinctive words AND either their Jaccard similarity is over
// 0.5 or the smaller word set is at least 80% covered by the
// larger. That catches the re-test pair — "Which planet has the
// most moons?" {planet, moons} vs "Which planet has the largest
// number of confirmed moons?" {planet, largest, number, confirmed,
// moons}: 2 shared words, the smaller set fully covered — while
// sparing genuinely different questions that merely share topic
// words: "Which planet is known as the Red Planet?" {planet,
// known, red} shares only 1 word with the moons question, and
// "How many moons does Saturn have?" vs "How many moons does
// Jupiter have?" share 2 words but at Jaccard 0.5 and 67%
// coverage — different facts, different answers, both kept.
//
// The rule is deliberately conservative in the OTHER direction:
// two near-duplicate questions about genuinely different facts
// (e.g. "What is the largest planet?" vs the moons paraphrase)
// can be dropped as the same fact. That costs one question slot,
// never a contradiction — and the server refills dropped slots in
// its top-up loop, so the served game still reaches its count.
// A dropped question is always the safe failure; a kept
// contradiction is the bug.
/** Distinctive words of a question's text (stopwords out). */
export function questionFactWords(text: string): string[] {
  return contentWords(text);
}

/** The overlap rule above: do these two question texts ask the
 *  same fact? Pure text comparison — no AI, no network. */
export function sameFactQuestion(a: string, b: string): boolean {
  const wordsA = contentWords(a);
  const wordsB = contentWords(b);
  if (wordsA.length === 0 || wordsB.length === 0) return false;
  const setA = new Set(wordsA);
  const setB = new Set(wordsB);
  let shared = 0;
  for (const w of setA) if (setB.has(w)) shared += 1;
  if (shared < 2) return false;
  const union = new Set([...setA, ...setB]).size;
  const jaccard = union === 0 ? 0 : shared / union;
  const overlap = shared / Math.min(setA.size, setB.size);
  return jaccard > 0.5 || overlap >= 0.8;
}

/**
 * Pairs of questions in one game that ask the same fact but give
 * DIFFERENT correct answers — the contradictions that would make
 * the game grade one fact two ways. Each pair is { first, second }
 * (0-based indexes, first < second); the second is the one the
 * scrub drops. A same-fact pair with the SAME answer is a repeat,
 * not a contradiction, so it is not listed here — scrubGameQuestions
 * still drops it, but the validator only flags contradictions.
 */
export function findContradictoryQuestions<T extends ArenaQuestionLike>(
  questions: T[]
): Array<{ first: number; second: number }> {
  const out: Array<{ first: number; second: number }> = [];
  const list = questions ?? [];
  for (let j = 1; j < list.length; j += 1) {
    for (let i = 0; i < j; i += 1) {
      if (!sameFactQuestion(list[i]?.question ?? "", list[j]?.question ?? "")) {
        continue;
      }
      if (!sameAnswer(list[i]?.correctAnswer ?? "", list[j]?.correctAnswer ?? "")) {
        out.push({ first: i, second: j });
      }
    }
  }
  return out;
}

/**
 * Scrub a built question bank before the game starts: exact
 * dedupe + repair (cleanQuestions), then drop every later question
 * that asks the same fact as one already kept — same answer (a
 * repeat) or different answer (a contradiction). The first
 * occurrence always wins. Order is preserved; a bank with no
 * repeats comes back unchanged.
 */
export function scrubGameQuestions<T extends ArenaQuestionLike>(
  questions: T[]
): T[] {
  const cleaned = cleanQuestions(questions);
  const out: T[] = [];
  for (const q of cleaned) {
    let duplicate = false;
    for (const kept of out) {
      if (sameFactQuestion(kept.question, q.question)) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) out.push(q);
  }
  return out;
}
