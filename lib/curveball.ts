/**
 * Curveball application questions (Dec 1–3 mega-spec, item 5).
 *
 * Every guide gets exactly 2 application questions in a dedicated
 * "Curveball" section: unfamiliar problems a student can solve only by
 * connecting the fundamentals the guide taught — never a recall of a
 * fact stated in the guide, never a trick with missing information.
 * Each one carries the skill it tests, a hint, and a full explanation
 * so the student can learn from getting it wrong.
 *
 * The shape lives here (and in lib/guideSchema.ts, which mirrors it
 * for the generate route's zod validation); the prompt text is what
 * /api/generate sends to the model.
 */

export type CurveballQuestion = {
  /** The unfamiliar problem, stated completely — all facts needed are in the question. */
  question: string;
  /** The fundamental skill from the guide this tests (e.g. "applying the quadratic formula"). */
  skill: string;
  /** A nudge toward the right approach — never the answer. */
  hint?: string;
  /** The correct answer. */
  answer: string;
  /** Why the answer works, step by step, connecting back to the fundamentals. */
  explanation: string;
};

/** Exactly 2 curveball questions per guide — no more, no fewer. */
export const CURVEBALL_COUNT = 2;

/** Prompt text for /api/generate: what a curveball question must be. */
export function curveballPrompt(): string {
  return (
    `CURVEBALL QUESTIONS — include exactly ${CURVEBALL_COUNT} application questions in a ` +
    `curveballQuestions array. Each one is an UNFAMILIAR problem the student has not seen in ` +
    `the guide: it must be solvable by connecting the fundamentals the guide taught, using ` +
    `only the facts given in the question itself. Never a recall of a fact stated in the ` +
    `guide, never a trick question, and never a problem that needs information the student ` +
    `was not given. Each curveball question has: question (the full problem), skill (the ` +
    `fundamental it tests, in a few words), hint (a nudge toward the approach, never the ` +
    `answer), answer (the correct answer), and explanation (why it works, step by step, ` +
    `connecting back to the fundamentals).`
  );
}

/** True when a guide carries exactly the required curveball questions. */
export function hasCurveballs(questions: CurveballQuestion[] | undefined): boolean {
  if (!Array.isArray(questions) || questions.length !== CURVEBALL_COUNT) return false;
  return questions.every(
    (q) =>
      typeof q.question === "string" && q.question.trim().length > 0 &&
      typeof q.answer === "string" && q.answer.trim().length > 0 &&
      typeof q.explanation === "string" && q.explanation.trim().length > 0
  );
}
