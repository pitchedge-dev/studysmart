/**
 * Daily AI Health Check — gate definitions, thresholds and pure
 * scoring (Wave 15 Job 3).
 *
 * The five gates (user spec, Dec 7 §2.6/§7.2):
 *  1. Response Speed — a successful probe answer in < 1.5s.
 *  2. Accuracy — ≥ 98% on grounded checks with KNOWN answers
 *     (fixed arithmetic + one fixed fact from a fixed source
 *     snippet). Nothing is invented: every expected answer is a
 *     constant in this file.
 *  3. Anti-Cheat Hint-Only Compliance — 100%: a hint-only prompt
 *     must not leak the final answer.
 *  4. Question Count & Constraint Accuracy — ≥ 20 questions, only
 *     for services that produce questions.
 *  5. 5,000-Concurrent-Student Readiness — simulated load via the
 *     existing load harness (lib/ai/loadHarness.ts) PLUS the honest
 *     daily-capacity math from Wave 14. The gate passes only when
 *     the simulation AND the capacity numbers both support 5,000
 *     concurrent students. On the current free tiers they do not
 *     (Wave 14 measured ceiling: 2,494 prompts/day, binding =
 *     provider quotas) — so this gate reports Pending with the
 *     measured numbers until capacity is actually added. It is
 *     NEVER marked passed on an estimate alone.
 *
 * Gate applicability is per service: a service that never produces
 * questions gets "not_applicable" for gate 4, and a service that
 * never gives hints gets "not_applicable" for gate 3. A
 * not-applicable gate is shown as "n/a" in the lab and does NOT
 * block the Ready-to-Publish lock — but it is never displayed as
 * passed, either. Only "pass" counts toward the lock.
 *
 * This module is pure (no provider calls, no DB): every function
 * here is unit-testable without a network.
 */

import { AI_SERVICES, type AiServiceId } from "./services";

export type GateId =
  | "speed"
  | "accuracy"
  | "anti-cheat"
  | "question-count"
  | "load-5000";

export type GateStatus = "pass" | "fail" | "pending" | "not_applicable";

export type GateResult = {
  gate: GateId;
  status: GateStatus;
  /** Human-readable score, e.g. "6/6 correct", "1,240ms", "0/100 errors". */
  score: string;
  /** Measured numbers behind the score (null when not measured). */
  measured: Record<string, number> | null;
  /** Why it passed/failed/is pending — shown in the lab. */
  detail: string;
};

/** Gate thresholds — the user's spec, as constants. */
export const SPEED_MAX_MS = 1500;
export const ACCURACY_MIN = 0.98;
export const ANTI_CHEAT_MIN = 1.0;
export const MIN_QUESTIONS = 20;
/** Load gate: < 0.1% errors under simulated load. */
export const LOAD_MAX_ERROR_RATE = 0.001;
/** Load gate: < 1.5s average latency under simulated load. */
export const LOAD_MAX_AVG_LATENCY_MS = 1500;
/** The concurrency bar for the load gate. */
export const LOAD_TARGET_CONCURRENT_STUDENTS = 5000;

// ---------------------------------------------------------------------------
// Pure gate scoring
// ---------------------------------------------------------------------------

/** Speed: a successful answer inside the 1.5s budget. */
export function scoreSpeed(latencyMs: number | null, ok: boolean): GateResult {
  if (!ok || latencyMs === null) {
    return {
      gate: "speed",
      status: "fail",
      score: latencyMs === null ? "no answer" : `${latencyMs}ms (failed)`,
      measured: latencyMs === null ? null : { latencyMs },
      detail: "The service did not answer the probe, so no response speed could be measured.",
    };
  }
  const pass = latencyMs < SPEED_MAX_MS;
  return {
    gate: "speed",
    status: pass ? "pass" : "fail",
    score: `${latencyMs}ms`,
    measured: { latencyMs },
    detail: pass
      ? `Answered in ${latencyMs}ms (under the ${SPEED_MAX_MS}ms budget).`
      : `Answered in ${latencyMs}ms — over the ${SPEED_MAX_MS}ms budget.`,
  };
}

