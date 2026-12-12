/**
 * Day-by-day study plan from a REAL test date (Dec 1–3 mega-spec, item 4).
 *
 * The existing StudyPlan component spreads modules across the buckets
 * of the "When is your test?" select ("In a week", "In 2+ weeks"...).
 * This module does the same job from an actual calendar date the
 * student picks: modules are dealt across the days from tomorrow up to
 * the day before the test, and the last day is always review. It never
 * invents a date — a missing or past date yields no plan at all.
 *
 * Pure logic, no imports, unit tested in scripts/batch1-logic.test.ts.
 */

export type DayPlanModule = { title: string };

export type DayPlanDay = {
  /** ISO date (YYYY-MM-DD) of this study day. */
  date: string;
  /** "Mon, Dec 7" style label. */
  label: string;
  /** Module titles assigned to this day (empty on the review day). */
  modules: string[];
  /** True for the final day: review, not new material. */
  isReviewDay: boolean;
  /** Suggested minutes for this day (total study time / days). */
  minutes: number | null;
  /** Wave 43 Job E — Still-confused section titles (Confidence
   *  Pulse) to start this day with. Set only on the next study day
   *  (tomorrow when the plan has one), never invented. */
  priority?: string[];
};

export type DayPlan = {
  testDate: string;
  days: DayPlanDay[];
  totalDays: number;
};

/** Whole days from today (local) until the test date. Negative when past. */
export function daysUntilTest(testDate: string, today: Date = new Date()): number {
  const parsed = new Date(`${testDate}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return -1;
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12, 0, 0);
  return Math.round((parsed.getTime() - startOfToday.getTime()) / 86400000);
}

function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dayLabel(d: Date): string {
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

/**
 * Build the plan. `testDate` is YYYY-MM-DD. `totalStudyMinutes` is the
 * session length the student picked (null = no per-day minute target).
 * Returns null when there is no usable date (missing, invalid, or in
 * the past) or no modules — the caller renders nothing instead of a
 * made-up schedule.
 */
export function buildDayPlan(
  testDate: string | undefined,
  modules: DayPlanModule[],
  totalStudyMinutes: number | null = null,
  today: Date = new Date(),
  opts?: { priorityTitles?: string[] }
): DayPlan | null {
  if (!testDate || modules.length === 0) return null;
  const daysLeft = daysUntilTest(testDate, today);
  if (daysLeft < 0) return null;

  const titles = modules.map((m) => m.title).filter((t) => t.trim().length > 0);
  if (titles.length === 0) return null;

  // Wave 43 Job E — Still-confused sections (Confidence Pulse)
  // lead the NEXT study day: tomorrow when the plan spans one,
  // otherwise the only day there is. Deduped, real titles only.
  const priorityTitles = [...new Set((opts?.priorityTitles ?? []).map((t) => t.trim()).filter(Boolean))].slice(0, 5);
  const withPriority = (days: DayPlanDay[]): DayPlanDay[] => {
    if (priorityTitles.length === 0 || days.length === 0) return days;
    const idx = days.length > 1 ? 1 : 0;
    return days.map((d, i) => (i === idx ? { ...d, priority: priorityTitles } : d));
  };

  // Test today: everything is today's review — no multi-day plan.
  if (daysLeft === 0) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12, 0, 0);
    return {
      testDate,
      totalDays: 1,
      days: withPriority([
        {
          date: isoDate(d),
          label: dayLabel(d),
          modules: titles,
          isReviewDay: true,
          minutes: totalStudyMinutes,
        },
      ]),
    };
  }

  // Study days run from today through the day before the test; the
  // last day (the day before the test) is review. `daysLeft` is the
  // count of those days: today counts, because the student is
  // planning right now.
  const studyDays = daysLeft; // today … day-before-test inclusive
  const minutesPerDay =
    totalStudyMinutes !== null && studyDays > 0
      ? Math.max(5, Math.round(totalStudyMinutes / studyDays))
      : null;
  const perDay = Math.ceil(titles.length / studyDays);
  const days: DayPlanDay[] = [];
  for (let i = 0; i < studyDays; i++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i, 12, 0, 0);
    const isReviewDay = i === studyDays - 1;
    const slice = isReviewDay ? [] : titles.slice(i * perDay, (i + 1) * perDay);
    days.push({
      date: isoDate(d),
      label: dayLabel(d),
      modules: slice,
      isReviewDay,
      minutes: minutesPerDay,
    });
  }
  // If modules outnumbered the non-review days, the leftovers go on the
  // review day as "revisit" items rather than being dropped.
  const assigned = days.reduce((n, d) => n + d.modules.length, 0);
  if (assigned < titles.length) {
    const leftover = titles.slice(assigned);
    const last = days[days.length - 1];
    if (last) last.modules = [...leftover];
  }
  return { testDate, days: withPriority(days), totalDays: days.length };
}
