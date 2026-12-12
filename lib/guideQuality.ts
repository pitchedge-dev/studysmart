import type { GuideJson } from "./guideSchema";
import { missingQuestionCount } from "./questionCount";
import { labelCurveballs, type CurveballQuestion } from "./curveball";
import {
  containsMetaDefinition,
  isTautologicalGlossaryEntry,
  isTautologicalQuestion,
  questionAsksForTopicItself,
  topicFromGuideTitle,
} from "./questionTopUp";

/**
 * Guide-quality guardrails (no AI, no network — pure string checks).
 *
 * Why this file exists: on 2026-11-25 a fresh "Ocean tides" guide came
 * back with three quality failures the prompt alone did not prevent —
 * no step-by-step worked example, MCQ explanations that covered only
 * the correct answer, and a cheat sheet containing the model's own
 * refusal text ("Your note content is missing...") plus blank
 * objectives / real-life items. Two layers fix that:
 *
 *  1. `sanitizeGuide` — runs on EVERY generated guide before it is
 *     returned. It strips model refusal / error / placeholder text
 *     wherever it can appear, drops blank list items (a section with
 *     no real content is omitted, never rendered blank), drops broken
 *     questions (empty, too few options, correct answer not among the
 *     options), and removes exact-duplicate sentences across the
 *     summary and the study-guide Markdown. Wave 23 Job B: it also
 *     drops TAUTOLOGICAL content — a question whose answer is just
 *     the guide's topic, or that can only be answered by naming the
 *     topic, and a glossary entry that defines the topic by saying
 *     it is the topic. This runs on the core pass (and on the repair
 *     and the final response), so the top-up pass that follows sees
 *     the true shortfall and refills the slot with a real question
 *     instead of the floor counting padding as practice.
 *  2. `qualityIssues` — the repair trigger. It names what is still
 *     wrong after sanitizing (no worked example, distractor
 *     explanations missing), so /api/generate can repair-regenerate
 *     once with a prompt naming exactly those problems.
 *
 * Nothing here invents content: it only removes what is broken, blank,
 * or repeated. A guide that comes back clean is returned untouched.
 */

/** Phrases a model writes when it thinks it has nothing to work from,
 *  or when it refuses — these must never reach a student as guide
 *  content. Kept narrow and anchored to refusal phrasing so real
 *  content (for example a concept about "missing data") is not
 *  caught: every pattern requires the model talking about itself,
 *  about notes/content being absent, or about being unable to do the
 *  job. */
