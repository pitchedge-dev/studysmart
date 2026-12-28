/**
 * Infinite Practice — Endless Mode inside Battle Arena (Wave 43 Job J).
 *
 * Pure run engine: no React, no network, no storage. The component
 * (components/InfinitePractice.tsx) owns fetching/rendering; the API
 * route (app/api/infinite-practice) owns generation. Everything about
 * the RULES lives here so it is unit-testable with mocked generation.
 *
 * EXACT RULES (also shown to the player in the UI):
 *
 * Tiers — by CORRECT answers this run, scaling every 10 correct:
 *   Level 1 Warmup    0–9 correct
 *   Level 2 Challenger 10–19 correct
 *   Honors             20–29 correct
 *   Boss               30+ correct (bossLevel rises every further 10:
 *                      30–39 Boss 1, 40–49 Boss 2, … — generation
 *                      prompts carry the tier + bossLevel so Boss
 *                      questions keep getting harder, never cap out)
 *
 * coins — base 10 coins per correct answer (the app-wide XP_PER_CORRECT
 * rate in lib/activity.ts), times the streak multiplier, times 2
 * while a 2x coins Booster is active. coins are a run pool only; it is
 * BANKED into the real coins system once, at Cash Out or hearts-out
 * (bankRun below is the once-only gate; lib/activity.ts
 * bankEndlessRunXp does the actual credit). Nothing is credited
 * per-answer, so abandoning a run mid-question never double-counts.
 *
 * Streak multiplier — by current streak INCLUDING the answer just
 * given: streak 1–2 → 1x, 3–5 → 1.5x, 6–9 → 2x, 10–14 → 3x,
 * 15+ → 5x. (Survival shows it in the HUD; Chill Zen earns the same
 * coins — the multiplier is a streak rule, not a Survival-only rule.)
 *
 * Survival — 3 hearts, max 3. A wrong answer costs 1 heart and
 * resets the streak. Every time the streak REACHES a multiple of
 * 10 (10, 20, 30…) the player gains +1 heart, capped at 3 (at full
 * hearts the milestone is noted but no heart is banked past the cap).
 * The run ends only on Cash Out or hearts reaching 0.
 *
 * Chill Zen — no hearts, no game over. HUD shows accuracy % and
 * streak. Ends only on Cash Out.
 *
 * Mystery Milestone Drops — every 15 ANSWERED questions (15, 30,
 * 45…), rotating in this fixed order:
 *   1. 2x coins Booster — the NEXT 10 answered questions earn double
 *      coins (correct answers only, as always; wrong answers consume
 *      booster questions too — it is a window, not a charge count
 *      of correct answers). Re-dropping while active refreshes the
 *      window back to 10, it never stacks to 4x.
 *   2. Hint Shield — a held charge (max 1 held; re-dropping while
 *      one is held converts to +25 coins so the drop is never wasted).
 *      The next WRONG answer consumes it: no heart is lost
 *      (Survival) and the streak is NOT reset. The question still
 *      counts as answered + wrong for accuracy and weak-spot
 *      recycling — the shield protects hearts/streak, not the record.
 *   3. Boss Challenge — the NEXT question served is the Boss
 *      Challenge: answering it correctly pays a flat +500 bonus coins
 *      on top of its normal coins (the 500 is never multiplied). Wrong
 *      pays nothing extra and normal heart/streak rules apply.
 *      Generation prompts flag bossPending so prefetched batches ask
 *      for a boss-difficulty question first.
 *   4. Mascot Energy Recharge — the app has NO separate mascot
 *      energy meter (lib/mascot.ts is coins tiers; lib/petEgg.ts is
 *      streak/activity), so this honestly pays +25 coins into the run
 *      pool and is labelled as coins in the UI — never a fake meter.
 *   …then the rotation repeats from 2x coins Booster.
 *
 * Weak-spot recycling — a missed question's CONCEPT is scheduled to
 * return as a NEW variation (different numbers/scenario/wording,
 * generated fresh — never the same question text) 3–7 questions
 * later (deterministic offset from the concept + miss count, so it
 * is testable and never lands immediately). Per-concept tracking:
 * misses, status shaky → mastered. A concept is MASTERED only by
 * answering its recycle variation correctly; an ordinary correct
 * answer on the same concept before the recycle is due does not
 * clear it early (the recycle is the proof). Missing the recycle
 * reschedules it another 3–7 questions out. The summary lists
 * mastered vs still-shaky concepts.
 *
 * No repeats, ever — every question served this run is remembered.
 * A generated question is rejected when its normalized text matches
 * any earlier question this run, or when it asks the same fact as an
 * earlier question (lib/arenaQuestions sameFactQuestion) — EXCEPT a
 * scheduled recycle variation for that concept, which is allowed to
 * test the same concept again but must still differ in exact text.
 * Answer keys are validated by repairQuestion (the Arena hygiene
 * rules): a question whose key cannot be trusted is dropped and the
 * batch refills — a broken question is never shown.
 *
 * Batching / quota — questions are generated in batches of 8
 * (ENDLESS_BATCH_SIZE). The next batch is prefetched as soon as the
 * unanswered queue drops to 3 (ENDLESS_PREFETCH_AT), so under normal
 * provider latency (a batch of 8 MCQs is ~1,500–2,000 output tokens;
 * the Arena chain's per-attempt timeout is 15s and typical answers
 * land in a few seconds) the player answers ~5 questions while the
 * batch generates and never waits. If generation cannot keep up,
 * the UI shows a plain "generating more…" state with Retry — it
 * never repeats a question or fakes one. One AI call per 8
 * questions is the quota cost; there is no per-question call.
 */

