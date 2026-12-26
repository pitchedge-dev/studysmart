/**
 * Wave 63 (#10, scoped down by Aarav Dec 26) — "Help us decide"
 * popup rules.
 *
 * Aarav: "No need to actually implement it. I will just consider
 * it. Just say like your choice helps our decision making."
 *
 * So this is deliberately NOT a voting system: no votes table, no
 * counts, no promises that the top choice gets built. The popup
 * asks what direction the student would like, sends that one
 * note through the EXISTING feedback path (lib/feedback.ts →
 * POST /api/feedback, the same queue Give feedback uses), and
 * thanks them honestly. If the send fails, the note is kept on
 * the device and the UI says so.
 */

export const HELP_US_DECIDE_EVENT = "help-us-decide-open";
export const HELP_US_DECIDE_SEEN_KEY = "studysmart-help-us-decide-seen-at";
export const HELP_US_DECIDE_DONE_KEY = "studysmart-help-us-decide-done-at";

/** Auto-invite at most once per 30 days, and never again for
 *  90 days after someone actually answers. Entry points in nav /
 *  account / footer are always available regardless. */
export const AUTO_INVITE_GAP_MS = 30 * 24 * 60 * 60 * 1000;
export const ANSWERED_GAP_MS = 90 * 24 * 60 * 60 * 1000;
/** Let the page settle first — never ambush on load. */
export const AUTO_INVITE_DELAY_MS = 45_000;

export interface DecideChoice {
  id: string;
  label: string;
  blurb: string;
}

/** Direction choices, plainly worded. These are prompts for a
 *  note to the founder — not ballot options with tallies. */
export const DECIDE_CHOICES: DecideChoice[] = [
  { id: "more-games", label: "More games", blurb: "New Battle Arena modes and worlds" },
  { id: "smarter-tutor", label: "Smarter tutor", blurb: "Better hints and explanations" },
  { id: "music", label: "Music studio", blurb: "More instruments and practice tools" },
  { id: "classroom", label: "Classroom tools", blurb: "Teachers, squads and assignments" },
  { id: "look-and-speed", label: "Look & speed", blurb: "Make everything faster and prettier" },
  { id: "something-else", label: "Something else", blurb: "Tell us in your own words below" },
];

export const MAX_DECIDE_NOTE = 500;

export function isDecideChoiceId(id: string): boolean {
  return DECIDE_CHOICES.some((c) => c.id === id);
}

/** The exact note sent through the existing feedback queue. */
export function decideNoteText(choiceId: string, note: string): string {
  const choice = DECIDE_CHOICES.find((c) => c.id === choiceId);
  const label = choice ? choice.label : "Something else";
  const clean = note.trim().replace(/\s+/g, " ").slice(0, MAX_DECIDE_NOTE);
  return clean
    ? `[Help us decide] I'd like: ${label}. ${clean}`
    : `[Help us decide] I'd like: ${label}.`;
}

/**
 * Should the gentle auto-invite show? Only when the caller says
 * the moment is safe (never during a test — the host is mounted
 * with allowAuto=false on test/arena sections), the gap since
 * last invite has passed, and they haven't answered recently.
 */
export function shouldAutoInvite(args: {
  now: number;
  lastSeenAt: number | null;
  lastAnsweredAt: number | null;
  allowAuto: boolean;
}): boolean {
  if (!args.allowAuto) return false;
  if (args.lastAnsweredAt !== null && args.now - args.lastAnsweredAt < ANSWERED_GAP_MS) {
    return false;
  }
  if (args.lastSeenAt !== null && args.now - args.lastSeenAt < AUTO_INVITE_GAP_MS) {
    return false;
  }
  return true;
}

export function readTimestamp(key: string): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    const n = raw ? Number(raw) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function writeTimestamp(key: string, now: number): void {
  try {
    window.localStorage.setItem(key, String(now));
  } catch {
    // Private mode etc. — frequency cap is best-effort.
  }
}
