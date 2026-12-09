/**
 * Mastery levels per concept (Khan Academy pattern), derived ONLY from
 * the user's real answers via their guideErrors records.
 *
 *   Attempted  — answered at least once, no correct streak yet
 *   Familiar   — 1 correct in a row, or 2+ attempts
 *   Proficient — 1 correct in a row after 3+ attempts (knows it, not yet proven)
 *   Mastered   — 2 correct in a row (the same MASTERY_STREAK = 2 rule in
 *                lib/errorTracking.ts — this file only DISPLAYS it, it
 *                never changes the rule)
 *
 * A concept the user has never attempted has no level at all.
 */

import type { GuideErrorRecord } from "./errorTracking";
import { MASTERY_STREAK } from "./errorTracking";

export type MasteryLevel = "Attempted" | "Familiar" | "Proficient" | "Mastered";

export function masteryLevel(r: GuideErrorRecord): MasteryLevel | null {
  if (r.totalAttempts <= 0) return null;
  if (r.correctStreak >= MASTERY_STREAK) return "Mastered";
  if (r.correctStreak === 1 && r.totalAttempts >= 3) return "Proficient";
  if (r.correctStreak === 1 || r.totalAttempts >= 2) return "Familiar";
  return "Attempted";
}

export const MASTERY_META: Record<
  MasteryLevel,
  { color: string; bg: string; ring: string; label: string }
> = {
  Attempted: {
    color: "text-ink-600",
    bg: "bg-ink-100",
    ring: "rgb(var(--mastery-attempted))",
    label: "Attempted",
  },
  Familiar: {
    color: "text-accent-700",
    bg: "bg-accent-50",
    ring: "rgb(var(--mastery-familiar))",
    label: "Familiar",
  },
  Proficient: {
    color: "text-brand-700",
    bg: "bg-brand-50",
    ring: "rgb(var(--mastery-proficient))",
    label: "Proficient",
  },
  Mastered: {
    color: "text-emerald-700",
    bg: "bg-emerald-50",
    ring: "var(--mastery-mastered)",
    label: "Mastered",
  },
};

export type MasterySummary = {
  total: number;
  attempted: number;
  familiar: number;
  proficient: number;
  mastered: number;
  /** Share of concepts that are mastered (0 when none attempted). */
  masteredShare: number;
};

/**
 * Summarize mastery from the user's real answers on one guide copy.
 *
 * `totalConcepts` is the guide's own concept count when the caller
 * knows it. Without it the total is the number of attempted concepts
 * — which made the summary read "0 of 1 concepts mastered" on a
 * 2-concept guide after a single answer (live re-test 2026-11-26),
 * while the guide header said 2 concepts. The denominator must be
 * the guide's concepts, not the attempted ones: an unattempted
 * concept is simply not mastered yet. The level buckets still count
 * attempted concepts only.
 */
export function masterySummary(
  records: GuideErrorRecord[],
  totalConcepts?: number
): MasterySummary {
  const summary: MasterySummary = {
    total: 0,
    attempted: 0,
    familiar: 0,
    proficient: 0,
    mastered: 0,
    masteredShare: 0,
  };
  for (const r of records) {
    const level = masteryLevel(r);
    if (!level) continue;
    if (level === "Attempted") summary.attempted += 1;
    if (level === "Familiar") summary.familiar += 1;
    if (level === "Proficient") summary.proficient += 1;
    if (level === "Mastered") summary.mastered += 1;
  }
  summary.total =
    typeof totalConcepts === "number"
      ? totalConcepts
      : summary.attempted +
        summary.familiar +
        summary.proficient +
        summary.mastered;
  // Wave 22 Job B — mastered can never exceed total. Records are
  // keyed by free-text conceptTitle, and answers arrive under many
  // different titles for the same guide: real concept titles from
  // TargetedPractice, module titles from SectionCheckpoint
  // (conceptTitle: moduleTitle), "Final review", and the "Practice
  // Quiz" pseudo-concept from the standalone quiz. Each bucket can
  // independently reach Mastered (2 correct in a row), so on a
  // 9-concept guide the records can hold 10 mastered buckets — the
  // Dec 9 re-test's impossible "111% · 10 of 9 concepts mastered".
  // The denominator is the guide's real concept count, so the
  // numerator is clamped to it here, and the share is clamped to
  // 100%. (The deeper fix — keying error records to canonical
  // concept ids instead of free text — is a bigger change to
  // lib/errorTracking.ts; until then the clamp keeps the display
  // honest.)
  if (summary.mastered > summary.total) summary.mastered = summary.total;
  summary.masteredShare =
    summary.total > 0 ? Math.min(1, summary.mastered / summary.total) : 0;
  return summary;
}