import {
  normalizeAnswer,
  repairQuestion,
  sameFactQuestion,
} from "./arenaQuestions";

export type EndlessMode = "survival" | "chill";

export type EndlessQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  /** The concept this question tests — drives weak-spot recycling. */
  concept: string;
  /** True when this is the scheduled new variation of a missed concept. */
  isRecycle?: boolean;
  /** True for the one Boss Challenge question after its milestone drop. */
  isBossChallenge?: boolean;
};

export const ENDLESS_BATCH_SIZE = 8;
export const ENDLESS_PREFETCH_AT = 3;
export const ENDLESS_BASE_XP = 10;
export const ENDLESS_MAX_HEARTS = 3;
export const ENDLESS_START_HEARTS = 3;
export const ENDLESS_MILESTONE_EVERY = 15;
export const ENDLESS_BOOSTER_QUESTIONS = 10;
export const ENDLESS_BOSS_BONUS_XP = 500;
export const ENDLESS_MASCOT_ENERGY_XP = 25;
export const ENDLESS_SHIELD_OVERFLOW_XP = 25;
export const ENDLESS_RECYCLE_MIN_GAP = 3;
export const ENDLESS_RECYCLE_MAX_GAP = 7;

// ---------------------------------------------------------------------------
// Tiers
// ---------------------------------------------------------------------------

export type EndlessTierId = "warmup" | "challenger" | "honors" | "boss";

export type EndlessTier = {
  id: EndlessTierId;
  label: string;
  /** Correct answers needed to reach this tier. */
  minCorrect: number;
  /** 0 unless Boss: 1 at 30–39 correct, 2 at 40–49, … */
  bossLevel: number;
  /** Instruction carried into every generation prompt at this tier. */
  promptGuidance: string;
};

export function tierForCorrect(correct: number): EndlessTier {
  const c = Math.max(0, Math.floor(correct));
  if (c >= 30) {
    const bossLevel = Math.floor((c - 30) / 10) + 1;
    return {
      id: "boss",
      label: bossLevel > 1 ? `Boss ${bossLevel}` : "Boss",
      minCorrect: 30,
      bossLevel,
      promptGuidance:
        `BOSS tier (boss level ${bossLevel}): the hardest questions this topic supports — ` +
        "multi-step reasoning, tricky distractors that catch common misconceptions, " +
        "and combinations of two ideas at once. Still exactly one defensible correct answer." +
        (bossLevel > 1
          ? ` This player has cleared ${bossLevel - 1} boss level(s); make it harder than a first Boss question.`
          : ""),
    };
  }
  if (c >= 20) {
    return {
      id: "honors",
      label: "Honors",
      minCorrect: 20,
      bossLevel: 0,
      promptGuidance:
        "HONORS tier: application and analysis questions — new scenarios the student must " +
        "reason through, not recall. Distractors should be plausible mistakes.",
    };
  }
  if (c >= 10) {
    return {
      id: "challenger",
      label: "Level 2 Challenger",
      minCorrect: 10,
      bossLevel: 0,
      promptGuidance:
        "LEVEL 2 CHALLENGER tier: solid understanding questions — apply the idea to a " +
        "straightforward new example, explain why, or spot the correct use.",
    };
  }
  return {
    id: "warmup",
    label: "Level 1 Warmup",
    minCorrect: 0,
    bossLevel: 0,
    promptGuidance:
      "LEVEL 1 WARMUP tier: friendly foundation questions — core definitions, direct " +
      "recall, and one-step examples. Build confidence; no trick questions.",
  };
}

/** Correct answers until the next tier (null at Boss, where the next
 *  step is the next boss level — also reported, as a number). */
