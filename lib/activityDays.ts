/**
 * Pure activity-day helpers (Dec 5, Wave 2 integration fix).
 *
 * todayKey / dateKeyOffset / computeTabLockStreak used to live in
 * lib/activity.ts, which imports React hooks at module top level —
 * so importing them from server code (lib/schoolSupabase.ts, used
 * by API routes) broke the production build ("You're importing a
 * component that needs useState..."). These helpers touch no React
 * and no browser APIs, so they live here instead; activity.ts
 * re-exports them so existing imports keep working. Behaviour is
 * pinned by lib/activity.test.ts through that re-export.
 */

export function todayKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function dateKeyOffset(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return todayKey(d);
}

/** Minimal day shape for the Tab-Lock streak: only the locked count matters. */
export type TabLockDay = {
  tabLockedSessions?: number;
};

function isTabLockDay(day: TabLockDay | undefined): boolean {
  if (!day) return false;
  return (day.tabLockedSessions ?? 0) > 0;
}

/** Consecutive days with at least one Tab-Lock focus session, ending
 *  today (or yesterday, if today has no locked session yet) — the same
 *  start rule as computeStreak. A day with focus sessions but no locked
 *  session breaks the streak, as does any gap day. */
export function computeTabLockStreak(days: Record<string, TabLockDay>): number {
  let streak = 0;
  // If today has no locked session yet, the streak is measured from yesterday.
  const startOffset = isTabLockDay(days[todayKey()]) ? 0 : 1;
  for (let i = startOffset; ; i++) {
    if (isTabLockDay(days[dateKeyOffset(i)])) streak += 1;
    else break;
  }
  return streak;
}
