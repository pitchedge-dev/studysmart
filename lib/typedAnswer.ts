/**
 * Tolerant typed-answer grading (Wave 22 Job B, Wave 23 Job B).
 *
 * The Dec 9 re-test caught the TargetedPractice short-answer grader
 * marking semantically correct answers "Not quite": a student who
 * wrote "G-type main-sequence star; its gravity holds the Solar
 * System together…" or "It contains 99.86% of the Solar System's
 * mass…" was marked wrong, while the exact answer-key strings
 * passed. The grader was a strict exact match after lower-casing
 * and trimming — a student who answers correctly in their own words
 * must not be marked wrong.
 *
 * Wave 22 added token coverage (60% of the key's content tokens).
 * The Dec 9 re-test at bc93e13 showed that is still too brittle:
 * three CORRECT answers scored 33% / 50% / 25% coverage, because
 * a student who gives the key fact in fewer words than a verbose
 * key, or a paraphrase that uses different words for the same fact,
 * shares few tokens with the key. Word overlap cannot judge those
 * — only meaning can.
 *
 * So grading is now a tri-state local verdict plus a semantic
 * fallback (lib/gradeAnswerClient.ts, route /api/grade-answer):
 *
 *   1. Exact normalized match still passes (old behaviour kept).
 *   2. Token coverage >= 60% passes (a paraphrase that keeps most
 *      of the key's facts).
 *   3. Subset pass: every content word the student wrote is in the
 *      key, and the student covers >= 2 of the key's content
 *      tokens — a short correct answer that is a subset of a verbose
 *      key ("G-type main-sequence star" vs a key that goes on about
 *      light and heat). A one-word subset ("star") does NOT pass
 *      locally: it is too thin to call correct without meaning.
 *   4. Number-only pass: the student's answer is just a number (or
 *      number words) and every number in it appears in the key
 *      ("One" vs "One, the Moon."). A number the key does not have
 *      still fails hard (see below).
 *   5. Hard fails — never sent to the AI, never passed: any number
 *      the student writes must equal a number in the key (99.86%
 *      vs 98.86% fails), and negation must agree.
 *   6. Anything else is UNDECIDED: the local check cannot tell a
 *      paraphrase in different words ("It holds nearly all the
 *      mass of the whole solar system…") from a wrong answer. The
 *      client then asks the AI grader; when the AI cannot be
 *      reached the answer counts as incorrect — the same honest
 *      behaviour as before, never a faked pass.
 *
 * Honest limits (documented, not hidden): the local pass cannot
 * catch a swapped subject when the rest of the sentence is copied
 * ("Jupiter contains most of the Solar System's mass" shares most
 * tokens with the Sun key) — such an answer is undecided locally
 * and the AI grade decides it. The AI grade itself is a small,
 * fast model call; a wrong AI verdict is possible, which is why
 * the hard fails (wrong number, flipped negation) never reach it.
 *
 * Wave 43 Job H — symbol-keyboard equivalence
 * (lib/answerEquivalence.ts) runs first: 1/2 = 0.5 = ½, x^2 = x²,
 * H2O = H₂O, 5 meters = 500 cm, café = cafe (accentInsensitive,
 * off for language assignments) pass locally; provably different
 * structured answers (x^2 vs x^3, 1/2 vs 1/3, H2O vs H2O2,
 * 5 cm vs 5 m) hard-fail and never reach the AI. Numbers in prose
 * compare with sig-fig tolerance (3.1 against a 3.14 key), and a
 * quantity mentioned in a sentence contradicts a key quantity of
 * the same dimension with a different value.
 *
 * Pure logic — unit tested in lib/typedAnswer.test.ts.
 * Run: npx tsx lib/typedAnswer.test.ts
 */

import {
  answersEquivalent,
  extractQuantities,
  normalizeQuantityMentions,
  normalizeSymbolText,
  parseWrittenNumber,
  quantityContradicts,
  writtenNumbersEqual,
  type AnswerEquivalenceOptions,
  type WrittenNumber,
} from "./answerEquivalence";

export type { AnswerEquivalenceOptions };

/** Share of the key's content tokens the answer must contain. */
export const TYPED_ANSWER_COVERAGE_THRESHOLD = 0.6;

