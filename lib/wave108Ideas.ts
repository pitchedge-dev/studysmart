/**
 * Wave 108 — Aarav's picked ideas (Dec 27): 1 Continue, 3 earned
 * streak freeze, 4 weak-spot of the day, 5 parent weekly email
 * readiness, 6 teacher quick-assign, 9 achievements wall (already
 * live on profile + section; verified, not rebuilt).
 * Pure logic only — every number comes from real activity/records.
 */

/** Study days of real studying that earn one streak freeze. */
export const FREEZE_EARN_EVERY_STUDY_DAYS = 5;
/** Most earned freezes a student can bank at once. */
export const FREEZE_BANK_CAP = 2;

export type FreezeProgress = {
  studyDays: number;
  /** Freezes earned in total by studying (before banking cap). */
  earnedTotal: number;
  /** Study days until the next freeze is earned (0 = just earned). */
  daysToNext: number;
  /** Progress toward next freeze, 0..1. */
  progress: number;
};

export function freezeProgress(studyDays: number): FreezeProgress {
  const days = Math.max(0, Math.floor(studyDays || 0));
  const earnedTotal = Math.floor(days / FREEZE_EARN_EVERY_STUDY_DAYS);
  const intoCycle = days % FREEZE_EARN_EVERY_STUDY_DAYS;
  return {
    studyDays: days,
    earnedTotal,
    daysToNext: intoCycle === 0 && days > 0 ? 0 : FREEZE_EARN_EVERY_STUDY_DAYS - intoCycle,
    progress: intoCycle / FREEZE_EARN_EVERY_STUDY_DAYS,
  };
}

/**
 * How many earned freezes are still unclaimed, given how many were
 * already claimed and how many shields are currently banked. The
 * bank cap stops hoarding: at cap, claiming waits until one is used.
 */
export function claimableFreezes(input: {
  studyDays: number;
  alreadyClaimed: number;
  shieldsOwned: number;
}): number {
  const { earnedTotal } = freezeProgress(input.studyDays);
  const unclaimed = Math.max(0, earnedTotal - Math.max(0, input.alreadyClaimed));
  const room = Math.max(0, FREEZE_BANK_CAP - Math.max(0, input.shieldsOwned));
  return Math.min(unclaimed, room);
}

export type WeakSpotRecord = {
  concept_title: string;
  module_title?: string | null;
  misses: number | null;
  correct_streak: number | null;
  total_attempts: number | null;
};

/**
 * Weak-spot of the day: one real missed concept, chosen
 * deterministically from the weakest five so it rotates daily but
 * never invents a weakness. Null when nothing has been missed.
 */
export function weakSpotOfDay(
  records: WeakSpotRecord[],
  dateKey: string
): WeakSpotRecord | null {
  const weak = (records ?? [])
    .filter((r) => (r.misses ?? 0) > 0 && (r.correct_streak ?? 0) < 2 && r.concept_title?.trim())
    .sort(
      (a, b) =>
        (b.misses ?? 0) - (a.misses ?? 0) ||
        (b.total_attempts ?? 0) - (a.total_attempts ?? 0) ||
        a.concept_title.localeCompare(b.concept_title)
    )
    .slice(0, 5);
  if (weak.length === 0) return null;
  let hash = 0;
  for (const ch of dateKey) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return weak[hash % weak.length];
}

/** Teacher quick-assign link: student lands in the generator with
 *  the topic prefilled; optional class code auto-joins (existing
 *  ?classCode= pending-code flow). */
export function quickAssignUrl(
  origin: string,
  topic: string,
  classCode?: string
): string | null {
  const t = topic.trim().slice(0, 300);
  if (!t) return null;
  const base = origin.replace(/\/$/, "");
  const params = new URLSearchParams({ section: "generate", topic: t });
  const code = classCode?.trim();
  if (code) params.set("classCode", code.slice(0, 64));
  return `${base}/?${params.toString()}`;
}

/** Parent weekly email readiness — sending needs a configured
 *  sender (domain email). Until then reports queue as drafts. */
export function parentEmailReadiness(env: Record<string, string | undefined>): { ready: boolean; note: string } {
  const ready = Boolean(env.RESEND_API_KEY?.trim() && env.PARENT_REPORT_FROM_EMAIL?.trim());
  return {
    ready,
    note: ready
      ? "Sender configured — queued parent reports can be sent."
      : "Sending off — drafts queue until StudySMART's sender address (domain email) is configured.",
  };
}
