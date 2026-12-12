/**
 * Section groups for the Daily AI Health Check (Wave 24 Job B).
 *
 * The user asked for the daily check across 8 section AIs. The
 * registry (lib/ai/services.ts) holds 24 per-section services;
 * this file is the documented mapping from those 24 services onto
 * the 8 named sections the founder sees in /admin/ai-lab. Every
 * service belongs to exactly one group — validateGroupMapping()
 * proves it, and groups.test.ts pins it, so a new service added
 * to the registry without a group fails the tests instead of
 * silently dropping out of the daily check.
 *
 * HONESTY: these groups are dedicated StudySMART services —
 * independent routing, caching, queues and fallback chains around
 * hosted providers. They are NOT freshly trained neural networks:
 * there is no model to retrain, and no code here claims one
 * exists. The "repair pass" for a failing group is re-routing to
 * the backup live API + re-probing + re-testing + the human repair
 * queue (see lib/ai/healthCheck.ts), never a training run.
 *
 * AGE-ADAPTIVE SAFETY FILTER (group 8): there is no standalone
 * safety-filter service in the registry. The age-adaptive safety
 * rules live in lib/ageTier.ts — a prompt modifier baked into
 * every generation prompt plus a first-pass blocklist over AI
 * outputs — so the filter is a cross-cutting layer on every
 * service, not a service of its own. This group is probed through
 * the `default` service (the fallback every unrouted request runs
 * through), and its gate verdict is that service's real probe
 * result. That is the honest coverage today: a dedicated
 * safety-filter probe (an adversarial set of age-inappropriate
 * prompts scored for refusal) is future work, not claimed here.
 *
 * Pure module (no provider calls, no DB): the aggregation here is
 * unit-testable without a network.
 */

import { AI_SERVICES, type AiServiceId } from "./services";
import type { GateId, GateResult, GateStatus } from "./gates";
import type { ServiceCheckResult } from "./healthCheck";

export type SectionGroupId =
  | "study-guide"
  | "homework-hints"
  | "essay-grader"
  | "arena"
  | "music-studio"
  | "video-explainer"
  | "teacher-assignment"
  | "safety-filter";

export type SectionGroup = {
  id: SectionGroupId;
  /** Name shown in /admin/ai-lab. */
  name: string;
  /** What the section does, in one plain sentence. */
  description: string;
  /** The registry service ids in this group — exactly one group per service. */
  serviceIds: AiServiceId[];
};

/**
 * The 25 services mapped onto the 8 sections (user spec, Dec 7; image-extraction added Wave 41):
 *
 *  Study Guide AI (7): guide-generation, builder-bot,
 *    guide-extras, concept-map, panic-mode, syllabus-scan,
 *    image-extraction.
 *  Hint-Only Homework & Math Scratchpad AI (5): tutor-chat,
 *    homework-tools, check-lines, check-reasoning, snap-to-solve.
 *  Essay Rubric Grader AI (3): feedback, teach-back, debate.
 *  Battle Arena Game & Question AI (4): arena-generation,
 *    personalized-practice, warmup, exit-tickets.
 *  Music Studio AI (2): music, transcribe.
 *  Video Explainer AI (2): video-explainer, video-summary.
 *  Teacher Assignment AI (1): teacher-material.
 *  Age-Adaptive Safety Filter AI (1): default — see the honesty
 *    note above; the safety filter is a layer on every service,
 *    probed here through the fallback service.
 */
export const SECTION_GROUPS: SectionGroup[] = [
  {
    id: "study-guide",
    name: "Study Guide AI",
    description: "Builds, edits and trims full study guides from notes, text or images.",
    serviceIds: [
      "guide-generation",
      "builder-bot",
      "guide-extras",
      "concept-map",
      "panic-mode",
      "syllabus-scan",
      "image-extraction",
    ],
  },
  {
    id: "homework-hints",
    name: "Hint-Only Homework & Math Scratchpad AI",
    description: "Homework help that hints and checks working, never the final answer.",
    serviceIds: [
      "tutor-chat",
      "homework-tools",
      "check-lines",
      "check-reasoning",
      "snap-to-solve",
    ],
  },
  {
    id: "essay-grader",
    name: "Essay Rubric Grader AI",
    description: "Grades written answers against a rubric and argues the other side.",
    serviceIds: ["feedback", "teach-back", "debate"],
  },
  {
    id: "arena",
    name: "Battle Arena Game & Question AI",
    description: "Generates Arena games, practice sets, warmups and exit tickets.",
    serviceIds: [
      "arena-generation",
      "personalized-practice",
      "warmup",
      "exit-tickets",
    ],
  },
  {
    id: "music-studio",
    name: "Music Studio AI",
    description: "Breaks sheet music into parts and transcribes audio and video.",
    serviceIds: ["music", "transcribe"],
  },
  {
    id: "video-explainer",
    name: "Video Explainer AI",
    description: "Turns notes into narrated explainer videos and summarises videos.",
    serviceIds: ["video-explainer", "video-summary"],
  },
  {
    id: "teacher-assignment",
    name: "Teacher Assignment AI",
    description: "Generates remediation material, standards tags and AI material for teachers.",
    serviceIds: ["teacher-material"],
  },
  {
    id: "safety-filter",
    name: "Age-Adaptive Safety Filter AI",
    description:
      "Age-adaptive safety rules (lib/ageTier.ts) applied to every service; probed through the fallback service — there is no standalone safety-filter service yet.",
    serviceIds: ["default"],
  },
];

