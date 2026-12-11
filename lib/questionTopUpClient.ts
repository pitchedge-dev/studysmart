import { countGuideQuestions, MIN_GUIDE_QUESTIONS } from "./questionCount";
import { authedFetch } from "./authedFetch";
// Wave 35 Job A — floor = 20 total AND 20 auto-gradeable MCQs.
import {
  countAutoGradeableQuestions,
  missingGuideQuestionsForTest,
} from "./finalTest";
import type { AgeTierId } from "./ageTier";
import { resolveClientAgeTier } from "./clientAgeTier";

/**
 * Client-side question top-up (Dec 5 fix — the 20-question floor
 * must hold on a FRESH generation with no user click).
 *
 * WHY THIS EXISTS: the in-route top-up in /api/generate only starts
 * with >= 12s of wall clock left, and a thin guide is exactly the
 * one whose core pass lands late (live re-test Dec 5: a fresh
 * Photosynthesis guide shipped with 13 counted questions and the
 * top-up never ran). So the floor is enforced HERE, after the guide
 * is generated and saved: this loop calls the top-up mode of
 * /api/more-practice (which appends fresh questions server-side)
 * until the guide reaches 20 questions or its attempts run out.
 * It never throws and never invents a count: on failure it returns
 * the guide unchanged with reachedFloor false, and the caller keeps
 * the honest thin-guide note.
 *
 * The caller runs this AFTER the /api/enrich finishing pass has
 * landed, so the final-review questions (5) count before any new
 * ones are generated — otherwise the loop would over-generate.
 * `isStale` lets the caller stop the loop when the student has
 * already generated a newer guide; `onProgress` reports the live
 * total so the UI can show honest progress ("Adding more
 * questions… 13/20") instead of a silent spinner.
 */

/** One top-up attempt is capped at 3 loop iterations: each server
 *  call asks for exactly the missing number, so one success normally
 *  reaches the floor; the loop only exists for partial placements
 *  (duplicates dropped) and transient failures. */
export const TOP_UP_CLIENT_MAX_ATTEMPTS = 3;

export type TopUpClientResult<T> = {
  /** The guide after the loop (the input object when nothing landed). */
  guide: T;
  /** New questions actually added across all attempts. */
  added: number;
  /** Live question total after the loop. */
  total: number;
  /** Auto-gradeable MCQs after the loop (final-test pool). */
  autoGradeable: number;
  /** True when the guide now meets the 20-question floor. */
  reachedFloor: boolean;
  /** How many server calls were made. */
  attempts: number;
};

export async function topUpGuideToFloor<T extends Record<string, unknown>>(args: {
  guide: T;
  isStale?: () => boolean;
  onProgress?: (total: number, target: number) => void;
  /** Student's age/grade tier — the top-up questions are worded
   *  for it. This route has NO server-side profile fallback, so
   *  the tier MUST travel in the body: when the caller did not
   *  thread it, resolveClientAgeTier reads the signed-in profile
   *  tier (same source as the app's effective tier) once, before
   *  the loop. */
  ageTier?: AgeTierId;
}): Promise<TopUpClientResult<T>> {
  let guide = args.guide;
  let added = 0;
  let attempts = 0;
  // Resolved once, before the loop — never per attempt, and never
  // allowed to throw (a failure just means the body omits the tier
  // and the route serves its default).
  const tier = await resolveClientAgeTier(args.ageTier);
  for (let attempt = 0; attempt < TOP_UP_CLIENT_MAX_ATTEMPTS; attempt++) {
    if (args.isStale?.()) break;
    const total = countGuideQuestions(
      guide as unknown as Parameters<typeof countGuideQuestions>[0]
    ).total;
    if (
      missingGuideQuestionsForTest(
        guide as unknown as Parameters<typeof missingGuideQuestionsForTest>[0]
      ) === 0
    )
      break;
    args.onProgress?.(total, MIN_GUIDE_QUESTIONS);
    attempts += 1;
    try {
      const res = await authedFetch("/api/more-practice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topUp: true, guide, ageTier: tier }),
      });
      const data = (await res.json()) as {
        guide?: T;
        added?: number;
        total?: number;
        reachedFloor?: boolean;
        error?: string;
      };
      if (!res.ok || !data.guide) {
        console.warn("[top-up] attempt failed:", data.error ?? res.status);
        continue;
      }
      guide = data.guide;
      added += typeof data.added === "number" ? data.added : 0;
      const newTotal = countGuideQuestions(
        guide as unknown as Parameters<typeof countGuideQuestions>[0]
      ).total;
      args.onProgress?.(newTotal, MIN_GUIDE_QUESTIONS);
      if (
        missingGuideQuestionsForTest(
          guide as unknown as Parameters<typeof missingGuideQuestionsForTest>[0]
        ) === 0
      )
        break;
    } catch (err) {
      console.warn("[top-up] attempt failed:", err);
      continue;
    }
  }
  const total = countGuideQuestions(
    guide as unknown as Parameters<typeof countGuideQuestions>[0]
  ).total;
  return {
    guide,
    added,
    total,
    autoGradeable: countAutoGradeableQuestions(
      guide as unknown as Parameters<typeof countAutoGradeableQuestions>[0]
    ),
    reachedFloor:
      missingGuideQuestionsForTest(
        guide as unknown as Parameters<typeof missingGuideQuestionsForTest>[0]
      ) === 0,
    attempts,
  };
}

/** How many questions a guide still needs (0 when it meets the floor). */
export function topUpMissing(guide: unknown): number {
  return missingGuideQuestionsForTest(
    guide as Parameters<typeof missingGuideQuestionsForTest>[0]
  );
}

/**
 * Whether opening a saved guide should top it up automatically
 * (Dec 5 fix — the saved-guide failure). Opening a saved thin guide
 * on its dedicated page (/guide/[id]) never ran the top-up — only
 * the manual "Generate more questions" button existed — so a thin
 * saved guide stayed thin until the student tapped. Pure so the
 * plain node test harness can exercise it: `total` is the guide's
 * current question count, `alreadyAttemptedFor` is the guide id the
 * auto top-up already ran for (null when it has never run), and the
 * caller must be the guide's owner on a saved guide.
 */
export function shouldAutoTopUpOnOpen(input: {
  total: number;
  /** Auto-gradeable MCQ count, when the caller measured it
   *  (Wave 35 Job A): a guide at 20 total but under 20 MCQs
   *  still needs the top-up or its final test cannot start. */
  autoGradeable?: number;
  isOwner: boolean;
  guideId: string | null;
  alreadyAttemptedFor: string | null;
}): boolean {
  if (!input.isOwner) return false;
  if (!input.guideId) return false;
  if (input.alreadyAttemptedFor === input.guideId) return false;
  if (input.total < MIN_GUIDE_QUESTIONS) return true;
  return (
    typeof input.autoGradeable === "number" &&
    input.autoGradeable < MIN_GUIDE_QUESTIONS
  );
}
