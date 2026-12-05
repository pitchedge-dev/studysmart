/**
 * StudySMART Brain — master dispatcher (Dec 5 refinement).
 *
 * ONE overall site AI that decides, per request, whether the EASY or
 * COMPLEX version of a service runs:
 *
 *  - EASY: small / fast / cheap model, short outputs, no heavy
 *    reasoning. For small jobs only.
 *  - COMPLEX: full-capability version — biggest model, multimodal,
 *    multi-step reasoning. For everything that matters.
 *
 * ROUTING RULES (the user's rules, in order):
 *  1. Study-guide generation is ALWAYS Complex.
 *  2. Homework Help is ALWAYS Complex (tutor chat, homework sub-tools,
 *     guide extras).
 *  3. One-question checks and similarly small jobs (MCQ grading, a
 *     hint nudge, a short factual lookup) go to Easy.
 *  4. Anything with an image, audio, essay grading, multi-step
 *     reasoning, or a long input goes to Complex.
 *  5. Everything else: decided by input length + task type + whether
 *     the request needs vision / audio / multi-step reasoning.
 *
 * THE DISPATCHER ITSELF IS CHEAP AND FAST: it is purely rule-based
 * (a deterministic score, computed synchronously, no provider call).
 * A model call on the routing path would make the dispatcher itself
 * a bottleneck and a failure point — the one thing it must never be.
 * Ambiguous cases are resolved by the score (the tiebreaker), not by
 * another model. The score and the rule that fired are returned with
 * every decision, so routing is auditable.
 */

import type { AiServiceId } from "./services";

export type ServiceTier = "easy" | "complex";

export type DispatchInput = {
  /** The service the request is for. */
  serviceId: AiServiceId;
  /** Short task kind when the caller knows it (e.g. "single-question-check"). Free-form — any string; the known kinds are listed in DispatchTaskKind. */
  taskKind?: string;
  /** Approximate input length in characters (prompt + supplied material). */
  inputLength?: number;
  /** True when the request carries an image. */
  hasImage?: boolean;
  /** True when the request carries audio. */
  hasAudio?: boolean;
  /** True when the task needs multi-step reasoning. */
  needsMultiStep?: boolean;
  /** True when the request is essay grading. */
  isEssayGrading?: boolean;
};

export type DispatchTaskKind =
  | "single-question-check"
  | "mcq-grading"
  | "hint-nudge"
  | "short-lookup"
  | "guide-generation"
  | "essay-grading"
  | "homework-help"
  | "other";

export type DispatchDecision = {
  tier: ServiceTier;
  serviceId: AiServiceId;
  /** 0–100: higher means the request looks more complex. */
  score: number;
  /** Which rule fired, in plain words. */
  reason: string;
};

/** Services the user says are ALWAYS Complex, whatever the input. */
export const ALWAYS_COMPLEX_SERVICES: AiServiceId[] = [
  "guide-generation",
  "tutor-chat",
  "homework-tools",
  "guide-extras",
  "music",
  "video-explainer",
  "syllabus-scan",
  "snap-to-solve",
  "transcribe",
  "teacher-material",
  "arena-generation",
  "video-summary",
];

/** Small-job task kinds that go to Easy when nothing else forces Complex. */
const SMALL_JOB_KINDS: string[] = [
  "single-question-check",
  "mcq-grading",
  "hint-nudge",
  "short-lookup",
];

/** Above this input length, a request is long enough to need Complex. */
export const LONG_INPUT_CHARS = 1500;

/** Score at/above which the dispatcher picks Complex. */
export const COMPLEX_SCORE_THRESHOLD = 50;

/**
 * Score the request's complexity (0–100, deterministic, no model):
 * the length gradient does the work — about 1 point per 25 input
 * characters (500 chars ≈ 20, 1250 ≈ 50, 1500+ ≈ 60) — plus +40
 * image/audio, +25 multi-step, +20 essay grading, +10 when the task
 * kind is a known heavy kind (guide generation / homework help),
 * −20 when it is a known small job. The score is the tiebreaker for
 * everything the hard rules do not decide, so a long-but-not-huge
 * input (1000–1500 chars) lands on the right side of the threshold
 * by its length instead of by luck.
 */