const REFUSAL_PATTERNS: RegExp[] = [
  /your note content is missing/i,
  /note content is missing/i,
  /i (can't|cannot|am unable to) generate/i,
  /unable to generate/i,
  /without actual information/i,
  /without (any )?(notes?|information|content|material)/i,
  /no (notes?|information|content|material) (was|were|has been) provided/i,
  /i (don't|do not) have (enough|any) (information|notes?|content|material)/i,
  /as an ai( language model)?/i,
  /i'?m sorry,? i (can't|cannot|don'?t)/i,
  /content is missing/i,
  /information is missing/i,
  /cannot (create|provide|generate) .{0,40} without/i,
  // Wave 43.1 — topic-only meta copy seen in the Module 1 preview:
  // the model narrating its input instead of teaching the topic.
  /supplied material (gives|provides|contains|includes) (only|just)/i,
  /(gives|provides|contains) (only|just) the topic name/i,
  /topic name only/i,
  /\brequired input\b/i,
  /actual material is (needed|required)/i,
  /material is (needed|required) before/i,
  /more (material|information|content) is (needed|required)/i,
];

/** True when the text is (or contains) model refusal / error filler. */
export function containsRefusal(text: string): boolean {
  return REFUSAL_PATTERNS.some((re) => re.test(text));
}

/** Headings a model writes when it is describing its input instead
 *  of teaching (Wave 43.1 Module 1 preview: "Topic scope",
 *  "Required input"). Anchored to whole-title matches so a real
 *  concept that merely contains one of these words survives. */
const META_CONCEPT_TITLES =
  /^(topic scope|required input|supplied material|missing (material|information|content)|input (needed|required)|material (needed|required)|scope of (the )?(topic|material)|about the (supplied )?material)$/i;

export function isMetaConceptTitle(title: string): boolean {
  return META_CONCEPT_TITLES.test(title.trim());
}

/** True when text carries refusal OR meta-definition copy. */
export function containsMetaCopy(text: string): boolean {
  return containsRefusal(text) || containsMetaDefinition(text);
}

/**
 * Wave 43.1 — a topic-only request: short text, no uploads. The
 * guide is written from the model's knowledge of the topic; the
 * prompt must say so up front instead of demanding content
 * "strictly from the supplied material" (which produced the
 * meta-copy Module 1). Real notes are longer than a topic name.
 */
export function isTopicOnlyInput(
  text: unknown,
  hasUploadedFiles: boolean
): boolean {
  if (hasUploadedFiles) return false;
  if (typeof text !== "string") return false;
  const t = text.trim();
  return t.length > 0 && t.length <= 160 && t.split(/\s+/).length <= 16;
}

type PreviewConcept = {
  title?: unknown;
  formulaOrDefinition?: unknown;
  explanation?: unknown;
};
type PreviewGuide = {
  modules?: Array<{ title?: unknown; concepts?: PreviewConcept[] }>;
};

/**
 * Wave 43.1 — may the UI claim "Module 1 is ready"? Only when
 * Module 1 actually carries readable teaching content: a real
 * module title and at least one concept with a non-meta title and
 * a substantive definition/explanation, with no refusal/meta copy
 * in anything the preview renders. Otherwise the UI must show an
 * honest generating state. Used server-side (partial-guide gate)
 * and client-side (preview render) so they can never disagree.
 */
export function moduleOnePreviewReady(
  guide: PreviewGuide | null | undefined
): boolean {
  const mod = guide?.modules?.[0];
  if (!mod || typeof mod.title !== "string" || !mod.title.trim()) return false;
  if (containsMetaCopy(mod.title) || isMetaConceptTitle(mod.title)) return false;
  const concepts = Array.isArray(mod.concepts) ? mod.concepts : [];
  return concepts.some((c) => {
    const title = typeof c?.title === "string" ? c.title.trim() : "";
    if (!title || isMetaConceptTitle(title) || containsMetaCopy(title)) {
      return false;
    }
    const body = [c.formulaOrDefinition, c.explanation]
      .filter((v): v is string => typeof v === "string")
      .join(" ")
      .trim();
    return body.length >= 40 && !containsMetaCopy(body);
  });
}

/** True when the text shows a real numeric calculation: a number
 *  combined with another number by an arithmetic operator, a number
 *  after an equals sign, or a percentage of something. A bare digit
 *  does NOT count — "1–2 weeks" is a time range, "millions of" is a
 *  vague count, and neither is working anything out. A plain minus
 *  is deliberately NOT an operator here: "1-2 weeks" is a range,
 *  while a real subtraction still matches via its equals sign
 *  ("1799 − 1789 = 10"). */
export function hasCalculation(text: string): boolean {
  if (!text) return false;
  // Number, operator, number — e.g. "2,000 × 60", "10% of 500",
  // "500 ÷ 2". Commas inside numbers are allowed.
  if (/\d[\d,]*\s*(×|x|\*|\+|÷|\/)\s*\d/.test(text)) return true;
  // A number after "=" — the computed result, e.g. "= 120,000".
  if (/=\s*[\d,]+/.test(text)) return true;
  // A percentage figure, e.g. "10% of 500".
  if (/\d[\d,]*\s*%/.test(text)) return true;
  return false;
}

type WorkedExampleLike = {
  steps?: unknown;
  problem?: unknown;
  answer?: unknown;
};

/** True when a structured worked example actually calculates
 *  something: problem + steps + answer joined, containing a real
 *  numeric calculation (see hasCalculation). */
export function workedExampleHasCalculation(
  w: WorkedExampleLike | null | undefined
): boolean {
  if (!w) return false;
  const parts: string[] = [];
  if (typeof w.problem === "string") parts.push(w.problem);
  if (Array.isArray(w.steps)) {
    for (const s of w.steps) if (typeof s === "string") parts.push(s);
  }
  if (typeof w.answer === "string") parts.push(w.answer);
  return hasCalculation(parts.join(" "));
}

/** True when a worked-example problem PROMISES a calculation ("Calculate
 *  the effect...", "Compute...", "Work out...", "Solve for...") — the
 *  kind of instruction that is a lie when the steps contain no numbers. */
function promisesCalculation(problem: string): boolean {
  // \w* after the stems so "Calculate"/"calculating"/"Compute" match:
  // a bare trailing \b would fail mid-word ("calculat" + "e").
  return /\b(calculat\w*|comput\w*|solve for|work out|find the (total|difference|sum|product|rate|percentage))\b/i.test(
    problem
  );
}

/**
 * Units that mark a number as a real measurement from the topic: a
 * temperature, a distance, a speed, a concentration, a scale value,
 * a time span, a percentage. The list is deliberately ordinary
 * school-topic units — it is a check for "this number measures
 * something", not a topic list, so it never hardcodes any subject.
 */
const TOPIC_UNIT_AFTER_NUMBER_RE =
  /\d[\d,]*(\.\d+)?\s*(°C|°F|°|%|percent|km\/h|m\/s|km\/s|km²|m²|cm²|km³|m³|cm³|kilomet(?:er|re)s?|met(?:er|re)s?|centimet(?:er|re)s?|millimet(?:er|re)s?|km|cm|mm|m|grams?|kilograms?|milligrams?|kg|mg|µg|g|liters?|litres?|millilit(?:er|re)s?|mL|L|moles?|mol|kPa|Pa|atm|kJ|J|kW|W|V|A|kHz|Hz|dB|pH|VEI|years?|months?|weeks?|days?|hours?|hrs?|minutes?|mins?|seconds?|secs?)\b/i;

/** True when the text carries a real topic quantity: a decimal, a
 *  percentage, a number of 100 or more, or a number with a unit.
 *  A bare small integer ("3", "5") is not a quantity — it measures
 *  nothing. */
export function hasTopicQuantity(text: string): boolean {
  if (!text) return false;
  if (/\d+\.\d+/.test(text)) return true; // a decimal, e.g. 28.5, 1.25
  if (/\d[\d,]*\s*%/.test(text)) return true; // a percentage, e.g. 10%
  if (/\b\d{3,}\b/.test(text)) return true; // 100 or more, e.g. 500, 2,000
  if (TOPIC_UNIT_AFTER_NUMBER_RE.test(text)) return true;
  return false;
}

/** True when a worked example DOES calculate something but only with
 *  trivial small-number arithmetic — every number is a bare small
 *  integer with no unit, no decimal, no percentage, and nothing 100
 *  or over. The live 2026-11-27 volcano guide did exactly this:
 *  3+5=8, 7−4=3, 10−4=6 — arithmetic that teaches the topic
 *  nothing, even though hasCalculation() formally passes it. A
 *  worked example that measures something in the topic ("24 − 15 =
 *  9 hours" of daylight, "500 liters × 4 trees") is NOT trivial:
 *  the unit (or the decimal, or the size) makes it a topic quantity.
 *  Topicality itself cannot be checked in code — a unit-bearing
 *  subtraction like "15 − 12 = 3 cm" passes this check and rests on
 *  the prompt — but bare small-number sums are checkable, and this
 *  catches them. */
export function workedExampleIsTrivial(
  w: WorkedExampleLike | null | undefined
): boolean {
  if (!w) return false;
  const parts: string[] = [];
  if (typeof w.problem === "string") parts.push(w.problem);
  if (Array.isArray(w.steps)) {
    for (const s of w.steps) if (typeof s === "string") parts.push(s);
  }
  if (typeof w.answer === "string") parts.push(w.answer);
  const joined = parts.join(" ");
  return hasCalculation(joined) && !hasTopicQuantity(joined);
}

/** Split text into lines, then sentences, keeping only the
 *  sentences `keep` accepts. Shared by the refusal and the
 *  meta-definition scrubs so both split text the same way. */
function filterSentences(
  text: string,
  keep: (sentence: string) => boolean
): string {
  const lines = text.split(/\n/);
  const kept: string[] = [];
  for (const line of lines) {
    // A line can hold several sentences; drop only the bad ones.
    const sentences = line.split(/(?<=[.!?])\s+/);
    const good = sentences.filter((s) => {
      const t = s.trim();
      if (!t) return false;
      return keep(t);
    });
    if (good.length > 0) kept.push(good.join(" "));
  }
  return kept.join("\n").trim();
}

/** Split text into sentences/lines and drop any that are refusal or
 *  placeholder filler. Returns the cleaned text (empty string when
 *  nothing real is left). */
function stripRefusalSentences(text: string): string {
  return filterSentences(text, (s) => !containsRefusal(s));
}

/** Drop sentences that define a term by talking about the
 *  guide/material instead of defining it (see
 *  containsMetaDefinition in lib/questionTopUp.ts). Wave 26 Job A:
 *  the Wave 25 fix only scrubbed the structured keyTerms array,
 *  but the Dec 9 re-test's entry ("The supplied material
 *  identifies cell division as the topic but does not define
 *  it.") survived in the guide anyway — the detector catches the
 *  exact wording (proven in lib/w26-job-a.test.ts), so the live
 *  copy must sit in the guide's free text, where no structured
 *  check ever looked: the model writes the same glossary line
 *  into the study-guide Markdown (and the cheat sheet). Wave 27
 *  Job A: it also sits in the CONCEPT CARDS — the re-test's
 *  Term 1 card showed the exact sentence as its definition
 *  (modules[].concepts[].formulaOrDefinition), a field the scrub
 *  never touched: the concept loop below only ever stripped
 *  refusal sentences from concept fields. A real definition
 *  never says any of this, so whole-sentence removal is safe;
 *  surrounding real sentences are untouched. Applied only to
 *  the glossary-bearing free-text fields (study guide, summary,
 *  cheat sheet), the concept fields (a concept's definition /
 *  example / explanation is glossary-like prose), the module
 *  intro and the reasoning example — NOT to question
 *  explanations, where a sentence like "the material covers
 *  the stages of mitosis" is weak but real prose. */
function stripMetaDefinitionSentences(text: string): string {
  return filterSentences(text, (s) => !containsMetaDefinition(s));
}

/** How many meta-definition sentences a free-text field carries
 *  (the count side of the scrub above — see
 *  countTautologicalItems). */
function countMetaDefinitionSentences(text: string | undefined): number {
  if (typeof text !== "string" || !text.trim()) return 0;
  let n = 0;
  for (const line of text.split(/\n/)) {
    for (const s of line.split(/(?<=[.!?])\s+/)) {
      if (s.trim() && containsMetaDefinition(s.trim())) n += 1;
    }
  }
  return n;
}

function norm(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.,;:!?]+$/, "");
}