const STOPWORDS = new Set([
  "a", "an", "the",
  "is", "are", "was", "were", "be", "been", "being", "am",
  "of", "to", "in", "on", "for", "and", "or", "it", "its",
  "this", "that", "these", "those", "with", "by", "as", "at",
  "from", "which", "who", "whom", "whose", "what", "when", "where", "how", "why",
  "do", "does", "did", "have", "has", "had", "can", "could",
  "will", "would", "should", "may", "might", "must", "shall",
  "if", "then", "than", "so", "such", "into", "over", "under",
  "between", "through", "after", "before", "during", "about",
  "against", "per", "via", "etc", "there", "here", "he", "she",
  "they", "we", "you", "i", "his", "her", "their", "our", "your",
  "my", "me", "him", "them", "us", "no", "yes",
]);

/** Negation words, canonicalised — "n't" expands to "not" first,
 *  so isn't / don't / can't all surface as "not". "no" is handled
 *  separately (see hasNegation): a leading "No," is a discourse
 *  marker, while "no <content word>" mid-answer negates a claim. */
const NEGATION_WORDS = new Set(["not", "never", "none", "neither", "nor", "cannot"]);

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000,
};

/** Normalise for comparison: symbol formatting unified first
 *  (x² → x^2, H₂O → h_2o, ½ → 1/2, unit words → symbols, accents
 *  stripped unless the assignment requires them — see
 *  lib/answerEquivalence.ts), then curly quotes and apostrophes
 *  straightened, possessives dropped ("System's" → "system"),
 *  contractions expanded ("isn't" → "is not"), commas out of
 *  numbers. */
export function normalizeTypedText(
  value: string,
  options: AnswerEquivalenceOptions = {},
): string {
  return normalizeSymbolText(value ?? "", options)
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/'s\b/g, "")
    .replace(/n't\b/g, " not")
    .replace(/(\d),(\d)/g, "$1$2");
}

/** Split normalised text into word/number tokens. Hyphens split
 *  ("main-sequence" → "main", "sequence"; "g-type" → "g", "type"),
 *  decimals stay whole ("99.86"), a trailing % stays attached for
 *  now and is stripped by the number reader. */
function tokenize(normalized: string): string[] {
  return normalized
    .split(/[^a-z0-9.%^_/°]+/)
    .map((t) => t.replace(/^[.%^_/]+|[.%^_/]+$/g, ""))
    .filter(Boolean);
}

/** Light stem: "planets" → "planet", "bodies" → "body".
 *  "mass" / "class" / "series" keep their endings. */
function stem(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss") && !token.endsWith("us") && !token.endsWith("is")) {
    return token.slice(0, -1);
  }
  return token;
}

/** Numeric value of a single token, or null. Digits ("99.86",
 *  "42") and single number words ("eight", "ninety") both count. */
function tokenNumber(token: string): number | null {
  // A formula / exponent token (h_2o, x^2) is not a bare number:
  // its digits are counts and powers, compared as part of the
  // token itself, never as standalone quantities.
  if (token.includes("^") || token.includes("_")) return null;
  const written = parseWrittenNumber(token.replace(/%$/, ""));
  if (written) return written.value;
  const word = NUMBER_WORDS[token];
  return word !== undefined ? word : null;
}

/** Written-number detail for a token (value + precision), for
 *  sig-fig-tolerant comparison. Null for non-numbers. */
function tokenWrittenNumber(token: string): WrittenNumber | null {
  if (token.includes("^") || token.includes("_")) return null;
  return parseWrittenNumber(token.replace(/%$/, ""));
}

/**
 * All numbers mentioned in the text, as values. Consecutive
 * number-word tokens compose ("ninety nine" → 99, "two hundred
 * fifty" → 250); a digit token always stands alone.
 */
function extractWrittenNumbers(tokens: string[]): WrittenNumber[] {
  const out: WrittenNumber[] = [];
  let current = 0;
  let inRun = false;
  const flush = () => {
    if (inRun) out.push({ value: current, decimals: 0 });
    current = 0;
    inRun = false;
  };
  for (const token of tokens) {
    const written = tokenWrittenNumber(token);
    if (written) {
      flush();
      out.push(written);
      continue;
    }
    const word = NUMBER_WORDS[token];
    if (word === undefined) {
      flush();
      continue;
    }
    inRun = true;
    if (word === 100 || word === 1000) {
      current = (current || 1) * word;
    } else {
      current += word;
    }
  }
  flush();
  return out;
}

function extractNumbers(tokens: string[]): number[] {
  return extractWrittenNumbers(tokens).map((n) => n.value);
}

/** Content tokens: stopwords and numbers out, stemmed, deduped. */
function contentTokens(tokens: string[]): Set<string> {
  const out = new Set<string>();
  for (const token of tokens) {
    if (STOPWORDS.has(token)) continue;
    if (tokenNumber(token) !== null) continue;
    out.add(stem(token));
  }
  return out;
}

