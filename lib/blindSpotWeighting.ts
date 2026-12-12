/**
 * Brain Dump blind-spot weighting for the Graded Final Test
 * (Wave 43 Job E) — pure selection logic, no I/O.
 *
 * The rule (user, Dec 12): the yellow blind spots from a graded
 * Brain Dump (lib/studySignals.ts) weight the final test's TOUGHEST
 * questions toward those exact gaps. Exact counts never change
 * (single topic 20, cumulative 10×topics−5 — lib/finalTest.ts owns
 * sizing; this module only decides WHICH pool questions fill the
 * slots). No blind spots = the pool order is returned untouched, so
 * a student who never graded a dump gets exactly today's test.
 *
 * How "toughest" is judged, honestly: guide questions carry no
 * difficulty field, so difficulty is a documented heuristic over
 * real question signals — source (curveball > final review >
 * checkpoint > practice > quiz), multi-step/analyse wording, numeric
 * work, and length. It ranks questions against each other; it never
 * claims an absolute level.
 *
 * Allocation: up to MAX_BLIND_SPOT_SHARE (40%) of the slots are
 * reserved for the toughest questions that match a blind spot,
 * dealt round-robin across distinct blind spots so one gap cannot
 * eat the whole reservation, and never more than 2 per blind spot.
 * The remaining slots keep the pool's original spread order, so the
 * test still covers the whole guide. Matching is token overlap
 * between the blind-spot text and the question's concept/source/
 * stem/explanation — a question that shares no content word with any
 * blind spot is never counted as targeting one.
 */

import type { BlindSpot } from "./studySignals";
import { normalizeBlindSpotText } from "./studySignals";

/** The most of a test that blind-spot questions may occupy. */
export const MAX_BLIND_SPOT_SHARE = 0.4;
/** The most reserved slots one blind spot may take. */
export const MAX_PER_BLIND_SPOT = 2;

export type WeightableQuestion = {
  question: string;
  source?: string;
  explanation?: string;
  /** Practice-group concept title, when the picker knows it. */
  conceptTitle?: string;
  /** Which guide section the question came from, when known. */
  origin?: "practice" | "checkpoint" | "quiz" | "final-review" | "curveball";
};

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with",
  "is", "are", "was", "were", "be", "been", "it", "its", "this", "that",
  "how", "why", "what", "when", "which", "does", "do", "did", "not",
  "no", "from", "by", "as", "at", "into", "than", "then", "so", "if",
  "you", "your", "student", "missing", "mentioned", "forgot", "didnt",
  "didn", "doesnt", "doesn", "about", "explain", "describe", "state",
]);

/** Content words of a text: lowercased, punctuation stripped,
 *  stopwords and 1–2 letter fragments dropped, light stemming
 *  (trailing s/es/ing/ed) so "orbits"/"orbiting" meet "orbit". */
export function contentTokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of normalizeBlindSpotText(text).split(/[^a-z0-9²³]+/)) {
    if (!raw || raw.length < 3 || STOPWORDS.has(raw)) continue;
    let token = raw;
    if (token.length > 5 && token.endsWith("ing")) token = token.slice(0, -3);
    else if (token.length > 4 && token.endsWith("ed")) token = token.slice(0, -2);
    else if (token.length > 4 && token.endsWith("es")) token = token.slice(0, -2);
    else if (token.length > 3 && token.endsWith("s")) token = token.slice(0, -1);
    if (token.length >= 3 && !STOPWORDS.has(token)) out.add(token);
  }
  return out;
}

/**
 * How strongly a question matches one blind spot: shared content
 * tokens between the spot and the question's concept/source/stem
 * (explanation counts half — it often restates the whole guide).
 * 0 = no match. A concept-title hit is the strongest signal.
 */
export function blindSpotMatchScore(
  question: WeightableQuestion,
  spot: BlindSpot
): number {
  const spotTokens = contentTokens(spot.concept);
  if (spotTokens.size === 0) return 0;
  const conceptTokens = contentTokens(
    `${question.conceptTitle ?? ""} ${question.source ?? ""}`
  );
  const stemTokens = contentTokens(question.question);
  const explanationTokens = contentTokens(question.explanation ?? "");
  let score = 0;
  for (const token of spotTokens) {
    if (conceptTokens.has(token)) score += 3;
    else if (stemTokens.has(token)) score += 2;
    else if (explanationTokens.has(token)) score += 1;
  }
  // Require at least one real stem/concept hit, or two explanation
  // hits — a single shared word buried in an explanation is noise.
  const strong = [...spotTokens].some(
    (t) => conceptTokens.has(t) || stemTokens.has(t)
  );
  if (!strong && score < 2) return 0;
  return score;
}

const TOUGH_WORDS =
  /\b(why|explain|compare|contrast|predict|justify|evaluate|analyse|analyze|infer|conclude|therefore|because|if .{0,40} then|what happens|how many|calculate|solve|determine|prove|derive)\b/i;

/**
 * Relative difficulty heuristic (see header). Higher = tougher.
 * Source rank dominates; wording/numbers/length break ties.
 */