/** Clean a list of short strings: trim, drop blanks, drop refusals. */
export function cleanStringList(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const t = item.trim();
    if (!t) continue;
    if (containsRefusal(t)) continue;
    out.push(t);
  }
  return out;
}

type WhyWrongLike = { option?: unknown; reason?: unknown };
type McqLike = {
  question?: unknown;
  options?: unknown;
  correctAnswer?: unknown;
  explanation?: unknown;
  whyWrong?: unknown;
};

/**
 * Wave 43 Job R — deterministic answer-key verification. Explicit
 * arithmetic stated in a question/explanation ("6 × 7 = 41",
 * "10% of 500 = 60") is recomputed; a mismatch means the key or its
 * step explanation is wrong, and the question is dropped by
 * sanitizeGuide so the top-up pass replaces it — a wrong key never
 * ships. Only unambiguous `number op number = number` claims are
 * checked (variables, ranges and approximations are left alone);
 * rounding to the stated precision is allowed.
 */
export function arithmeticClaimsHold(text: string): boolean {
  if (!text) return true;
  const num = (raw: string) => Number(raw.replace(/,/g, ""));
  const close = (got: number, stated: number) =>
    Math.abs(got - stated) <= Math.max(0.51, Math.abs(stated) * 0.01);
  const bin = /(-?\d[\d,]*(?:\.\d+)?)\s*([+\-−×x*÷/])\s*(-?\d[\d,]*(?:\.\d+)?)\s*=\s*(-?\d[\d,]*(?:\.\d+)?)/g;
  for (const m of text.matchAll(bin)) {
    const a = num(m[1]); const b = num(m[3]); const stated = num(m[4]);
    // "1914-1918 = 4 years" is a span, not a subtraction claim.
    if ((m[2] === "-" || m[2] === "−") && a >= 1000 && a <= 2099 && b >= 1000 && b <= 2099)
      continue;
    // "x" between numbers can be a dimension ("3 x 4 = 12" is still
    // multiplication); a bare "-" date range has no "=" so is safe.
    let got: number;
    switch (m[2]) {
      case "+": got = a + b; break;
      case "-": case "−": got = a - b; break;
      case "÷": case "/": if (b === 0) continue; got = a / b; break;
      default: got = a * b;
    }
    if (!close(got, stated)) return false;
  }
  const pct = /(\d[\d,]*(?:\.\d+)?)\s*%\s+of\s+(\d[\d,]*(?:\.\d+)?)\s*=\s*(-?\d[\d,]*(?:\.\d+)?)/gi;
  for (const m of text.matchAll(pct)) {
    if (!close((num(m[1]) / 100) * num(m[2]), num(m[3]))) return false;
  }
  return true;
}

/** A question's key verifies when: the answer matches exactly one
 *  option (normalised duplicates make it ambiguous), an explanation
 *  with at least one step exists, and every explicit arithmetic
 *  claim in question+explanation recomputes correctly. */
export function questionKeyVerifies(q: McqLike): boolean {
  if (!Array.isArray(q.options) || typeof q.correctAnswer !== "string") return false;
  const normed = (q.options as unknown[]).map((o) =>
    typeof o === "string" ? norm(o) : "",
  );
  if (new Set(normed).size !== normed.length) return false;
  if (normed.filter((o) => o === norm(q.correctAnswer as string)).length !== 1)
    return false;
  if (typeof q.explanation !== "string" || !q.explanation.trim()) return false;
  const text = `${typeof q.question === "string" ? q.question : ""} ${q.explanation}`;
  return arithmeticClaimsHold(text);
}

/** A question is usable only if it has a real question, 3–4 options,
 *  and a correct answer that matches one of them. Anything else is
 *  dropped — an unscorable question is worse than no question.
 *  Wave 23 Job B: a tautological question (its answer is just the
 *  guide's topic, or it can only be answered by naming the topic)
 *  is padding, not practice — dropped here too, so the core pass
 *  can never ship one and the top-up pass refills the slot. */
function isUsableMcq(q: McqLike, topic?: string): boolean {
  if (typeof q.question !== "string" || !q.question.trim()) return false;
  if (!Array.isArray(q.options) || q.options.length < 3) return false;
  if (q.options.some((o) => typeof o !== "string" || !o.trim())) return false;
  if (typeof q.correctAnswer !== "string" || !q.correctAnswer.trim())
    return false;
  if (!q.options.some((o) => o === q.correctAnswer)) return false;
  // Wave 43 Job R: wrong/ambiguous keys and wrong step arithmetic
  // are dropped here; top-up replaces the slot with a fresh question.
  if (typeof q.explanation === "string" && q.explanation.trim() && !questionKeyVerifies(q))
    return false;
  if (
    typeof topic === "string" &&
    isTautologicalQuestion(q.question, q.correctAnswer, topic)
  ) {
    return false;
  }
  return true;
}

function cleanMcq<T extends McqLike>(q: T, topic?: string): T | null {
  if (!isUsableMcq(q, topic)) return null;
  const out: Record<string, unknown> = { ...q };
  if (typeof q.explanation === "string") {
    const cleaned = stripRefusalSentences(q.explanation);
    if (!cleaned) return null;
    out.explanation = cleaned;
  }
  if (Array.isArray(q.whyWrong)) {
    const kept = (q.whyWrong as WhyWrongLike[]).filter(
      (w): w is { option: string; reason: string } =>
        typeof w?.option === "string" &&
        w.option.trim().length > 0 &&
        typeof w?.reason === "string" &&
        w.reason.trim().length > 0 &&
        !containsRefusal(w.reason) &&
        w.option !== q.correctAnswer
    );
    out.whyWrong = kept;
  }
  return out as T;
}

