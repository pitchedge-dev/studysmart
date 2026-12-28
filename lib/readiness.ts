/**
 * Test Readiness Meter (Batch 4, B1) — pure math.
 *
 * A live 0–100% readiness score at the top of every guide, computed
 * only from real measured progress: modules completed, practice
 * questions answered (and how many were right), Brain Dump entries,
 * and the guide's finishing-section checkpoints. Nothing is guessed:
 * with no activity the meter honestly says 0% and explains what to
 * do first.
 */

export type ReadinessInputs = {
  /** Total study modules in the guide's day-by-day plan. */
  totalModules: number;
  /** Modules the student has finished. */
  modulesDone: number;
  /** Practice questions answered across the guide. */
  questionsAnswered: number;
  /** Of those, how many were right on the first try. */
  questionsCorrect: number;
  /**
   * Scored questions answered — `questionsAnswered` minus the
   * curveball attempts. Curveballs are try-it-yourself: revealing
   * the answer counts as attempting one (so they belong in
   * `questionsAnswered` and in the coverage denominator), but they
   * are never scored right or wrong (so they must NOT be in the
   * accuracy denominator). Wave 21 Job B: without this the
   * accuracy read `correct / answered` and a student who answered
   * every scored question right and tried both curveballs scored
   * 28/30 = 93% accuracy — a permanent cap no amount of studying
   * could lift, the same "2 wrong" the Wave 20 fix removed from
   * "Your progress". Optional for backward compatibility: when
   * omitted, accuracy falls back to `questionsAnswered`.
   */
  questionsScoredAnswered?: number;
  /** Total practice questions the guide offers (0 = unknown). */
  questionsTotal: number;
  /** Brain Dump entries the student wrote (60-second canvases). */
  brainDumps: number;
  /** Section checkpoints passed (from SectionCheckpoint). */
  checkpointsPassed: number;
  /** Total section checkpoints in the guide (0 = none). */
  checkpointsTotal: number;
  /**
   * Graded Final Test bonus points ON TOP of the "Section
   * checkpoints" part (Wave 32 Job C — lib/guideProgress.ts
   * checkpointTotals' finalTestBonus). The final test earns its
   * own points instead of being mixed into the section ratio:
   * mixing let a 15/16 final test drag a perfect 15/15 down to
   * 14 pts (Dec 10 re-test). Optional: 0 when no final test has
   * been taken (the old behaviour).
   */
  checkpointsBonus?: number;
  /**
   * How many bonus points the final test can add at most (Wave
   * 32 Job C — checkpointTotals' finalTestMax: 15 once a final
   * test result exists, else 0). Widens the part's max so the
   * meter reads "29 / 30 pts" after a 15/16 final test on a
   * 15/15 guide, never "29 / 15 pts".
   */
  checkpointsBonusMax?: number;
  /**
   * End-of-section Confidence Pulse taps (Wave 43 Job E —
   * lib/studySignals.ts): how many sections the student marked
   * Still confused / Getting it / Mastered, and how many sections
   * the guide has. Optional: omitted or zero pulsed = the meter is
   * exactly the pre-pulse formula (honest baseline, no invented
   * confidence).
   */
  confidencePulses?: {
    confused: number;
    getting: number;
    mastered: number;
    /** Total sections that could be pulsed (0 = unknown). */
    totalSections: number;
  };
  /**
   * Latest AI-graded Brain Dump score 0–100 for this guide, when a
   * real grade exists (Wave 43 Job E). Blends into the Brain Dump
   * part: doing dumps earns half, the graded recall earns the rest.
   * Omitted = count-only, as before.
   */
  brainDumpGradeScore?: number | null;
};

export type ReadinessResult = {
  /** 0–100, rounded. */
  score: number;
  /** Predicted letter grade at this readiness. */
  predictedGrade: string;
  /** What moves the score most right now. */
  nextStep: string;
  /** Per-part breakdown, for the meter's detail view. Each part is
   *  scored in readiness points (unit "pts") out of 100 — NOT a
   *  count of questions, modules or dumps, even when the part is
   *  named after one. Wave 20 Job B: the Dec 8 re-test read
   *  "Practice questions 0/35" as 0 of 35 questions; the unit is
   *  carried here so the UI can never render the numbers bare. */
  parts: Array<{ label: string; earned: number; max: number; unit: "pts" }>;
};

