/**
 * Wave 118 — Focus Timer coins (Aarav, Dec 29): 10 coins for every
 * minute you set the timer for. 60 minutes = 600 coins. Flat rate,
 * no multipliers — the number at the top of the circle is exactly
 * what finishing pays, and the top bar shows coins earned so far
 * (10 per whole minute elapsed, capped at the session total).
 */
export const FOCUS_COINS_PER_MINUTE = 10;
export const FOCUS_MIN_MINUTES = 1;
export const FOCUS_MAX_MINUTES = 180;
export const FOCUS_PRESET_MINUTES = [5, 10, 15, 25, 30, 45, 60, 90] as const;

export function clampFocusMinutes(minutes: number): number {
  if (!Number.isFinite(minutes)) return 25;
  return Math.min(FOCUS_MAX_MINUTES, Math.max(FOCUS_MIN_MINUTES, Math.round(minutes)));
}

/** Coins a finished session of this length pays. */
export function focusCoinsForMinutes(minutes: number): number {
  return clampFocusMinutes(minutes) * FOCUS_COINS_PER_MINUTE;
}

/** Coins earned so far: 10 per whole minute elapsed, never more
 *  than the session total. */
export function focusCoinsEarnedSoFar(elapsedMs: number, plannedMinutes: number): number {
  const wholeMinutes = Math.floor(Math.max(0, elapsedMs) / 60000);
  return Math.min(focusCoinsForMinutes(plannedMinutes), wholeMinutes * FOCUS_COINS_PER_MINUTE);
}
