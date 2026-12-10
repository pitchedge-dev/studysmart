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
  // Wave 23 Job C — "these"/"those" carry no fact signal either
  // ("Which of these is a …?"); without them they leak into the
  // question's property words (see questionPropertyWords) and a
  // "which of these" question would match its own filler.
  "these", "those",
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

/**
 * Wave 31 Job D — canonical form for comparing matching-card text:
 * normalizeAnswer, then strip a leading article ("a"/"an"/"the"),
 * so "The thylakoid membrane" and "Thylakoid membrane" compare
 * equal (Dec 10 re-test, deployment 935c6a0: Thylakoid Rush
 * matching showed both as separate answer cards, and "Stroma"
 * vs "The stroma"). The article is stripped from BOTH sides, so
 * a card whose own name starts with one ("The Great Gatsby")
 * still matches itself. Deliberately NOT synonym handling —
 * "The Moon" vs "Luna" are different strings and stay different
 * cards; same-referent synonyms stay out of scope.
 *
 * Wave 32 Job D — also strip a leading prepositional phrase
 * ("in"/"on"/"at"/"of"/"for"/"to"/"with"/"by"/"from", plus an
 * optional following article), so "In the thylakoid membrane"
 * and "In the stroma" compare equal to their bare forms (Dec 10
 * re-test, "Photosynthesis Speed Drill" matching: both
 * "In the thylakoid membrane" AND "Thylakoid membrane", both
 * "In the stroma" AND "Stroma", showed as separate cards). The
 * strip is anchored to the START of the text only — a
 * preposition mid-text ("The Calvin cycle in the stroma") is
 * untouched. A lone preposition ("In") has no trailing word to
 * strip, so it survives unchanged and the key is never empty.
 * Still deliberately NOT synonym handling — "Glucose" vs
 * "Sugar" stay different cards.
 */
export function normalizeCardText(value: string): string {
  return normalizeAnswer(value)
    .replace(/^(?:in|on|at|of|for|to|with|by|from)\s+(?:(?:the|a|an)\s+)?/, "")
    .replace(/^(the|a|an)\s+/, "");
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
 * Two words that name the same thing up to a plural / superlative
 * ending: "ocean" vs "oceans", "high" vs "highest", "moon" vs
 * "moons". Exact equality first; otherwise a shared prefix of at
 * least 4 letters (either direction) for words of 4+ letters, so a
 * short word never prefix-matches by accident ("Io" matches only
 * "Io", "Mars" only "Mars"). The scrub compares the model's own
 * words across the question and its explanation, and the model
 * inflects freely — without this, "subsurface oceans" in the
 * explanation would never match "subsurface ocean" in the question.
 */
export function wordsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4) {
    const short = a.length <= b.length ? a : b;
    const long = a.length <= b.length ? b : a;
    return long.startsWith(short);
  }
  return false;
}

/** Copulas that link a subject to a claimed property ("Io is the
 *  smallest …", "Ganymede is believed to have …"). */
const COPULAS = new Set(["is", "are", "was", "were", "has", "have"]);

/** Verbs that end a "which <noun phrase>" category phrase. */
const CATEGORY_END_VERBS = new Set([
  "is", "are", "was", "were", "has", "have", "had", "does", "did",
  "can", "could", "will", "would",
]);

/**
 * The category a "which" question asks about — the noun phrase
 * being selected from, without the distinguishing claim. "Which
 * moon is believed to have a subsurface ocean?" → ["moon"];
 * "Which dwarf planet is located in the Kuiper Belt?" →
 * ["dwarf", "planet"]; "Which is the smallest Galilean moon?" →
 * ["galilean", "moon"] (the noun is the last content word when
 * the question opens "Which is …", and the word before it counts
 * when it is a modifier, not a distinguisher). A non-"which"
 * question has no category phrase here. The category words are
 * what every option trivially shares, so they are NOT property
 * words: an explanation saying "Io is also a Galilean moon"
 * attributes mere membership, not the claim, and must not trip
 * the claim checks below.
 */