export function questionDifficultyScore(question: WeightableQuestion): number {
  const source = (question.source ?? "").toLowerCase();
  let score = 0;
  if (question.origin === "curveball" || source.includes("curveball")) score += 40;
  else if (question.origin === "final-review" || source.includes("final review")) score += 30;
  else if (question.origin === "checkpoint" || source.includes("checkpoint")) score += 20;
  else if (question.origin === "practice" || source.includes("module")) score += 15;
  else if (question.origin === "quiz" || source.includes("quiz")) score += 10;
  const stem = question.question ?? "";
  if (TOUGH_WORDS.test(stem)) score += 12;
  const numbers = stem.match(/\d+(?:\.\d+)?/g)?.length ?? 0;
  score += Math.min(numbers, 4) * 3;
  if (/[=×÷^²³√]|\bfraction\b|\bratio\b|\bpercent/i.test(stem)) score += 6;
  score += Math.min(Math.floor(stem.length / 60), 5) * 2;
  return score;
}

export type BlindSpotAllocation = {
  /** Slots reserved for blind-spot questions (0 when none match). */
  reservedSlots: number;
  /** Distinct blind spots that actually got a reserved question. */
  targetedSpots: string[];
};

/**
 * How many of `target` slots blind spots may reserve: capped at
 * MAX_BLIND_SPOT_SHARE of the test, at MAX_PER_BLIND_SPOT per spot,
 * and at least half the test always stays general coverage (the 40%
 * cap already ensures that; the floor guard covers tiny targets).
 */
export function blindSpotSlotCap(target: number, spotCount: number): number {
  if (target <= 0 || spotCount <= 0) return 0;
  const shareCap = Math.floor(target * MAX_BLIND_SPOT_SHARE);
  const perSpotCap = spotCount * MAX_PER_BLIND_SPOT;
  const coverageCap = Math.max(0, target - Math.ceil(target / 2));
  return Math.max(0, Math.min(shareCap, perSpotCap, coverageCap));
}

/**
 * Select `target` questions from `pool` (already de-duplicated, in
 * the picker's spread order), weighting the toughest slots toward
 * blind spots.
 *
 * - No blind spots (or none match): pool.slice(0, target) — exactly
 *   today's behaviour.
 * - Otherwise: reserve up to blindSpotSlotCap() slots for the
 *   toughest matching questions, dealt round-robin across spots
 *   (each spot's toughest first, max MAX_PER_BLIND_SPOT each, a
 *   question serves only its best-matching spot), then fill the
 *   rest in original pool order. The final list is restored to pool
 *   order so the test still reads as a spread across the guide —
 *   weighting changes WHICH questions are in, not a front-loaded
 *   block of hard ones.
 * - Returns fewer than target only when the pool itself is short;
 *   never invents a question.
 */
export function selectWeightedQuestions<T extends WeightableQuestion>(
  pool: T[],
  target: number,
  blindSpots: BlindSpot[]
): { questions: T[]; allocation: BlindSpotAllocation } {
  const wanted = Math.max(0, Math.floor(target));
  const spots = (blindSpots ?? []).filter(
    (s) => s && typeof s.concept === "string" && s.concept.trim()
  );
  if (wanted === 0 || pool.length === 0 || spots.length === 0) {
    return {
      questions: pool.slice(0, wanted),
      allocation: { reservedSlots: 0, targetedSpots: [] },
    };
  }
  const cap = blindSpotSlotCap(wanted, spots.length);
  if (cap === 0) {
    return {
      questions: pool.slice(0, wanted),
      allocation: { reservedSlots: 0, targetedSpots: [] },
    };
  }

  // Rank every pool question per spot: match first, then difficulty,
  // then pool order (stable, deterministic).
  type Ranked = { index: number; match: number; difficulty: number };
  const perSpot: Ranked[][] = spots.map((spot) =>
    pool
      .map((q, index) => ({
        index,
        match: blindSpotMatchScore(q, spot),
        difficulty: questionDifficultyScore(q),
      }))
      .filter((r) => r.match > 0)
      .sort(
        (a, b) =>
          b.match - a.match || b.difficulty - a.difficulty || a.index - b.index
      )
  );

  const reserved = new Set<number>();
  const targeted = new Set<string>();
  const perSpotTaken = spots.map(() => 0);
  // Round-robin: pass 1 takes each spot's toughest, pass 2 the next.
  for (let pass = 0; pass < MAX_PER_BLIND_SPOT && reserved.size < cap; pass++) {
    for (let s = 0; s < spots.length && reserved.size < cap; s++) {
      if (perSpotTaken[s] > pass) continue;
      const next = perSpot[s].find((r) => !reserved.has(r.index));
      if (!next) continue;
      reserved.add(next.index);
      perSpotTaken[s] += 1;
      targeted.add(spots[s].concept);
    }
  }

  if (reserved.size === 0) {
    return {
      questions: pool.slice(0, wanted),
      allocation: { reservedSlots: 0, targetedSpots: [] },
    };
  }

  const chosen = new Set<number>(reserved);
  for (let i = 0; i < pool.length && chosen.size < wanted; i++) {
    chosen.add(i);
  }
  const questions = pool.filter((_, i) => chosen.has(i)).slice(0, wanted);
  return {
    questions,
    allocation: {
      reservedSlots: Math.min(reserved.size, questions.length),
      targetedSpots: [...targeted],
    },
  };
}
