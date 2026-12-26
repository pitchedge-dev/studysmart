/**
 * Wave 69 — new-account guided tour (Aarav Dec 26: "walk them
 * through how to use the site... the site takes over and shows
 * you this is here, use this, like other sites do. Not a video.
 * Show everything important but don't keep it too long.").
 *
 * ONE first-run experience: this spotlight tour replaces the old
 * SpotlightTour card modal AND the WelcomeModal auto-show (both
 * described features in a card instead of pointing at them, and
 * could run back-to-back). Manual "How it works" / Ctrl-K /
 * account "Take the tour" all replay THIS tour.
 *
 * Coordination (Wave 72 owns global popup pacing): while the
 * tour is open its overlay is role="dialog" aria-modal="true",
 * which the newsletter popup and personalization quiz already
 * check before opening — so they wait. The tour likewise waits
 * for any open dialog (signup, onboarding wizard, free-welcome)
 * before auto-starting, and stamps LAST_POPUP_KEY +
 * documentElement.dataset.tourActive + start/end events so the
 * pacing layer can space other popups after it.
 */

export const GUIDED_TOUR_OPEN_EVENT = "guided-tour-open";
export const GUIDED_TOUR_STARTED_EVENT = "guided-tour-started";
export const GUIDED_TOUR_ENDED_EVENT = "guided-tour-ended";
/** Shared "a popup was just shown" stamp for popup pacing. */
export const LAST_POPUP_KEY = "studysmart:last-popup-at";
export const TOUR_DONE_PREFIX = "studysmart:guided-tour-done:";
/** Auto-start only for genuinely new accounts (replay is for all). */
export const TOUR_NEW_ACCOUNT_DAYS = 7;

export type TourStop = {
  id: string;
  /** CSS selector for the REAL element to spotlight. */
  selector: string;
  title: string;
  body: string;
};

/** 9 stops max, best features first, one idea each. Targets are
 *  data-tour anchors on the home page; a stop whose element is
 *  missing (role/version differences) is skipped, never faked. */
export const TOUR_STOPS: TourStop[] = [
  {
    id: "make-guide",
    selector: '[data-tour="make-guide"]',
    title: "Start here: make a guide",
    body: "Type any topic — or paste your notes further down — and StudySMART builds a full study guide with practice questions and a quiz, fresh every time.",
  },
  {
    id: "guide-mode",
    selector: '[data-tour="guide-mode"]',
    title: "Normal or Memorization",
    body: "Normal gives you the full guide. Memorization is hardcore recall from your own notes, for when you have to actually remember it word for word.",
  },
  {
    id: "homework",
    selector: '[data-tour="tile-homework-help"]',
    title: "Homework Help",
    body: "Stuck on homework? Talk it through face to face on AI Video, or type it in AI Text Assistance. It hints first and never just hands over the answer.",
  },
  {
    id: "arena",
    selector: '[data-tour="tile-battle-arena"]',
    title: "Battle Arena",
    body: "Turn any topic into quiz battles and boss fights. Earn coins for right answers and spend them in the shop between questions.",
  },
  {
    id: "music",
    selector: '[data-tour="tile-music-studio"]',
    title: "Music Studio",
    body: "Practice your instrument with warmups, note-by-note breakdowns and feedback. It asks your instrument and level first, then adjusts to you.",
  },
  {
    id: "your-path",
    selector: '[data-tour="your-path"]',
    title: "Your Path",
    body: "This map shows exactly what you've mastered and what keeps tripping you up, so you always know what to study next.",
  },
  {
    id: "features",
    selector: '[data-tour="features"]',
    title: "Every feature, one place",
    body: "Calculator, flashcards, timers, Browse library and more — search or tap here instead of hunting through menus.",
  },
  {
    id: "pet",
    selector: '[data-tour="tile-my-pet"]',
    title: "Your pet",
    body: "Study to keep your streak alive and your pet grows with you. It lives in its own home — tap here to visit.",
  },
  {
    id: "account",
    selector: '[data-tour="account"]',
    title: "Your account & codes",
    body: "Tap your name for your plan, classroom and quick links. Got a school, family or Scholar code? Redeem it in here — every account starts Free until then.",
  },
];

