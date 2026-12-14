import { INTENSITY_PROMPT, INTENSITY_MC_EXCEPTION } from "./intensity";
import type { LanguageModel } from "ai";
import { z } from "zod";
import { normalizeAnswer } from "./arenaQuestions";
import {
  MIN_GUIDE_QUESTIONS,
  countGuideQuestions,
  missingQuestionCount,
  type CountableGuide,
  type CountableModule,
} from "./questionCount";
import { isCohereModel } from "./repairModel";
import { isPollinationsModel } from "./strictSchema";

/**
 * Question top-up pass (Dec 5 fix — live failure: a real
 * Photosynthesis guide shipped with 4 practice questions, max
 * distinct 13, not 20).
 *
 * WHY THE FLOOR NEVER HELD LIVE: the compact Pollinations prompt
 * hard-caps a guide at ~5 questions (2 modules x 2 concepts x 1
 * short-answer problem + at most 1 quiz question), `missingParts`
 * flags the shortfall, but the repair pass never runs on that path
 * — selectRepairModel returns null when the serving model is
 * Pollinations and the next provider is Cohere (the SPEED RULE) —
 * and even when a repair does run, its prompt never restates the
 * 20-question floor and "improved" (fewer problems) keeps a
 * still-short guide. Nothing ever APPENDED questions.
 *
 * This module is the enforcement: after the core pass (and any
 * repair), /api/generate asks a model for exactly the missing
 * number of fresh multiple-choice questions and appends them to the
 * guide — quiz first (visible in the Practice Quiz tab), then
 * targeted-practice groups, then a section checkpoint — until the
 * guide has >= 20 distinct questions, or the pass honestly fails
 * and the guide keeps its questionNote. Pure logic (no I/O) except
 * the schema, so the append/dedupe is unit-testable without a
 * Next.js runtime.
 */

/** Cap on new questions in one top-up pass (a guide missing more
 *  than this after repair is pathological — the honest questionNote
 *  still applies then). */
export const TOP_UP_MAX_NEW = 20;
/** The standalone practice quiz holds at most 6 (see
 *  GenerateResultSchema). */
export const TOP_UP_QUIZ_MAX = 6;
/** One practice group holds at most 3 problems (see
 *  PracticeGroupSchema). */
export const TOP_UP_PRACTICE_MAX = 3;
/** A section checkpoint holds at least 5 questions (see
 *  CheckpointSchema) — a top-up checkpoint is exactly this size. */
export const TOP_UP_CHECKPOINT_SIZE = 5;

/** One fresh multiple-choice question for the top-up pass. MCQ only:
 *  the questions must work in the quiz tab, in targeted practice,
 *  in a checkpoint, AND in the Graded Final Test sampler (which
 *  only takes multiple-choice questions with a matching answer). */
export const TopUpQuestionSchema = z.object({
  question: z.string().describe("The new practice question — it must test something different from every existing question listed in the prompt."),
  options: z
    .array(z.string())
    .min(3)
    .max(4)
    .describe("Three or four answer options, one of them the correct answer."),
  correctAnswer: z
    .string()
    .describe("The exact text of the correct option, matching one of the options."),
  explanation: z
    .string()
    .describe("One or two sentences saying why the correct answer is right."),
  whyWrong: z
    .array(
      z.object({
        option: z.string().describe("The exact text of one WRONG option."),
        reason: z.string().describe("One sentence saying why that option is wrong."),
      })
    )
    .optional()
    .describe("One entry per wrong option, when the model supplies them."),
});

export const TopUpQuestionsSchema = z.object({
  questions: z
    .array(TopUpQuestionSchema)
    .min(1)
    .max(TOP_UP_MAX_NEW)
    .describe("Exactly the number of new questions the prompt asked for."),
});

export type TopUpQuestion = z.infer<typeof TopUpQuestionSchema>;

/** Normalise question text for duplicate detection: case, spacing
 *  and punctuation must not let the same question through twice. */
export function normalizeQuestionText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

// ---------------------------------------------------------------------------
// Tautological questions (Wave 22 Job C).
//
// The Dec 9 re-test caught bare-topic guides padding with questions
// whose answer is just the topic name — "What topic does the
// supplied material name?" answered "Cell Division". Such a question
// tests nothing: a student who can read the guide's title gets it
// right without knowing anything about the topic. It is padding,
// not practice, and the top-up pass is exactly where padding lands
// (a compact core guide is short of the 20-question floor, so the
// top-up fills the gap — with whatever the model offers).
//
// Two ways a question is tautological, and either one drops it:
//   (a) the question asks for the topic itself — it can only be
//       answered by naming the topic ("What topic does the supplied
//       material name?", "What is the topic of this guide?");
//   (b) the answer IS the topic (Wave 26 Job A — the Dec 9
//       re-test's long scenario questions, whose wording adds
//       words beyond the topic but whose correct answer is just
//       the topic: "During mitosis, one parent cell produces two
//       daughter cells… What large process…" -> "Cell division");
//   (c) the answer says nothing beyond the topic AND the question
//       asks about nothing beyond the topic ("What is cell
//       division?" answered "Cell Division" — question and answer
//       are the same words).
// The topic comes from the guide title ("Cell Division Study
// Guide" -> "Cell Division"); when there is no title, rule (a)
// still runs — it needs no topic to recognise a question that asks
// for one.
// ---------------------------------------------------------------------------