export function categoryWords(question: string): string[] {
  const tokens = normalizeAnswer(question ?? "").split(" ").filter(Boolean);
  if (tokens[0] !== "which") return [];
  let i = 1;
  while (i < tokens.length && ["of", "these", "those", "one"].includes(tokens[i])) i++;
  if (i >= tokens.length) return [];
  const content = contentWords(question ?? "");
  if (content.length === 0) return [];
  if (CATEGORY_END_VERBS.has(tokens[i])) {
    // "Which is the <distinguisher> <modifier> <noun>?" — the noun
    // is the last content word; the word before it is a category
    // modifier when it is not itself the distinguisher.
    const noun = content[content.length - 1];
    const out = [noun];
    if (content.length >= 2) {
      const prev = content[content.length - 2];
      if (!DISTINGUISHING_WORDS.has(prev)) out.unshift(prev);
    }
    return out;
  }
  // "Which <noun phrase> <verb> …" — the phrase runs up to the
  // first verb or distinguisher.
  const phrase: string[] = [];
  for (let j = i; j < tokens.length; j++) {
    const w = tokens[j];
    if (CATEGORY_END_VERBS.has(w) || DISTINGUISHING_WORDS.has(w)) break;
    if (!STOPWORDS.has(w) && w.length >= 3) phrase.push(w);
  }
  return phrase;
}

/**
 * The words that name what makes the answer THE answer — the
 * question's distinctive words minus the option names (an option
 * word in the question is the category, e.g. "Jupiter" in "the
 * largest moon of Jupiter") and minus the category phrase (every
 * option shares it). "Which moon is believed to have a subsurface
 * ocean?" → ["believed", "subsurface", "ocean"]; "Which is the
 * smallest Galilean moon?" → ["smallest"]. A question with no
 * property words (e.g. "Which planet has the most moons?" —
 * "most" is a stopword, "planet" the category, "moons" the
 * category plural) cannot be checked this way — the superlative
 * itself singles the answer out, and the generation prompt is the
 * defence there.
 */
export function questionPropertyWords(
  question: string,
  options: string[]
): string[] {
  const optionWords = new Set<string>();
  for (const o of options ?? []) {
    for (const w of contentWords(o)) optionWords.add(w);
  }
  const category = new Set(categoryWords(question));
  return contentWords(question).filter(
    (w) => !optionWords.has(w) && !category.has(w)
  );
}

/**
 * An explanation split into its claims: sentences, then the
 * clauses either side of "but / while / whereas / however" — a
 * concession after "but" is a different claim from the list
 * before it ("Europa is also a moon of Jupiter, but it is
 * smaller" must not read as one claim listing two moons). Commas
 * are NOT split points: a list ("Europa, Ganymede, and Callisto
 * are …") is one claim, and splitting it would hide the list.
 */
function explanationSegments(explanation: string): string[] {
  const text = (explanation ?? "").trim();
  if (!text) return [];
  const out: string[] = [];
  for (const sentence of text.split(/(?<=[.!?;])\s+/)) {
    for (const clause of sentence.split(
      /\s+but\s+|\s+while\s+|\s+whereas\s+|\s+however,?\s+/i
    )) {
      const c = clause.trim();
      if (c) out.push(c);
    }
  }
  return out;
}

/** One option's mention in a text: its option index, the word
 *  offset where the mention starts, and how many words it spans
 *  (so the caller can take the window AFTER the mention). */
type OptionMention = { index: number; at: number; len: number };

/**
 * Options mentioned in a text, in order of first mention. A
 * mention is the option's words as a contiguous phrase
 * (plural/superlative-tolerant per word, so "the Moon" matches
 * "the Moons"), or — for options whose name is mostly filler
 * ("One, the Moon") — all of the option's distinctive words
 * present anywhere in the text. Short names ("Io") match only
 * as whole words, never as a substring.
 */
