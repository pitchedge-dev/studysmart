/**
 * Wave 62 — streak rescue / comeback nudges (Aarav approved idea
 * #3, Dec 26). Pure eligibility + copy built ONLY from the
 * student's real activity records (lib/activity days + last
 * guide). Nothing is invented: no streak, no nudge; no last
 * guide, no guide mention.
 *
 * Rules:
 *   - Rescue: studied yesterday (streak >= 1 alive), not yet
 *     today, and it is evening (local hour >= 17) — the streak
 *     is genuinely at risk tonight. Max 1 rescue nudge per day.
 *   - Comeback: last study day was 7+ days ago and the student
 *     has a real history to come back to. Once per absence —
 *     dismissed or shown, it does not repeat until they study
 *     again and then go absent again.
 *   - Never during a test/exam/arena run (caller passes
 *     inTest; the card also only mounts on the home section).
 *   - Applies to current accounts exactly like new ones — it is
 *     driven by activity, not account age.
 *
 * Email: there is no sender yet (domain email pending), so
 * nothing is sent. buildComebackEmailDraft() returns the draft
 * payload the newsletter queue (Wave 60) can enqueue unchanged
 * once a from-address exists.
 */
import { todayKey } from "./activityDays";

/** Minimal mirror of lib/activity's ActivityDay (that module pulls
 *  React hooks; this one stays pure for tests/server reuse). */
export type NudgeDay = {
  questionsAnswered: number;
  sectionsCompleted: number;
  guidesGenerated: number;
  focusSessions?: number;
};

/** Same rule as lib/activity isStudyDay. */
export function isNudgeStudyDay(day: NudgeDay | undefined): boolean {
  if (!day) return false;
  return (
    day.questionsAnswered > 0 ||
    day.sectionsCompleted > 0 ||
    day.guidesGenerated > 0 ||
    (day.focusSessions ?? 0) > 0
  );
}

function dateKeyOffsetFrom(now: Date, daysAgo: number): string {
  const d = new Date(now);
  d.setDate(d.getDate() - daysAgo);
  return todayKey(d);
}

export const RESCUE_EVENING_HOUR = 17;
export const COMEBACK_ABSENT_DAYS = 7;

export type NudgeKind = "rescue" | "comeback";

export type NudgeState = {
  /** Local date key of the last rescue nudge shown. */
  lastRescueDate: string | null;
  /** Last-study date key the comeback nudge was shown for. */
  comebackShownForLastStudy: string | null;
};

export const EMPTY_NUDGE_STATE: NudgeState = {
  lastRescueDate: null,
  comebackShownForLastStudy: null,
};

export type NudgeDecision = {
  kind: NudgeKind;
  streak: number;
  daysAbsent: number;
  lastStudyDate: string;
} | null;

/** Most recent study day key, or null when there is no history. */
export function lastStudyDateKey(
  days: Record<string, NudgeDay>,
  now: Date = new Date()
): string | null {
  for (let i = 0; i <= 366; i++) {
    const key = dateKeyOffsetFrom(now, i);
    if (isNudgeStudyDay(days[key])) return key;
  }
  return null;
}

function daysBetweenKeys(a: string, b: string): number {
  const ms = new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime();
  return Math.round(ms / (24 * 60 * 60 * 1000));
}

export function decideNudge(input: {
  days: Record<string, NudgeDay>;
  streak: number;
  state: NudgeState;
  inTest: boolean;
  now?: Date;
}): NudgeDecision {
  const now = input.now ?? new Date();
  if (input.inTest) return null;
  const today = todayKey(now);
  if (isNudgeStudyDay(input.days[today])) return null; // already studied
  const last = lastStudyDateKey(input.days, now);
  if (!last) return null; // no real history — nothing to rescue
  const absent = daysBetweenKeys(last, today);

  // Comeback wins over rescue (absent a week is the bigger story).
  if (absent >= COMEBACK_ABSENT_DAYS) {
    if (input.state.comebackShownForLastStudy === last) return null;
    return { kind: "comeback", streak: input.streak, daysAbsent: absent, lastStudyDate: last };
  }
  // Rescue: streak alive from yesterday, evening, once per day.
  if (
    absent === 1 &&
    input.streak >= 1 &&
    now.getHours() >= RESCUE_EVENING_HOUR &&
    input.state.lastRescueDate !== today
  ) {
    return { kind: "rescue", streak: input.streak, daysAbsent: 1, lastStudyDate: last };
  }
  return null;
}

/** Record that a nudge was shown/dismissed (caps live here). */
export function markNudgeShown(
  state: NudgeState,
  decision: NonNullable<NudgeDecision>,
  now: Date = new Date()
): NudgeState {
  return decision.kind === "rescue"
    ? { ...state, lastRescueDate: todayKey(now) }
    : { ...state, comebackShownForLastStudy: decision.lastStudyDate };
}

export function nudgeCopy(
  decision: NonNullable<NudgeDecision>,
  lastGuideTitle: string | null
): { title: string; body: string; action: string } {
  const guide = lastGuideTitle?.trim()
    ? ` Pick “${lastGuideTitle.trim()}” back up, or start something new.`
    : "";
  if (decision.kind === "rescue") {
    return {
      title: `Your ${decision.streak}-day streak ends tonight`,
      body: `One quick session keeps it alive.${guide}`,
      action: "Study for 5 minutes",
    };
  }
  return {
    title: "Your study path is still here",
    body: `It's been ${decision.daysAbsent} days since your last session.${guide} Five minutes is enough to restart.`,
    action: "Pick up where I left off",
  };
}

/**
 * Queued-draft payload for the comeback email. NOT sent anywhere:
 * no sender address exists yet. Wave 60's newsletter queue can
 * enqueue this verbatim once Aarav names the from-address.
 */
export function buildComebackEmailDraft(input: {
  firstName: string | null;
  decision: NonNullable<NudgeDecision>;
  lastGuideTitle: string | null;
}): { subject: string; text: string; status: "draft-queued-no-sender" } {
  const copy = nudgeCopy(input.decision, input.lastGuideTitle);
  const hello = input.firstName?.trim() ? `Hi ${input.firstName.trim()},` : "Hi,";
  return {
    subject: copy.title,
    text: `${hello}\n\n${copy.body}\n\nOpen StudySMART: https://studysmart-tau.vercel.app\n\n— StudySMART`,
    status: "draft-queued-no-sender",
  };
}