export function correctToNextTier(correct: number): number {
  const c = Math.max(0, Math.floor(correct));
  const nextBoundary = (Math.floor(c / 10) + 1) * 10;
  return nextBoundary - c;
}

// ---------------------------------------------------------------------------
// Streak multiplier
// ---------------------------------------------------------------------------

/** Exact thresholds (streak includes the answer just given). */
export function streakMultiplier(streak: number): number {
  if (streak >= 15) return 5;
  if (streak >= 10) return 3;
  if (streak >= 6) return 2;
  if (streak >= 3) return 1.5;
  return 1;
}

/** coins for one correct answer at this streak (booster doubles after
 *  the multiplier; boss bonus is added flat by the caller). */
export function xpForCorrect(streak: number, boosterActive: boolean): number {
  const xp = ENDLESS_BASE_XP * streakMultiplier(streak);
  return Math.round(boosterActive ? xp * 2 : xp);
}

// ---------------------------------------------------------------------------
// Milestone drops
// ---------------------------------------------------------------------------

export type MilestoneDropId =
  | "xp-booster"
  | "hint-shield"
  | "boss-challenge"
  | "mascot-energy";

export const MILESTONE_ROTATION: MilestoneDropId[] = [
  "xp-booster",
  "hint-shield",
  "boss-challenge",
  "mascot-energy",
];

export const MILESTONE_LABELS: Record<MilestoneDropId, string> = {
  "xp-booster": "2x coins Booster",
  "hint-shield": "Hint Shield",
  "boss-challenge": "Boss Challenge Question",
  "mascot-energy": "Mascot Energy Recharge",
};

/** The drop earned when `answered` hits a multiple of 15, else null. */
export function milestoneDropForAnswered(
  answered: number
): MilestoneDropId | null {
  if (answered <= 0 || answered % ENDLESS_MILESTONE_EVERY !== 0) return null;
  const index = answered / ENDLESS_MILESTONE_EVERY - 1;
  return MILESTONE_ROTATION[index % MILESTONE_ROTATION.length];
}

// ---------------------------------------------------------------------------
// Weak-spot recycling
// ---------------------------------------------------------------------------

export type ConceptTrack = {
  concept: string;
  misses: number;
  status: "shaky" | "mastered";
  /** Answered-count at which the recycle variation becomes due
   *  (the variation is requested for the first batch generated at
   *  or after this point, and served once it arrives). Null when
   *  mastered or when the variation is already queued/served. */
  dueAtAnswered: number | null;
  /** How many recycle variations have been scheduled for it. */
  recyclesScheduled: number;
};

/** Deterministic 3–7 gap from concept + miss count (stable in tests,
 *  varies by concept so two misses in a row don't return together). */
export function recycleGap(concept: string, missCount: number): number {
  const key = `${normalizeAnswer(concept)}#${missCount}`;
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  const span = ENDLESS_RECYCLE_MAX_GAP - ENDLESS_RECYCLE_MIN_GAP + 1;
  return ENDLESS_RECYCLE_MIN_GAP + (hash % span);
}

export function conceptKey(concept: string): string {
  return normalizeAnswer(concept);
}

// ---------------------------------------------------------------------------
// Run state machine
// ---------------------------------------------------------------------------

export type EndlessRunState = {
  mode: EndlessMode;
  phase: "playing" | "ended";
  endReason: "cash-out" | "hearts-out" | null;
  answered: number;
  correct: number;
  streak: number;
  bestStreak: number;
  hearts: number;
  /** Run coins pool — banked once at the end, never per answer. */
  xpPool: number;
  /** Answered questions remaining in the 2x booster window. */
  boosterQuestionsLeft: number;
  /** Held Hint Shield charges (0 or 1). */
  hintShields: number;
  /** A Boss Challenge drop is waiting for the next served question. */
  bossPending: boolean;
  /** Per-concept weak-spot tracking, keyed by conceptKey. */
  concepts: Record<string, ConceptTrack>;
  /** True once bankRun has paid out — the double-bank gate. */
  banked: boolean;
  /** Milestone drops earned this run, in order. */
  dropsEarned: MilestoneDropId[];
};

export function createRun(mode: EndlessMode): EndlessRunState {
  return {
    mode,
    phase: "playing",
    endReason: null,
    answered: 0,
    correct: 0,
    streak: 0,
    bestStreak: 0,
    hearts: mode === "survival" ? ENDLESS_START_HEARTS : 0,
    xpPool: 0,
    boosterQuestionsLeft: 0,
    hintShields: 0,
    bossPending: false,
    concepts: {},
    banked: false,
    dropsEarned: [],
  };
}

