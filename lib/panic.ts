/**
 * Panic Mode (Batch 3, item 11), Semester Mega-Merge (item 20) and
 * Wrapped recap (item 26) — pure logic.
 *
 * Panic Mode: rank the guide's concepts by the weight the caller
 * supplies (e.g. how often the concept appears, or the teacher's
 * emphasis) and take the top 20% — the highest-probability facts,
 * formulas and trick questions for a test starting in 15 minutes.
 * The 3-minute rapid-fire check at the end is sized from the facts
 * actually picked, never padded with invented questions.
 *
 * Mega-Merge: merge 2–10 past guides into one cumulative final exam
 * by pooling their real questions and de-duplicating by question
 * text, sized 10 * guides - 5 questions (2 -> 15 … 10 -> 95, the
 * user's Dec 11 formula; lib/finalTest.ts). Weak spots are the
 * guides whose supplied accuracy is lowest.
 *
 * Wrapped: an end-of-semester recap computed ONLY from real local
 * activity days (lib/activity.ts) plus per-subject minutes and a
 * Music Studio high score when the caller supplies them. Every field
 * is 0 / null when there is no data — never a made-up number.
 */

import type { ActivityDay } from "./activity";
import { MAX_CUMULATIVE_TOPICS, cumulativeTestQuestionCount } from "./finalTest";

// --- Panic Mode ----------------------------------------------------------

export type PanicFact = { title: string; detail: string; weight: number };

/** Top 20% by weight (at least 1 fact, at most all of them). */
export function pickPanicFacts(facts: PanicFact[]): PanicFact[] {
  if (facts.length === 0) return [];
  const sorted = [...facts].sort((a, b) => b.weight - a.weight);
  const count = Math.max(1, Math.ceil(sorted.length * 0.2));
  return sorted.slice(0, count);
}

/** How many rapid-fire questions fit in the closing check: one per
 *  ~15 seconds, capped by the facts actually picked. */
export function panicCheckSize(factCount: number, checkSeconds = 180): number {
  return Math.max(0, Math.min(factCount, Math.floor(checkSeconds / 15)));
}

// --- Mega-Merge ----------------------------------------------------------

export type MergeGuideInput = {
  title: string;
  /** Accuracy 0–1 on this guide's questions, when measured. */
  accuracy: number | null;
  questions: string[];
};

/**
 * Pool questions across guides ROUND-ROBIN (Wave 35 Job A),
 * de-duplicated by normalised text. The old guide-by-guide fill
 * stopped at the cap inside the third guide, so a 7-guide merge
 * contained zero questions from guides 4-7. One question per
 * guide per round means every guide is represented before any
 * guide contributes twice. At most the first 10 guides are used
 * (the cumulative cap); the default size is the user's formula,
 * 10 * guides - 5 (2 -> 15 … 10 -> 95).
 */
export function mergeGuides(
  guides: MergeGuideInput[],
  maxQuestions: number = cumulativeTestQuestionCount(
    Math.min(guides.length, MAX_CUMULATIVE_TOPICS)
  )
): string[] {
  const capped = guides.slice(0, MAX_CUMULATIVE_TOPICS);
  const seen = new Set<string>();
  const out: string[] = [];
  const maxRounds = Math.max(0, ...capped.map((g) => g.questions.length));
  for (let round = 0; round < maxRounds && out.length < maxQuestions; round++) {
    for (const g of capped) {
      if (out.length >= maxQuestions) break;
      const q = g.questions[round];
      if (typeof q !== "string") continue;
      const key = q.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(q.trim());
    }
  }
  return out;
}

/** Weakest guides first (lowest measured accuracy; unmeasured last). */
export function weakestGuides(guides: MergeGuideInput[]): MergeGuideInput[] {
  return [...guides].sort((a, b) => (a.accuracy ?? 2) - (b.accuracy ?? 2));
}

// --- Wrapped -------------------------------------------------------------

export type WrappedInput = {
  days: ActivityDay[];
  /** Minutes studied per subject, from real sessions the caller measured. */
  subjectMinutes: Record<string, number>;
  /** Music Studio high score /100, when one was actually earned. */
  musicHighScore: number | null;
};

export type WrappedRecap = {
  hoursFocused: number;
  arenaGames: number;
  arenaWinRate: number | null;
  questionsAnswered: number;
  topSubject: string | null;
  musicHighScore: number | null;
  daysStudied: number;
};

export function buildWrapped(input: WrappedInput): WrappedRecap {
  const days = input.days;
  const focusSessions = days.reduce((n, d) => n + (d.focusSessions ?? 0), 0);
  const arenaGames = days.reduce((n, d) => n + (d.arenaGames ?? 0), 0);
  const arenaWins = days.reduce((n, d) => n + (d.arenaWins ?? 0), 0);
  const questionsAnswered = days.reduce((n, d) => n + d.questionsAnswered, 0);
  const daysStudied = days.filter(
    (d) => d.questionsAnswered > 0 || d.sectionsCompleted > 0 || d.guidesGenerated > 0 || (d.focusSessions ?? 0) > 0
  ).length;
  let topSubject: string | null = null;
  let topMinutes = 0;
  for (const [subject, minutes] of Object.entries(input.subjectMinutes)) {
    if (minutes > topMinutes) {
      topMinutes = minutes;
      topSubject = subject;
    }
  }
  return {
    hoursFocused: Math.round((focusSessions * 25) / 6) / 10,
    arenaGames,
    arenaWinRate: arenaGames === 0 ? null : arenaWins / arenaGames,
    questionsAnswered,
    topSubject,
    musicHighScore: input.musicHighScore,
    daysStudied,
  };
}