function cleanMcqList(list: unknown, topic?: string): McqLike[] {
  if (!Array.isArray(list)) return [];
  const out: McqLike[] = [];
  for (const q of list as McqLike[]) {
    const cleaned = cleanMcq(q, topic);
    if (cleaned) out.push(cleaned);
  }
  return out;
}

/** Remove exact-duplicate sentences from the study-guide Markdown:
 *  sentences already said in the summary are dropped from the guide,
 *  and a sentence repeated twice inside the guide keeps only its
 *  first occurrence. Only exact matches (normalized, at least 25
 *  characters) are dropped — short shared phrases and headers are
 *  left alone. Markdown headings and bullets are preserved line by
 *  line; only plain sentence lines are compared. */
function dedupeGuideText(studyGuide: string, summary: string): string {
  const seen = new Set<string>();
  const mark = (s: string) => {
    const n = norm(s);
    if (n.length >= 25) seen.add(n);
  };
  for (const s of summary.split(/(?<=[.!?])\s+/)) mark(s);
  const lines = studyGuide.split("\n");
  const out: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    // Only compare plain prose lines — never headings, bullets,
    // code, tables, or list items.
    if (
      trimmed.startsWith("#") ||
      trimmed.startsWith("-") ||
      trimmed.startsWith("*") ||
      /^\d+[.)]\s/.test(trimmed) ||
      trimmed.startsWith("|") ||
      trimmed.startsWith("```")
    ) {
      out.push(line);
      continue;
    }
    const sentences = line.split(/(?<=[.!?])\s+/);
    const kept = sentences.filter((s) => {
      const n = norm(s);
      if (n.length < 25 || !seen.has(n)) {
        if (n.length >= 25) seen.add(n);
        return true;
      }
      return false;
    });
    if (kept.length > 0) out.push(kept.join(" "));
  }
  return out.join("\n").trim();
}

/**
 * Clean a generated guide in place-safe fashion (returns a new object):
 * strips refusal/error/placeholder text, drops blank list items and
 * broken questions, and de-duplicates repeated sentences. Sections
 * left with no real content come back empty — the UI omits them
 * instead of rendering blanks.
 */