export function complexityScore(input: DispatchInput): number {
  let score = 0;
  const length = input.inputLength ?? 0;
  score += Math.min(60, Math.floor(length / 25));
  if (input.hasImage || input.hasAudio) score += 40;
  if (input.needsMultiStep) score += 25;
  if (input.isEssayGrading) score += 20;
  if (
    input.taskKind === "guide-generation" ||
    input.taskKind === "homework-help"
  ) {
    score += 10;
  }
  if (input.taskKind && SMALL_JOB_KINDS.includes(input.taskKind)) {
    score -= 20;
  }
  return Math.max(0, Math.min(100, score));
}

/** The master routing decision for one request. Pure and synchronous. */
export function dispatch(input: DispatchInput): DispatchDecision {
  const score = complexityScore(input);

  // Rule 1 + 2: guide generation and Homework Help are ALWAYS Complex.
  if (
    input.taskKind === "guide-generation" ||
    input.taskKind === "homework-help" ||
    ALWAYS_COMPLEX_SERVICES.includes(input.serviceId)
  ) {
    return {
      tier: "complex",
      serviceId: input.serviceId,
      score,
      reason:
        input.taskKind === "guide-generation"
          ? "Study-guide generation is always Complex."
          : input.taskKind === "homework-help"
            ? "Homework Help is always Complex."
            : "This service always runs its Complex version.",
    };
  }

  // Rule 4: image / audio / essay / multi-step / long input → Complex.
  if (input.hasImage || input.hasAudio) {
    return {
      tier: "complex",
      serviceId: input.serviceId,
      score,
      reason: "Image or audio input needs the multimodal Complex version.",
    };
  }
  if (input.isEssayGrading || input.taskKind === "essay-grading") {
    return {
      tier: "complex",
      serviceId: input.serviceId,
      score,
      reason: "Essay grading needs the full Complex version.",
    };
  }
  if (input.needsMultiStep) {
    return {
      tier: "complex",
      serviceId: input.serviceId,
      score,
      reason: "Multi-step reasoning needs the Complex version.",
    };
  }
  if ((input.inputLength ?? 0) > LONG_INPUT_CHARS) {
    return {
      tier: "complex",
      serviceId: input.serviceId,
      score,
      reason: `Long input (${input.inputLength} characters) needs the Complex version.`,
    };
  }

  // Rule 3: small jobs → Easy.
  if (input.taskKind && SMALL_JOB_KINDS.includes(input.taskKind)) {
    return {
      tier: "easy",
      serviceId: input.serviceId,
      score,
      reason: "Small job — the fast Easy version is enough.",
    };
  }

  // Rule 5: everything else — the score is the tiebreaker.
  if (score >= COMPLEX_SCORE_THRESHOLD) {
    return {
      tier: "complex",
      serviceId: input.serviceId,
      score,
      reason: `Complexity score ${score} is at/above the threshold (${COMPLEX_SCORE_THRESHOLD}).`,
    };
  }
  return {
    tier: "easy",
    serviceId: input.serviceId,
    score,
    reason: `Complexity score ${score} is below the threshold (${COMPLEX_SCORE_THRESHOLD}) — the fast Easy version is enough.`,
  };
}

/** Tier-qualified key used for cache namespace, queue, breaker and health. */
export function tierServiceId(
  serviceId: AiServiceId,
  tier: ServiceTier
): string {
  return `${serviceId}:${tier}`;
}

/**
 * Per-tier config for a service (derived from its registry entry):
 * Easy runs light (cheap/fast models first) with a higher concurrency
 * cap because its models answer faster; Complex runs the service's
 * own weight with its base concurrency cap.
 */
export function tierConfig(
  service: { weight: "light" | "standard" | "heavy"; concurrency: number; cacheable: boolean },
  tier: ServiceTier
): { weight: "light" | "standard" | "heavy"; concurrency: number; cacheable: boolean } {
  if (tier === "easy") {
    return {
      weight: "light",
      concurrency: service.concurrency * 2,
      cacheable: service.cacheable,
    };
  }
  return {
    weight: service.weight,
    concurrency: service.concurrency,
    cacheable: service.cacheable,
  };
}