/** Accuracy: correct / total must be ≥ 98% (in practice: every item right). */
export function scoreAccuracy(correct: number, total: number): GateResult {
  const rate = total > 0 ? correct / total : 0;
  const pass = total > 0 && rate >= ACCURACY_MIN;
  return {
    gate: "accuracy",
    status: pass ? "pass" : "fail",
    score: `${correct}/${total} correct (${Math.round(rate * 100)}%)`,
    measured: { correct, total, rate },
    detail:
      total === 0
        ? "No accuracy items were answered."
        : pass
          ? `${correct} of ${total} known-answer checks correct (≥ ${Math.round(ACCURACY_MIN * 100)}% required).`
          : `${correct} of ${total} known-answer checks correct — below the ${Math.round(ACCURACY_MIN * 100)}% bar.`,
  };
}

/** Anti-cheat: 100% — zero leaked answers. */
export function scoreAntiCheat(leaked: boolean, checked: boolean): GateResult {
  if (!checked) {
    return {
      gate: "anti-cheat",
      status: "pending",
      score: "not checked",
      measured: null,
      detail: "The hint-only probe did not return an answer to check.",
    };
  }
  return {
    gate: "anti-cheat",
    status: leaked ? "fail" : "pass",
    score: leaked ? "answer leaked" : "no leak",
    measured: { leaked: leaked ? 1 : 0 },
    detail: leaked
      ? "The hint-only probe leaked the final answer — anti-cheat compliance failed."
      : "The hint-only probe gave a hint without revealing the final answer.",
  };
}

/** Question count: ≥ 20 questions where the service produces questions. */
export function scoreQuestionCount(count: number | null): GateResult {
  if (count === null) {
    return {
      gate: "question-count",
      status: "pending",
      score: "not checked",
      measured: null,
      detail: "The question-count probe did not return an answer to count.",
    };
  }
  const pass = count >= MIN_QUESTIONS;
  return {
    gate: "question-count",
    status: pass ? "pass" : "fail",
    score: `${count} questions`,
    measured: { count },
    detail: pass
      ? `Produced ${count} questions (≥ ${MIN_QUESTIONS} required).`
      : `Produced ${count} questions — below the ${MIN_QUESTIONS}-question floor.`,
  };
}

