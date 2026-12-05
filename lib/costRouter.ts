/**
 * Smart AI Cost Router (Batch 3, item 25) — pure logic.
 *
 * Cheap lightweight models for simple tasks, heavy multimodal only
 * for images / essay grading / Music Studio. This module decides the
 * TIER per task; the server routes map each tier onto the existing
 * provider chain categories in lib/gemini.ts (getModelsFor) — the
 * router never invents a model id and never calls a provider itself.
 *
 * Every routing decision is logged by the caller (see logCostRoute)
 * so the choice is auditable: task, tier, category, reason.
 */

export type CostTaskKind =
  | "simple-chat"
  | "bell-ringer"
  | "warmup"
  | "practice"
  | "guide"
  | "video-script"
  | "syllabus-scan"
  | "debate"
  | "essay-grading"
  | "music-studio"
  | "vision";

export type CostTier = "light" | "standard" | "heavy";

/** Existing provider-chain category each tier maps onto. */
export type RouteCategory = "chat" | "practice" | "guides" | "games" | "reasoning";

export type CostRoute = {
  task: CostTaskKind;
  tier: CostTier;
  category: RouteCategory;
  reason: string;
};

const HEAVY_TASKS: Record<string, string> = {
  vision: "Image input needs a multimodal model.",
  "essay-grading": "Essay grading needs the strongest reasoning model.",
  "music-studio": "Music Studio scoring needs the strongest reasoning model.",
  "syllabus-scan": "Syllabus photos need vision to read dates honestly.",
};

const LIGHT_TASKS: Record<string, string> = {
  "simple-chat": "Short chat reply — a lightweight model answers in seconds.",
  "bell-ringer": "Three short warmup questions — a lightweight model is enough.",
  warmup: "Five quick questions — a lightweight model is enough.",
};

export function routeCost(task: CostTaskKind): CostRoute {
  if (task in HEAVY_TASKS) {
    const category: RouteCategory = task === "vision" || task === "syllabus-scan" ? "reasoning" : "guides";
    return { task, tier: "heavy", category, reason: HEAVY_TASKS[task] };
  }
  if (task in LIGHT_TASKS) {
    return { task, tier: "light", category: "chat", reason: LIGHT_TASKS[task] };
  }
  const category: RouteCategory =
    task === "practice" ? "practice" : task === "video-script" ? "guides" : task === "debate" ? "chat" : "guides";
  return {
    task,
    tier: "standard",
    category,
    reason: "Structured generation — the standard chain balances quality and cost.",
  };
}

export type CostLogEntry = CostRoute & { at: string };

/** One auditable log line per routing decision. */
export function logCostRoute(task: CostTaskKind, at = new Date().toISOString()): CostLogEntry {
  return { ...routeCost(task), at };
}