export type AnswerEvent =
  | { kind: "xp"; amount: number; multiplier: number; boosted: boolean }
  | { kind: "boss-bonus"; amount: number }
  | { kind: "heart-lost"; heartsLeft: number }
  | { kind: "heart-gained"; hearts: number }
  | { kind: "heart-cap"; hearts: number }
  | { kind: "shield-used" }
  | { kind: "milestone"; drop: MilestoneDropId; note: string }
  | { kind: "tier-up"; tier: EndlessTier }
  | { kind: "recycle-scheduled"; concept: string; dueAtAnswered: number }
  | { kind: "concept-mastered"; concept: string }
  | { kind: "game-over"; reason: "hearts-out" };

export type AnswerResult = {
  state: EndlessRunState;
  events: AnswerEvent[];
  /** coins this single answer added to the pool (incl. boss bonus and
   *  any milestone coins paid by this answer). */
  xpEarned: number;
};

/**
 * Apply one answered question. Pure: returns a new state.
 * `question.isBossChallenge` marks the Boss Challenge question;
 * `question.isRecycle` marks a scheduled weak-spot variation.
 */
export function applyAnswer(
  prev: EndlessRunState,
  question: EndlessQuestion,
  wasCorrect: boolean
): AnswerResult {
  if (prev.phase !== "playing") {
    return { state: prev, events: [], xpEarned: 0 };
  }
  const events: AnswerEvent[] = [];
  const state: EndlessRunState = {
    ...prev,
    concepts: { ...prev.concepts },
    dropsEarned: [...prev.dropsEarned],
  };
  let xpEarned = 0;
  const tierBefore = tierForCorrect(prev.correct);
  const boosterActive = state.boosterQuestionsLeft > 0;

  state.answered += 1;
  // The booster window counts answered questions, right or wrong.
  if (state.boosterQuestionsLeft > 0) state.boosterQuestionsLeft -= 1;

  const key = conceptKey(question.concept || "general");
  const track = state.concepts[key]
    ? { ...state.concepts[key] }
    : null;

  if (wasCorrect) {
    state.correct += 1;
    state.streak += 1;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    const mult = streakMultiplier(state.streak);
    const xp = xpForCorrect(state.streak, boosterActive);
    state.xpPool += xp;
    xpEarned += xp;
    events.push({ kind: "xp", amount: xp, multiplier: mult, boosted: boosterActive });
    if (question.isBossChallenge) {
      state.xpPool += ENDLESS_BOSS_BONUS_XP;
      xpEarned += ENDLESS_BOSS_BONUS_XP;
      events.push({ kind: "boss-bonus", amount: ENDLESS_BOSS_BONUS_XP });
    }
    // Survival heart refill: streak reaches a multiple of 10.
    if (state.mode === "survival" && state.streak % 10 === 0) {
      if (state.hearts < ENDLESS_MAX_HEARTS) {
        state.hearts += 1;
        events.push({ kind: "heart-gained", hearts: state.hearts });
      } else {
        events.push({ kind: "heart-cap", hearts: state.hearts });
      }
    }
    // Mastery is proven only by the recycle variation.
    if (question.isRecycle && track && track.status === "shaky") {
      track.status = "mastered";
      track.dueAtAnswered = null;
      state.concepts[key] = track;
      events.push({ kind: "concept-mastered", concept: track.concept });
    }
    const tierAfter = tierForCorrect(state.correct);
    if (
      tierAfter.id !== tierBefore.id ||
      tierAfter.bossLevel !== tierBefore.bossLevel
    ) {
      events.push({ kind: "tier-up", tier: tierAfter });
    }
  } else {
    // Wrong answer. Hint Shield absorbs heart loss + streak reset.
    if (state.hintShields > 0) {
      state.hintShields -= 1;
      events.push({ kind: "shield-used" });
    } else {
      state.streak = 0;
      if (state.mode === "survival") {
        state.hearts = Math.max(0, state.hearts - 1);
        events.push({ kind: "heart-lost", heartsLeft: state.hearts });
      }
    }
    // Schedule (or reschedule) the weak-spot recycle variation.
    const misses = (track?.misses ?? 0) + 1;
    const dueAtAnswered = state.answered + recycleGap(question.concept, misses);
    const nextTrack: ConceptTrack = {
      concept: track?.concept ?? (question.concept || "General"),
      misses,
      status: "shaky",
      dueAtAnswered,
      recyclesScheduled: (track?.recyclesScheduled ?? 0) + 1,
    };
    state.concepts[key] = nextTrack;
    events.push({
      kind: "recycle-scheduled",
      concept: nextTrack.concept,
      dueAtAnswered,
    });
  }

  // Mystery Milestone Drop every 15 answered — granted after the
  // answer that reached the milestone, so a booster never doubles
  // the milestone answer itself.
  const drop = milestoneDropForAnswered(state.answered);
  if (drop) {
    state.dropsEarned.push(drop);
    let note = "";
    if (drop === "xp-booster") {
      state.boosterQuestionsLeft = ENDLESS_BOOSTER_QUESTIONS;
      note = `Next ${ENDLESS_BOOSTER_QUESTIONS} questions earn double coins.`;
    } else if (drop === "hint-shield") {
      if (state.hintShields >= 1) {
        state.xpPool += ENDLESS_SHIELD_OVERFLOW_XP;
        xpEarned += ENDLESS_SHIELD_OVERFLOW_XP;
        note = `You already hold a Hint Shield, so it converted to +${ENDLESS_SHIELD_OVERFLOW_XP} coins.`;
      } else {
        state.hintShields = 1;
        note = "Your next wrong answer costs no heart and keeps your streak.";
      }
    } else if (drop === "boss-challenge") {
      state.bossPending = true;
      note = `The next question is a Boss Challenge — get it right for +${ENDLESS_BOSS_BONUS_XP} bonus coins.`;
    } else {
      state.xpPool += ENDLESS_MASCOT_ENERGY_XP;
      xpEarned += ENDLESS_MASCOT_ENERGY_XP;
      note = `+${ENDLESS_MASCOT_ENERGY_XP} coins — mascot energy is coins here (there is no separate energy meter).`;
    }
    events.push({ kind: "milestone", drop, note });
  }

  if (state.mode === "survival" && state.hearts <= 0) {
    state.phase = "ended";
    state.endReason = "hearts-out";
    events.push({ kind: "game-over", reason: "hearts-out" });
  }

  return { state, events, xpEarned };
}