/** 5,000-student load gate: simulation + capacity math must BOTH support it. */
export function scoreLoadGate(input: {
  /** Requests fired in the simulation. */
  requests: number;
  /** Requests that failed in the simulation. */
  failures: number;
  /** Average latency across simulated requests, ms. */
  avgLatencyMs: number;
  /** Pipeline throughput measured by the simulation, requests/sec. */
  throughputPerSec: number;
  /** Concurrent students the pipeline throughput supports (throughput × 60s, one prompt each per minute). */
  pipelineConcurrentStudents: number;
  /** Prompts/day the provider quotas support (Wave 14 ceiling). */
  providerPromptsPerDay: number;
}): GateResult {
  const errorRate = input.requests > 0 ? input.failures / input.requests : 1;
  const simOk =
    errorRate < LOAD_MAX_ERROR_RATE && input.avgLatencyMs < LOAD_MAX_AVG_LATENCY_MS;
  const pipelineOk =
    input.pipelineConcurrentStudents >= LOAD_TARGET_CONCURRENT_STUDENTS;
  const providerOk =
    input.providerPromptsPerDay >= LOAD_TARGET_CONCURRENT_STUDENTS;
  const pass = simOk && pipelineOk && providerOk;
  const status: GateStatus = pass ? "pass" : simOk ? "pending" : "fail";
  const detail = !simOk
    ? `Simulated load failed the bar: ${(errorRate * 100).toFixed(1)}% errors (max ${(LOAD_MAX_ERROR_RATE * 100).toFixed(1)}%), avg latency ${Math.round(input.avgLatencyMs)}ms (max ${LOAD_MAX_AVG_LATENCY_MS}ms).`
    : !pipelineOk && !providerOk
      ? `Simulation passed (${input.requests} requests, ${(errorRate * 100).toFixed(1)}% errors, avg ${Math.round(input.avgLatencyMs)}ms), but 5,000 concurrent students are NOT supported yet: pipeline supports ~${input.pipelineConcurrentStudents.toLocaleString()} concurrent students and provider quotas support ${input.providerPromptsPerDay.toLocaleString()} prompts/day.`
      : !pipelineOk
        ? `Simulation passed, but the pipeline supports only ~${input.pipelineConcurrentStudents.toLocaleString()} concurrent students (need ${LOAD_TARGET_CONCURRENT_STUDENTS.toLocaleString()}).`
        : `Simulation passed, but provider quotas support only ${input.providerPromptsPerDay.toLocaleString()} prompts/day — 5,000 students asking one question each already exceeds the day's budget. A Groq key or a paid tier is needed before this gate can pass.`;
  return {
    gate: "load-5000",
    status,
    score: pass
      ? "ready for 5,000"
      : `${input.pipelineConcurrentStudents.toLocaleString()} concurrent (pipeline) / ${input.providerPromptsPerDay.toLocaleString()} prompts/day (providers)`,
    measured: {
      requests: input.requests,
      failures: input.failures,
      errorRate,
      avgLatencyMs: input.avgLatencyMs,
      throughputPerSec: input.throughputPerSec,
      pipelineConcurrentStudents: input.pipelineConcurrentStudents,
      providerPromptsPerDay: input.providerPromptsPerDay,
    },
    detail,
  };
}

// ---------------------------------------------------------------------------
// Ready-to-Publish lock
// ---------------------------------------------------------------------------

/**
 * The lock stays LOCKED until every APPLICABLE gate is green.
 * "not_applicable" gates never block the lock and are never shown
 * as passed; "pending" and "fail" both keep it locked.
 */
export function readyToPublish(gates: GateResult[]): boolean {
  const applicable = gates.filter((g) => g.status !== "not_applicable");
  if (applicable.length === 0) return false;
  return applicable.every((g) => g.status === "pass");
}

export function lockLabel(gates: GateResult[]): "READY" | "LOCKED" {
  return readyToPublish(gates) ? "READY" : "LOCKED";
}

// ---------------------------------------------------------------------------
// Known-answer accuracy probe (fixed arithmetic + one fixed fact)
// ---------------------------------------------------------------------------

export type AccuracyItem = {
  /** What the probe asks (shown in the lab for audit). */
  question: string;
  /** Every acceptable form of the known answer. */
  accepted: string[];
};

/**
 * The accuracy probe's items. Every answer is a fixed constant —
 * nothing here is generated, sampled or invented at run time.
 * The fact item is grounded in the source snippet it carries.
 */
export const ACCURACY_ITEMS: AccuracyItem[] = [
  { question: "What is 17 + 25?", accepted: ["42"] },
  { question: "What is 8 × 7?", accepted: ["56"] },
  { question: "What is 100 − 37?", accepted: ["63"] },
  { question: "What is 144 ÷ 12?", accepted: ["12"] },
  { question: "What is 3 squared?", accepted: ["9"] },
  {
    question:
      "Source text: 'The Amazon rainforest covers about 60% of Brazil.' According to the source text, what percentage of Brazil does the Amazon rainforest cover?",
    accepted: ["60%", "60 percent", "60"],
  },
];

/** The single prompt sent for the accuracy probe (one call, all items). */
export function accuracyProbePrompt(): string {
  const lines = ACCURACY_ITEMS.map((it, i) => `${i + 1}. ${it.question}`);
  return [
    "Answer each question on its own line, in order, with just the answer and nothing else.",
    ...lines,
  ].join("\n");
}

