/**
 * Mobile nav width budgets (Wave 14, Job 2, Dec 7).
 *
 * The phone nav audit: at 360–430px the main header row 1 used to
 * overflow — the "StudySMART" wordmark was visible from 360px
 * (`max-[359px]:hidden`) while the row's minimum width was ~377px,
 * so the hamburger (rightmost item) was pushed off-screen and
 * `overflow-x: clip` on <html> silently cut it off. The teacher
 * portal bar had the same shape of problem: the period switcher
 * (~144px) plus the full "Study Mode" label (~118px) made row 1
 * ~503px at 360px, so it wrapped to two rows on every phone.
 *
 * The fixes these numbers pin (the JSX classes must match them):
 * - Main header: the wordmark hides below 400px, so at 360px the
 *   logo is just the 36px icon. The account button's name span
 *   truncates (max-w-16), so it can shrink under pressure.
 * - Teacher portal: the top-bar period switcher hides below sm
 *   (the slide-out drawer already lists every period), and the
 *   Study Mode button is icon-only below sm (its full label lives
 *   in the drawer). The avatar stays.
 * - Tap targets: every row a thumb taps in a mobile nav is at
 *   least 44px tall (min-h-11), including GuideNavBar section
 *   buttons and the portal drawer's tab / sub-item rows.
 *
 * Widths are estimates for text-xs/text-sm semibold system sans,
 * not DOM measurements — same convention as
 * components/TeacherPortalNav.tsx's budget. They exist so the
 * budget is checkable in lib/mobileNav.test.ts instead of living
 * only in a comment.
 */

/** Phone widths this budget is checked at (360–430px + 320px floor). */
export const MOBILE_NAV_CHECK_WIDTHS_PX = [320, 360, 390, 430] as const;

/** Wordmark breakpoint: the "StudySMART" text hides below this width. */
export const MAIN_HEADER_WORDMARK_MIN_WIDTH_PX = 400;

/** Minimum tap-target height for a mobile nav row (Tailwind min-h-11). */
export const MOBILE_NAV_MIN_TAP_TARGET_PX = 44;

export const MAIN_HEADER_ROW1_BUDGET = {
  /** Container px-4 on both sides. */
  containerPadding: 32,
  /** Logo icon below sm (h-9 w-9). */
  logoIcon: 36,
  /** Gap between the logo icon and the wordmark / right group. */
  logoGap: 10,
  /** Gap between the logo and the right-hand group. */
  containerGap: 8,
  /** Dark-mode toggle (min-w-11). */
  darkToggle: 44,
  /** Hamburger (min-w-11). */
  hamburger: 44,
  /** Gaps inside the right-hand group (dark toggle / account / menu). */
  rightGroupGaps: 16,
  /** "StudySMART" wordmark at text-lg, shown at >= 400px only. */
  wordmark: 105,
  /** Account button, name truncated to max-w-16 (icon + gap + name
   *  + px-3 + border). A signed-out "Sign in" is ~82px; a long
   *  display name truncates to this cap. */
  accountButtonMax: 110,
  /** Account button floor: the truncating name span shrinks to its
   *  shortest word ("Sign", ~24px) before anything clips. */
  accountButtonMin: 70,
  /** Account button with a site-version badge (Teacher / Free):
   *  icon + name cap + badge + gaps + padding. Still fits at 360px
   *  because the name span truncates further under pressure. */
  accountButtonWithBadgeMax: 161,
  /** Account button floor with a site-version badge (Teacher /
   *  Free): the name span can truncate to nothing (overflow hidden
   *  gives it a zero automatic minimum), so the floor is icon +
   *  gaps + badge + padding + border. */
  accountButtonWithBadgeMin: 97,
} as const;

/**
 * Main header row 1 width at a phone viewport width. Returns the
 * no-shrink width and the shrink floor (the account button's name
 * truncates, so the row can compress to the floor). PomodoroPill,
 * StreakWidget, CommandPalette, ThemePicker, the Scholar Upgrade
 * button and "Make an account" are all hidden below sm/lg, so they
 * are not in this budget.
 */
