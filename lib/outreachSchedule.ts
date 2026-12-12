/**
 * Outreach scheduling — pure time-zone math (Dec 5, auto-email engine).
 *
 * The founder's rules, as pure functions with no network or database:
 * - every drip email goes out at 7:30 AM in the RECIPIENT's local
 *   time zone (EST/CST/MST/PST), weekdays only;
 * - step 2 is the Day-4 bump (step-1 local date + 3: the Tue
 *   Jan 12 2027 cohort gets it Fri Jan 15) and step 3 is the Day-9
 *   final (step-1 local date + 9: Thu Jan 21) — owner dates, Wave 43
 *   Job U. followUpSlot in lib/outreachLaunch.ts anchors both on
 *   step 1; daysUntilStep below is the step-to-step gap the drip
 *   route uses when only the previous send is known;
 * - sends are paced 3–5 minutes apart (4 minutes) and capped at
 *   40–50 per day (45).
 *
 * All times are stored as UTC instants (next_send_at); the local
 * 7:30 AM slot is computed from the recipient's IANA zone with
 * Intl.DateTimeFormat, so daylight saving is handled by the runtime,
 * not by a hand-rolled offset table.
 *
 * Vercel-side note: the drip due-check cron in vercel.json runs once
 * daily at 12:30 UTC (7:30 AM Eastern) because Vercel Hobby allows
 * only one cron per day — hourly checks need the paid Pro plan. The
 * per-recipient 7:30 AM local scheduling above still applies; the
 * daily cron just sweeps every due row once. (Do NOT add explanatory
 * fields to vercel.json itself — Vercel rejects unknown properties
 * like "$comment" at deploy time.)
 */

export const SEND_HOUR_LOCAL = 7;
export const SEND_MINUTE_LOCAL = 30;
export const PACING_MINUTES = 4;
export const DAILY_SEND_CAP = 45;

export type LocalParts = {
  year: number;
  month: number; // 0-based, like Date
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0 = Sunday … 6 = Saturday
};

const partsFormatter = (timeZone: string): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
    hourCycle: "h23",
  });

/** Local wall-clock parts of a UTC instant in the given IANA zone. */
export function localParts(date: Date, timeZone: string): LocalParts {
  const parts = partsFormatter(timeZone).formatToParts(date);
  const get = (type: string): number => {
    const found = parts.find((p) => p.type === type);
    return found ? Number(found.value) : 0;
  };
  const weekdayStr = parts.find((p) => p.type === "weekday")?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekdayStr);
  return {
    year: get("year"),
    month: get("month") - 1,
    day: get("day"),
    hour: get("hour") === 24 ? 0 : get("hour"),
    minute: get("minute"),
    weekday: weekday < 0 ? 0 : weekday,
  };
}

/**
 * Convert a local wall time in `timeZone` to the UTC instant it
 * denotes. Iterates the offset twice, which converges for every real
 * zone (including across a DST boundary).
 */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): Date {
  const targetAsUtc = Date.UTC(year, month, day, hour, minute);
  let guess = new Date(targetAsUtc);
  for (let i = 0; i < 3; i++) {
    const p = localParts(guess, timeZone);
    const guessAsUtc = Date.UTC(p.year, p.month, p.day, p.hour, p.minute);
    const diff = targetAsUtc - guessAsUtc;
    if (diff === 0) break;
    guess = new Date(guess.getTime() + diff);
  }
  return guess;
}

/** True when the local date of `date` in `timeZone` is Mon–Fri. */
export function isWeekdayLocal(date: Date, timeZone: string): boolean {
  const wd = localParts(date, timeZone).weekday;
  return wd !== 0 && wd !== 6;
}

/**
 * The next 7:30 AM local slot at or after `from`, skipping
 * Saturday/Sunday (a Friday 7:30 AM send stays Friday; anything due
 * Saturday or Sunday waits until Monday 7:30 AM).
 */
export function nextWeekday730(from: Date, timeZone: string): Date {
  let day = localParts(from, timeZone);
  for (let guard = 0; guard < 10; guard++) {
    const slot = zonedTimeToUtc(
      day.year,
      day.month,
      day.day,
      SEND_HOUR_LOCAL,
      SEND_MINUTE_LOCAL,
      timeZone
    );
    if (slot.getTime() >= from.getTime() && day.weekday !== 0 && day.weekday !== 6) {
      return slot;
    }
    // Advance one local day (noon UTC is safely the next local date
    // for every US zone).
    day = localParts(new Date(Date.UTC(day.year, day.month, day.day + 1, 12)), timeZone);
  }
  // Unreachable in practice (10 days always contain a weekday).
  return zonedTimeToUtc(day.year, day.month, day.day, SEND_HOUR_LOCAL, SEND_MINUTE_LOCAL, timeZone);
}

/**
 * Slot for the NEXT drip step: `daysAfter` days after the previous
 * step was sent, at 7:30 AM in the recipient's zone, pushed forward
 * past weekends. Step 2 is 4 days after step 1; step 3 is 5 days
 * after step 2.
 */
export function nextStepSlot(
  lastSentAt: Date,
  daysAfter: number,
  timeZone: string
): Date {
  const local = localParts(lastSentAt, timeZone);
  const target = new Date(Date.UTC(local.year, local.month, local.day + daysAfter, 12));
  const targetLocal = localParts(target, timeZone);
  let day = targetLocal;
  for (let guard = 0; guard < 10; guard++) {
    const slot = zonedTimeToUtc(
      day.year,
      day.month,
      day.day,
      SEND_HOUR_LOCAL,
      SEND_MINUTE_LOCAL,
      timeZone
    );
    if (day.weekday !== 0 && day.weekday !== 6) return slot;
    day = localParts(new Date(Date.UTC(day.year, day.month, day.day + 1, 12)), timeZone);
  }
  return zonedTimeToUtc(day.year, day.month, day.day, SEND_HOUR_LOCAL, SEND_MINUTE_LOCAL, timeZone);
}

/**
 * Pacing offset for a new slot: how many already-scheduled slots
 * fall inside the 3-hour window starting at `baseSlot`, times the
 * 4-minute pacing gap. So the first school of the day goes at
 * 7:30 AM local, the second at 7:34, the third at 7:38, and so on —
 * nobody's inbox gets blasted, and the daily cap bounds the window
 * to about three hours.
 */
export function staggerMinutes(existingSlots: Date[], baseSlot: Date): number {
  const windowEnd = baseSlot.getTime() + 3 * 60 * 60 * 1000;
  let count = 0;
  for (const slot of existingSlots) {
    const t = slot.getTime();
    if (t >= baseSlot.getTime() && t < windowEnd) count++;
  }
  return count * PACING_MINUTES;
}

/** Sends left today under the daily cap (default 45). */
export function remainingDailyCap(sentToday: number, cap: number = DAILY_SEND_CAP): number {
  return Math.max(0, cap - sentToday);
}

/**
 * Days between drip steps (Wave 43 Job U owner dates): step 1 →
 * step 2 is +3 calendar days (Day 4: Tue Jan 12 → Fri Jan 15) and
 * step 2 → step 3 is +6 (Day 9: Fri Jan 15 → Thu Jan 21). The drip
 * route prefers anchoring on step1_sent_at via followUpSlot; this
 * gap is the fallback when that stamp is missing.
 */
export function daysUntilStep(step: 2 | 3): number {
  return step === 2 ? 3 : 6;
}