function optionsMentionedInOrder(
  text: string,
  options: string[]
): OptionMention[] {
  const words = normalizeAnswer(text).split(" ").filter(Boolean);
  const found: OptionMention[] = [];
  options.forEach((opt, index) => {
    const optWords = normalizeAnswer(opt ?? "").split(" ").filter(Boolean);
    if (optWords.length === 0) return;
    for (let start = 0; start + optWords.length <= words.length; start++) {
      let ok = true;
      for (let k = 0; k < optWords.length; k++) {
        if (!wordsMatch(words[start + k], optWords[k])) {
          ok = false;
          break;
        }
      }
      if (ok) {
        found.push({ index, at: start, len: optWords.length });
        return;
      }
    }
    // No contiguous phrase: fall back to "all distinctive words
    // present" (an option like "One, the Moon" is mentioned by
    // "the Moon" alone).
    const distinctive = contentWords(opt);
    if (distinctive.length === 0) return;
    let firstAt = -1;
    const allPresent = distinctive.every((dw) => {
      const at = words.findIndex((w) => wordsMatch(w, dw));
      if (at === -1) return false;
      if (firstAt === -1 || at < firstAt) firstAt = at;
      return true;
    });
    if (allPresent && firstAt >= 0) {
      found.push({ index, at: firstAt, len: 1 });
    }
  });
  found.sort((a, b) => a.at - b.at);
  return found;
}

/** Words that mark a segment as a COMPARISON, not a shared-property
 *  list: "Ganymede is the largest moon, bigger than Europa" ranks
 *  the options instead of saying they all qualify. */
const COMPARATIVE_MARKERS = new Set([
  "than", "more", "less", "bigger", "smaller", "larger", "greater",
  "faster", "slower", "hotter", "colder", "brighter", "denser",
  "older", "younger", "stronger", "heavier", "lighter", "deeper",
  "taller", "wider", "further", "farther",
]);

/** Words that mark a segment as NOT attributing the property —
 *  a denial or a contrast ("neither is red", "Io does not"). A
 *  n't-contraction is two tokens after normalisation ("don't" →
 *  "don t"), so a lone "t" counts only right after its stem. */
const NEGATION_MARKERS = new Set([
  "not", "never", "neither", "nor", "unlike",
]);

/** Stems of n't-contractions after normalisation ("don" + "t"). */
const NEGATION_CONTRACTION_STEMS = new Set([
  "don", "doesn", "isn", "aren", "wasn", "weren", "can", "couldn",
  "wouldn", "shouldn", "didn", "hasn", "haven",
]);

/** True when a normalised token list contains a negation: a
 *  negation word, or a n't-contraction ("don t"). */
function hasNegation(tokens: string[]): boolean {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (NEGATION_MARKERS.has(t)) return true;
    if (t === "t" && i > 0 && NEGATION_CONTRACTION_STEMS.has(tokens[i - 1])) {
      return true;
    }
  }
  return false;
}

/**
 * True when a "which" question's own explanation lists TWO OR MORE
 * options as sharing the property the question asks for — the Dec 9
 * re-test's Q8 and Q12, which the Wave 22 check missed for two
 * different reasons:
 *
 * - Q8 "Which moon is believed to have a subsurface ocean?" keyed
 *   Europa, explanation "Europa, Ganymede, and Callisto are
 *   believed to have subsurface oceans": explanationClaimsAnotherOption
 *   needs an also-family marker ("also", "one of", "including") and
 *   this explanation has none — it is a plain list. This check
 *   reads the list itself: one segment names ≥2 options AND ≥2
 *   property words, so the key is not unique.
 * - Q12 "Which moon has the highest potential for extraterrestrial
 *   life?" keyed Europa, explanation "Europa, Titan, and Enceladus
 *   are all believed to have a high potential …": isBareMembershipQuestion
 *   returns false ("highest" is a distinguisher), so the old check
 *   never ran at all. A superlative does single one member out —
 *   unless the explanation itself says several members share the
 *   property, which is what this check listens for. The
 *   distinguisher is no exemption when the explanation concedes
 *   the property is shared.
 *
 * A segment is skipped when it compares instead of listing (a
 * comparative marker: "bigger than Europa" ranks, it does not
 * share) or denies (a negation marker). A good superlative
 * question survives: "Ganymede is the largest moon, bigger than
 * Europa" is a comparison, and "Europa is also a moon of
 * Jupiter" names one option, not two. The check needs ≥2 property
 * words in the segment, so a one-word property ("most moons")
 * cannot trip it — the superlative is the defence there.
 */