/** Words that carry no signal in the topic comparison — articles,
 *  prepositions, and the interrogative/auxiliary words every
 *  question is built from ("what is …" must not count as content
 *  beyond the topic, or "What is cell division?" would look like
 *  it asks about something more than the topic). */
const TOPIC_STOPWORDS = new Set([
  "a", "an", "the", "of", "to", "in", "on", "for", "and", "or",
  "study", "guide",
  "what", "is", "are", "was", "were", "be", "been", "being",
  "do", "does", "did", "how", "why", "when", "where", "who",
  "which", "define", "definition", "called", "name", "mean",
  "means", "by", "with", "as", "at", "from", "it", "its",
  "this", "that",
]);

/** Distinctive words of a text: normalized, stopwords out. */
function topicWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const w of normalizeAnswer(text).split(" ").filter(Boolean)) {
    if (w.length < 2 || TOPIC_STOPWORDS.has(w)) continue;
    out.add(w);
  }
  return out;
}

/** The guide's topic from its title: the title is the topic
 *  followed by "Study Guide" (see /api/generate), so that suffix
 *  is stripped. A title with no such suffix is used as-is. */
export function topicFromGuideTitle(title: unknown): string {
  if (typeof title !== "string") return "";
  return title.replace(/\s+study\s+guide\s*$/i, "").trim();
}

/** Question wordings that ask for the topic itself — answerable
 *  only by naming it. Kept narrow on purpose: "What is the name
 *  of the process that …" is a real question, so a bare "name"
 *  does not count — the wording must name the topic/subject, or
 *  ask what the supplied material names/covers. */
const TOPIC_QUESTION_PATTERNS = [
  /\bwhat\s+(is\s+the\s+)?(topic|subject)\b/i,
  /\bwhat\s+(topic|subject)\s+does\b/i,
  /\bwhich\s+(topic|subject)\b/i,
  /\bname\s+the\s+(topic|subject)\b/i,
  /\bwhat\s+is\s+this\s+(guide|lesson|material|chapter|unit|topic)\s+about\b/i,
  /\bwhat\s+does\s+(the\s+)?(supplied\s+)?(material|text|passage|notes|guide|lesson)\s+(name|cover|discuss|describe)\b/i,
];

/** True when the question asks for the topic itself. */
export function questionAsksForTopicItself(question: string): boolean {
  const text = (question ?? "").trim();
  if (!text) return false;
  return TOPIC_QUESTION_PATTERNS.some((re) => re.test(text));
}

/**
 * True when a question is tautological for this topic: it asks for
 * the topic itself (rule a), its answer IS the topic (rule b), or
 * its answer says nothing beyond the topic and its question asks
 * about nothing beyond the topic either (rule c).
 *
 * Rule (b) is Wave 26 Job A. The Dec 9 re-test's live failures
 * were NOT topic-asks: long scenario questions ("During mitosis,
 * one parent cell produces two daughter cells that are genetically
 * identical. What large process…", "During a study session, a
 * group of friends agrees to focus on the idea that living things
 * grow because…", "…what process just happened?") whose correct
 * answer is just "Cell division". Rule (c) missed every one: the
 * question wording adds words beyond the topic ("mitosis",
 * "parent cell", "daughter cells"), so the question side looked
 * substantive — but a question whose correct answer IS the topic
 * tests nothing beyond naming it, whatever the scenario says. The
 * answer is the reliable signal, so ANY question whose answer
 * equals the topic is tautological, regardless of phrasing.
 * This deliberately drops the Wave 22 carve-out ("What is
 * mitosis?" answered "Cell division" was a real question — it
 * tests that mitosis is cell division): the re-test proved the
 * question side cannot tell that apart from padding, and the
 * top-up refills the slot with a question whose answer is a real
 * sub-concept. A question whose answer merely MENTIONS the topic
 * ("Cell division is the process by which…") is not an equal and
 * survives this rule — only an answer that IS the topic is
 * dropped.
 */
