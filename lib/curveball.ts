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
  /** Wave 43 Job R: "Multi-step Application" when the explanation
   *  genuinely chains at least two steps (labelCurveballs). */
  label?: string;
};

/** The label shown on a verified multi-step application question. */
export const MULTI_STEP_APPLICATION_LABEL = "Multi-step Application";

/** Count chained reasoning steps in an explanation: explicit
 *  "Step 1/2" markers, else sentences. A one-sentence explanation
 *  is not multi-step however it is labelled. */
export function explanationStepCount(explanation: string): number {
  const text = (explanation ?? "").trim();
  if (!text) return 0;
  const markers = text.match(/\bstep\s*\d+/gi);
  if (markers && markers.length >= 2) return markers.length;
  return text.split(/(?<=[.!?])\s+/).filter((x) => x.trim().length > 0).length;
}

/** True when this curveball is a genuine multi-step application:
 *  real question/answer and an explanation chaining >=2 steps. */
export function isMultiStepApplication(q: CurveballQuestion): boolean {
  return (
    q.question?.trim().length > 0 &&
    q.answer?.trim().length > 0 &&
    explanationStepCount(q.explanation ?? "") >= 2
  );
}

/** Label verified multi-step curveballs; strip the label from any
 *  that do not earn it. Never invents steps — labelling only. */
export function labelCurveballs<T extends CurveballQuestion>(
  questions: T[],
): (T & { label?: string })[] {
  return questions.map((q) => {
    if (isMultiStepApplication(q)) {
      return { ...q, label: MULTI_STEP_APPLICATION_LABEL };
    }
    const { label: _stripped, ...rest } = q;
    return rest as T & { label?: string };
  });
}

/** How many labelled multi-step application questions (floor: 2). */
export function multiStepApplicationCount(
  questions: CurveballQuestion[] | undefined,
): number {
  return (questions ?? []).filter(isMultiStepApplication).length;
}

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
    `answer), answer (the correct answer), and explanation (why it works, chaining ` +
    `at least TWO steps where the result of the first step feeds the second — these ` +
    `are multi-step application questions, never one-step recall — connecting back ` +
    `to the fundamentals).`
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
