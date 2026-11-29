/**
 * Dropdown open-state machine for the section nav (2026-11-29 fix).
 *
 * ROOT CAUSE of the mouse bug, found by reading
 * components/SectionNav.tsx: hover and click shared one bare
 * `openGroup` string with no memory of HOW the menu was opened.
 * On desktop the pointer necessarily enters the heading before any
 * click can land, so hover opened the menu first — and the click
 * handler then read `isOpen === true` and closed it. A mouse user
 * could therefore never open a dropdown by clicking: it opened on
 * hover and closed on the click that followed (reproduced 3x in the
 * live preview test, Learn twice and You once; the button stayed
 * collapsed with no menu rendered). Keyboard worked because no hover
 * precedes a keypress. The hover handler itself was wired; the
 * failure was the hover-then-click sequence ending closed.
 *
 * The fix keeps the SOURCE of the open state alongside it:
 *  - hover opens (source "hover"); leaving the heading closes the
 *    menu, but ONLY while it was hover-opened.
 *  - a click on a hover-opened menu PINS it open (source becomes
 *    "click") instead of closing it — so hover → click ends open,
 *    which is what a mouse user expects when they click a heading.
 *  - a click on a closed menu opens it; a click on a click-opened
 *    menu closes it — the toggle works.
 *  - keyboard opens pin the menu the same way (source "keyboard").
 * Closing is always via Escape, Tab away, outside click, selection,
 * or a second click on the heading.
 *
 * Pure functions, no DOM — unit-tested in
 * hidden_files/nav-dropdown-mouse-fix-logic-test-2026-11-29.ts.
 */

export type DropdownOpenSource = "hover" | "click" | "keyboard";

export type DropdownState = {
  openGroup: string | null;
  source: DropdownOpenSource | null;
};

export const CLOSED_DROPDOWN: DropdownState = {
  openGroup: null,
  source: null,
};

/** Pointer enters a heading: open that group via hover. */
export function dropdownHoverEnter(
  state: DropdownState,
  groupId: string,
): DropdownState {
  if (state.openGroup === groupId) return state;
  return { openGroup: groupId, source: "hover" };
}

/**
 * Pointer leaves a heading: close, but ONLY a hover-opened menu.
 * A click- or keyboard-opened menu is pinned and stays open until
 * Escape, Tab away, outside click, selection, or a second click.
 */
export function dropdownHoverLeave(state: DropdownState): DropdownState {
  if (state.source !== "hover") return state;
  return CLOSED_DROPDOWN;
}

/**
 * Click on a heading:
 *  - closed → open (source "click");
 *  - open via hover → PIN it open (source "click"), do not close;
 *  - open via click/keyboard → close (the toggle);
 *  - another group open → switch to this group (source "click").
 */
export function dropdownHeadingClick(
  state: DropdownState,
  groupId: string,
): DropdownState {
  if (state.openGroup === groupId) {
    return state.source === "hover"
      ? { openGroup: groupId, source: "click" }
      : CLOSED_DROPDOWN;
  }
  return { openGroup: groupId, source: "click" };
}

/** ArrowDown on a heading: open via keyboard (pinned, like a click). */
export function dropdownOpenViaKeyboard(
  state: DropdownState,
  groupId: string,
): DropdownState {
  if (state.openGroup === groupId) return state;
  return { openGroup: groupId, source: "keyboard" };
}

/** Close from any source (Escape, Tab away, outside click, selection). */
export function dropdownClose(_state: DropdownState): DropdownState {
  return CLOSED_DROPDOWN;
}