export function isTautologicalQuestion(
  question: string,
  correctAnswer: string,
  topic: string
): boolean {
  if (questionAsksForTopicItself(question)) return true;
  if (answerEqualsTopic(correctAnswer, topic)) return true;
  const topicSet = topicWords(topic);
  if (topicSet.size === 0) return false;
  const answerSet = topicWords(correctAnswer);
  if (answerSet.size === 0) return false;
  // The answer says nothing beyond the topic…
  for (const w of answerSet) if (!topicSet.has(w)) return false;
  // …and the question asks about nothing beyond the topic either.
  const questionSet = topicWords(question);
  for (const w of questionSet) if (!topicSet.has(w)) return false;
  return questionSet.size > 0;
}

/**
 * True when the correct answer says nothing beyond the topic
 * itself: it equals the topic once case, surrounding space and
 * punctuation are ignored (normalizeAnswer handles all three),
 * and a leading article — "the cell division" — adds nothing
 * either. The article is stripped from BOTH sides, so a topic
 * that itself starts with one ("The Great Gatsby") still matches
 * its own name. An answer that adds any other word is not an
 * equal and survives.
 */
export function answerEqualsTopic(correctAnswer: string, topic: string): boolean {
  const stripArticle = (s: string) => s.replace(/^(the|a|an)\s+/, "");
  const t = stripArticle(normalizeAnswer(topic ?? ""));
  if (!t) return false;
  const a = stripArticle(normalizeAnswer(correctAnswer ?? ""));
  if (!a) return false;
  return a === t;
}

// ---------------------------------------------------------------------------
// Tautological glossary entries (Wave 23 Job B).
//
// The Dec 9 re-test caught a bare-topic "Cell Division" guide whose
// glossary carried "Cell division: The topic supplied for this
// guide; no further definition was included." — a term defined by
// saying it is the topic, which defines nothing. Same disease as
// the tautological questions (rule b above), in the glossary: the
// entry says nothing about the topic beyond naming it.
//
// Two ways an entry is tautological, and either one drops it:
//   (a) the definition talks about the guide/material supplying the
//       topic instead of defining the term ("The topic supplied for
//       this guide; no further definition was included.");
//   (b) the term is the topic (or part of it) AND the definition's
//       content words say nothing beyond the topic or the meta-words
//       a definition-about-the-guide is built from ("Cell division:
//       Cell division."). A real definition always adds words
//       outside the topic ("Cell division: The process by which one
//       cell splits into two identical daughter cells." — "process",
//       "splits", "daughter" are outside the topic, so it survives).
// ---------------------------------------------------------------------------

/** Phrasings that define a term by talking about the guide or the
 *  supplied material instead of defining the term. */
const GLOSSARY_META_PATTERNS = [
  /topic supplied/i,
  /no further definition/i,
  /no definition was (included|provided)/i,
  /supplied for this guide/i,
  /the (supplied )?material (names?|covers?|discusses?|describes?)/i,
  /the topic (of|for) this (guide|lesson|material|chapter|unit)/i,
  // Wave 25 Job A — the Dec 9 re-test's cached "Cell Division"
  // glossary entry used NEITHER of the wordings above: "The
  // supplied material identifies cell division as the topic but
  // does not define it." "Identifies X as the topic" names the
  // topic instead of defining the term, and "does not define"
  // says outright that no definition follows — a real definition
  // never says either. Both patterns are anchored to that
  // meta-phrasing, so a definition that merely mentions
  // identifying something in the topic still passes.
  /\bidentif\w*\b[^.]{0,80}\bas the topic\b/i,
  /does not define/i,
  // Wave 43.1 — Module 1 preview meta copy ("The supplied material
  // gives the topic name only… Required input: the actual material
  // is needed before…"). A real definition never talks about its
  // input this way.
  /supplied material (gives|provides|contains|includes) (only|just)/i,
  /(gives|provides|contains) (only|just) the topic name/i,
  /topic name only/i,
  /\brequired input\b/i,
  /actual material is (needed|required)/i,
  /material is (needed|required) before/i,
];

/** Words a definition-about-the-guide is built from — they carry
 *  no definition of their own. (topicWords already strips the
 *  question words and "definition"/"guide"/"name".) */
const GLOSSARY_META_WORDS = new Set([
  "topic", "subject", "supplied", "provided", "included", "further",
  "material", "notes", "text", "passage", "lesson", "chapter", "unit",
  "content", "information", "named", "covers", "discusses", "describes",
  "covered", "discussed", "described",
]);

/** True when the text talks about the guide/material supplying
 *  the topic instead of defining a term — the meta-phrasing a
 *  model writes when it has nothing to define ("The supplied
 *  material identifies cell division as the topic but does not
 *  define it."). Used for glossary definitions AND for glossary
 *  lines embedded in free-text fields (see lib/guideQuality.ts):
 *  a real definition never says any of these. */