/** Letter grade from a readiness score (standard 90/80/70/60 bands). */
export function predictedGradeFor(score: number): string {
  if (score >= 97) return "A+";
  if (score >= 93) return "A";
  if (score >= 90) return "A−";
  if (score >= 87) return "B+";
  if (score >= 83) return "B";
  if (score >= 80) return "B−";
  if (score >= 77) return "C+";
  if (score >= 73) return "C";
  if (score >= 70) return "C−";
  if (score >= 67) return "D+";
  if (score >= 63) return "D";
  if (score >= 60) return "D−";
  return "F";
}

export function computeReadiness(input: ReadinessInputs): ReadinessResult {
  const parts: Array<{ label: string; earned: number; max: number; unit: "pts" }> = [];

  // Modules: 35 points, proportional to completion.
  const modulePart = input.totalModules > 0
    ? (Math.min(input.modulesDone, input.totalModules) / input.totalModules) * 35
    : 0;
  parts.push({ label: "Study modules", earned: modulePart, max: 35, unit: "pts" });

  // Practice accuracy: 35 points. Answering earns up to half; getting
  // them right earns the rest — so guessing through everything caps
  // at ~17/35 and the meter says so. Accuracy divides by the SCORED
  // questions answered (see questionsScoredAnswered above): the
  // curveball attempts in `questionsAnswered` are never right or
  // wrong, so they must not drag accuracy down.
  let practicePart = 0;
  const scoredAnswered = input.questionsScoredAnswered ?? input.questionsAnswered;
  if (input.questionsTotal > 0 && input.questionsAnswered > 0) {
    const coverage = Math.min(input.questionsAnswered, input.questionsTotal) / input.questionsTotal;
    const accuracy = input.questionsCorrect / Math.max(1, scoredAnswered);
    practicePart = coverage * 17.5 + coverage * accuracy * 17.5;
  } else if (input.questionsAnswered > 0) {
    const accuracy = input.questionsCorrect / Math.max(1, scoredAnswered);
    practicePart = 17.5 + accuracy * 17.5;
  }
  parts.push({ label: "Practice questions", earned: practicePart, max: 35, unit: "pts" });

  // Brain Dump recall: 15 points, one dump ≈ 5, capped at 3 dumps.
  // Wave 43 Job E: when a real AI grade exists for this guide, the
  // part blends effort and measured recall — half from dumps done,
  // half from the graded score — so a dump that covered 40% of the
  // guide no longer earns the same as one that covered 95%.
  let dumpPart = Math.min(input.brainDumps, 3) * 5;
  if (
    typeof input.brainDumpGradeScore === "number" &&
    Number.isFinite(input.brainDumpGradeScore) &&
    input.brainDumps > 0
  ) {
    const grade = Math.max(0, Math.min(100, input.brainDumpGradeScore)) / 100;
    dumpPart = Math.min(input.brainDumps, 3) * 2.5 + grade * 7.5;
  }
  parts.push({ label: "Brain Dump recall", earned: dumpPart, max: 15, unit: "pts" });

  // Section checkpoints: 15 points, proportional (0/15 when the
  // guide has no checkpoints — the meter says so in the detail).
  // Wave 32 Job C: the Graded Final Test's points ADD on top
  // (checkpointsBonus) instead of being mixed into this ratio —
  // mixing let a 15/16 final test drag a perfect 15/15 down to
  // 14 pts (Dec 10 re-test). The part's max widens by
  // checkpointsBonusMax (15 once a final test exists), so the
  // meter reads "29 / 30 pts" after a 15/16 final test on a
  // 15/15 guide.
  const checkpointBase = input.checkpointsTotal > 0
    ? (Math.min(input.checkpointsPassed, input.checkpointsTotal) / input.checkpointsTotal) * 15
    : 0;
  const checkpointPart = checkpointBase + Math.max(0, input.checkpointsBonus ?? 0);
  parts.push({ label: "Section checkpoints", earned: checkpointPart, max: 15 + Math.max(0, input.checkpointsBonusMax ?? 0), unit: "pts" });

  // Confidence Pulse (Wave 43 Job E): the student's own end-of-
  // section taps are a real signal, so they earn a share of the
  // meter — but only in proportion to coverage. The pulse part is
  // worth up to 10 of the 100 points, scaled by pulsed/total
  // sections (one tap on a 5-module guide moves the gauge a little;
  // pulsing every section moves it the full 10). Inside the part,
  // Mastered = 1, Getting it = 0.5, Still confused = 0, averaged
  // over pulsed sections. The measured parts above scale down by
  // the same share so the parts still sum to 100. No pulses: this
  // block does nothing and the formula is byte-for-byte the old
  // one — confidence is never invented.
  const pulses = input.confidencePulses;
  const pulsed = pulses
    ? Math.max(0, pulses.confused) + Math.max(0, pulses.getting) + Math.max(0, pulses.mastered)
    : 0;
  if (pulses && pulsed > 0) {
    const coverage =
      pulses.totalSections > 0
        ? Math.min(1, pulsed / pulses.totalSections)
        : 1;
    const pulseMax = 10 * coverage;
    const pulseRatio =
      (Math.max(0, pulses.mastered) + 0.5 * Math.max(0, pulses.getting)) / pulsed;
    const scale = (100 - pulseMax) / 100;
    for (const part of parts) {
      part.earned *= scale;
      part.max = Math.round(part.max * scale * 10) / 10;
    }
    parts.push({
      label: "Confidence pulse",
      earned: pulseMax * pulseRatio,
      max: Math.round(pulseMax * 10) / 10,
      unit: "pts",
    });
  }

  const totalMax = parts.reduce((s, p) => s + p.max, 0);
  if (totalMax > 100) { const k = 100 / totalMax; for (const part of parts) { part.earned *= k; part.max = Math.round(part.max * k * 10) / 10; } }
  const raw = parts.reduce((s, p) => s + p.earned, 0);
  const score = Math.max(0, Math.min(100, Math.round(raw)));

  let nextStep: string;
  if (score >= 90) {
    nextStep = "You're test-ready — do one final Brain Dump, then rest.";
  } else if (pulses && pulses.confused > 0) {
    // Wave 43 Job E: a Still-confused tap is the student naming
    // their own gap — it outranks the generic guidance.
    nextStep = `Revisit the ${pulses.confused} section${pulses.confused === 1 ? "" : "s"} you marked Still confused — that's your fastest gain.`;
  } else if (modulePart < 35) {
    nextStep = "Finish the next study module — modules are the biggest chunk of readiness.";
  } else if (practicePart < 35) {
    nextStep = "Answer more practice questions — and review the ones you missed.";
  } else if (dumpPart < 15) {
    nextStep = "Do a 60-second Brain Dump — writing it from memory locks it in.";
  } else if (checkpointPart < 15) {
    nextStep = "Pass the remaining section checkpoints to close the gaps.";
  } else {
    nextStep = "Keep practising — accuracy on the questions you still miss is what lifts you now.";
  }

  return { score, predictedGrade: predictedGradeFor(score), nextStep, parts };
}