const GROUP_BY_ID = new Map(SECTION_GROUPS.map((g) => [g.id, g]));
const GROUP_BY_SERVICE = new Map<AiServiceId, SectionGroup>();
for (const group of SECTION_GROUPS) {
  for (const serviceId of group.serviceIds) {
    GROUP_BY_SERVICE.set(serviceId, group);
  }
}

/** The group a service belongs to, or null when it is in no group. */
export function groupForService(serviceId: string): SectionGroup | null {
  return GROUP_BY_SERVICE.get(serviceId) ?? null;
}

/** The group id a service belongs to, or null when it is in no group. */
export function serviceGroupId(serviceId: string): SectionGroupId | null {
  return groupForService(serviceId)?.id ?? null;
}

/** Look up a group by id. */
export function getSectionGroup(groupId: SectionGroupId): SectionGroup {
  return GROUP_BY_ID.get(groupId)!;
}

/**
 * Validate the mapping: every registered service in exactly one
 * group, no group listing an unknown service. Returns a list of
 * problems (empty = valid). Run by groups.test.ts; a new registry
 * service without a group shows up here instead of silently
 * dropping out of the daily check.
 */
export function validateGroupMapping(): string[] {
  const problems: string[] = [];
  const seen = new Map<AiServiceId, SectionGroupId>();
  for (const group of SECTION_GROUPS) {
    for (const serviceId of group.serviceIds) {
      if (!AI_SERVICES.some((s) => s.id === serviceId)) {
        problems.push(`Group ${group.id} lists unknown service "${serviceId}".`);
      }
      const first = seen.get(serviceId);
      if (first) {
        problems.push(
          `Service "${serviceId}" is in two groups (${first} and ${group.id}).`
        );
      } else {
        seen.set(serviceId, group.id);
      }
    }
  }
  for (const service of AI_SERVICES) {
    if (!seen.has(service.id)) {
      problems.push(`Service "${service.id}" is in no group.`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Per-group aggregation (per-section, per-gate outcomes for a run)
// ---------------------------------------------------------------------------

export type GroupGateSummary = {
  groupId: SectionGroupId;
  groupName: string;
  serviceIds: AiServiceId[];
  /** One result per gate: the WORST status across the group's services. */
  gates: GateResult[];
  /** Member services fully green (every applicable gate passed). */
  readyCount: number;
  totalServices: number;
  /** Failure lines from the group's services (empty when green). */
  alerts: string[];
};

const GATE_ORDER: GateId[] = [
  "speed",
  "accuracy",
  "anti-cheat",
  "question-count",
  "load-5000",
];

/** Worst-status ordering: a single fail beats any number of passes. */
function worstStatus(statuses: GateStatus[]): GateStatus {
  if (statuses.includes("fail")) return "fail";
  if (statuses.includes("pending")) return "pending";
  if (statuses.includes("pass")) return "pass";
  return "not_applicable";
}

function aggregateGate(
  gate: GateId,
  memberResults: ServiceCheckResult[]
): GateResult {
  const results = memberResults
    .map((r) => r.gates.find((g) => g.gate === gate))
    .filter((g): g is GateResult => g !== undefined);
  if (results.length === 0) {
    return {
      gate,
      status: "not_applicable",
      score: "n/a",
      measured: null,
      detail: "No member service reported this gate.",
    };
  }
  const status = worstStatus(results.map((r) => r.status));
  const passed = results.filter((r) => r.status === "pass").length;
  const failed = results.filter((r) => r.status === "fail");
  const failingNames = memberResults
    .filter(
      (m) => m.gates.find((g) => g.gate === gate)?.status === "fail"
    )
    .map((m) => m.serviceName);
  return {
    gate,
    status,
    score: `${passed}/${results.length} services passed`,
    measured: {
      passed,
      failed: failed.length,
      pending: results.filter((r) => r.status === "pending").length,
      notApplicable: results.filter((r) => r.status === "not_applicable").length,
      total: results.length,
    },
    detail:
      status === "pass"
        ? `Every member service passed this gate (${passed}/${results.length}).`
        : status === "fail"
          ? `Failed in ${failed.length} service${failed.length === 1 ? "" : "s"}${failingNames.length > 0 ? ` (${failingNames.join(", ")})` : ""}.`
          : status === "pending"
            ? "Not yet proven — at least one member service is still pending this gate."
            : "This gate does not apply to any member service.",
  };
}

/**
 * Summarise a run's per-service results into per-group, per-gate
 * outcomes — the section view /admin/ai-lab renders. A group is
 * green on a gate only when EVERY member service is green on it;
 * a group with no results yet reports "not run" (pending) gates,
 * never a pass.
 */
export function summarizeGroups(
  services: ServiceCheckResult[]
): GroupGateSummary[] {
  return SECTION_GROUPS.map((group) => {
    const members = services.filter((s) => group.serviceIds.includes(s.serviceId));
    const gates =
      members.length === 0
        ? GATE_ORDER.map(
            (gate): GateResult => ({
              gate,
              status: "pending",
              score: "not run",
              measured: null,
              detail: "This section was not checked in this run.",
            })
          )
        : GATE_ORDER.map((gate) => aggregateGate(gate, members));
    return {
      groupId: group.id,
      groupName: group.name,
      serviceIds: [...group.serviceIds],
      gates,
      readyCount: members.filter((m) => m.readyToPublish).length,
      totalServices: group.serviceIds.length,
      alerts: members.flatMap((m) => m.alerts),
    };
  });
}