export function containsMetaDefinition(text: string): boolean {
  const t = (text ?? "").trim();
  if (!t) return false;
  return GLOSSARY_META_PATTERNS.some((re) => re.test(t));
}

/** True when a glossary entry defines nothing: its definition
 *  talks about the guide/material supplying the topic, or its term
 *  is the topic and its definition adds no word beyond the topic
 *  and the meta-words above. A term that is not the topic is only
 *  dropped by the meta-pattern rule — "Mitosis: Cell division"
 *  stays (it defines mitosis by the topic, which is a real
 *  definition). */
export function isTautologicalGlossaryEntry(
  term: string,
  definition: string,
  topic: string
): boolean {
  const def = (definition ?? "").trim();
  if (!def) return false;
  if (containsMetaDefinition(def)) return true;
  const topicSet = topicWords(topic);
  if (topicSet.size === 0) return false;
  const termSet = topicWords(term);
  if (termSet.size === 0) return false;
  // The term must be the topic (or part of it)…
  for (const w of termSet) if (!topicSet.has(w)) return false;
  // …and the definition must add nothing beyond the topic and the
  // meta-words.
  const defSet = topicWords(def);
  if (defSet.size === 0) return true;
  for (const w of defSet) {
    if (!topicSet.has(w) && !GLOSSARY_META_WORDS.has(w)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Top-up batching (Wave 23 Job B).
//
// WHY: the Dec 9 re-test's "Generate more questions" stalled at
// 3/20 for ~60s and added nothing. The top-up asked for ALL missing
// questions (17) in ONE generateObjectSafe call with maxTokens 3072:
// one multiple-choice question with 4 options, an explanation and
// whyWrong entries runs ~180-250 tokens, so 17 need ~3,500-4,000
// and the call truncates — the schema validation fails, the second
// model fails the same way, the route answers 502, and the client
// loop retries the identical failing call twice more. Same shape in
// the in-route top-up. Asking for 6 at a time fits comfortably
// (~1,500 tokens), so the batches land; a batch that places nothing
// stops the loop instead of retrying identically.
// ---------------------------------------------------------------------------

/** Most new questions asked for in a single top-up model call. */
export const TOP_UP_BATCH_SIZE = 6;

/** Split a missing count into per-call batch sizes of at most
 *  TOP_UP_BATCH_SIZE (or the caller's batchSize): 17 -> [6, 6, 5],
 *  3 -> [3], 0 -> []. */
export function topUpBatchSizes(
  missing: number,
  batchSize: number = TOP_UP_BATCH_SIZE
): number[] {
  const size = Math.max(1, Math.floor(batchSize));
  const out: number[] = [];
  let left = Math.max(0, Math.floor(missing));
  while (left > 0) {
    const n = Math.min(size, left);
    out.push(n);
    left -= n;
  }
  return out;
}

/** Every question text already in the guide, normalised — across
 *  all five sources the UI displays. */
export function collectExistingQuestionTexts(
  guide: CountableGuide | null | undefined
): Set<string> {
  const seen = new Set<string>();
  if (!guide) return seen;
  const add = (list: Array<{ question?: string }> | undefined) => {
    for (const q of list ?? []) {
      if (typeof q?.question === "string" && q.question.trim()) {
        seen.add(normalizeQuestionText(q.question));
      }
    }
  };
  for (const mod of guide.modules ?? []) {
    for (const group of mod.practice ?? []) add(group.problems);
    // Checkpoints live in `checkpoint` (see lib/questionCount.ts);
    // legacy `quiz` is collected too so a top-up never repeats a
    // question placed there by the first top-up pass.
    add(mod.checkpoint?.questions);
    add(mod.quiz?.questions);
  }
  add(guide.quiz);
  add(guide.finalReview?.questions);
  add(guide.curveballQuestions);
  return seen;
}

type PlaceableQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  whyWrong?: Array<{ option: string; reason: string }>;
};

/** Keep only real, usable top-up questions: non-empty text, 3–4
 *  non-empty options, an answer that matches one of them, an
 *  explanation — and nothing that duplicates a question already in
 *  the guide or an earlier question in this batch. Wave 22 Job C:
 *  nothing tautological either — a question whose answer is just
 *  the guide's topic, or that can only be answered by naming the
 *  topic, is padding, not practice (see isTautologicalQuestion);
 *  dropping it here is what lets the next top-up round refill the
 *  slot with a real question instead. */
export function filterTopUpQuestions(
  guide: CountableGuide | null | undefined,
  questions: unknown,
  opts?: { avoidTexts?: Iterable<string> }
): PlaceableQuestion[] {
  const seen = collectExistingQuestionTexts(guide);
  // Wave 38 Job A — stems from OTHER guides in a cumulative
  // test: a fresh question duplicating another topic's stem
  // grows this guide's pool without growing the unique draw,
  // which is how top-up "succeeded" yet the merge stayed short.
  for (const text of opts?.avoidTexts ?? []) {
    if (typeof text === "string" && text.trim()) {
      seen.add(normalizeQuestionText(text));
    }
  }
  const topic = topicFromGuideTitle(
    (guide as { guideTitle?: unknown } | null | undefined)?.guideTitle
  );
  const out: PlaceableQuestion[] = [];
  if (!Array.isArray(questions)) return out;
  for (const raw of questions) {
    const q = raw as Partial<PlaceableQuestion> | null;
    if (!q || typeof q.question !== "string" || !q.question.trim()) continue;
    const norm = normalizeQuestionText(q.question);
    if (!norm || seen.has(norm)) continue;
    if (!Array.isArray(q.options) || q.options.length < 3 || q.options.length > 4) continue;
    // De-duplicate options (normalised): two identical options
    // make the question ungradeable however good the stem is.
    const optionSeen = new Set<string>();
    const options = q.options.filter((o): o is string => {
      if (typeof o !== "string" || !o.trim()) return false;
      const key = normalizeAnswer(o);
      if (!key || optionSeen.has(key)) return false;
      optionSeen.add(key);
      return true;
    });
    if (options.length < 3) continue;
    if (typeof q.correctAnswer !== "string" || !q.correctAnswer.trim()) continue;
    // Wave 38 Job A — repair a near-miss key instead of
    // dropping the whole question: free providers regularly
    // return the right answer with different case/punctuation
    // or a letter prefix ("B) Mars", "mars.") while the option
    // reads "Mars". Exact-match filtering silently discarded
    // those, so a batch the model answered well placed nothing.
    // The key is only ever mapped to an option it normalised-
    // equals (letter prefix stripped) — never guessed.
    const stripLetter = (v: string) => v.replace(/^[a-d]\s*[).:\-]\s*/i, "");
    const answerKey = normalizeAnswer(stripLetter(q.correctAnswer.trim()));
    const matchedOption = options.find(
      (o) => normalizeAnswer(stripLetter(o.trim())) === answerKey
    );
    if (!matchedOption) continue;
    if (typeof q.explanation !== "string" || !q.explanation.trim()) continue;
    if (isTautologicalQuestion(q.question, matchedOption, topic)) continue;
    seen.add(norm);
    out.push({
      question: q.question.trim(),
      options,
      correctAnswer: matchedOption,
      explanation: q.explanation.trim(),
      ...(Array.isArray(q.whyWrong)
        ? {
            whyWrong: q.whyWrong.filter(
              (w): w is { option: string; reason: string } =>
                !!w &&
                typeof w.option === "string" &&
                w.option.trim().length > 0 &&
                typeof w.reason === "string" &&
                w.reason.trim().length > 0 &&
                w.option !== matchedOption
            ),
          }
        : {}),
    });
  }
  return out;
}

export type TopUpPlacement = {
  quiz: number;
  practice: number;
  checkpoint: number;
  extraGroups: number;
};

export type TopUpResult<T> = {
  /** The guide with the new questions appended (a fresh object —
   *  the input is never mutated). */
  guide: T;
  /** How many new questions were actually placed. */
  added: number;
  placed: TopUpPlacement;
};

/**
 * Append fresh questions to a guide until it reaches the floor
 * (or the questions run out). Placement order, each step visible
 * in the UI and counted by countGuideQuestions:
 *  1. the standalone practice quiz, up to 6 (the Practice Quiz tab);
 *  2. existing targeted-practice groups, up to 3 problems each,
 *     round-robin so no single concept gets all the extra;
 *  3. a 5-question section checkpoint on a module that has none
 *     (only when at least 5 questions are still unplaced — a
 *     checkpoint needs at least 5);
 *  4. last resort: extra practice groups on the concept with the
 *     fewest problems so far — labelled from the titles the guide
 *     already carries (practice-group concept titles, module
 *     concept titles, module titles, guide title), so a guide
 *     whose modules carry no `concepts` array still has a label;
 *  5. when the guide has no modules at all, the remainder lands
 *     in the standalone quiz (the only countable list left).
 * Fresh questions are never silently dropped while the guide is
 * below the floor: every step above guarantees a place for them.
 * When the caller did not request a quiz (includeQuiz false) the
 * response drops the quiz array, so step 1 is skipped there —
 * questions placed in a dropped array would vanish.
 */
export function appendTopUpQuestions<T extends CountableGuide>(
  guide: T,
  questions: unknown,
  opts?: { includeQuiz?: boolean; avoidTexts?: Iterable<string> }
): TopUpResult<T> {
  const next = JSON.parse(JSON.stringify(guide)) as T & CountableGuide;
  const placed: TopUpPlacement = { quiz: 0, practice: 0, checkpoint: 0, extraGroups: 0 };
  const fresh = filterTopUpQuestions(next, questions, { avoidTexts: opts?.avoidTexts }).slice(0, TOP_UP_MAX_NEW);
  let i = 0;
  const take = (): PlaceableQuestion | null => (i < fresh.length ? fresh[i++]! : null);

  // 1. Standalone practice quiz (skipped when the response drops it).
  if (opts?.includeQuiz !== false) {
    const quiz = (next.quiz ?? []) as Array<Record<string, unknown>>;
    next.quiz = quiz;
    while (quiz.length < TOP_UP_QUIZ_MAX) {
      const q = take();
      if (!q) break;
      quiz.push({ ...q, type: "multiple-choice" });
      placed.quiz += 1;
    }
  }

  // 2. Existing practice groups, round-robin, up to 3 each.
  const groups: Array<{ problems: Array<Record<string, unknown>> }> = [];
  for (const mod of next.modules ?? []) {
    for (const g of mod.practice ?? []) {
      groups.push(g as { problems: Array<Record<string, unknown>> });
    }
  }
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const g of groups) {
      if (i >= fresh.length) break;
      const problems = (g.problems ?? []) as Array<Record<string, unknown>>;
      g.problems = problems;
      if (problems.length >= TOP_UP_PRACTICE_MAX) continue;
      const q = take();
      if (!q) break;
      problems.push({ ...q, type: "multiple-choice" });
      placed.practice += 1;
      progressed = true;
    }
  }

  // 3. A 5-question checkpoint on a module that has none. The
  // checkpoint is written to `mod.checkpoint` — the field the
  // schema defines and the UI renders (Dec 5 live bug: the first
  // pass wrote `mod.quiz`, which no view reads, so top-up
  // checkpoint questions counted in the header but never showed
  // in the guide — and the next top-up could not see them either).
  for (const mod of next.modules ?? []) {
    if (i >= fresh.length) break;
    if (
      (mod as CountableModule).checkpoint?.questions?.length ||
      (mod as CountableModule).quiz?.questions?.length
    )
      continue;
    if (fresh.length - i < TOP_UP_CHECKPOINT_SIZE) break;
    const checkpointQuestions = [];
    for (let n = 0; n < TOP_UP_CHECKPOINT_SIZE; n++) {
      const q = take();
      if (!q) break;
      checkpointQuestions.push({ ...q });
    }
    if (checkpointQuestions.length === TOP_UP_CHECKPOINT_SIZE) {
      (mod as { checkpoint?: unknown }).checkpoint = {
        questions: checkpointQuestions,
      };
      placed.checkpoint += checkpointQuestions.length;
    }
  }

  // 4. Last resort: extra practice groups on the concept with the
  // fewest problems so far (round-robin over concepts). The labels
  // come from every title the guide already carries, in order: the
  // concept titles its own practice groups already use (they exist
  // whenever the guide has any practice at all), the module concept
  // titles, the module titles, and finally the guide title — so a
  // guide whose modules carry no `concepts` array still has a label
  // for the extra groups.
  //
  // Wave 13 Fix 5 — ROOT CAUSE (Dec 7 live re-test: a Water Cycle
  // guide generated from an uploaded .txt stopped at 17 questions
  // with the floor note standing): the labels used to come ONLY
  // from module concepts. A guide whose quiz is already full (6),
  // whose practice groups are already full (3 each), and which is
  // missing fewer than 5 questions has nowhere else to put fresh
  // questions — a checkpoint needs 5 — so when its modules carried
  // no concept titles the fresh questions were silently DROPPED
  // (added 0) even though the model had just returned good ones.
  // The in-route loop and the client loop both retried the
  // identical call and hit the same wall, so the guide stalled at
  // 17. The final-review questions (5, from /api/enrich) count
  // toward the floor but occupy no placeable slot, which is exactly
  // how a file-upload guide lands in this shape: full quiz + full
  // groups + 5 final-review = 17, missing 3, with no room for a
  // checkpoint. Extra groups now always have a label, so fresh
  // questions always land somewhere countable.
  const conceptTitles: string[] = [];
  const pushTitle = (t: unknown) => {
    if (
      typeof t === "string" &&
      t.trim() &&
      !conceptTitles.includes(t.trim())
    ) {
      conceptTitles.push(t.trim());
    }
  };
  for (const mod of next.modules ?? []) {
    for (const g of (mod as { practice?: Array<{ conceptTitle?: string }> })
      .practice ?? []) {
      pushTitle(g?.conceptTitle);
    }
  }
  for (const mod of next.modules ?? []) {
    for (const c of (mod as { concepts?: Array<{ title?: string }> })
      .concepts ?? []) {
      pushTitle(c?.title);
    }
  }
  for (const mod of next.modules ?? []) {
    pushTitle((mod as { title?: string }).title);
  }
  pushTitle((next as { guideTitle?: string }).guideTitle);
  if (i < fresh.length && next.modules && next.modules.length > 0) {
    // A module with no title anywhere at all still gets a label:
    // the questions must land, and "Practice" beats dropping them.
    if (conceptTitles.length === 0) conceptTitles.push("Practice");
    const firstModule = next.modules[0]!;
    const practice = ((firstModule as { practice?: unknown }).practice ?? []) as Array<{
      conceptTitle: string;
      problems: Array<Record<string, unknown>>;
    }>;
    (firstModule as { practice?: unknown }).practice = practice;
    let conceptIdx = 0;
    while (i < fresh.length) {
      const title = conceptTitles[conceptIdx % conceptTitles.length]!;
      conceptIdx += 1;
      const problems: Array<Record<string, unknown>> = [];
      for (let n = 0; n < TOP_UP_PRACTICE_MAX && i < fresh.length; n++) {
        const q = take();
        if (!q) break;
        problems.push({ ...q, type: "multiple-choice" });
      }
      if (problems.length === 0) break;
      practice.push({ conceptTitle: title, problems });
      placed.extraGroups += problems.length;
    }
  }

  // 5. No modules at all (a pathological guide — the depth floor
  // requires modules, so this shape should not occur, but a
  // truncated core pass can produce it): the standalone quiz is the
  // only countable list left, so the remainder lands there even
  // past its 6 cap. A module-less guide is already outside the
  // schema; the 20-question floor matters more than the cap, and
  // the quiz tab renders an array of any length.
  if (i < fresh.length && (!next.modules || next.modules.length === 0)) {
    const quiz = (next.quiz ?? []) as Array<Record<string, unknown>>;
    next.quiz = quiz;
    while (i < fresh.length) {
      const q = take();
      if (!q) break;
      quiz.push({ ...q, type: "multiple-choice" });
      placed.quiz += 1;
    }
  }

  return {
    guide: next as T,
    added: placed.quiz + placed.practice + placed.checkpoint + placed.extraGroups,
    placed,
  };
}