export function explanationListsMultipleOptionsAsQualifying<
  T extends ArenaQuestionLike
>(q: T): boolean {
  if (!/^\s*which\b/i.test(q?.question ?? "")) return false;
  const options = (q?.options ?? []).map((o) => (o ?? "").trim()).filter(Boolean);
  if (options.length < 2) return false;
  const property = questionPropertyWords(q.question, options);
  if (property.length === 0) return false;
  for (const segment of explanationSegments(q?.explanation ?? "")) {
    const tokens = normalizeAnswer(segment).split(" ").filter(Boolean);
    if (tokens.some((t) => COMPARATIVE_MARKERS.has(t))) continue;
    if (hasNegation(tokens)) continue;
    const distinct = new Set(
      optionsMentionedInOrder(segment, options).map((m) => m.index)
    );
    if (distinct.size < 2) continue;
    const propertyHits = property.filter((pw) =>
      tokens.some((t) => wordsMatch(t, pw))
    );
    if (propertyHits.length >= 2) return true;
  }
  return false;
}

/** "The answer is X" (or "The correct answer is X") naming an
 *  option — the explanation's own verdict on which option is
 *  right. */
const ANSWER_IS_PATTERN =
  /(?:the\s+)?(?:correct\s+)?answer\s+is\s+([^.,;!?\n]+)/i;

/** Ordinals that rank an option BELOW the claimed one ("second
 *  largest") — the option is not being named as the answer. */
const RANKING_WORDS = new Set([
  "second", "third", "fourth", "fifth", "sixth", "next",
]);

/**
 * True when a question's own explanation attributes the claimed
 * property — or the answer itself — to a DIFFERENT option than
 * the key. The Dec 9 re-test's Q15: key Europa for "Which is the
 * smallest Galilean moon?", explanation "Io is the smallest
 * Galilean moon." The repair's explanation-switch never fired
 * (the explanation also names Europa, in its first sentence, so
 * the key's coverage was as high as Io's), and no check looked
 * for the contradiction at all — the question shipped with a key
 * its own explanation calls wrong.
 *
 * Two shapes:
 * (a) "The answer is X" naming a non-key option — the model's
 *     own verdict, stated outright.
 * (b) Subject-claim: a sentence whose FIRST-mentioned option is
 *     a non-key option, and the window after it (up to the next
 *     option mention) links that option to the claim with a
 *     copula plus a distinguishing word ("Io is the smallest …")
 *     or at least two property words ("Ganymede is believed to
 *     have a subsurface ocean"). The first-mention rule is what
 *     keeps benign lists safe: "Io, Europa, Ganymede and
 *     Callisto are the Galilean moons" names Io first but links
 *     nothing to it before Europa appears, and "Europa is the
 *     smallest …, smaller than Io" names the KEY first. Mere
 *     membership never trips it ("Io is also a Galilean moon"
 *     links no distinguishing word and only the category words,
 *     which questionPropertyWords excludes), and a ranked option
 *     ("Ganymede is the second largest") is skipped.
 *
 * The check needs the key to resolve to an option; a question
 * whose stored answer matches nothing is unresolvable here and
 * is handled by the repair's own fallbacks.
 */
export function explanationAttributesClaimToOtherOption<
  T extends ArenaQuestionLike
