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

/** Dec 23 speed-3: the top-up runs in the BACKGROUND (guide already
 *  usable on screen), so it can afford to actually guarantee the
 *  floor: up to 10 server calls with backoff between no-progress
 *  attempts. The old 3-attempt cap shipped a 10-question guide when
 *  providers were briefly quota/timeout-bound. Each server call
 *  itself tries every candidate (hedged), so 10 calls is a long,
 *  honest retry window; after it the thin note stays, never faked. */
export const TOP_UP_CLIENT_MAX_ATTEMPTS = 10;
/** Wave 109: stop after 3 consecutive no-progress calls — 10 retries
 *  left "Adding more questions… 20/20" spinning for minutes. */
export const TOP_UP_MAX_NO_PROGRESS = 3;

/** Backoff before retry `attempt` (0-based) after a no-progress
 *  attempt: 1s, 2s, 4s … capped at 15s. Pure for tests. */
export function topUpRetryDelayMs(attempt: number): number {
  return Math.min(15000, 1000 * 2 ** attempt);
}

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
  /** Test seam: override the backoff sleep (ms for attempt index). */
  retryDelayMs?: (attempt: number) => number;
}): Promise<TopUpClientResult<T>> {
  let guide = args.guide;
  let added = 0;
  let attempts = 0;
  let noProgress = 0;
  // Resolved once, before the loop — never per attempt, and never
  // allowed to throw (a failure just means the body omits the tier
  // and the route serves its default).
  const tier = await resolveClientAgeTier(args.ageTier);
  for (let attempt = 0; attempt < TOP_UP_CLIENT_MAX_ATTEMPTS; attempt++) {
    if (args.isStale?.()) break;
    const totalBeforeAttempt = countGuideQuestions(
      guide as unknown as Parameters<typeof countGuideQuestions>[0]
    ).total;
    const total = countGuideQuestions(
      guide as unknown as Parameters<typeof countGuideQuestions>[0]
    ).total;
    if (
      missingGuideQuestionsForTest(
        guide as unknown as Parameters<typeof missingGuideQuestionsForTest>[0]
      ) === 0
    )
      break;
    // Progress = auto-gradeable count (the actual floor), so a
    // 20-total/<20-MCQ guide never reads a stuck "20/20".
    args.onProgress?.(
      Math.min(total, countAutoGradeableQuestions(guide as never)),
      MIN_GUIDE_QUESTIONS
    );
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
      } else {
      guide = data.guide;
      added += typeof data.added === "number" ? data.added : 0;
      const newTotal = countGuideQuestions(
        guide as unknown as Parameters<typeof countGuideQuestions>[0]
      ).total;
      args.onProgress?.(
        Math.min(newTotal, countAutoGradeableQuestions(guide as never)),
        MIN_GUIDE_QUESTIONS
      );
      if (
        missingGuideQuestionsForTest(
          guide as unknown as Parameters<typeof missingGuideQuestionsForTest>[0]
        ) === 0
      )
        break;
      }
    } catch (err) {
      console.warn("[top-up] attempt failed:", err);
    }
    // No progress this attempt (502 / zero placed): back off before
    // retrying so a quota window can clear. Progress = retry at once.
    const totalAfterAttempt = countGuideQuestions(
      guide as unknown as Parameters<typeof countGuideQuestions>[0]
    ).total;
    if (totalAfterAttempt <= totalBeforeAttempt) {
      noProgress += 1;
      if (noProgress >= TOP_UP_MAX_NO_PROGRESS) break;
    } else {
      noProgress = 0;
    }
    if (
      totalAfterAttempt <= totalBeforeAttempt &&
      attempt < TOP_UP_CLIENT_MAX_ATTEMPTS - 1 &&
      !args.isStale?.()
    ) {
      const delay = (args.retryDelayMs ?? topUpRetryDelayMs)(attempt);
      if (delay > 0) await new Promise((r) => setTimeout(r, delay));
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