/** Cash Out & End Run — the only voluntary end. */
export function cashOut(prev: EndlessRunState): EndlessRunState {
  if (prev.phase !== "playing") return prev;
  return { ...prev, phase: "ended", endReason: "cash-out" };
}

/**
 * The once-only banking gate: returns the payout exactly once for an
 * ended run, then null forever after. The component passes the
 * payout to lib/activity.ts bankEndlessRunXp (real coins credit) and
 * persists the run row; a double-tap or remount can never re-pay.
 */
export function bankRun(
  prev: EndlessRunState
): { state: EndlessRunState; payout: RunSummary } | null {
  if (prev.phase !== "ended" || prev.banked) return null;
  return {
    state: { ...prev, banked: true },
    payout: summarizeRun(prev),
  };
}

export type RunSummary = {
  mode: EndlessMode;
  endReason: "cash-out" | "hearts-out";
  answered: number;
  correct: number;
  accuracy: number;
  bestStreak: number;
  tierLabel: string;
  xp: number;
  masteredConcepts: string[];
  shakyConcepts: string[];
  dropsEarned: MilestoneDropId[];
};

export function summarizeRun(state: EndlessRunState): RunSummary {
  const tracks = Object.values(state.concepts);
  return {
    mode: state.mode,
    endReason: state.endReason ?? "cash-out",
    answered: state.answered,
    correct: state.correct,
    accuracy: state.answered > 0 ? state.correct / state.answered : 0,
    bestStreak: state.bestStreak,
    tierLabel: tierForCorrect(state.correct).label,
    xp: state.xpPool,
    masteredConcepts: tracks
      .filter((t) => t.status === "mastered")
      .map((t) => t.concept),
    shakyConcepts: tracks
      .filter((t) => t.status === "shaky")
      .map((t) => t.concept),
    dropsEarned: [...state.dropsEarned],
  };
}

/** Concepts whose recycle variation is due at the current answered
 *  count (requested in the next generated batch). */
export function dueRecycleConcepts(state: EndlessRunState): ConceptTrack[] {
  return Object.values(state.concepts)
    .filter(
      (t) =>
        t.status === "shaky" &&
        t.dueAtAnswered !== null &&
        t.dueAtAnswered <= state.answered + ENDLESS_BATCH_SIZE
    )
    .sort((a, b) => (a.dueAtAnswered ?? 0) - (b.dueAtAnswered ?? 0));
}

/** Mark due concepts as requested (their variation is in flight /
 *  queued) so the next batch does not request them again. If the
 *  variation never arrives (generation failure), the component
 *  calls releaseRecycleRequests to make them due again. */