/**
 * Does the text negate a claim? Any negation word counts, plus a
 * mid-answer "no" directly before a content word ("has no
 * atmosphere"). A leading "No," / "No." is a discourse marker and
 * does not count.
 */
function hasNegation(tokens: string[]): boolean {
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (NEGATION_WORDS.has(token)) return true;
    if (token === "no" && i > 0) {
      const next = tokens[i + 1];
      if (next && !STOPWORDS.has(next) && tokenNumber(next) === null) return true;
    }
  }
  return false;
}

/** The old strict check, kept as the fast path: same words, same
 *  order, ignoring case, surrounding space and trailing
 *  punctuation. */
export function normalizeShortAnswer(
  value: string,
  options: AnswerEquivalenceOptions = {},
): string {
  return normalizeTypedText(value, options)
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.,;:!?]+$/, "");
}

export type TypedAnswerVerdict = "correct" | "incorrect" | "undecided";

export type TypedAnswerAnalysis = {
  /** Whether the answer counts as correct. False for "undecided":
   *  the synchronous grader cannot call the AI, so an answer the
   *  local check cannot decide counts as incorrect here — the
   *  client (lib/gradeAnswerClient.ts) asks the AI grader for
   *  those instead of trusting this value. */
  correct: boolean;
  /** Tri-state local verdict: "correct" (a local pass rule fired),
   *  "incorrect" (a hard fail fired), or "undecided" (only the
   *  semantic AI grade can tell — a paraphrase in different words
   *  or a wrong answer that shares few tokens). */
  verdict: TypedAnswerVerdict;
  /** Share of the key's content tokens present in the answer
   *  (1 when the key has no content tokens of its own). */
  coverage: number;
  /** The key's content tokens, for the "what was missing" detail. */
  keyTokens: string[];
  /** Key content tokens the answer did not contain. */
  missingTokens: string[];
  /** Numbers in the key / in the student's answer. */
  keyNumbers: number[];
  studentNumbers: number[];
  /** True when the student wrote a number the key does not have. */
  contradictoryNumber: boolean;
  /** True when the negation of the two sides disagrees. */
  negated: boolean;
  /** True when every content word the student wrote is in the key
   *  and the student covers >= 2 of the key's content tokens —
   *  a short correct answer that is a subset of a verbose key. */
  subsetPass: boolean;
  /** True when the student's answer is just a number (or number
   *  words) and every number in it appears in the key. */
  numberOnlyPass: boolean;
  /** Symbol-equivalence verdict (lib/answerEquivalence.ts): true
   *  same answer different formatting, false provably different
   *  structured answer, null undecided locally. */
  equivalence: boolean | null;
};

