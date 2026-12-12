import {
  gradeTypedAnswerLocal,
  normalizeShortAnswer,
  type AnswerEquivalenceOptions,
} from "./typedAnswer";

/**
 * Client-side short-answer grading (Wave 23 Job B).
 *
 * THE path every short-answer submit uses — components/
 * TargetedPractice.tsx calls this, and TargetedPractice is the
 * only short-answer renderer: the dedicated /guide/[id] page
 * (components/GuideView.tsx) and the home inline view
 * (app/page.tsx) both render it, so both paths grade the same way.
 *
 * Order, fastest first — the student never waits for the AI when
 * the local check already knows:
 *
 *   1. Local verdict (lib/typedAnswer.ts, synchronous): exact
 *      match, 60% key-fact coverage, subset of a verbose key, or
 *      a bare matching number pass at once ("exact" / "local");
 *      a wrong number or flipped negation fails at once
 *      ("local-fail") and is never sent to the AI.
 *   2. Undecided only: one POST to /api/grade-answer with the
 *      question for context (12s cap). The AI grade decides.
 *   3. When the AI cannot be reached (network, 502, timeout, bad
 *      shape) the answer counts as incorrect ("ai-unavailable") —
 *      the same honest behaviour as before the AI grade existed,
 *      never a faked pass.
 *
 * Plain fetch, not authedFetch: the grade route needs no identity
 * and no plan metering, so no token rides — which also keeps this
 * helper testable in plain node (see lib/gradeAnswerClient.test.ts).
 */

export type ShortAnswerGradeSource =
  | "exact"
  | "local"
  | "ai"
  | "local-fail"
  | "ai-unavailable";

export type ShortAnswerGrade = {
  correct: boolean;
  source: ShortAnswerGradeSource;
};

/** Cap on the grading call so a slow provider never blocks the
 *  UI: the button shows "Checking…" while this is in flight, and
 *  the answer counts as incorrect if the call does not land. */
export const GRADE_ANSWER_TIMEOUT_MS = 12000;

/** Grade one typed short answer against its key, with the
 *  question for context when the caller has it. */
export async function gradeShortAnswer(
  typed: string,
  correctAnswer: string,
  question?: string,
  options: AnswerEquivalenceOptions = {}
): Promise<ShortAnswerGrade> {
  const local = gradeTypedAnswerLocal(typed, correctAnswer, options);
  if (local.verdict === "correct") {
    return {
      correct: true,
      source:
        normalizeShortAnswer(typed, options) ===
          normalizeShortAnswer(correctAnswer, options)
          ? "exact"
          : "local",
    };
  }
  if (local.verdict === "incorrect") {
    return { correct: false, source: "local-fail" };
  }
  try {
    const res = await fetch("/api/grade-answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        typed,
        correctAnswer,
        ...(typeof question === "string" && question.trim()
          ? { question }
          : {}),
      }),
      signal: AbortSignal.timeout(GRADE_ANSWER_TIMEOUT_MS),
    });
    const data = (await res.json()) as { correct?: unknown };
    if (!res.ok || typeof data.correct !== "boolean") {
      throw new Error("grade-answer did not return a grade");
    }
    return { correct: data.correct, source: "ai" };
  } catch {
    // The AI grade is a convenience, not a requirement: when it
    // cannot be reached the answer counts as incorrect, exactly
    // as the pre-AI grader would have marked it.
    return { correct: false, source: "ai-unavailable" };
  }
}