export function sanitizeGuide<T extends GuideJson>(guide: T): T {
  const g = JSON.parse(JSON.stringify(guide)) as GuideJson & Record<
    string,
    unknown
  >;
  // Wave 23 Job B — the guide's topic, for the tautology scrub
  // below: the title is the topic followed by "Study Guide".
  const topic = topicFromGuideTitle(
    (g as { guideTitle?: unknown }).guideTitle
  );

  if (typeof g.studyGuide === "string") {
    g.studyGuide = stripRefusalSentences(g.studyGuide);
    // Wave 26 Job A — the model writes its glossary line into the
    // Markdown too, not only into keyTerms.
    g.studyGuide = stripMetaDefinitionSentences(g.studyGuide);
    if (typeof g.summary === "string" && g.summary.trim()) {
      g.summary = stripRefusalSentences(g.summary);
      g.summary = stripMetaDefinitionSentences(g.summary);
      g.studyGuide = dedupeGuideText(g.studyGuide, g.summary);
    }
  }
  if (typeof g.summary === "string") {
    g.summary = stripRefusalSentences(g.summary);
    g.summary = stripMetaDefinitionSentences(g.summary);
  }

  g.objectives = cleanStringList(g.objectives);
  g.realWorldApplications = cleanStringList(g.realWorldApplications);
  // Wave 26 Job A — a key concept that IS a meta-definition
  // sentence ("The supplied material identifies cell division as
  // the topic but does not define it.") defines nothing.
  g.keyConcepts = cleanStringList(g.keyConcepts).filter(
    (s) => !containsMetaDefinition(s)
  );

  if (Array.isArray(g.keyTerms)) {
    g.keyTerms = g.keyTerms.filter(
      (t) =>
        typeof t?.term === "string" &&
        t.term.trim() &&
        typeof t?.definition === "string" &&
        t.definition.trim() &&
        !containsRefusal(t.term) &&
        !containsRefusal(t.definition) &&
        // Wave 23 Job B — a glossary entry that defines the topic
        // by saying it is the topic ("Cell division: The topic
        // supplied for this guide; no further definition was
        // included.") defines nothing — dropped.
        !isTautologicalGlossaryEntry(t.term, t.definition, topic)
    );
  }

  if (Array.isArray(g.faq)) {
    g.faq = g.faq.filter(
      (f) =>
        typeof f?.question === "string" &&
        f.question.trim() &&
        typeof f?.answer === "string" &&
        f.answer.trim() &&
        !containsRefusal(f.question) &&
        !containsRefusal(f.answer) &&
        // Wave 23 Job B — a FAQ entry that only asks for the topic
        // itself is the same padding as a tautological question.
        !questionAsksForTopicItself(f.question) &&
        // Wave 26 Job A — an answer that defines the topic by
        // saying it is the topic defines nothing, whatever the
        // question asked.
        !containsMetaDefinition(f.answer)
    );
  }

  if (typeof g.cheatSheet === "string") {
    if (containsRefusal(g.cheatSheet)) {
      // A cheat sheet that IS a refusal is dropped whole — better
      // absent than an error message dressed up as a study aid.
      g.cheatSheet = undefined;
    } else {
      const cleaned = stripRefusalSentences(g.cheatSheet);
      // Wave 26 Job A — the glossary line hides in the cheat
      // sheet's free text too.
      g.cheatSheet = stripMetaDefinitionSentences(cleaned) || undefined;
    }
  }

  if (Array.isArray(g.modules)) {
    for (const m of g.modules as Record<string, unknown>[]) {
      if (!m || typeof m !== "object") continue;
      // Wave 27 Job A — the module intro is free text the model
      // can hide the meta-definition line in too.
      if (typeof m.intro === "string") {
        m.intro = stripMetaDefinitionSentences(
          stripRefusalSentences(m.intro)
        );
      }
      if (Array.isArray(m.coreIdeas)) {
        m.coreIdeas = cleanStringList(m.coreIdeas);
      }
      if (m.reasoningExample && typeof m.reasoningExample === "object") {
        const r = m.reasoningExample as Record<string, unknown>;
        for (const k of ["question", "solution", "explanation"]) {
          if (typeof r[k] === "string") {
            // Wave 27 Job A — same meta scrub as the concept
            // fields below: a reasoning example that "defines"
            // the topic by saying the material does not define
            // it defines nothing.
            r[k] = stripMetaDefinitionSentences(
              stripRefusalSentences(r[k])
            );
          }
        }
      }
      if (m.checkpoint && typeof m.checkpoint === "object") {
        const c = m.checkpoint as Record<string, unknown>;
        c.questions = cleanMcqList(c.questions, topic);
      }
      if (Array.isArray(m.concepts)) {
        for (const c of m.concepts as Record<string, unknown>[]) {
          if (!c || typeof c !== "object") continue;
          for (const k of [
            "example",
            "explanation",
            "commonMistake",
            "memoryTip",
            "tip",
            "formulaOrDefinition",
          ]) {
            if (typeof c[k] === "string") {
              // Wave 27 Job A — ROOT CAUSE of the Dec 9 re-test
              // failure: the Term 1 concept card showed the exact
              // forbidden sentence ("The supplied material
              // identifies cell division as the topic but does
              // not define it.") as its definition, because this
              // loop only ever stripped REFUSAL sentences from
              // concept fields. The definition box a student
              // reads IS modules[].concepts[].formulaOrDefinition
              // (GuideView / app/page.tsx concept card), so the
              // meta-definition scrub must run here too — on
              // every concept string field, since the model can
              // put the line in the example or explanation as
              // well. A field that IS the meta sentence comes
              // back empty; the card render skips an empty
              // definition box rather than showing a blank one.
              c[k] = stripMetaDefinitionSentences(
                stripRefusalSentences(c[k] as string)
              );
            }
          }
          if (c.workedExample && typeof c.workedExample === "object") {
            const w = c.workedExample as Record<string, unknown>;
            if (typeof w.problem === "string")
              w.problem = stripRefusalSentences(w.problem);
            if (typeof w.answer === "string")
              w.answer = stripRefusalSentences(w.answer);
            if (Array.isArray(w.steps)) {
              w.steps = (w.steps as unknown[])
                .filter(
                  (s): s is string =>
                    typeof s === "string" && s.trim().length > 0
                )
                .map((s) => stripRefusalSentences(s))
                .filter((s) => s.length > 0);
            }
            // A worked example that PROMISES a calculation ("Calculate
            // the effect...") but whose steps contain no numbers is a
            // fake instruction — drop it whole rather than ship it.
            // The quality check below then sees the guide has no
            // numeric worked example and triggers the repair pass.
            // Only the promise is policed here: a numberless worked
            // example that never claimed to calculate (a concrete
            // case) stays, and the repair prompt pushes it numeric.
            if (
              typeof w.problem === "string" &&
              promisesCalculation(w.problem) &&
              !workedExampleHasCalculation(
                w as unknown as WorkedExampleLike
              )
            ) {
              c.workedExample = undefined;
            }
          }
        }
      }
      // Wave 43.1 — drop concepts that ARE meta copy: a meta
      // heading as the title ("Topic scope", "Required input") or
      // a concept whose teaching fields scrubbed to nothing. The
      // Module 1 preview rendered exactly these as if they were
      // readable content. A real concept always keeps a title and
      // a definition/explanation after scrubbing.
      if (Array.isArray(m.concepts)) {
        m.concepts = (m.concepts as Record<string, unknown>[]).filter(
          (c) => {
            if (!c || typeof c !== "object") return false;
            const title = typeof c.title === "string" ? c.title.trim() : "";
            if (!title || isMetaConceptTitle(title)) return false;
            const body = [c.formulaOrDefinition, c.explanation, c.example]
              .filter((v): v is string => typeof v === "string")
              .join(" ")
              .trim();
            return body.length >= 20;
          }
        );
      }
      if (Array.isArray(m.practice)) {
        for (const grp of m.practice as Record<string, unknown>[]) {
          if (!grp || typeof grp !== "object") continue;
          if (Array.isArray(grp.problems)) {
            const cleaned: Record<string, unknown>[] = [];
            for (const p of grp.problems as McqLike[]) {
              if (typeof p !== "object" || p === null) continue;
              // Wave 23 Job B — the tautology filter applies to the
              // CORE generation output, not just the top-up: a
              // practice problem whose answer is just the topic, or
              // that can only be answered by naming the topic, is
              // padding — dropped here, before the question count is
              // taken, so the top-up pass refills the slot with a
              // real question. (The old guard only filtered the
              // top-up, which is why a bare-topic "Cell Division"
              // guide shipped "What topic does the supplied material
              // name?" as Practice Q1.)
              if (
                typeof p.question === "string" &&
                typeof p.correctAnswer === "string" &&
                isTautologicalQuestion(p.question, p.correctAnswer, topic)
              ) {
                continue;
              }
              const hasOptions =
                Array.isArray(p.options) && p.options.length >= 3;
              if (hasOptions) {
                const c = cleanMcq(p, topic);
                if (c) cleaned.push(c as Record<string, unknown>);
              } else if (Array.isArray(p.options) && p.options.length > 0) {
                // Options present but too few (or a correct answer
                // that is not among them): a broken multiple-choice
                // question, not a short-answer one — drop it.
                continue;
              } else {
                // Short-answer / reasoning problem: keep it when it has
                // a real question and answer, with refusal text stripped.
                if (
                  typeof p.question === "string" &&
                  p.question.trim() &&
                  typeof p.correctAnswer === "string" &&
                  p.correctAnswer.trim()
                ) {
                  const copy = { ...p } as Record<string, unknown>;
                  if (typeof copy.explanation === "string") {
                    copy.explanation = stripRefusalSentences(
                      copy.explanation as string
                    );
                  }
                  cleaned.push(copy);
                }
              }
            }
            grp.problems = cleaned;
          }
        }
        m.practice = (m.practice as Record<string, unknown>[]).filter(
          (grp) => Array.isArray(grp.problems) && grp.problems.length > 0
        );
      }
    }
  }

  if (Array.isArray(g.quiz)) {
    g.quiz = cleanMcqList(g.quiz, topic) as never;
  }
  if (g.finalReview && typeof g.finalReview === "object") {
    const fr = g.finalReview as Record<string, unknown>;
    fr.questions = cleanMcqList(fr.questions, topic);
  }

  // Curveball questions: drop blank or refusal-text entries, strip
  // refusal sentences from the rest. A guide with no valid curveball
  // left renders no Curveball section — the /api/generate self-check
  // flags the miss and tries a repair (see missingParts).
  // Wave 23 Job B: a curveball that only asks what topic the note
  // names is tautological padding — dropped, same as a practice
  // problem (the Dec 9 re-test's "Cell Division" guide had BOTH
  // curveballs asking for the topic).
  if (Array.isArray(g.curveballQuestions)) {
    g.curveballQuestions = (
      g.curveballQuestions as Record<string, unknown>[]
    ).filter((q) => {
      if (!q || typeof q !== "object") return false;
      return (
        typeof q.question === "string" &&
        q.question.trim().length > 0 &&
        typeof q.answer === "string" &&
        q.answer.trim().length > 0 &&
        typeof q.explanation === "string" &&
        q.explanation.trim().length > 0 &&
        !containsRefusal(q.question) &&
        !containsRefusal(q.answer as string) &&
        !isTautologicalQuestion(
          q.question as string,
          q.answer as string,
          topic
        ) &&
        // Wave 26 Job A — an answer that defines the topic by
        // saying it is the topic defines nothing.
        !containsMetaDefinition(q.answer as string)
      );
    }) as never;
    // Wave 43 Job R: a curveball whose step arithmetic is wrong is
    // dropped (repair/top-up refills); survivors earn the
    // "Multi-step Application" label only with >=2 chained steps.
    g.curveballQuestions = (g.curveballQuestions as Record<string, unknown>[]).filter(
      (q) => arithmeticClaimsHold(`${q.question ?? ""} ${q.explanation ?? ""}`),
    ) as never;
    for (const q of g.curveballQuestions as Record<string, unknown>[]) {
      if (typeof q.explanation === "string") {
        q.explanation = stripRefusalSentences(q.explanation as string);
      }
      if (typeof q.hint === "string") {
        q.hint = stripRefusalSentences(q.hint as string);
      }
    }
    g.curveballQuestions = labelCurveballs(
      g.curveballQuestions as unknown as CurveballQuestion[],
    ) as never;
  }

  return g as T;
}

