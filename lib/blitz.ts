/**
 * 60-Second Blitz (Batch 3, item 2) — pure logic.
 *
 * A 60-second rapid round in Flashcards and Battle Arena. Every
 * 5-in-a-row streak adds +3 seconds (capped at +30s total bonus, so
 * a round can never run away). Points: 100 per correct answer plus
 * 10 per current streak step, so streaks matter. coins: 10 per correct
 * answer — the standard per-correct rate (lib/activity.ts
 * XP_PER_CORRECT) — recorded through the normal activity path by the caller.
 * Personal bests and leaderboards are built ONLY from scores the
 * student (or their friends / school, when supplied by the caller)
 * actually earned — an empty board stays empty, never seeded.
 */

export const BLITZ_BASE_SECONDS = 60;
export const BLITZ_BONUS_SECONDS_PER_STREAK = 3;
export const BLITZ_STREAK_STEP = 5;
export const BLITZ_MAX_BONUS_SECONDS = 30;
export const BLITZ_XP_PER_CORRECT = 10; // Same as XP_PER_CORRECT in lib/activity.ts — callers record each correct Blitz answer through the normal recordQuestion path, so the coins shown is the coins earned.

export type BlitzAnswer = { correct: boolean };

/** Bonus seconds earned from the streak history so far. */
export function blitzBonusSeconds(streaksOfFive: number): number {
  return Math.min(
    Math.max(0, Math.floor(streaksOfFive)) * BLITZ_BONUS_SECONDS_PER_STREAK,
    BLITZ_MAX_BONUS_SECONDS
  );
}

/** Total time available once the earned bonuses are added. */
export function blitzTotalSeconds(streaksOfFive: number): number {
  return BLITZ_BASE_SECONDS + blitzBonusSeconds(streaksOfFive);
}

export type BlitzResult = {
  correct: number;
  answered: number;
  accuracy: number; // 0–1, 0 when nothing answered
  score: number;
  xp: number;
  bestStreak: number;
  bonusSeconds: number;
};

/** Score a finished Blitz round from the ordered answer list. */
export function scoreBlitz(answers: BlitzAnswer[]): BlitzResult {
  let correct = 0;
  let score = 0;
  let streak = 0;
  let bestStreak = 0;
  let streaksOfFive = 0;
  for (const a of answers) {
    if (a.correct) {
      correct += 1;
      streak += 1;
      bestStreak = Math.max(bestStreak, streak);
      if (streak % BLITZ_STREAK_STEP === 0) streaksOfFive += 1;
      score += 100 + 10 * streak;
    } else {
      streak = 0;
    }
  }
  const answered = answers.length;
  return {
    correct,
    answered,
    accuracy: answered === 0 ? 0 : correct / answered,
    score,
    xp: correct * BLITZ_XP_PER_CORRECT,
    bestStreak,
    bonusSeconds: blitzBonusSeconds(streaksOfFive),
  };
}

export type LeaderboardEntry = { name: string; score: number; correct: number; accuracy: number };

/** Rank supplied entries best-first. Ties break on accuracy, then
 *  correct count. Never invents entries — the caller supplies only
 *  real scores. */
export function rankLeaderboard(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  return [...entries].sort(
    (a, b) => b.score - a.score || b.accuracy - a.accuracy || b.correct - a.correct
  );
}

export function isPersonalBest(score: number, previousBest: number | null): boolean {
  return score > 0 && (previousBest === null || score > previousBest);
}

/**
 * Which play mode a freshly generated Arena game opens in (Dec 5
 * fix — the new "60-Second Blitz" setup option). A Blitz launch
 * opens the Blitz round when the game actually has questions to
 * blitz on; a question-less game (flashcards-only) falls back to
 * the flashcards mode, and a normal launch opens trivia. Pure
 * function so the setup option's behaviour is logic-testable.
 */
export function resolveBlitzPlayMode(
  wantsBlitz: boolean,
  questionCount: number
): "blitz" | "trivia" | "flashcards" {
  if (questionCount <= 0) return "flashcards";
  return wantsBlitz ? "blitz" : "trivia";
}