/**
 * Which models may run the top-up pass, in try order: the serving
 * model first when it is eligible (it just answered, so it is
 * alive), then the rest of the chain in order. Pollinations is
 * excluded — its free tier allows 1 reply per 45s per IP, so a
 * second call seconds after the core pass almost always fails —
 * and Cohere is excluded — it has never completed a full-shape
 * guide in the live logs (see lib/repairModel.ts). An empty list
 * means the pass is skipped honestly and the questionNote stands.
 */
export function selectTopUpModels(
  models: readonly LanguageModel[],
  modelUsed: LanguageModel | null
): LanguageModel[] {
  const eligible = models.filter(
    (m) => !isPollinationsModel(m) && !isCohereModel(m)
  );
  if (modelUsed && eligible.includes(modelUsed)) {
    return [modelUsed, ...eligible.filter((m) => m !== modelUsed)];
  }
  return eligible;
}

/** Prompt for the top-up call: the guide's real concepts plus the
 *  questions it already has, so the model writes fresh questions
 *  on the same material without repeating one. Kept tight — the
 *  call is small on purpose, so it fits the time left in the wall
 *  clock.
 *
 *  Wave 38 Job A — the prompt now always carries a SUBJECT.
 *  Root cause of thin/game guides generating nothing: the old
 *  prompt contained only module concepts + summary, and forbade
 *  facts "beyond the concepts below" — but a saved game guide
 *  ("Solar System Race") has no modules, concepts or summary,
 *  and its title/topic was never included, so the model was
 *  asked for questions about nothing and answered with
 *  tautologies/duplicates that filtering dropped. The topic
 *  (explicit, else from the guide title), module titles and a
 *  study-guide excerpt are source material too; when a guide
 *  genuinely carries none, the model writes school-level
 *  questions on the named topic itself. `avoidQuestions` adds
 *  other topics' stems (cumulative tests) and stems rejected
 *  by earlier attempts in the same pass, so a retry is never
 *  the identical call that just failed. */