export function tourDoneKey(userId?: string | null): string {
  const id = typeof userId === "string" ? userId.trim() : "";
  return `${TOUR_DONE_PREFIX}${id || "guest"}`;
}

type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export function hasDoneTour(
  storage: StorageLike | null | undefined,
  userId?: string | null,
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(tourDoneKey(userId)) === "1";
  } catch {
    return false;
  }
}

export function markTourDone(
  storage: StorageLike | null | undefined,
  userId?: string | null,
): void {
  if (!storage) return;
  try {
    storage.setItem(tourDoneKey(userId), "1");
    storage.setItem(LAST_POPUP_KEY, new Date().toISOString());
  } catch {
    /* best-effort */
  }
}

/**
 * Auto-start gate: brand-new signed-in accounts only, once,
 * on the home page, with nothing else open. Current accounts
 * are never force-toured — they get the replay entry points.
 * `alreadyWalkedThrough` covers the old welcome/spotlight
 * completion flags so nobody gets walked twice.
 */
export function shouldAutoStartTour(args: {
  userId: string | null;
  accountCreatedAt: string | null;
  now: Date;
  done: boolean;
  alreadyWalkedThrough: boolean;
  onHome: boolean;
  dialogOpen: boolean;
  targetsPresent: boolean;
}): boolean {
  if (!args.userId || args.done || args.alreadyWalkedThrough) return false;
  if (!args.onHome || args.dialogOpen || !args.targetsPresent) return false;
  if (!args.accountCreatedAt) return false;
  const created = Date.parse(args.accountCreatedAt);
  if (!Number.isFinite(created)) return false;
  const ageMs = args.now.getTime() - created;
  return ageMs >= 0 && ageMs <= TOUR_NEW_ACCOUNT_DAYS * 24 * 60 * 60 * 1000;
}

/** Stops whose real element exists right now, in tour order. */
export function availableStops(
  stops: TourStop[],
  isPresent: (selector: string) => boolean,
): TourStop[] {
  return stops.filter((s) => {
    try {
      return isPresent(s.selector);
    } catch {
      return false;
    }
  });
}

export type Rect = { top: number; left: number; width: number; height: number };

/** Tooltip goes below the target unless there isn't room, then above. */
export function tooltipSide(
  rect: Rect,
  viewportHeight: number,
  tooltipHeight: number,
  gap = 14,
): "below" | "above" {
  const below = viewportHeight - (rect.top + rect.height);
  if (below >= tooltipHeight + gap) return "below";
  return rect.top >= tooltipHeight + gap ? "above" : "below";
}

/** Clamp tooltip position fully inside the viewport (phone-safe). */
export function tooltipPosition(args: {
  rect: Rect;
  viewportWidth: number;
  viewportHeight: number;
  tooltipWidth: number;
  tooltipHeight: number;
  gap?: number;
  margin?: number;
}): { top: number; left: number; side: "below" | "above"; arrowLeft: number } {
  const gap = args.gap ?? 14;
  const margin = args.margin ?? 12;
  const side = tooltipSide(args.rect, args.viewportHeight, args.tooltipHeight, gap);
  const rawTop =
    side === "below"
      ? args.rect.top + args.rect.height + gap
      : args.rect.top - args.tooltipHeight - gap;
  const top = Math.min(
    Math.max(rawTop, margin),
    Math.max(margin, args.viewportHeight - args.tooltipHeight - margin),
  );
  const targetCenter = args.rect.left + args.rect.width / 2;
  const left = Math.min(
    Math.max(targetCenter - args.tooltipWidth / 2, margin),
    Math.max(margin, args.viewportWidth - args.tooltipWidth - margin),
  );
  // Arrow points at the target centre, kept off the tooltip corners.
  const arrowLeft = Math.min(
    Math.max(targetCenter - left, 18),
    Math.max(18, args.tooltipWidth - 18),
  );
  return { top, left, side, arrowLeft };
}
