/**
 * Wave 82 — opt-in class leaderboard (idea 5, approved Dec 27).
 *
 * Privacy rules, enforced server-side in migration 0104 and mirrored
 * here for display:
 *  - Opt-in only. Nobody appears until they turn it on themselves,
 *    and turning it off removes them instantly.
 *  - Scoped to a real class / squad / school the viewer belongs to.
 *  - Names are first name + last initial at most ("Maya C.").
 *  - Numbers are real study_activity totals for the current week
 *    (Monday–Sunday); the board resets every Monday. No seed rows,
 *    no invented classmates.
 */

export type LeaderboardScopeType = "class" | "squad" | "school";

export type LeaderboardScope = {
  type: LeaderboardScopeType;
  id: string;
  label: string;
  /** How many members of this scope have opted in (real count). */
  optedInCount: number;
};

export type LeaderboardRow = {
  userId: string;
  /** Already privacy-trimmed by the RPC; re-trimmed here defensively. */
  displayName: string;
  xp: number;
  questionsCorrect: number;
  /** Distinct study days this week (the weekly streak). */
  studyDays: number;
  isYou: boolean;
};

export type RankedLeaderboardRow = LeaderboardRow & { rank: number };

/** First name + last initial max. Emails/blank become "Student". */
export function leaderboardDisplayName(raw: string | null | undefined): string {
  const name = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!name || name.includes("@")) return "Student";
  const parts = name.split(" ");
  const first = parts[0];
  if (parts.length === 1) return first;
  const lastInitial = parts[parts.length - 1].replace(/[^A-Za-z]/g, "").charAt(0);
  return lastInitial ? `${first} ${lastInitial.toUpperCase()}.` : first;
}

/** Monday (local) of the week containing `date`, as YYYY-MM-DD. */
export function leaderboardWeekStart(date: Date): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dow = d.getDay(); // 0 Sun … 6 Sat
  const back = dow === 0 ? 6 : dow - 1; // days since Monday
  d.setDate(d.getDate() - back);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** True when two dates fall in the same leaderboard week. */
export function sameLeaderboardWeek(a: Date, b: Date): boolean {
  return leaderboardWeekStart(a) === leaderboardWeekStart(b);
}

/**
 * Rank by coins, then questions correct, then study days, then name.
 * Ties on all three numbers share a rank (competition ranking:
 * 1, 1, 3). Rows with negative/garbage numbers are clamped to 0.
 */
export function rankLeaderboard(rows: LeaderboardRow[]): RankedLeaderboardRow[] {
  const clean = rows.map((r) => ({
    ...r,
    displayName: leaderboardDisplayName(r.displayName),
    xp: Math.max(0, Math.floor(r.xp) || 0),
    questionsCorrect: Math.max(0, Math.floor(r.questionsCorrect) || 0),
    studyDays: Math.min(7, Math.max(0, Math.floor(r.studyDays) || 0)),
  }));
  clean.sort(
    (a, b) =>
      b.xp - a.xp ||
      b.questionsCorrect - a.questionsCorrect ||
      b.studyDays - a.studyDays ||
      a.displayName.localeCompare(b.displayName),
  );
  let rank = 0;
  return clean.map((row, i) => {
    const prev = clean[i - 1];
    if (
      !prev ||
      prev.xp !== row.xp ||
      prev.questionsCorrect !== row.questionsCorrect ||
      prev.studyDays !== row.studyDays
    ) {
      rank = i + 1;
    }
    return { ...row, rank };
  });
}

/**
 * Opt-out is instant and local-first: the viewer's own row disappears
 * from any already-loaded board the moment they turn it off, without
 * waiting for a refetch. (The RPC also stops returning them to
 * everyone else as soon as the opt-in row flips.)
 */
export function applyOptOut(
  rows: LeaderboardRow[],
  userId: string,
): LeaderboardRow[] {
  return rows.filter((r) => r.userId !== userId);
}

export function scopeTypeLabel(type: LeaderboardScopeType): string {
  return type === "class" ? "Class" : type === "squad" ? "Squad" : "School";
}