export function topUpPrompt(
  guide: CountableGuide & {
    guideTitle?: string;
    summary?: string;
    studyGuide?: string;
    modules?: Array<{
      title?: string;
      concepts?: Array<{ title?: string; formulaOrDefinition?: string }>;
    }>;
  },
  count: number,
  opts?: { topic?: string; avoidQuestions?: string[]; blindSpots?: string[] }
): { system: string; user: string } {
  const topic =
    opts?.topic?.trim() || topicFromGuideTitle(guide.guideTitle) || "";
  const conceptLines: string[] = [];
  const moduleTitles: string[] = [];
  for (const mod of guide.modules ?? []) {
    if (mod.title?.trim()) moduleTitles.push(mod.title.trim());
    for (const c of mod.concepts ?? []) {
      if (!c.title) continue;
      const def = (c.formulaOrDefinition ?? "").slice(0, 160);
      conceptLines.push(`- ${c.title}${def ? `: ${def}` : ""}`);
    }
  }
  const existingReadable: string[] = [];
  const pushReadable = (list: Array<{ question?: string }> | undefined) => {
    for (const q of list ?? []) {
      if (typeof q?.question === "string" && q.question.trim()) {
        existingReadable.push(q.question.trim().slice(0, 120));
      }
    }
  };
  for (const mod of guide.modules ?? []) {
    for (const g of mod.practice ?? []) pushReadable(g.problems);
    pushReadable(mod.checkpoint?.questions);
    pushReadable(mod.quiz?.questions);
  }
  pushReadable(guide.quiz);
  pushReadable(guide.finalReview?.questions);
  pushReadable(guide.curveballQuestions);
  for (const q of opts?.avoidQuestions ?? []) {
    if (typeof q === "string" && q.trim()) {
      existingReadable.push(q.trim().slice(0, 120));
    }
  }
  const blindSpots = (opts?.blindSpots ?? [])
    .filter((b): b is string => typeof b === "string" && b.trim().length > 0)
    .map((b) => b.trim().slice(0, 240))
    .slice(0, 12);
  const summary = (guide.summary ?? "").trim().slice(0, 400);
  const studyGuideExcerpt = (guide.studyGuide ?? "").trim().slice(0, 1200);
  const hasSource =
    conceptLines.length > 0 || summary.length > 0 || studyGuideExcerpt.length > 0;
  const system =
    `You are StudySMART, an expert study assistant. Write exactly ${count} NEW multiple-choice practice question${count === 1 ? "" : "s"} ` +
    (topic ? `about ${topic} ` : "") +
    (hasSource
      ? `on the material below — each one must test something different from every existing question listed, and different from each other. ` +
        `Never repeat or rephrase a listed question, never invent facts beyond the material below, and never write a question whose answer is not in the material. `
      : `— each one must test a different real fact or idea about the topic, different from every existing question listed and different from each other. ` +
        `Never repeat or rephrase a listed question. Use accurate, school-level facts about the topic. `) +
    `Never write a question whose answer is just the topic itself, or that can only be answered by naming the topic (for example "What topic does the supplied material name?"). ` +
    `${INTENSITY_PROMPT} ${INTENSITY_MC_EXCEPTION} Each question has exactly 4 short options, a correctAnswer matching one of them exactly, and a full step-by-step explanation from first principles.` +
    // Wave 43 Job E — the student's yellow Brain Dump blind spots:
    // the toughest fresh questions aim at those exact gaps, the
    // rest still cover the guide. Only real graded misses are
    // passed in; empty = the plain prompt, unchanged.
    (blindSpots.length > 0
      ? ` This student graded a Brain Dump and missed these exact points: ${blindSpots.map((b) => `"${b}"`).join("; ")}. Make roughly half of the new questions the toughest ones, testing those missed points directly; the rest cover the rest of the material.`
      : "");
  const user =
    (topic ? `Topic: ${topic}\n\n` : "") +
    (moduleTitles.length > 0 ? `Sections: ${moduleTitles.join(" · ")}\n\n` : "") +
    `Concepts:\n${conceptLines.join("\n") || "(no concepts listed)"}\n\n` +
    (summary ? `Guide summary: ${summary}\n\n` : "") +
    (studyGuideExcerpt ? `Guide material:\n${studyGuideExcerpt}\n\n` : "") +
    // Wave 38 Job A: the avoid list used to stop at 30 stems,
    // so a guide already holding 30+ questions (or a cumulative
    // merge) never told the model about the rest and it
    // repeated them; filtering then placed nothing.
    `Existing questions — do NOT repeat or rephrase any of these:\n${existingReadable.slice(0, 90).map((q, i) => `${i + 1}. ${q}`).join("\n") || "(none)"}\n\n` +
    `Write exactly ${count} new multiple-choice questions${topic ? ` about ${topic}` : ""}.`;
  return { system, user };
}

export { countGuideQuestions, missingQuestionCount, MIN_GUIDE_QUESTIONS };