/**
 * 3-Level Hint Ladder (Batch 4, B1) — pure state.
 * Hint 1 Nudge → Hint 2 Formula/Rule → Hint 3 First Step. The ladder
 * never hands over the full answer; the final step still leaves the
 * student to finish it.
 */
export type HintLevel = 0 | 1 | 2 | 3;

export type HintLadderState = {
  level: HintLevel;
  /** True once all three hints are revealed. */
  exhausted: boolean;
};

/** Advance one rung. Returns the new state (idempotent at level 3). */
export function revealNextHint(state: HintLadderState): HintLadderState {
  if (state.level >= 3) return { level: 3, exhausted: true };
  const level = (state.level + 1) as HintLevel;
  return { level, exhausted: level === 3 };
}

/** How much of the answer a hint level may reveal — the UI enforces
 *  this: level 1 is a nudge, level 2 names the rule, level 3 shows
 *  the first step only. */
export const HINT_LEVEL_LABELS: Record<1 | 2 | 3, string> = {
  1: "Hint 1 — Nudge",
  2: "Hint 2 — Formula / Rule",
  3: "Hint 3 — First Step",
};

/** coins for solving a question unaided vs after hints: hints cost coins,
 *  so the ladder is a help, not a shortcut. */
export function xpForHintLevel(level: HintLevel, baseXp = 10): number {
  return Math.max(2, baseXp - level * 2);
}