export function markRecyclesRequested(
  prev: EndlessRunState,
  concepts: string[]
): EndlessRunState {
  if (concepts.length === 0) return prev;
  const next = { ...prev, concepts: { ...prev.concepts } };
  for (const concept of concepts) {
    const key = conceptKey(concept);
    const track = next.concepts[key];
    if (track && track.status === "shaky") {
      next.concepts[key] = { ...track, dueAtAnswered: null };
    }
  }
  return next;
}

export function releaseRecycleRequests(
  prev: EndlessRunState,
  concepts: string[]
): EndlessRunState {
  if (concepts.length === 0) return prev;
  const next = { ...prev, concepts: { ...prev.concepts } };
  for (const concept of concepts) {
    const key = conceptKey(concept);
    const track = next.concepts[key];
    if (track && track.status === "shaky" && track.dueAtAnswered === null) {
      next.concepts[key] = { ...track, dueAtAnswered: prev.answered };
    }
  }
  return next;
}

// ---------------------------------------------------------------------------
// Dedupe + batch acceptance (client-side, against the whole run)
// ---------------------------------------------------------------------------

export type SeenQuestions = {
  /** Normalized question texts already served/queued this run. */
  texts: Set<string>;
  /** Raw texts, for same-fact comparison. */
  rawTexts: string[];
};

export function emptySeen(): SeenQuestions {
  return { texts: new Set(), rawTexts: [] };
}

/**
 * Validate + dedupe one generated batch against everything this run
 * has already seen. Returns the accepted questions (answer keys
 * repaired/validated by repairQuestion; untrustworthy ones dropped)
 * and the updated seen set. Recycle variations may test the same
 * concept/fact again but never with identical normalized text.
 */
export function acceptBatch(
  incoming: EndlessQuestion[],
  seen: SeenQuestions
): { accepted: EndlessQuestion[]; seen: SeenQuestions; rejected: number } {
  const texts = new Set(seen.texts);
  const rawTexts = [...seen.rawTexts];
  const accepted: EndlessQuestion[] = [];
  let rejected = 0;
  for (const raw of incoming ?? []) {
    const repaired = repairQuestion(raw);
    if (!repaired) {
      rejected += 1;
      continue;
    }
    const q: EndlessQuestion = {
      ...raw,
      question: repaired.question.trim(),
      options: repaired.options,
      correctAnswer: repaired.correctAnswer,
      explanation: (raw.explanation ?? "").trim(),
      concept: (raw.concept ?? "").trim() || "General",
    };
    if (!q.explanation) {
      // No explanation = no quick reveal worth showing; treat as a
      // bad generation and let the batch refill instead.
      rejected += 1;
      continue;
    }
    const key = normalizeAnswer(q.question);
    if (!key || texts.has(key)) {
      rejected += 1;
      continue;
    }
    if (!q.isRecycle) {
      let sameFact = false;
      for (const prior of rawTexts) {
        if (sameFactQuestion(prior, q.question)) {
          sameFact = true;
          break;
        }
      }
      if (sameFact) {
        rejected += 1;
        continue;
      }
    }
    texts.add(key);
    rawTexts.push(q.question);
    accepted.push(q);
  }
  return { accepted, seen: { texts, rawTexts }, rejected };
}

/** Prefetch rule: keep the queue ahead of the player. */
export function shouldPrefetch(
  queueLength: number,
  fetchInFlight: boolean,
  phase: EndlessRunState["phase"]
): boolean {
  return phase === "playing" && !fetchInFlight && queueLength <= ENDLESS_PREFETCH_AT;
}

// ---------------------------------------------------------------------------
// Batch request building (shared shape with the API route)
// ---------------------------------------------------------------------------

export type EndlessBatchRequest = {
  topic: string;
  sourceText: string;
  sourceKind: "topic" | "guide" | "flashcards" | "notes";
  count: number;
  tierId: EndlessTierId;
  tierLabel: string;
  bossLevel: number;
  bossPending: boolean;
  /** Concepts to return as NEW variations in this batch. */
  recycleConcepts: string[];
  /** Question texts already used this run (avoid list, capped). */
  avoidQuestions: string[];
  ageTier?: string;
  /** 0 for the first successful batch of a run — the route counts
   *  ONE Arena game against the Free plan cap per run, not per batch. */
  batchIndex?: number;
};

export const ENDLESS_AVOID_CAP = 60;
export const ENDLESS_SOURCE_CAP = 12000;

