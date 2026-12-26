/**
 * Wave 72 — guide feedback timing (Aarav, Dec 26 night).
 *
 * "The give-a-feedback pop-up in the study guides pops up right
 * after you make the study guide, before I even have the chance
 * to look at the study guide... add a page at the bottom of
 * every study guide that says give feedback, and a pop-up that
 * pops up like four minutes after using the study guide."
 *
 * So the guide-generated auto prompt no longer fires seconds
 * after generation. Instead:
 *   - Every guide carries a permanent "Give feedback" section
 *     at the bottom (components/GuideFeedbackSection.tsx) —
 *     stars + comment through the existing feedback path.
 *   - The automatic prompt may appear only after 4 minutes of
 *     actually viewing/using THIS guide: visible-tab time only,
 *     accumulated per guide, reset when the guide changes, once
 *     per guide. It is a small bottom-corner pill — never
 *     covering the guide top — and it claims a slot from the
 *     popup coordinator (5-minute spacing, signup grace) like
 *     every other auto popup.
 *   - The Wave 60 caps still apply on top (2/day/account, ≥4h
 *     apart, silent after submitting this session): frequent
 *     across the site, never a nag loop on one guide.
 *
 * This file is the pure timing core; the component owns the
 * ticker and rendering.
 */

/** Visible guide-use time before the auto prompt may appear. */
export const GUIDE_FEEDBACK_PROMPT_AFTER_MS = 4 * 60 * 1000;

export type GuideViewTimeState = {
  guideKey: string | null;
  /** Accumulated visible milliseconds on this guide. */
  visibleMs: number;
  /** The auto prompt already fired (or was finally skipped) for
   *  this guide — never twice for the same guide. */
  prompted: boolean;
};

export const EMPTY_GUIDE_VIEW_TIME: GuideViewTimeState = {
  guideKey: null,
  visibleMs: 0,
  prompted: false,
};

/**
 * Accumulate one ticker step. Switching guides resets the clock
 * (a new guide gets its own full 4 minutes); hidden-tab time and
 * suppressed time (quiz/test/generating) do not count.
 */
export function accumulateGuideViewTime(
  state: GuideViewTimeState,
  step: {
    guideKey: string;
    deltaMs: number;
    visible: boolean;
    suppressed?: boolean;
  },
): GuideViewTimeState {
  if (!step.guideKey) return state;
  const base =
    state.guideKey === step.guideKey
      ? state
      : { guideKey: step.guideKey, visibleMs: 0, prompted: false };
  if (!step.visible || step.suppressed || step.deltaMs <= 0) return base;
  return { ...base, visibleMs: base.visibleMs + step.deltaMs };
}

/** True once this guide has had its 4 minutes of real use and
 *  the auto prompt has not fired for it yet. */
export function shouldPromptGuideFeedback(
  state: GuideViewTimeState,
): boolean {
  return (
    state.guideKey !== null &&
    !state.prompted &&
    state.visibleMs >= GUIDE_FEEDBACK_PROMPT_AFTER_MS
  );
}

export function markGuideFeedbackPrompted(
  state: GuideViewTimeState,
): GuideViewTimeState {
  return { ...state, prompted: true };
}
