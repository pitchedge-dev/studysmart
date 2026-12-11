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
 * The ONE period key for a guide's poll (Wave 36 Job C). The owner
 * sees this poll inline in the generated-guide view on the home
 * page; classmates see the SAME poll on the shared guide page
 * (/guide/[id], GuideView) once the guide is published — a second
 * account cannot open a private guide, so before this the shared
 * totals could never be verified cross-account. Both surfaces MUST
 * derive the period through here so they always land on the same
 * class_poll_votes rows.
 *
 * Deliberately title-based, NOT guide-id-based: this is the exact
 * key the inline poll has always used (`guide-<title>`), so votes
 * already cast keep counting instead of being orphaned by a key
 * change; the inline poll also exists for unsaved guides (signed
 * out / save failed) which have no id yet, and an id key there
 * would split one guide's poll in two the moment it saved. The
 * trade-off, accepted: two guides with the identical title share
 * one poll — they are the same topic's hardest-question poll, and
 * that aggregation is the pre-existing behaviour.
 */
export function guidePollPeriod(
  guideTitle: string | null | undefined,
): string {
  const title = typeof guideTitle === "string" ? guideTitle.trim() : "";
  return `guide-${title || "study"}`;
}

/**
 * The topics a guide's poll votes on: its module titles, in order,
 * blanks dropped. One derivation for the inline and shared views,
 * so both list the same topics for the same guide (topics another
 * student added by hand still merge in via mergePollTopics).
 */
export function guidePollTopics(
  modules: Array<{ title?: unknown }> | null | undefined,
): string[] {
  if (!Array.isArray(modules)) return [];
  const out: string[] = [];
  for (const m of modules) {
    const title =
      m && typeof m.title === "string" ? normalizePollTopic(m.title) : null;
    if (title && !out.includes(title)) out.push(title);
  }
  return out;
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
 * Wave 35 Job C — the period key actually sent to /api/class-poll
 * and used in localStorage. A normal period is just its normalised
 * form (unchanged, so rows already stored keep matching). A period
 * longer than the table allows (a very long generated guide title
 * in `guide-<title>`) used to make every GET and POST fail with
 * 400 forever — the poll then claimed shared totals "aren't set up
 * yet" even though the table was live. Such a period is shortened
 * deterministically with a hash of the full text, so two long
 * periods that share a prefix still get different keys and every
 * device derives the same key for the same period.
 */
export function pollPeriodKey(period: string): string {
  const clean = period.trim().replace(/\s+/g, " ");
  if (clean.length <= POLL_PERIOD_MAX_LENGTH) return clean;
  // FNV-1a over the full period — stable across devices/sessions.
  let hash = 0x811c9dc5;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const suffix = `-${hash.toString(16).padStart(8, "0")}`;
  return clean.slice(0, POLL_PERIOD_MAX_LENGTH - suffix.length) + suffix;
}

/**
 * Counts as the API returns them, cleaned: topic keys normalised
 * (so " Cell  Division " and "Cell Division" aggregate into one
 * topic instead of showing as two half-totals), duplicates merged,
 * and any non-count value dropped — a corrupt payload can never
 * show a NaN or negative total.
 */
export function cleanPollCounts(raw: unknown): PollCounts {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: PollCounts = {};
  for (const [rawTopic, n] of Object.entries(raw as Record<string, unknown>)) {
    const topic = normalizePollTopic(rawTopic);
    if (!topic) continue;
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0) continue;
    out[topic] = (out[topic] ?? 0) + Math.floor(n);
  }
  return out;
}

/**
 * Parse a GET /api/class-poll response into shared counts, or null
 * when the shared totals genuinely could not be read (non-OK
 * status, or a payload with no counts object) — null is the ONLY
 * case where the device-only fallback copy may show. An empty
 * counts object is a successful shared read of a poll nobody has
 * voted in yet, never a fallback.
 */
export function parseSharedPollCounts(
  ok: boolean,
  data: unknown,
): PollCounts | null {
  if (!ok) return null;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const counts = (data as Record<string, unknown>).counts;
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) {
    return null;
  }
  return cleanPollCounts(counts);
}

/** Where the poll's totals are coming from right now. "loading"
 *  is its own state: before the shared read settles the poll must
 *  not claim votes are device-only (Wave 35 Job C — that copy used
 *  to show on every mount, and stayed if the one GET failed). */
export type PollSharedStatus = "loading" | "shared" | "fallback";

/** The line under the poll title for each status. The device-only
 *  wording appears only in "fallback" — after the shared read
 *  actually failed. */
export function pollStatusCopy(status: PollSharedStatus): string {
  if (status === "shared") {
    return "Live class totals — every student's vote counts.";
  }
  if (status === "fallback") {
    return "Votes on this device only — shared totals aren't set up yet.";
  }
  return "Loading live class totals…";
}

/**
 * localStorage key for this poll's voted-flag + cached counts
 * (Wave 35 Job C). Signed in, the key carries the account id, so
 * one-vote enforcement is per account: a second student signing in
 * on the same device is not blocked by the first student's vote
 * (the Dec 10 re-test failure). Signed out, the key is per device.
 * The account id lives only in this device's localStorage — it is
 * never sent to the server or stored with the vote (see
 * pollVoteRequestBody), so votes stay anonymous.
 */
export function pollStorageKey(
  period: string,
  userId: string | null | undefined,
): string {
  const base = `studysmart-confessions:v2:${pollPeriodKey(period)}`;
  const id = typeof userId === "string" ? userId.trim() : "";
  return id ? `${base}:user:${id}` : `${base}:device`;
}

/** Pre-Wave-35 device-wide key. Read only for a signed-out device
 *  (where device-wide is still the rule); never attributed to a
 *  signed-in account, since it cannot say which account voted. */
export function legacyPollStorageKey(period: string): string {
  return `studysmart-confessions:${period}`;
}

/**
 * The exact POST body for a shared vote: period + topic, nothing
 * else. No user id, no name — the vote row stays anonymous even
 * though the device remembers locally which account voted.
 */
export function pollVoteRequestBody(
  period: string,
  topic: string,
): { period: string; topic: string } {
  return { period: pollPeriodKey(period), topic };
}

/**
 * Every topic the poll should list: the poll's own topics, plus
 * any topic that already has shared votes (e.g. a custom topic
 * another student added from another device — its votes must show
 * in the totals, not vanish because this device's topic list
 * doesn't contain it), plus the topic this account voted for.
 * Normalised and de-duplicated, poll topics first.
 */
export function mergePollTopics(
  topics: string[],
  counts: PollCounts,
  votedFor?: string | null,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string | null | undefined) => {
    if (typeof raw !== "string") return;
    const topic = normalizePollTopic(raw);
    if (!topic || seen.has(topic)) return;
    seen.add(topic);
    out.push(topic);
  };
  for (const topic of topics) add(topic);
  for (const topic of Object.keys(counts)) add(topic);
  add(votedFor);
  return out;
}

/** Votes for one topic, looked up by its normalised form so a
 *  topic listed with stray whitespace still finds its count. */
export function pollCountFor(counts: PollCounts, topic: string): number {
  const clean = normalizePollTopic(topic);
  if (!clean) return 0;
  return counts[clean] ?? counts[topic] ?? 0;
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