export function buildBatchRequest(args: {
  state: EndlessRunState;
  topic: string;
  sourceText?: string;
  sourceKind: EndlessBatchRequest["sourceKind"];
  seen: SeenQuestions;
  ageTier?: string;
  count?: number;
  batchIndex?: number;
}): EndlessBatchRequest {
  const tier = tierForCorrect(args.state.correct);
  return {
    topic: args.topic.trim().slice(0, 300),
    sourceText: (args.sourceText ?? "").slice(0, ENDLESS_SOURCE_CAP),
    sourceKind: args.sourceKind,
    count: Math.max(1, Math.min(10, args.count ?? ENDLESS_BATCH_SIZE)),
    tierId: tier.id,
    tierLabel: tier.label,
    bossLevel: tier.bossLevel,
    bossPending: args.state.bossPending,
    recycleConcepts: dueRecycleConcepts(args.state)
      .slice(0, 3)
      .map((t) => t.concept),
    avoidQuestions: args.seen.rawTexts
      .slice(-ENDLESS_AVOID_CAP)
      .map((q) => q.slice(0, 240)),
    ageTier: args.ageTier,
    batchIndex: Math.max(0, Math.floor(args.batchIndex ?? 0) || 0),
  };
}

/**
 * One batch round-trip with an injected fetcher (mocked in tests,
 * real fetch in the component). Measures latency so the UI/report
 * can state real batch timing instead of guessing.
 */
export async function fetchBatchWithTiming(
  request: EndlessBatchRequest,
  fetcher: (req: EndlessBatchRequest) => Promise<EndlessQuestion[]>,
  seen: SeenQuestions,
  now: () => number = () => Date.now()
): Promise<{
  accepted: EndlessQuestion[];
  seen: SeenQuestions;
  rejected: number;
  latencyMs: number;
}> {
  const started = now();
  const incoming = await fetcher(request);
  const latencyMs = Math.max(0, now() - started);
  const { accepted, seen: nextSeen, rejected } = acceptBatch(incoming, seen);
  return { accepted, seen: nextSeen, rejected, latencyMs };
}

// ---------------------------------------------------------------------------
// Personal best + leaderboard (real rows only)
// ---------------------------------------------------------------------------

export type EndlessRunRow = {
  id?: string;
  user_id: string;
  display_name?: string | null;
  mode: EndlessMode;
  topic: string;
  questions_answered: number;
  questions_correct: number;
  best_streak: number;
  xp_earned: number;
  tier_label: string;
  end_reason: "cash-out" | "hearts-out";
  created_at?: string;
};

export type LeaderboardEntry = {
  userId: string;
  displayName: string;
  /** Most questions in one run — the ranking metric. */
  bestQuestions: number;
  bestStreak: number;
  accuracy: number;
  runs: number;
  isSelf: boolean;
};

/**
 * School & Friends leaderboard from REAL run rows only: one entry
 * per person (their best run by questions, ties broken by accuracy
 * then best streak), ranked by most questions in one run. Callers
 * pass only rows already scoped to self + accepted friends +
 * same-school members (RLS enforces the same scope server-side);
 * `scopeUserIds`, when given, is applied again here as a belt-and-
 * braces filter. Names pass through the caller's name filter.
 */
export function orderLeaderboard(
  rows: EndlessRunRow[],
  opts: {
    selfUserId: string | null;
    scopeUserIds?: Set<string> | null;
    nameFilter?: (raw: string) => string;
    limit?: number;
  }
): LeaderboardEntry[] {
  const byUser = new Map<string, EndlessRunRow[]>();
  for (const row of rows ?? []) {
    if (!row || typeof row.user_id !== "string") continue;
    if (opts.scopeUserIds && !opts.scopeUserIds.has(row.user_id)) continue;
    if (!Number.isFinite(row.questions_answered) || row.questions_answered <= 0) {
      continue;
    }
    const list = byUser.get(row.user_id) ?? [];
    list.push(row);
    byUser.set(row.user_id, list);
  }
  const entries: LeaderboardEntry[] = [];
  for (const [userId, userRows] of byUser) {
    const best = [...userRows].sort((a, b) => {
      if (b.questions_answered !== a.questions_answered) {
        return b.questions_answered - a.questions_answered;
      }
      const accA = a.questions_answered ? a.questions_correct / a.questions_answered : 0;
      const accB = b.questions_answered ? b.questions_correct / b.questions_answered : 0;
      if (accB !== accA) return accB - accA;
      return b.best_streak - a.best_streak;
    })[0];
    const rawName =
      (best.display_name ?? "").trim() ||
      (userId === opts.selfUserId ? "You" : "StudySMART student");
    entries.push({
      userId,
      displayName: opts.nameFilter ? opts.nameFilter(rawName) : rawName,
      bestQuestions: best.questions_answered,
      bestStreak: Math.max(...userRows.map((r) => r.best_streak || 0)),
      accuracy: best.questions_answered
        ? best.questions_correct / best.questions_answered
        : 0,
      runs: userRows.length,
      isSelf: userId === opts.selfUserId,
    });
  }
  entries.sort((a, b) => {
    if (b.bestQuestions !== a.bestQuestions) return b.bestQuestions - a.bestQuestions;
    if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
    return b.bestStreak - a.bestStreak;
  });
  return entries.slice(0, opts.limit ?? 20);
}