/** Full analysis, for tests and for the "why" behind a grade. */
export function analyseTypedAnswer(
  typed: string,
  correctAnswer: string,
  options: AnswerEquivalenceOptions = {},
): TypedAnswerAnalysis {
  const typedRawNorm = normalizeTypedText(typed, options);
  const keyRawNorm = normalizeTypedText(correctAnswer, options);
  // Quantity mentions become their base-unit token for word/number
  // comparison ("500 cm" → "m"); their values are compared
  // separately by quantityContradicts on the raw normalised text.
  const typedNorm = normalizeQuantityMentions(typedRawNorm);
  const keyNorm = normalizeQuantityMentions(keyRawNorm);
  const typedTokens = tokenize(typedNorm);
  const keyTokensRaw = tokenize(keyNorm);
  const keySet = contentTokens(keyTokensRaw);
  const studentSet = contentTokens(typedTokens);
  const keyNumbers = extractNumbers(keyTokensRaw);
  const studentNumbers = extractNumbers(typedTokens);
  const keyWritten = extractWrittenNumbers(keyTokensRaw);
  const studentWritten = extractWrittenNumbers(typedTokens);
  const equivalence = answersEquivalent(typed, correctAnswer, options);

  let matched = 0;
  const missingTokens: string[] = [];
  for (const token of keySet) {
    if (studentSet.has(token)) matched += 1;
    else missingTokens.push(token);
  }
  const coverage = keySet.size === 0 ? 1 : matched / keySet.size;

  // A number the student writes must be one of the key's numbers —
  // a wrong number is a wrong answer, even when the words match.
  // (A student who writes no number at all is not penalised: a
  // paraphrase may cover one fact of a multi-fact key.)
  const contradictoryNumber =
    (keyWritten.length > 0 &&
      studentWritten.length > 0 &&
      studentWritten.some(
        (n) => !keyWritten.some((k) => writtenNumbersEqual(n, k)),
      )) ||
    // A quantity inside a sentence ("length is 5 cm" against a
    // "length is 5 m" key) contradicts even though the bare
    // numbers match: same dimension, different converted value.
    quantityContradicts(
      extractQuantities(typedRawNorm),
      extractQuantities(keyRawNorm),
    );

  // Negation must agree on both sides: flipping the claim fails,
  // and so does dropping the key's negation.
  const negated = hasNegation(keyTokensRaw) !== hasNegation(typedTokens);

  // Wave 23 Job B — subset pass: a short correct answer that is a
  // subset of a verbose key ("G-type main-sequence star" vs a key
  // that goes on about light and heat). Every content word the
  // student wrote must be in the key, and the student must cover
  // at least 2 of the key's content tokens — a single shared word
  // ("star") is too thin to call correct without meaning, so it
  // stays undecided for the AI grade. A wrong extra word breaks
  // the subset ("red giant star" adds "red"/"giant"), so a wrong
  // answer can never pass this way.
  const subsetPass =
    studentSet.size > 0 &&
    matched >= 2 &&
    [...studentSet].every((t) => keySet.has(t));

  // Wave 23 Job B — number-only pass: the student's answer is just
  // a number (or number words) and every number in it appears in
  // the key ("One" vs "One, the Moon."). The key must carry a
  // number of its own, and a number the key does not have is
  // already a hard fail above, so this can only pass a matching
  // number.
  const numberOnlyPass =
    keyNumbers.length > 0 &&
    studentNumbers.length > 0 &&
    studentSet.size === 0 &&
    studentWritten.every((n) =>
      keyWritten.some((k) => writtenNumbersEqual(n, k)),
    );

  // Empty on either side is incorrect outright — there is nothing
  // to grade, and an empty answer must never reach the AI.
  const empty = typed.trim().length === 0 || correctAnswer.trim().length === 0;
  const exact =
    !empty &&
    normalizeShortAnswer(typed, options) ===
      normalizeShortAnswer(correctAnswer, options);

  // Hard fails beat every pass rule: a wrong number or a flipped
  // negation fails even when the words otherwise match. Symbol
  // equivalence is checked with them: provably-the-same formatting
  // passes at once, provably-different structured answers
  // (x^2 vs x^3, H2O vs H2O2) fail at once and never reach the AI.
  let verdict: TypedAnswerVerdict;
  if (empty) verdict = "incorrect";
  else if (equivalence === true) verdict = "correct";
  else if (equivalence === false) verdict = "incorrect";
  else if (exact) verdict = "correct";
  else if (contradictoryNumber || negated) verdict = "incorrect";
  else if (coverage >= TYPED_ANSWER_COVERAGE_THRESHOLD || subsetPass || numberOnlyPass) {
    verdict = "correct";
  } else {
    verdict = "undecided";
  }

  const correct = verdict === "correct";

  return {
    correct,
    verdict,
    coverage,
    keyTokens: [...keySet].sort(),
    missingTokens: missingTokens.sort(),
    keyNumbers,
    studentNumbers,
    contradictoryNumber,
    negated,
    subsetPass,
    numberOnlyPass,
    equivalence,
  };
}

/**
 * Tri-state local verdict for a typed short answer: "correct" when
 * a local pass rule fires, "incorrect" when a hard fail fires
 * (wrong number, flipped negation, empty), "undecided" when only
 * the semantic AI grade can tell. The client
 * (lib/gradeAnswerClient.ts) sends "undecided" answers to
 * /api/grade-answer and treats an unreachable AI as incorrect.
 */
export function gradeTypedAnswerLocal(
  typed: string,
  correctAnswer: string,
  options: AnswerEquivalenceOptions = {},
): { verdict: TypedAnswerVerdict; analysis: TypedAnswerAnalysis } {
  const analysis = analyseTypedAnswer(typed, correctAnswer, options);
  return { verdict: analysis.verdict, analysis };
}

/**
 * Grade a typed short answer against its key. Exact normalized
 * match passes outright (the old behaviour); otherwise the
 * key-fact analysis above decides. An answer the local check
 * cannot decide ("undecided") returns false here — the synchronous
 * grader cannot call the AI, so the client
 * (lib/gradeAnswerClient.ts) asks /api/grade-answer for those.
 */
export function gradeTypedAnswer(
  typed: string,
  correctAnswer: string,
  options: AnswerEquivalenceOptions = {},
): boolean {
  if (!typed.trim() || !correctAnswer.trim()) return false;
  if (
    normalizeShortAnswer(typed, options) ===
    normalizeShortAnswer(correctAnswer, options)
  )
    return true;
  return analyseTypedAnswer(typed, correctAnswer, options).correct;
}
