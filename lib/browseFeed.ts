/**
 * Wave 78 — Browse feed logic (likes, views, For You, pagination).
 * Pure functions, unit-tested in lib/browseFeed.test.ts.
 *
 * Honesty rules: counts are real rows only (browse_likes /
 * browse_views, migration 0102). Nothing is seeded; a brand-new
 * public item honestly shows 0 likes / 0 views. Pre-migration the
 * counts loader returns nulls and cards hide the numbers rather
 * than inventing them.
 */

export type BrowseCounts = { likes: number; views: number };

/** Compact count label: 0, 7, 999, 1.2k, 34k, 1.1M. */
export function formatBrowseCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n < 1000) return String(Math.floor(n));
  if (n < 10_000) return `${trimZero(n / 1000)}k`;
  if (n < 1_000_000) return `${Math.floor(n / 1000)}k`;
  return `${trimZero(n / 1_000_000)}M`;
}
function trimZero(v: number): string {
  const s = v.toFixed(1);
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

/** Author display: first name only (privacy for student authors). */
export function authorFirstName(name: string | null | undefined): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (!first || first.includes("@")) return null;
  return first;
}

/**
 * Optimistic like toggle state. Server is source of truth; this is
 * what the button shows instantly and rolls back to on failure.
 */
export function toggleLikeState(
  liked: boolean,
  count: number
): { liked: boolean; count: number } {
  return liked
    ? { liked: false, count: Math.max(0, count - 1) }
    : { liked: true, count: count + 1 };
}

/**
 * View dedupe: one counted view per viewer per item per local day.
 * viewerKey is the account id when signed in, else a random
 * on-device id. The DB unique constraint enforces the same rule
 * server-side; this key is the client-side guard.
 */
export function viewDedupeKey(guideId: string, dayIso: string): string {
  return `studysmart-browse-viewed:${guideId}:${dayIso}`;
}
export function localDayIso(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function isValidViewerKey(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(v);
}
export function isUuid(v: unknown): v is string {
  return (
    typeof v === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
  );
}

/**
 * For You score: likes weigh most (a deliberate tap), views less
 * (passive), recency decays over ~60 days, personalization subject
 * match boosts. Deterministic and explainable — no black box.
 */
export function forYouScore(input: {
  likes: number | null;
  views: number | null;
  publishedMs: number;
  subjectMatch: boolean;
  nowMs: number;
}): number {
  const likes = Math.max(0, input.likes ?? 0);
  const views = Math.max(0, input.views ?? 0);
  const ageDays = Math.max(0, (input.nowMs - input.publishedMs) / 86_400_000);
  const recency = Math.max(0, 10 - ageDays / 6); // 10 → 0 over 60 days
  return likes * 5 + Math.log10(views + 1) * 4 + recency + (input.subjectMatch ? 8 : 0);
}

export const BROWSE_PAGE_SIZE = 12;

/** Paged feed slice: page is 1-based count of pages shown. */
export function feedPage<T>(items: T[], pagesShown: number): {
  shown: T[];
  hasMore: boolean;
  total: number;
} {
  const pages = Math.max(1, Math.floor(pagesShown) || 1);
  const shown = items.slice(0, pages * BROWSE_PAGE_SIZE);
  return { shown, hasMore: shown.length < items.length, total: items.length };
}