export type PersonalBest = {
  bestStreak: number;
  mostQuestions: number;
  bestXp: number;
  runs: number;
};

export function personalBestFromRows(
  rows: EndlessRunRow[],
  userId: string
): PersonalBest | null {
  const mine = (rows ?? []).filter((r) => r.user_id === userId);
  if (mine.length === 0) return null;
  return {
    bestStreak: Math.max(...mine.map((r) => r.best_streak || 0)),
    mostQuestions: Math.max(...mine.map((r) => r.questions_answered || 0)),
    bestXp: Math.max(...mine.map((r) => r.xp_earned || 0)),
    runs: mine.length,
  };
}

/** Merge a local (signed-out / pre-migration) best with a fresh run. */
export function mergeLocalBest(
  prev: PersonalBest | null,
  summary: RunSummary
): PersonalBest {
  return {
    bestStreak: Math.max(prev?.bestStreak ?? 0, summary.bestStreak),
    mostQuestions: Math.max(prev?.mostQuestions ?? 0, summary.answered),
    bestXp: Math.max(prev?.bestXp ?? 0, summary.xp),
    runs: (prev?.runs ?? 0) + 1,
  };
}

// ---------------------------------------------------------------------------
// Generation prompt (used by app/api/infinite-practice; pure + tested)
// ---------------------------------------------------------------------------

/** Tier guidance reconstructed from a batch request's tier fields. */
export function tierGuidanceForRequest(req: {
  tierId: EndlessTierId;
  bossLevel: number;
}): string {
  const correctEquivalent =
    req.tierId === "boss"
      ? 30 + Math.max(0, req.bossLevel - 1) * 10
      : req.tierId === "honors"
        ? 20
        : req.tierId === "challenger"
          ? 10
          : 0;
  return tierForCorrect(correctEquivalent).promptGuidance;
}

export function buildEndlessBatchPrompt(
  req: EndlessBatchRequest,
  ageTierNote: string
): { system: string; user: string } {
  const sourceNote =
    req.sourceText.trim().length > 0
      ? `Base every question ONLY on this material (${req.sourceKind}):\n"""\n${req.sourceText.slice(0, ENDLESS_SOURCE_CAP)}\n"""\nNever invent facts beyond it. `
      : `Topic: "${req.topic}". Stay strictly on this topic and never invent facts. `;
  const recycleNote =
    req.recycleConcepts.length > 0
      ? `WEAK-SPOT RECYCLES: the student previously missed these concepts: ${req.recycleConcepts
          .map((c) => `"${c}"`)
          .join(", ")}. Include exactly one NEW variation question per listed concept ` +
        `(different numbers, names, or scenario — never the same wording as any avoided question), ` +
        `set its concept field to that exact concept name and isRecycle to true. ` +
        `All other questions have isRecycle false and test other concepts. `
      : `Every question has isRecycle false. `;
  const bossNote = req.bossPending
    ? `The FIRST question is a Boss Challenge question: make it the hardest in the batch ` +
      `(multi-step, misconception-catching distractors) while keeping exactly one defensible answer. `
    : ``;
  const avoidNote =
    req.avoidQuestions.length > 0
      ? `Do NOT repeat or closely paraphrase any of these already-used questions: ${req.avoidQuestions
          .map((q) => `"${q}"`)
          .join("; ")}. `
      : ``;
  const system =
    `You write multiple-choice questions for Infinite Practice Endless Mode in Battle Arena. ` +
    `${ageTierNote} Current difficulty: ${req.tierLabel}. ${tierGuidanceForRequest(req)} ` +
    sourceNote +
    recycleNote +
    bossNote +
    avoidNote +
    `Write exactly ${req.count} questions. Each question: question, options (exactly 4), ` +
    `correctAnswer (must be EXACTLY one of the options, character for character), ` +
    `explanation (one or two sentences saying why the correct answer is right), ` +
    `concept (the single concept it tests, 2–5 words), isRecycle. ` +
    `Vary the concepts across the batch. Format maths plainly (x^2, 1/2, sqrt(9)) so it renders cleanly. ` +
    `Every question must have exactly one defensible correct answer — if a question could have two, rewrite it.`;
  return {
    system,
    user: `Write the next ${req.count} Infinite Practice questions now.`,
  };
}