// ---------------------------------------------------------------------------
// Tautology count — what the repair prompt names (Wave 23 Job B).
// ---------------------------------------------------------------------------

type TautologyCountable = {
  guideTitle?: unknown;
  studyGuide?: unknown;
  summary?: unknown;
  cheatSheet?: unknown;
  keyConcepts?: unknown;
  keyTerms?: Array<{ term?: unknown; definition?: unknown }>;
  faq?: Array<{ question?: unknown; answer?: unknown }>;
  modules?: Array<{
    intro?: unknown;
    reasoningExample?: { question?: unknown; solution?: unknown; explanation?: unknown };
    concepts?: Array<{
      example?: unknown;
      explanation?: unknown;
      commonMistake?: unknown;
      memoryTip?: unknown;
      tip?: unknown;
      formulaOrDefinition?: unknown;
    }>;
    practice?: Array<{ problems?: Array<{ question?: unknown; correctAnswer?: unknown }> }>;
    checkpoint?: { questions?: Array<{ question?: unknown; correctAnswer?: unknown }> };
    quiz?: { questions?: Array<{ question?: unknown; correctAnswer?: unknown }> };
  }>;
  quiz?: Array<{ question?: unknown; correctAnswer?: unknown }>;
  finalReview?: { questions?: Array<{ question?: unknown; correctAnswer?: unknown }> };
  curveballQuestions?: Array<{ question?: unknown; answer?: unknown }>;
};

/**
 * How many tautological items a (raw, unsanitized) guide carries:
 * practice / quiz / checkpoint / final-review questions whose
 * answer is just the topic or that can only be answered by naming
 * it, curveballs the same way, glossary entries that define the
 * topic by saying it is the topic, and FAQ entries that only ask
 * for the topic. /api/generate counts the RAW core before
 * sanitizing and names the number in the repair prompt, so the
 * repair knows what was removed and does not re-add it — the
 * count on a sanitized guide is always 0, which is the point.
 *
 * Wave 26 Job A — the count also covers the free-text hiding
 * places sanitizeGuide now scrubs: meta-definition sentences in
 * the study-guide Markdown, the summary and the cheat sheet, and
 * meta-definition strings in keyConcepts, plus FAQ / curveball
 * answers that define the topic by saying it is the topic. The
 * Dec 9 re-test's log showed cleanedTautologies 0 while the
 * tautologies were visibly present, because the count only looked
 * at the structured fields — the count and the scrub must cover
 * the same ground, or the log lies about what was removed.
 */
export function countTautologicalItems(guide: TautologyCountable | null | undefined): number {
  if (!guide || typeof guide !== "object") return 0;
  const topic = topicFromGuideTitle(guide.guideTitle);
  let n = 0;
  const countMcq = (list: Array<{ question?: unknown; correctAnswer?: unknown }> | undefined) => {
    for (const q of list ?? []) {
      if (
        typeof q?.question === "string" &&
        typeof q?.correctAnswer === "string" &&
        isTautologicalQuestion(q.question, q.correctAnswer, topic)
      ) {
        n += 1;
      }
    }
  };
  for (const mod of guide.modules ?? []) {
    for (const grp of mod.practice ?? []) countMcq(grp.problems);
    countMcq(mod.checkpoint?.questions);
    countMcq(mod.quiz?.questions);
    // Wave 27 Job A — the concept cards, the module intro and
    // the reasoning example: sanitizeGuide scrubs meta-definition
    // sentences from these fields now, so the count must cover
    // them too, or the log lies about what was removed exactly
    // the way it did on Dec 9 (cleanedTautologies 0 while the
    // Term 1 card still showed the sentence).
    n += countMetaDefinitionSentences(
      typeof mod.intro === "string" ? mod.intro : undefined
    );
    const re = mod.reasoningExample;
    if (re && typeof re === "object") {
      for (const k of ["question", "solution", "explanation"] as const) {
        n += countMetaDefinitionSentences(
          typeof re[k] === "string" ? re[k] : undefined
        );
      }
    }
    for (const c of mod.concepts ?? []) {
      if (!c || typeof c !== "object") continue;
      for (const k of [
        "example",
        "explanation",
        "commonMistake",
        "memoryTip",
        "tip",
        "formulaOrDefinition",
      ] as const) {
        n += countMetaDefinitionSentences(
          typeof c[k] === "string" ? c[k] : undefined
        );
      }
    }
  }
  countMcq(guide.quiz);
  countMcq(guide.finalReview?.questions);
  for (const q of guide.curveballQuestions ?? []) {
    const tautQuestion =
      typeof q?.question === "string" &&
      typeof q?.answer === "string" &&
      isTautologicalQuestion(q.question, q.answer, topic);
    // Wave 26 Job A — a curveball answered with a
    // meta-definition ("The supplied material identifies…")
    // defines nothing. Counted once per entry, however many of
    // its faults apply.
    const metaAnswer =
      typeof q?.answer === "string" && containsMetaDefinition(q.answer);
    if (tautQuestion || metaAnswer) n += 1;
  }
  for (const t of guide.keyTerms ?? []) {
    if (
      typeof t?.term === "string" &&
      typeof t?.definition === "string" &&
      isTautologicalGlossaryEntry(t.term, t.definition, topic)
    ) {
      n += 1;
    }
  }
  for (const f of guide.faq ?? []) {
    const asksTopic =
      typeof f?.question === "string" &&
      questionAsksForTopicItself(f.question);
    // Wave 26 Job A — an answer that defines the topic by saying
    // it is the topic. Counted once per entry.
    const metaAnswer =
      typeof f?.answer === "string" && containsMetaDefinition(f.answer);
    if (asksTopic || metaAnswer) n += 1;
  }
  // Wave 26 Job A — the free-text hiding places: a meta-definition
  // sentence in the study-guide Markdown, the summary or the
  // cheat sheet, and a meta-definition string among the key
  // concepts. Each sentence / string counts once.
  n += countMetaDefinitionSentences(
    typeof guide.studyGuide === "string" ? guide.studyGuide : undefined
  );
  n += countMetaDefinitionSentences(
    typeof guide.summary === "string" ? guide.summary : undefined
  );
  n += countMetaDefinitionSentences(
    typeof guide.cheatSheet === "string" ? guide.cheatSheet : undefined
  );
  for (const c of (guide.keyConcepts as unknown[] | undefined) ?? []) {
    if (typeof c === "string" && containsMetaDefinition(c)) n += 1;
  }
  return n;
}