>(q: T): boolean {
  const options = (q?.options ?? []).map((o) => (o ?? "").trim()).filter(Boolean);
  if (options.length < 2) return false;
  const keyIdx = options.findIndex((o) => sameAnswer(o, q.correctAnswer));
  if (keyIdx < 0) return false;
  const explanation = q?.explanation ?? "";

  // (a) "The answer is X" — the model's own verdict.
  const verdict = explanation.match(ANSWER_IS_PATTERN);
  if (verdict) {
    const named = normalizeAnswer(verdict[1] ?? "");
    const namedIdx = options.findIndex(
      (o) =>
        sameAnswer(o, verdict[1] ?? "") ||
        named === normalizeAnswer(o) ||
        named.startsWith(`${normalizeAnswer(o)} `)
    );
    if (namedIdx >= 0 && namedIdx !== keyIdx) return true;
  }

  // (b) Subject-claim.
  const property = questionPropertyWords(q.question, options);
  const distinguishing = contentWords(q.question).filter(
    (w) =>
      DISTINGUISHING_WORDS.has(w) ||
      claimedKnownForTrait(q.question).includes(w)
  );
  for (const sentence of explanation.split(/(?<=[.!?;])\s+/)) {
    const mentioned = optionsMentionedInOrder(sentence, options);
    if (mentioned.length === 0) continue;
    const first = mentioned[0];
    if (first.index === keyIdx) continue;
    const words = normalizeAnswer(sentence).split(" ").filter(Boolean);
    const windowEnd =
      mentioned.length > 1 ? mentioned[1].at : words.length;
    const window = words.slice(first.at + first.len, windowEnd);
    if (window.length === 0) continue;
    if (window.some((t) => RANKING_WORDS.has(t))) continue;
    if (!window.some((t) => COPULAS.has(t))) continue;
    const hasDistinguishing = distinguishing.some((dw) =>
      window.some((t) => wordsMatch(t, dw))
    );
    const propertyHits = property.filter((pw) =>
      window.some((t) => wordsMatch(t, pw))
    );
    if (hasDistinguishing || propertyHits.length >= 2) return true;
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
 * 5. (Wave 22 Job C, extended Wave 23 Job C) Whatever the answer
 *    resolved to, the question is dropped when its own explanation
 *    shows it cannot be trusted: a "known for" claim the explanation
 *    contradicts with a rival trait (hasUnsupportedKnownForClaim — the Dec 9
 *    Titan/ring-system key, whose explanation said Titan is known
 *    for its thick atmosphere), a bare membership question whose
 *    explanation admits another option is also right
 *    (explanationClaimsAnotherOption — the Dec 9
 *    three-moons-of-Jupiter and Kuiper dwarf-planet questions), a
 *    "which" question whose explanation LISTS two or more options
 *    as sharing the asked-for property
 *    (explanationListsMultipleOptionsAsQualifying — the Dec 9 Q8
 *    subsurface-ocean list, which has no also-marker, and Q12,
 *    whose "highest" exempted it from the bare-membership check
 *    even though its explanation lists three high-potential
 *    moons), or an explanation that attributes the claim — or the
 *    answer itself — to a different option than the key
 *    (explanationAttributesClaimToOtherOption — the Dec 9 Q15,
 *    whose explanation says "Io is the smallest" while keying
 *    Europa). Where the scrub cannot verify a fact from the
 *    question alone, dropping is the safe failure — the server
 *    refills dropped slots in its top-up loop.
 *    The last two checks ALSO run on the RAW question below, before
 *    any repair: when the model disagrees with itself (its key says
 *    Europa, its explanation says Io is the smallest), no repair
 *    can pick the right side — the explanation-switch would just
 *    bless the explanation's wrong fact — so the question is
 *    dropped outright instead of repaired into a wrong key.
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

  // Wave 23 Job C — the model disagreeing with itself is not
  // repairable. When the stored answer already names an option and
  // the explanation lists several options as sharing the property
  // or attributes the claim to another option, the question is
  // dropped before any repair: the explanation-switch below would
  // otherwise resolve the disagreement by trusting the
  // explanation — and the explanation is the side that is wrong
  // (Dec 9 Q15: the explanation's "Io is the smallest" is false;
  // switching the key to Io would ship a factually wrong answer).
  if (
    explanationListsMultipleOptionsAsQualifying(q) ||
    explanationAttributesClaimToOtherOption(q)
  ) {
    return null;
  }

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
    if (explanationListsMultipleOptionsAsQualifying(resolved)) return null;
    if (explanationAttributesClaimToOtherOption(resolved)) return null;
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
