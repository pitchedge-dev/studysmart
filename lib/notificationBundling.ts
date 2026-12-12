/**
 * Notification priority + bundling (Wave 43 Job T). Pure logic contract.
 *
 * Job B owns the top-notification surface; this module is the generic
 * ordering/grouping brain it can call so the rules are testable without
 * the UI:
 *
 *   Priority, highest first:
 *     0. Study Pact (requests, friend finished, streak expiring)
 *     1. Urgent / due within 24h / overdue
 *     2. Due-date and assignment notices
 *     3. Everything else
 *   Within a tier: soonest due first, then newest first.
 *
 *   Bundling: same-kind notifications collapse into one expandable group
 *   (count + latest item as the summary line) instead of stacking N
 *   banners. Singletons stay single. Groups are ordered by their highest
 *   priority member, so a bundle containing one urgent item surfaces with
 *   the urgent tier — bundling never buries urgency. Duplicate ids are
 *   dropped (first wins) so a double-delivered event shows once.
 *
 * Generic over kind strings: classification is by kind content + explicit
 * urgent/dueAt fields, so new kinds from B slot in without code changes
 * here. Nothing is invented: counts and summaries come only from items
 * passed in.
 */

export type BundlableNotification = {
  id: string;
  /** e.g. "study-pact-request", "assignment-due", "friend-request". */
  kind: string;
  title: string;
  /** Epoch ms. */
  createdAt: number;
  /** Epoch ms deadline, when the notice is about something due. */
  dueAt?: number | null;
  urgent?: boolean;
};

export type NotificationGroup<T extends BundlableNotification = BundlableNotification> = {
  /** Group key = kind for bundles, `single:<id>` for singletons. */
  key: string;
  kind: string;
  /** 0 highest .. 3 lowest; the best (lowest) tier among members. */
  priority: number;
  items: T[];
  count: number;
  /** True when count > 1: render collapsed with an expand affordance. */
  expandable: boolean;
  /** Newest member — the collapsed summary line. */
  latest: T;
  latestAt: number;
};

export const NOTIFICATION_PRIORITY = {
  PACT: 0,
  URGENT: 1,
  DUE: 2,
  OTHER: 3,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export function notificationPriority(
  n: BundlableNotification,
  nowMs: number,
): number {
  const kind = String(n.kind ?? "").toLowerCase();
  if (kind.includes("pact")) return NOTIFICATION_PRIORITY.PACT;
  if (n.urgent) return NOTIFICATION_PRIORITY.URGENT;
  if (typeof n.dueAt === "number" && n.dueAt <= nowMs + DAY_MS) {
    return NOTIFICATION_PRIORITY.URGENT; // overdue or due within a day
  }
  if (
    kind.includes("due") ||
    kind.includes("deadline") ||
    kind.includes("assignment") ||
    typeof n.dueAt === "number"
  ) {
    return NOTIFICATION_PRIORITY.DUE;
  }
  return NOTIFICATION_PRIORITY.OTHER;
}

function compareNotifications<T extends BundlableNotification>(
  a: T,
  b: T,
  nowMs: number,
): number {
  const pa = notificationPriority(a, nowMs);
  const pb = notificationPriority(b, nowMs);
  if (pa !== pb) return pa - pb;
  const dueA = typeof a.dueAt === "number" ? a.dueAt : Infinity;
  const dueB = typeof b.dueAt === "number" ? b.dueAt : Infinity;
  if (dueA !== dueB) return dueA - dueB;
  if (a.createdAt !== b.createdAt) return b.createdAt - a.createdAt; // newest first
  return a.id.localeCompare(b.id); // deterministic
}

/** Flat priority order (no grouping). */
export function sortNotifications<T extends BundlableNotification>(
  list: readonly T[],
  nowMs: number,
): T[] {
  const seen = new Set<string>();
  return list
    .filter((n) => (seen.has(n.id) ? false : (seen.add(n.id), true)))
    .sort((a, b) => compareNotifications(a, b, nowMs));
}

/**
 * Group same-kind notifications into expandable bundles, ordered by
 * priority. `minGroupSize` (default 2) is the smallest bundle; below it
 * items stay singletons. `limit` caps returned groups; the overflow count
 * is reported honestly instead of silently dropping.
 */
export function groupNotifications<T extends BundlableNotification>(
  list: readonly T[],
  opts: { nowMs: number; minGroupSize?: number; limit?: number },
): { groups: NotificationGroup<T>[]; overflowCount: number; totalCount: number } {
  const nowMs = opts.nowMs;
  const minGroupSize = Math.max(2, opts.minGroupSize ?? 2);
  const sorted = sortNotifications(list, nowMs);

  const byKind = new Map<string, T[]>();
  for (const n of sorted) {
    const bucket = byKind.get(n.kind);
    if (bucket) bucket.push(n);
    else byKind.set(n.kind, [n]);
  }

  const groups: NotificationGroup<T>[] = [];
  for (const [kind, items] of byKind) {
    if (items.length >= minGroupSize) {
      groups.push(makeGroup(kind, kind, items, nowMs));
    } else {
      for (const item of items) groups.push(makeGroup(`single:${item.id}`, kind, [item], nowMs));
    }
  }

  groups.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    // Compare by each group's best member under the flat ordering.
    const cmp = compareNotifications(a.items[0], b.items[0], nowMs);
    if (cmp !== 0) return cmp;
    return a.key.localeCompare(b.key);
  });

  const limit = opts.limit;
  if (limit !== undefined && groups.length > limit) {
    const kept = groups.slice(0, Math.max(0, limit));
    const overflowCount = groups
      .slice(kept.length)
      .reduce((sum, g) => sum + g.count, 0);
    return { groups: kept, overflowCount, totalCount: sorted.length };
  }
  return { groups, overflowCount: 0, totalCount: sorted.length };
}

function makeGroup<T extends BundlableNotification>(
  key: string,
  kind: string,
  items: T[],
  nowMs: number,
): NotificationGroup<T> {
  const latest = items.reduce((best, n) => (n.createdAt > best.createdAt ? n : best), items[0]);
  return {
    key,
    kind,
    priority: Math.min(...items.map((n) => notificationPriority(n, nowMs))),
    items,
    count: items.length,
    expandable: items.length > 1,
    latest,
    latestAt: latest.createdAt,
  };
}