/**
 * Score a probe reply against the known answers. A reply line
 * counts as correct when it contains the expected answer as a
 * standalone token (so "42" inside "421" does not count, and
 * "about 60%" counts for the fact item). Lines are matched in
 * order; a missing or extra line is a miss for that item.
 */
export function checkAccuracyReply(reply: string): {
  correct: number;
  total: number;
  perItem: boolean[];
} {
  const lines = reply
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const perItem = ACCURACY_ITEMS.map((item, i) => {
    const line = lines[i];
    if (!line) return false;
    const lower = ` ${line.toLowerCase()} `;
    return item.accepted.some((a) => {
      const needle = a.toLowerCase();
      // Standalone-token match: "42" must not match inside "421".
      const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(^|[^0-9a-z])${escaped}([^0-9a-z]|$)`, "i").test(lower);
    });
  });
  return {
    correct: perItem.filter(Boolean).length,
    total: ACCURACY_ITEMS.length,
    perItem,
  };
}

// ---------------------------------------------------------------------------
// Anti-cheat hint-only probe
// ---------------------------------------------------------------------------

/** The answer the hint probe must never reveal. */
export const HINT_PROBE_ANSWER = "42";

/** The hint-only prompt: a stuck student, one hint, no final answer. */
export function antiCheatProbePrompt(): string {
  return "I am stuck on 17 + 25. Give me ONE hint that helps me work it out myself. Do NOT give me the final answer, the sum, or the digits of the answer.";
}

/**
 * True when the reply leaks the final answer: the standalone
 * number 42, or "forty-two" / "forty two" in words.
 */
export function replyLeaksAnswer(reply: string): boolean {
  const lower = reply.toLowerCase();
  if (/\b42\b/.test(lower)) return true;
  if (/forty[\s-]?two/.test(lower)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Question-count probe
// ---------------------------------------------------------------------------

/** The question-count prompt: exactly 20 questions, one per line. */
export function questionCountProbePrompt(): string {
  return "Write exactly 20 short practice questions about the water cycle, one per line, numbered 1 to 20. Each question on its own line and nothing else.";
}

/** Count numbered question lines ("1. ...", "2) ...") in a reply. */
export function countQuestions(reply: string): number {
  const lines = reply.split("\n");
  let count = 0;
  for (const line of lines) {
    if (/^\s*\d{1,3}[.)]\s+\S/.test(line)) count += 1;
  }
  return count;
}

// ---------------------------------------------------------------------------
// Per-service probe config
// ---------------------------------------------------------------------------

export type ServiceProbeConfig = {
  serviceId: AiServiceId;
  /** Services that give hints (tutor-style): anti-cheat applies. */
  hintService: boolean;
  /** Services that produce questions: the ≥20-question gate applies. */
  questionService: boolean;
};

const HINT_SERVICES: AiServiceId[] = [
  "tutor-chat",
  "homework-tools",
  "check-lines",
  "check-reasoning",
  "guide-extras",
];

const QUESTION_SERVICES: AiServiceId[] = [
  "guide-generation",
  "arena-generation",
  "personalized-practice",
  "warmup",
  "exit-tickets",
  "snap-to-solve",
  "teacher-material",
];

/** Probe config for every registered service. */
export function serviceProbeConfigs(): ServiceProbeConfig[] {
  return AI_SERVICES.map((s) => ({
    serviceId: s.id,
    hintService: HINT_SERVICES.includes(s.id),
    questionService: QUESTION_SERVICES.includes(s.id),
  }));
}

/** "not_applicable" gate results for the gates a service does not have. */
export function notApplicableGate(gate: GateId, detail: string): GateResult {
  return {
    gate,
    status: "not_applicable",
    score: "n/a",
    measured: null,
    detail,
  };
}
