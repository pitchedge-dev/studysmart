/**
 * Weekend Academic Cup — pure logic (Batch 4, B3).
 *
 * The cup runs Friday 00:00 → Sunday 23:59 local time, every week.
 * Totals are summed from real arena_scores rows only — a school with
 * no rows totals zero, never an invented number.
 */

/** The cup window for the week containing `now`. */
export function weekendCupWindow(now = new Date()): {
  start: Date;
  end: Date;
  active: boolean;
  /** Days until the next cup starts (0 when live). */
  daysUntilNext: number;
} {
  const day = now.getDay(); // 0 Sun … 5 Fri, 6 Sat
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  // This week's Friday: Fri/Sat/Sun → the Friday just passed (Sunday:
  // two days ago); Mon–Thu → the coming Friday.
  const fridayDate = new Date(start);
  if (day >= 5 || day === 0) {
    fridayDate.setDate(start.getDate() - (day === 0 ? 2 : day - 5));
  } else {
    fridayDate.setDate(start.getDate() + (5 - day));
  }
  const end = new Date(fridayDate);
  end.setDate(fridayDate.getDate() + 2);
  end.setHours(23, 59, 59, 999);
  const active = now >= fridayDate && now <= end;
  const daysUntilNext = active ? 0 : Math.ceil((fridayDate.getTime() - start.getTime()) / 86400000);
  return { start: fridayDate, end, active, daysUntilNext };
}

/** Sum real cup rows into per-school totals and win counts.
 *  A "win" is a finished game at ≥70% accuracy — the app's own win
 *  line (see lib/achievements.ts ARENA_WIN_ACCURACY). */
export function sumCupTotals(
  rows: Array<{ school_id: string | null; score: number; accuracy: number; answered: number }>
): { totals: Record<string, number>; wins: Record<string, number> } {
  const totals: Record<string, number> = {};
  const wins: Record<string, number> = {};
  for (const row of rows) {
    if (!row.school_id) continue;
    totals[row.school_id] = (totals[row.school_id] ?? 0) + (Number(row.score) || 0);
    if (row.answered > 0 && Number(row.accuracy) >= 0.7) {
      wins[row.school_id] = (wins[row.school_id] ?? 0) + 1;
    }
  }
  return { totals, wins };
}
