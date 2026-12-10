/**
 * Class Confessions poll — shared votes (Wave 34 Job E, Dec 10 2026).
 *
 * The poll used to keep votes in localStorage only, so a "class"
 * poll never aggregated across the class: every device showed only
 * its own votes, and the teacher's period view could never see what
 * the class actually voted. The shared store is the
 * `class_poll_votes` table (migration 0056) — one anonymous row per
 * vote, no name and no user id stored with it, exactly as the poll
 * promises ("Anonymous — no name is stored with your vote").
 *
 * Pure logic, no Supabase, no React — same convention as
 * lib/classCodes.ts. The component keeps localStorage as the honest
 * fallback: when the table is not applied live yet (or the network
 * is down) the poll still works on this device and says so.
 */

/** Longest a period key or a topic may be (both are free text). */
export const POLL_PERIOD_MAX_LENGTH = 200;
export const POLL_TOPIC_MAX_LENGTH = 200;

/** Votes per topic, as the API returns them. */
export type PollCounts = Record<string, number>;

/**
 * Normalise a poll period key (a class period on the teacher side,
 * `guide-<title>` on the student side): trim, collapse inner
 * whitespace. Null when empty or too long.
 */
export function normalizePollPeriod(input: string): string | null {
  const clean = input.trim().replace(/\s+/g, " ");
  if (!clean || clean.length > POLL_PERIOD_MAX_LENGTH) return null;
  return clean;
}

/**
 * Normalise a voted topic: trim, collapse inner whitespace. Null
 * when empty or too long — a blank or giant topic is never counted.
 */
export function normalizePollTopic(input: string): string | null {
  const clean = input.trim().replace(/\s+/g, " ");
  if (!clean || clean.length > POLL_TOPIC_MAX_LENGTH) return null;
  return clean;
}

/**
 * Count one vote per row. Rows with an empty or over-long topic are
 * skipped, never counted — a corrupt row cannot inflate a topic.
 */
export function countsFromRows(
  rows: Array<{ topic?: unknown }>,
): PollCounts {
  const counts: PollCounts = {};
  for (const row of rows) {
    const topic =
      typeof row.topic === "string" ? normalizePollTopic(row.topic) : null;
    if (!topic) continue;
    counts[topic] = (counts[topic] ?? 0) + 1;
  }
  return counts;
}

/** Total votes across every topic. */
export function totalVotes(counts: PollCounts): number {
  return Object.values(counts).reduce((n, v) => n + v, 0);
}

/**
 * The top-voted topic among the poll's own topics — a topic with
 * zero votes never wins, and a stored topic that is not on the
 * poll's list (e.g. a removed module) never wins either. Ties break
 * by the order the topics were given, so the result is stable.
 */
export function topVotedTopic(
  counts: PollCounts,
  topics: string[],
): string | null {
  let best: string | null = null;
  let bestCount = 0;
  for (const topic of topics) {
    const n = counts[topic] ?? 0;
    if (n > bestCount) {
      best = topic;
      bestCount = n;
    }
  }
  return best;
}
