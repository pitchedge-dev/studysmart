/**
 * Printable worksheet builder (Dec 1–3 mega-spec, item 1).
 *
 * Every generated guide gets an auto-built printable worksheet: the
 * guide's own practice problems, quiz questions and curveball
 * questions, each with lined answer space, plus an optional answer
 * key. Nothing is invented — a worksheet only ever contains questions
 * the guide itself already has. Export is via the browser print flow
 * (Print / Save as PDF, and "Open in Notability" via the printed PDF),
 * which needs no server and no new dependency.
 */

import type { CountableGuide } from "./questionCount";

export type WorksheetLength = "short" | "medium" | "long";

/** How many questions each worksheet length aims for. */
export const WORKSHEET_LENGTHS: Record<WorksheetLength, { label: string; target: number }> = {
  short: { label: "Short (10 questions)", target: 10 },
  medium: { label: "Medium (20 questions)", target: 20 },
  long: { label: "Long (30 questions)", target: 30 },
};

export type WorksheetQuestion = {
  number: number;
  /** The question text, taken from the guide. */
  prompt: string;
  /** Where in the guide this question came from (module / quiz / curveball). */
  source: string;
  /** The correct answer — shown only when the answer key is on. */
  answer: string;
  /** Explanation from the guide, when the guide has one. */
  explanation?: string;
  /** Lined answer-space rows rendered under the question. */
  answerLines: number;
};

export type Worksheet = {
  title: string;
  length: WorksheetLength;
  questions: WorksheetQuestion[];
  /** Total questions the guide had available (before the length cap). */
  available: number;
  /** True when the guide had fewer questions than the length asked for. */
  truncated: boolean;
};

type RawQuestion = {
  prompt: string;
  source: string;
  answer: string;
  explanation?: string;
};

/** Collect every question the guide has, in guide order, de-duplicated by prompt text. */
export function collectWorksheetQuestions(guide: CountableGuide & {
  modules?: Array<{
    title?: string;
    practice?: Array<{ problems?: Array<{ question?: string; correctAnswer?: string; answer?: string; explanation?: string }> }>;
    quiz?: { questions?: Array<{ question?: string; correctAnswer?: string; explanation?: string }> };
    checkpoint?: { questions?: Array<{ question?: string; correctAnswer?: string; explanation?: string }> };
  }>;
  quiz?: Array<{ question?: string; correctAnswer?: string; explanation?: string }>;
  finalReview?: { questions?: Array<{ question?: string; correctAnswer?: string; explanation?: string }> };
  curveballQuestions?: Array<{ question?: string; answer?: string; explanation?: string }>;
}): RawQuestion[] {
  const out: RawQuestion[] = [];
  const seen = new Set<string>();
  const push = (prompt: string | undefined, source: string, answer: string | undefined, explanation?: string) => {
    const p = (prompt ?? "").trim();
    if (!p) return;
    const key = p.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ prompt: p, source, answer: (answer ?? "").trim(), explanation: explanation?.trim() || undefined });
  };
  for (const mod of guide.modules ?? []) {
    const moduleLabel = mod.title ? `Module: ${mod.title}` : "Module practice";
    for (const group of mod.practice ?? []) {
      for (const problem of group.problems ?? []) {
        // Practice problems carry `correctAnswer` (see
        // lib/guideSchema.ts PracticeProblemSchema); `answer` is the
        // curveball field — accept either so older saved guides work.
        push(problem.question, moduleLabel, problem.correctAnswer ?? problem.answer, problem.explanation);
      }
    }
    for (const q of mod.quiz?.questions ?? []) {
      push(q.question, moduleLabel, q.correctAnswer, q.explanation);
    }
    // Section checkpoints are the module mastery quizzes — the
    // field is `checkpoint`, not `quiz` (same Dec 5 shape bug as
    // lib/questionCount.ts: the old code only read legacy
    // `mod.quiz`, so a guide's checkpoint questions never reached
    // the worksheet and its "available" count undercounted the
    // guide). Legacy `quiz` still counts too; the dedupe above
    // keeps a question that somehow lives in both from counting
    // twice.
    for (const q of mod.checkpoint?.questions ?? []) {
      push(q.question, moduleLabel, q.correctAnswer, q.explanation);
    }
  }
  for (const q of guide.quiz ?? []) push(q.question, "Practice quiz", q.correctAnswer, q.explanation);
  for (const q of guide.finalReview?.questions ?? []) push(q.question, "Final review", q.correctAnswer, q.explanation);
  for (const q of guide.curveballQuestions ?? []) push(q.question, "Curveball", q.answer, q.explanation);
  return out;
}

/**
 * Build a worksheet from a guide. Short-answer questions get more
 * answer lines than multiple-choice ones (a multiple-choice question
 * needs a line for the letter + a line to explain why; a short-answer
 * one needs room to write the answer out).
 */
export function buildWorksheet(
  guideTitle: string,
  guide: Parameters<typeof collectWorksheetQuestions>[0],
  length: WorksheetLength = "medium"
): Worksheet {
  const target = WORKSHEET_LENGTHS[length].target;
  const all = collectWorksheetQuestions(guide);
  const picked = all.slice(0, target);
  const questions: WorksheetQuestion[] = picked.map((q, i) => ({
    number: i + 1,
    prompt: q.prompt,
    source: q.source,
    answer: q.answer,
    explanation: q.explanation,
    // Short prompts are usually short-answer; long prompts with options
    // in the text are usually multiple-choice. Either way the student
    // gets room to write — this is a layout choice, not a claim about
    // the question type.
    answerLines: q.prompt.length > 140 ? 3 : 5,
  }));
  return {
    title: `${guideTitle} — Worksheet`,
    length,
    questions,
    available: all.length,
    truncated: all.length < target,
  };
}