// ---------------------------------------------------------------------------
// Cache-hit decision — Wave 25 Job A.
// ---------------------------------------------------------------------------

export type CachedGuideDecision =
  | {
      action: "serve";
      guide: GuideJson;
      tautologiesRemoved: number;
      /** True when cleaning changed anything (the caller writes the cleaned copy back). */
      changed: boolean;
    }
  | {
      action: "topUp";
      guide: GuideJson;
      tautologiesRemoved: number;
      changed: boolean;
    };

/**
 * What /api/generate does with a cached guide (Wave 25 Job A).
 *
 * Root cause of the Dec 9 re-test failure (B2): the Wave 23 guard
 * (sanitizeGuide) only ran at generation time, so a cached guide
 * built before the fix was served as-is — the "Cell Division"
 * repeat still carried a tautological checkpoint Q1, practice Q1,
 * worksheet Q14 and a single tautological glossary entry, even
 * though a fresh "Krebs Cycle" build was clean.
 *
 * The fix is clean-on-read: sanitize the cached guide first, then
 * judge the floor on the CLEANED count. A guide still at 20+
 * questions serves cleaned (and the caller writes the cleaned
 * copy back under the key that hit, so the next repeat is already
 * clean). A guide that drops below 20 once cleaned is NOT served
 * thin — it becomes the core, so the route's top-up pass refills
 * it to the floor first. sanitizeGuide is idempotent, so a clean
 * cached guide comes back unchanged (`changed: false`) and serves
 * exactly as before — no rebuild, no cache loss.
 *
 * Wave 26 Job A — the Dec 9 re-test STILL failed after this fix:
 * the served guide kept the glossary entry and scenario questions
 * whose answer is just the topic, while the log showed
 * cleanedTautologies 0. Two causes, both in the detectors, not
 * the wiring: (1) isTautologicalQuestion only caught questions
 * that ask for the topic or add nothing beyond it — a long
 * scenario question whose answer is the topic slipped through;
 * (2) the glossary meta-patterns only ran on the structured
 * keyTerms array, while the model writes the same line into the
 * study-guide Markdown. Both are fixed in lib/questionTopUp.ts
 * (answer-equals-topic rule) and lib/guideQuality.ts (free-text
 * meta scrub + count), so the count here now reflects what was
 * actually removed.
 *
 * Wave 27 Job A — the Dec 9 re-test STILL failed after THAT fix:
 * the Term 1 concept card showed the exact forbidden sentence
 * ("The supplied material identifies cell division as the topic
 * but does not define it.") in BOTH repeats, while the log
 * showed cleanedTautologies 10 then 0. Same shape of cause, one
 * field further down: the sentence lives in
 * modules[].concepts[].formulaOrDefinition — the definition box
 * the concept card renders — and sanitizeGuide only ever
 * stripped refusal sentences from concept fields, never the
 * meta-definition scrub. Fixed in lib/guideQuality.ts (the scrub
 * now runs on every concept string field, the module intro and
 * the reasoning example, and countTautologicalItems counts them),
 * so the count here now reflects what was actually removed from
 * the cards as well.
 *
 * Wave 29 Job C — the Wave 27 re-test (deployment 1e9e5b7) logged
 * cleanedTautologies: 3, not the 14 Wave 27 predicted ("previous
 * 10 + 4 card/intro items"). The 3 is CORRECT and the 14 was a
 * double-count. The 10 question tautologies were already gone:
 * the Wave 26 re-test's first repeat removed them and the route
 * wrote the cleaned, topped-up guide back under both cache keys
 * (see the setCached calls at the end of /api/generate), so the
 * second Wave 26 repeat already logged 0 — the cached copy the
 * Wave 27 re-test read could only ever carry what Wave 26's
 * code did not cover: the card/intro meta sentences. And the
 * "4" was the Wave 27 test fixture's synthetic worst case (the
 * sentence stacked into intro + Term 1 definition + Term 1
 * explanation + Term 2 definition to exercise every scrub path),
 * not a measurement of the live guide — the live guide was only
 * ever observed with the sentence in the Term 1 card's
 * definition. Live it carried 3 such sentences, the count
 * counted all 3, the scrub removed all 3, and the served guide
 * was clean everywhere. Pinned in lib/w29-job-c.test.ts: a
 * question-clean cached guide with 3 card/intro meta sentences
 * counts exactly 3, serves clean at 20, and counts 0 on the
 * re-served copy; adding the sentence to a fourth location
 * raises the count to 4, proving the counter sees that location
 * and the live 3 means the sentence simply was not there.
 */
export function decideCachedGuide<T extends GuideJson>(
  cached: T
): CachedGuideDecision {
  const tautologiesRemoved = countTautologicalItems(cached);
  const cleaned = sanitizeGuide(cached);
  const changed = JSON.stringify(cleaned) !== JSON.stringify(cached);
  if (missingQuestionCount(cleaned) === 0) {
    return { action: "serve", guide: cleaned, tautologiesRemoved, changed };
  }
  return { action: "topUp", guide: cleaned, tautologiesRemoved, changed };
}

// ---------------------------------------------------------------------------
// Quality checks — what the repair pass looks for after sanitizing.
// ---------------------------------------------------------------------------

/** Count concept worked examples with 2+ steps, and how many of
 *  them actually calculate something — and how many of those
 *  calculations are trivial small-number arithmetic (see
 *  workedExampleIsTrivial). A guide whose worked examples are all
 *  numberless stories fails the numeric rule even though the step
 *  structure looks right — that is exactly what the 2026-11-25
 *  immune-system guide did (6 concepts, Step 1–3 + Answer, zero
 *  calculations). A guide whose calculations are all trivial fails
 *  the same way one step later: the 2026-11-27 volcano guide had
 *  numbers (3+5=8, 7−4=3, 10−4=6) that taught the topic nothing. */
function countWorkedExamples(guide: GuideJson): {
  total: number;
  numeric: number;
  trivial: number;
} {
  let total = 0;
  let numeric = 0;
  let trivial = 0;
  for (const m of guide.modules ?? []) {
    for (const c of m.concepts ?? []) {
      const w = (c as { workedExample?: WorkedExampleLike }).workedExample;
      if (
        w &&
        Array.isArray(w.steps) &&
        w.steps.filter(
          (s): s is string => typeof s === "string" && s.trim().length > 0
        ).length >= 2
      ) {
        total += 1;
        if (workedExampleHasCalculation(w)) {
          numeric += 1;
          if (workedExampleIsTrivial(w)) trivial += 1;
        }
      }
    }
  }
  return { total, numeric, trivial };
}