export function mainHeaderRow1WidthPx(viewportWidthPx: number): {
  width: number;
  shrinkFloor: number;
} {
  const b = MAIN_HEADER_ROW1_BUDGET;
  const fixed =
    b.containerPadding +
    b.logoIcon +
    b.logoGap +
    b.containerGap +
    b.darkToggle +
    b.hamburger +
    b.rightGroupGaps;
  const wordmark =
    viewportWidthPx >= MAIN_HEADER_WORDMARK_MIN_WIDTH_PX ? b.wordmark : 0;
  return {
    width: fixed + wordmark + b.accountButtonWithBadgeMax,
    shrinkFloor: fixed + wordmark + b.accountButtonWithBadgeMin,
  };
}

/** True when the main header row 1 fits at a phone width (shrinking the truncating account name if needed). */
export function mainHeaderRow1Fits(viewportWidthPx: number): boolean {
  return mainHeaderRow1WidthPx(viewportWidthPx).shrinkFloor <= viewportWidthPx;
}

export const TEACHER_PORTAL_MOBILE_ROW1_BUDGET = {
  /** Container px-2 on both sides. */
  containerPadding: 16,
  /** Hamburger: p-2 + icon + border. */
  hamburger: 38,
  /** Brand icon + gap + "StudySMART" text-base. Badge hidden below xl. */
  brand: 125,
  /** Study Mode button, icon-only below sm (px-3 + icon). The full
   *  "Activate Study Mode" / "End Study Mode (Active)" label lives
   *  in the slide-out drawer on phones. */
  studyModeIconOnly: 40,
  /** Teacher avatar (34px + p-0.5). */
  avatar: 38,
  /** gap-x-2 between the groups on the row. */
  gaps: 16,
} as const;

/**
 * Teacher portal row 1 width on a phone (after the Wave 14 fix):
 * the school pill hides below md and the period switcher hides
 * below sm — the drawer already lists every period — so row 1 is
 * hamburger + brand + Study Mode (icon-only) + avatar.
 */
export function teacherPortalMobileRow1WidthPx(): number {
  const b = TEACHER_PORTAL_MOBILE_ROW1_BUDGET;
  return (
    b.containerPadding + b.hamburger + b.brand + b.studyModeIconOnly + b.avatar + b.gaps
  );
}

/** True when the teacher portal row 1 fits on one row at a phone width. */
export function teacherPortalMobileRow1Fits(viewportWidthPx: number): boolean {
  return teacherPortalMobileRow1WidthPx() <= viewportWidthPx;
}

/** A mobile nav row's rendered height from its vertical padding and min-height (Tailwind py-* + min-h-*). Line height for text-sm is 20px. */
export function mobileNavRowHeightPx(args: {
  verticalPaddingPx: number;
  minHeightPx?: number;
  lineHeightPx?: number;
}): number {
  const lineHeight = args.lineHeightPx ?? 20;
  const natural = 2 * args.verticalPaddingPx + lineHeight;
  return Math.max(natural, args.minHeightPx ?? 0);
}

/**
 * Rendered heights of the rows a thumb taps in the phone navs.
 * These MUST match the classes in the JSX:
 * - GuideNavBar section buttons + back control: py-2 + min-h-11.
 * - Main mobile menu rows: py-3 (44px on their own).
 * - Portal drawer tab rows: py-3; sub-item rows: py-2.5 + min-h-11.
 */
export const MOBILE_NAV_ROW_HEIGHTS = {
  guideNavSection: mobileNavRowHeightPx({ verticalPaddingPx: 8, minHeightPx: 44 }),
  mainMenuRow: mobileNavRowHeightPx({ verticalPaddingPx: 12 }),
  portalDrawerTab: mobileNavRowHeightPx({ verticalPaddingPx: 12 }),
  portalDrawerSubItem: mobileNavRowHeightPx({ verticalPaddingPx: 10, minHeightPx: 44 }),
} as const;
