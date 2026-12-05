/**
 * Wrong Answer Autopsy (Batch 3, item 4) — pure logic.
 *
 * Detects patterns in a student's own wrong answers and names their
 * #1 Test Trap. Patterns are computed ONLY from attempts the student
 * actually made (with measured seconds per question) — nothing is
 * inferred from a single miss, and a pattern needs at least 2
 * matching misses before it is named.
 *
 * Patterns:
 *  - rushing: wrong in under 10 seconds
 *  - second-guessing: changed an answer away from the correct one
 *  - similar-vocab confusion: picked an option that shares most of
 *    its words with the correct answer
 *  - slow-but-wrong: wrong after a long think (30s+) — a knowledge gap
 */

export type AutopsyAttempt = {
  question: string;
  picked: string;
  correctAnswer: string;
  correct: boolean;
  /** Seconds spent on the question, measured by the quiz timer.
   *  Optional: when the timing wasn't measured, the rushing and
   *  slow-but-wrong checks are skipped rather than guessed. */
  secondsSpent?: number;
  /** First pick, when the student changed their answer. */
  firstPick?: string | null;
};

export type TrapKind = "rushing" | "second-guessing" | "similar-vocab" | "slow-but-wrong" | "none";

export type AutopsyResult = {
  totalWrong: number;
  counts: Record<Exclude<TrapKind, "none">, number>;
  topTrap: TrapKind;
  /** Human-readable card line, or null when no pattern is strong enough. */
  card: string | null;
  advice: string | null;
};

const TRAP_COPY: Record<Exclude<TrapKind, "none">, { card: string; advice: string }> = {
  rushing: {
    card: "Your #1 Test Trap: Rushing",
    advice:
      "You get questions wrong in under 10 seconds. Slow down: read the whole question, cover the options, and answer in your head before you look.",
  },
  "second-guessing": {
    card: "Your #1 Test Trap: Second-Guessing",
    advice:
      "You keep changing correct first answers to wrong ones. Trust your first instinct unless you can point to a fact that proves it wrong.",
  },
  "similar-vocab": {
    card: "Your #1 Test Trap: Look-Alike Words",
    advice:
      "You mix up terms that sound or look alike. Make a flashcard pair for each confused pair and drill the difference, not just the definition.",
  },
  "slow-but-wrong": {
    card: "Your #1 Test Trap: Slow But Stuck",
    advice:
      "You think a long time and still miss it — that is a knowledge gap, not a speed problem. Re-study the concept, then re-test it tomorrow.",
  },
};

function wordSet(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2)
  );
}

function similarVocab(picked: string, correct: string): boolean {
  const p = wordSet(picked);
  const c = wordSet(correct);
  if (p.size === 0 || c.size === 0) return false;
  let shared = 0;
  for (const w of p) if (c.has(w)) shared += 1;
  // Most of the picked answer's words also appear in the correct one.
  return shared / p.size >= 0.6 && shared >= 2;
}

export function autopsy(attempts: AutopsyAttempt[]): AutopsyResult {
  const wrong = attempts.filter((a) => !a.correct);
  const counts: Record<Exclude<TrapKind, "none">, number> = {
    rushing: 0,
    "second-guessing": 0,
    "similar-vocab": 0,
    "slow-but-wrong": 0,
  };
  for (const a of wrong) {
    if (typeof a.secondsSpent === "number") {
      if (a.secondsSpent < 10) counts.rushing += 1;
      if (a.secondsSpent >= 30) counts["slow-but-wrong"] += 1;
    }
    if (
      a.firstPick &&
      a.firstPick.trim().toLowerCase() === a.correctAnswer.trim().toLowerCase() &&
      a.picked.trim().toLowerCase() !== a.correctAnswer.trim().toLowerCase()
    ) {
      counts["second-guessing"] += 1;
    }
    if (similarVocab(a.picked, a.correctAnswer)) counts["similar-vocab"] += 1;
  }
  const order: Array<Exclude<TrapKind, "none">> = [
    "rushing",
    "second-guessing",
    "similar-vocab",
    "slow-but-wrong",
  ];
  let topTrap: TrapKind = "none";
  let topCount = 0;
  for (const kind of order) {
    if (counts[kind] > topCount) {
      topCount = counts[kind];
      topTrap = kind;
    }
  }
  // A trap needs at least 2 matching misses — one bad question is noise.
  if (topCount < 2) {
    return { totalWrong: wrong.length, counts, topTrap: "none", card: null, advice: null };
  }
  const copy = TRAP_COPY[topTrap as Exclude<TrapKind, "none">];
  return {
    totalWrong: wrong.length,
    counts,
    topTrap,
    card: `${copy.card} — ${topCount} of your last ${wrong.length} misses.`,
    advice: copy.advice,
  };
}