/** True when the guide has at least one real step-by-step worked
 *  example: a structured workedExample with 2+ steps, a reasoning
 *  example with a substantial solution, or a long worked example
 *  (200+ characters with a real number in it) written into the
 *  concept's example field. One-line "Example:" lines do not count. */
function hasWorkedExample(guide: GuideJson): boolean {
  for (const m of guide.modules ?? []) {
    if (
      m.reasoningExample &&
      typeof m.reasoningExample.solution === "string" &&
      m.reasoningExample.solution.trim().length >= 80
    ) {
      return true;
    }
    for (const c of m.concepts ?? []) {
      const w = (c as { workedExample?: WorkedExampleLike }).workedExample;
      if (
        w &&
        Array.isArray(w.steps) &&
        w.steps.filter(
          (s): s is string => typeof s === "string" && s.trim().length > 0
        ).length >= 2
      ) {
        return true;
      }
      // Credit a genuinely worked example written into the plain
      // example field: long, with a real number in it.
      if (
        typeof c.example === "string" &&
        c.example.trim().length >= 200 &&
        /\d/.test(c.example)
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Count multiple-choice questions whose explanations do not cover
 *  every wrong option (missing whyWrong entries, or entries that do
 *  not name each non-correct option). */
function countMcqWithoutDistractorReasons(
  guide: GuideJson,
  opts: { includeQuiz: boolean }
): number {
  const mcqs: McqLike[] = [];
  for (const m of guide.modules ?? []) {
    for (const grp of m.practice ?? []) {
      for (const p of grp.problems ?? []) {
        if (Array.isArray(p.options) && p.options.length >= 3) mcqs.push(p);
      }
    }
    if (m.checkpoint) {
      for (const q of m.checkpoint.questions ?? []) mcqs.push(q);
    }
  }
  if (opts.includeQuiz) {
    for (const q of guide.quiz ?? []) mcqs.push(q);
  }
  if (guide.finalReview) {
    for (const q of guide.finalReview.questions ?? []) mcqs.push(q);
  }

  let bad = 0;
  for (const q of mcqs) {
    const options = (q.options ?? []) as string[];
    const wrong = options.filter((o) => o !== q.correctAnswer);
    const entries = Array.isArray(q.whyWrong)
      ? (q.whyWrong as WhyWrongLike[])
      : [];
    const missing = wrong.filter(
      (o) =>
        !entries.some(
          (w) =>
            typeof w?.option === "string" &&
            norm(w.option) === norm(o) &&
            typeof w?.reason === "string" &&
            w.reason.trim().length > 0
        )
    );
    if (missing.length > 0) bad += 1;
  }
  return bad;
}

/**
 * What is still wrong with this guide after sanitizing, as short
 * issue strings for the repair prompt. Empty means the guide meets
 * the quality rules. Only checks that the model can actually fix in
 * a repair pass — blank sections are handled by sanitizing (omit),
 * not by regenerating.
 */
export function qualityIssues(
  guide: GuideJson,
  opts: { includeQuiz: boolean }
): string[] {
  const issues: string[] = [];
  if (!hasWorkedExample(guide)) {
    issues.push(
      "no step-by-step worked example with real numbers or a concrete case (add a workedExample with at least 2 steps to at least one concept, or a full reasoning example)"
    );
  } else if (guide.topicType !== "language") {
    // Language guides genuinely have no numbers to calculate with
    // (a verb conjugation is not an arithmetic problem), so they are
    // exempt. Every other topic has a quantitative angle, and a guide
    // whose worked examples never calculate anything teaches the
    // student to describe, not to work it out — that is the
    // 2026-11-25 immune-system failure (6 concepts, Step 1–3 +
    // Answer, zero calculations). The repair regenerates the whole
    // guide with the numeric rule named, so one issue covers it.
    const { total, numeric, trivial } = countWorkedExamples(guide);
    if (total > 0 && numeric === 0) {
      issues.push(
        `none of the ${total} worked example${total === 1 ? "" : "s"} contains a real numeric calculation — every workedExample must show arithmetic with real numbers from the topic (for example 2,000 × 60 = 120,000); a time range ('1–2 weeks'), a vague count ('millions of'), or the word 'Calculate' with no numbers does not count`
      );
    } else if (numeric > 0 && trivial > 0 && trivial >= numeric - trivial) {
      // At least half the calculating examples are trivial bare
      // small-number sums (3+5=8, 7−4=3): the guide technically
      // calculates, but the calculations teach the topic nothing.
      // The repair regenerates the whole guide with the topic-quantity
      // rule named, so one issue covers it. A guide with a clear
      // majority of substantive examples (a single weak one among
      // good ones) does not trigger — the repair would rewrite good
      // examples to fix one weak one.
      issues.push(
        `${trivial} of the ${numeric} worked example${numeric === 1 ? "" : "s"} that calculate${numeric === 1 ? "s" : ""} use only trivial small-number arithmetic (for example 3+5=8) instead of real quantities from the topic — every workedExample must calculate with a measurement, rate, scale, temperature, or other quantity the topic itself uses, with its unit (for example 500 liters × 4 trees = 2,000 liters); bare sums like 3+5=8 do not count`
      );
    }
  }
  // Wave 43.1 — meta copy that survived sanitizing (e.g. in a
  // concept title) triggers repair: the guide must teach the
  // topic, never narrate its input. Topic-only requests are
  // written from the model's knowledge of the topic.
  const metaText = [
    guide.summary,
    guide.studyGuide,
    ...(guide.modules ?? []).flatMap((m) => [
      m.title,
      m.intro,
      ...(m.concepts ?? []).flatMap((c) => [
        c.title,
        c.formulaOrDefinition,
        c.explanation,
      ]),
    ]),
  ]
    .filter((v): v is string => typeof v === "string")
    .join("\n");
  if (
    containsMetaCopy(metaText) ||
    (guide.modules ?? []).some((m) =>
      (m.concepts ?? []).some(
        (c) => typeof c.title === "string" && isMetaConceptTitle(c.title)
      )
    )
  ) {
    issues.push(
      "the guide contains meta copy about its input (for example 'the supplied material gives the topic name only' or 'required input') instead of teaching the topic — rewrite every such part as real teaching content about the topic itself; never mention supplied material, missing notes, or required input"
    );
  }
  const badMcq = countMcqWithoutDistractorReasons(guide, opts);
  if (badMcq > 0) {
    issues.push(
      `${badMcq} multiple-choice question${badMcq === 1 ? "" : "s"} explain only the correct answer — every wrong option needs a whyWrong entry saying why it is wrong`
    );
  }
  return issues;
}
