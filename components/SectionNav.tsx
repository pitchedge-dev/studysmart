"use client";

import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown } from "lucide-react";
import {
  CLOSED_DROPDOWN,
  dropdownClose,
  dropdownHeadingClick,
  dropdownHoverEnter,
  dropdownHoverLeave,
  dropdownOpenViaKeyboard,
  type DropdownState,
} from "@/lib/navDropdown";
import {
  isDropdownGroup,
  isPlainNavItem,
  navItemDisplayLabel,
  visibleNavGroups,
  type AccountSection,
  type ArenaSetup,
  type NavItem,
  type SectionId,
} from "@/lib/navGroups";
import { ageLabelsFor } from "@/lib/ageLabels";
import type { AgeTierId } from "@/lib/ageTier";
import type { HomeworkToolId } from "@/components/HomeworkSubTools";

/**
 * Desktop section navigation (lg+): the groups in lib/navGroups.ts
 * render as a row of headings — single-item groups (Friends) are a
 * plain button, multi-item groups (Study Hub, Learn, Homework Help,
 * Play, Teacher, You) are dropdowns. Dropdown panels group their
 * items under small-caps subheading rows. Items come in six kinds,
 * each with one target: a plain section item navigates, a
 * homeworkTool item opens Homework Help with that sub-tool
 * preselected, an arenaSetup item opens Battle Arena with that
 * setup, an anchor item lands on a section then scrolls to an
 * element id on it, an href item is a real route, and an
 * accountSection item opens the Account modal to that section.
 * Action items ("give-feedback" / "sign-out", Wave 19 Job C) run
 * the callbacks below — Give feedback always opens the full
 * feedback modal, Sign out always signs out; neither is ever
 * gated on feedback or prompt state.
 * Click or tap a heading to open (hover on desktop opens it too),
 * click an item to go there, and it closes on selection, outside
 * click, Escape, or Tab away. Keyboard: ArrowDown on a heading
 * opens the menu and focuses the first item; ArrowUp/Down move
 * between items (subheading rows are skipped — they are not
 * focusable, and href rows take part like any other row); Escape
 * closes and returns focus to the heading.
 *
 * Open state is a small machine (lib/navDropdown.ts), not a bare
 * string: it remembers HOW the menu was opened. Before the fix,
 * hover opened the menu and the very next click closed it — the
 * pointer must enter the heading before any click lands, so the
 * click always read "already open" and toggled it shut, and a mouse
 * user could never open a dropdown by clicking. Now a click on a
 * hover-opened menu pins it open instead of closing it, a click on
 * a closed menu opens it, and a second click closes it; leaving the
 * heading only closes a hover-opened menu, never a pinned one.
 *
 * The grouping is presentation only — sections keep their ids, so
 * keyboard shortcuts (G then X), the command palette, and the mobile
 * menu all still address them directly.
 */
export default function SectionNav({
  section,
  goToSection,
  dueCount,
  onHomeworkTool,
  onArenaSetup,
  onGoToAnchor,
  onOpenAccount,
  ageTier,
  hiddenSections,
  signedIn = true,
  canSeeTeacherPortal = false,
  onGiveFeedback,
  onSignOut,
}: {
  section: SectionId;
  goToSection: (next: SectionId) => void;
  dueCount: number;
  /** When a Homework Help dropdown item names a sub-tool, open
   *  Homework Help with that tool preselected (the parent also
   *  navigates to the "homework" section). */
  onHomeworkTool?: (tool: HomeworkToolId) => void;
  /** When a Play dropdown item names a Battle Arena setup, open
   *  Battle Arena with that setup preselected. Without it, the
   *  arena opens plain. */
  onArenaSetup?: (setup: ArenaSetup) => void;
  /** When an item names an anchor on a section, land on the
   *  section then scroll to that element id. Without it, the
   *  section opens plain. */
  onGoToAnchor?: (section: SectionId, anchor: string) => void;
  /** When a You dropdown item names an Account modal section,
   *  open the modal to that section. Without it, the item only
   *  closes the dropdown. */
  onOpenAccount?: (section: AccountSection) => void;
  /** Age/grade tier for the nav labels (lib/ageLabels.ts) — K–2
   *  gets simpler words, 9–12 exam terms, 18+ plain academic
   *  labels. Defaults to Middle when the caller does not pass it. */
  ageTier?: AgeTierId;
  /** Sections the current user must not see at all (parent-set
   *  child permissions). Items naming a hidden section are
   *  omitted; a group left with no items is omitted too. Wave 75:
   *  Tasks is never hidden — it is every signed-in account's Your
   *  Path plan; only its teacher block is school-gated. */
  hiddenSections?: SectionId[];
  /** Whether an account is signed in (Wave 19 Job C): only the
   *  "Sign out" row is hidden while signed out — "Give feedback"
   *  stays. Defaults to true; the home page passes the real value. */
  signedIn?: boolean;
  /** Staff-only Teacher group (Wave 38 Job C): default hidden so
   *  students/guests never see Teacher Portal links. */
  canSeeTeacherPortal?: boolean;
  /** You-menu "Give feedback": open the full feedback modal. */
  onGiveFeedback?: () => void;
  /** You-menu "Sign out": sign the account out. */
  onSignOut?: () => void;
}) {
  // Age-tier labels: the tier affects the words on screen, not just
  // AI prompts. A missing key falls back to the canonical label, so
  // a label lookup can never blank a tab.
  const labels = ageLabelsFor(ageTier);
  // Visible groups after the hidden-section filter above: every
  // render path and the keyboard focus helper read these, never
  // NAV_GROUPS directly, so a hidden item can never be focused.
  // The signed-in flag hides only the "Sign out" row for guests.
  const allGroups = visibleNavGroups(hiddenSections, signedIn, {
    canSeeTeacherPortal,
  });
  // Wave 103 (Duolingo/Khan/Notion pattern): max 6 top destinations,
  // all visible at once, no swipe/scroll through nav. My Pet, My
  // Plan and Profile live inside one "Me" destination; everything
  // else lives inside its section screen or global search.
  const meGroups = allGroups.filter((g) => ["pet", "tasks", "you"].includes(g.id));
  const visibleGroups = [
    ...allGroups.filter((g) => !["pet", "tasks", "you"].includes(g.id)),
    ...(meGroups.length
      ? [{
          id: "me",
          label: "Me",
          navLabel: "Me",
          shortLabel: "Me",
          tagline: "My Pet, My Plan & Profile",
          icon: meGroups[meGroups.length - 1].icon,
          items: meGroups.flatMap((g) =>
            g.items.map((i) => ({ ...i, subheading: g.label })),
          ),
        }]
      : []),
  ];
  // Open state is the lib/navDropdown.ts machine: it remembers HOW
  // the menu was opened (hover / click / keyboard), so a click can
  // never close the menu that hover just opened.
  const [dropdown, setDropdown] = useState<DropdownState>(CLOSED_DROPDOWN);
  const openGroup = dropdown.openGroup;
  const navRef = useRef<HTMLElement | null>(null);
  const headingRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const itemRefs = useRef<Record<string, HTMLElement | null>>({});

  // Close on outside click.
  useEffect(() => {
    if (!openGroup) return;
    const onPointerDown = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setDropdown(CLOSED_DROPDOWN);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [openGroup]);

  function closeAndRefocusHeading(groupId: string) {
    setDropdown(CLOSED_DROPDOWN);
    headingRefs.current[groupId]?.focus();
  }

  function focusItem(groupId: string, index: number) {
    const group = visibleGroups.find((g) => g.id === groupId);
    if (!group) return;
    const clamped = Math.max(0, Math.min(group.items.length - 1, index));
    itemRefs.current[`${groupId}:${group.items[clamped].key}`]?.focus();
  }

  // Display labels come from lib/navGroups.ts: the tier label is
  // the section's name, so only the plain home entry gets it —
  // action items (anchor / arena setup / sub-tool / href /
  // account) keep their own names.

  /** One click path for every item kind (dropdown rows and direct
   *  buttons share it). href rows are <a> elements, so they never
   *  reach here — the link follows itself after closing the menu. */
  function activateItem(item: NavItem) {
    setDropdown(CLOSED_DROPDOWN);
    // You-menu account actions (Wave 19 Job C): unconditional
    // while visible — Give feedback always opens the full modal,
    // Sign out always signs out.
    if (item.action === "give-feedback") {
      onGiveFeedback?.();
      return;
    }
    if (item.action === "sign-out") {
      onSignOut?.();
      return;
    }
    if (item.action === "open-pet") {
      goToSection("pet");
      return;
    }
    if (item.action === "help-us-decide") {
      window.dispatchEvent(new Event("help-us-decide-open"));
      return;
    }
    if (item.action === "open-calculator") {
      window.dispatchEvent(new Event("calculator-open"));
      return;
    }
    if (item.accountSection !== undefined) {
      onOpenAccount?.(item.accountSection);
      return;
    }
    if (item.arenaSetup !== undefined) {
      if (onArenaSetup) onArenaSetup(item.arenaSetup);
      else goToSection("arena");
      return;
    }
    if (item.anchor !== undefined && item.section !== undefined) {
      if (onGoToAnchor) onGoToAnchor(item.section, item.anchor);
      else goToSection(item.section);
      return;
    }
    if (item.homeworkTool) onHomeworkTool?.(item.homeworkTool);
    if (item.section !== undefined) goToSection(item.section);
  }

  /** ArrowUp/Down move between item rows — subheading rows are
   *  never focusable, so they are skipped by construction (the
   *  index runs over items, not rendered rows). */
  function handleItemKeyDown(
    e: KeyboardEvent<HTMLElement>,
    groupId: string,
    index: number,
  ) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      focusItem(groupId, index + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (index === 0) {
        closeAndRefocusHeading(groupId);
      } else {
        focusItem(groupId, index - 1);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeAndRefocusHeading(groupId);
    } else if (e.key === "Tab") {
      setDropdown(CLOSED_DROPDOWN);
    }
  }

  return (
    <nav
      ref={navRef}
      aria-label="Sections"
      className="relative z-[60] hidden overflow-visible border-t border-ink-100/80 lg:block"
    >
      {/* Eight headings fit on one row at 1366px (tight lg padding) without scrolling, so no overflow-x
          here — an overflow container would clip the dropdown panels
          below. */}
      <div className="mx-auto flex max-w-7xl flex-nowrap items-center justify-center gap-0.5 overflow-visible px-4 py-1.5 sm:px-6 xl:gap-1">
        {visibleGroups.map((group, groupIndex) => {
          const GroupIcon = group.icon;
          // Single-item groups are a direct button, not a dropdown.
          if (!isDropdownGroup(group)) {
            const item = group.items[0];
            const Icon = item.icon;
            const isCurrent =
              isPlainNavItem(item) && section === item.section;
            const className = `inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-2.5 xl:px-2.5 text-sm font-semibold transition ${
              isCurrent
                ? "bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100"
                : "text-ink-500 hover:bg-ink-100/70 hover:text-ink-900"
            }`;
            if (item.href !== undefined) {
              return (
                <a
                  key={group.id}
                  href={item.href}
                  className={className}
                >
                  <Icon className="h-4 w-4" /> {navItemDisplayLabel(item, labels.nav)}
                </a>
              );
            }
            return (
              <button
                key={group.id}
                type="button"
                onClick={() => activateItem(item)}
                aria-current={isCurrent ? "page" : undefined}
                className={className}
              >
                <Icon className="h-4 w-4" /> {navItemDisplayLabel(item, labels.nav)}
              </button>
            );
          }

          const isOpen = openGroup === group.id;
          // Dropdown heading label, tier-adapted: Homework Help is
          // the only multi-item group whose heading is a section
          // label; every other group keeps its own label.
          const groupLabel = group.navLabel;
          const groupActive = group.items.some(
            (i) => i.section !== undefined && i.section === section,
          );
          const groupDue =
            group.items.some((i) => i.section === "review") && dueCount > 0;
          return (
            <div
              key={group.id}
              className="relative shrink-0"
              onMouseEnter={() =>
                setDropdown((s) => dropdownHoverEnter(s, group.id))
              }
              onMouseLeave={() => setDropdown(dropdownHoverLeave)}
            >
              <button
                ref={(el) => {
                  headingRefs.current[group.id] = el;
                }}
                type="button"
                onClick={() =>
                  setDropdown((s) => dropdownHeadingClick(s, group.id))
                }
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setDropdown((s) =>
                      dropdownOpenViaKeyboard(s, group.id),
                    );
                    // Focus lands after the menu renders.
                    requestAnimationFrame(() => focusItem(group.id, 0));
                  } else if (e.key === "Escape" && isOpen) {
                    e.preventDefault();
                    setDropdown(CLOSED_DROPDOWN);
                  }
                }}
                aria-haspopup="true"
                aria-expanded={isOpen}
                aria-current={groupActive ? "page" : undefined}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-2.5 xl:px-2.5 text-sm font-semibold transition ${
                  groupActive
                    ? "bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100"
                    : "text-ink-500 hover:bg-ink-100/70 hover:text-ink-900"
                }`}
              >
                <GroupIcon className="h-4 w-4" /> {groupLabel}
                {groupDue && (
                  <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                    {dueCount}
                  </span>
                )}
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${
                    isOpen ? "rotate-180" : ""
                  }`}
                />
              </button>
              {isOpen && (
                // pt-1 (not mt-1) bridges the gap between the heading
                // and the panel, so hovering down into the menu never
                // crosses dead space that would close it.
                <div className={`absolute top-full z-[70] min-w-56 pt-1 ${groupIndex >= visibleGroups.length - 2 ? "right-0" : "left-0"}`}>
                  <div
                    role="menu"
                    aria-label={groupLabel}
                    className="max-h-[calc(100dvh-9rem)] overflow-y-auto overscroll-contain rounded-2xl border border-ink-100 bg-white py-1.5 shadow-lg"
                  >
                    <div className="border-b border-ink-100 px-3.5 pb-2 pt-1.5">
                      <p className="text-sm font-extrabold tracking-tight text-ink-900">{group.label}</p>
                      <p className="text-xs text-ink-500">{group.tagline}</p>
                    </div>
                    {group.items.map((item, index) => {
                      const Icon = item.icon;
                      const label = navItemDisplayLabel(item, labels.nav);
                      const isCurrent =
                        isPlainNavItem(item) && section === item.section;
                      // Subheading run: a small-caps heading above
                      // the first item of each run of items sharing
                      // a subheading (items without one get none).
                      // Non-clickable, not a menuitem, never
                      // focusable — keyboard navigation indexes
                      // items, so these rows are skipped.
                      const prevSubheading =
                        index > 0
                          ? group.items[index - 1].subheading
                          : undefined;
                      const showSubheading =
                        item.subheading !== undefined &&
                        item.subheading !== prevSubheading;
                      const rowClassName = `flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-semibold transition ${
                        isCurrent
                          ? "bg-brand-50 text-brand-700"
                          : "text-ink-600 hover:bg-ink-100/70"
                      }`;
                      const setRowRef = (el: HTMLElement | null) => {
                        itemRefs.current[`${group.id}:${item.key}`] = el;
                      };
                      return (
                        <Fragment key={item.key}>
                          {showSubheading && (
                            <p
                              className={`px-3 text-[11px] font-extrabold uppercase tracking-wider text-ink-400 ${
                                index > 0 ? "mt-2" : ""
                              }`}
                            >
                              {item.subheading}
                            </p>
                          )}
                          {item.href !== undefined ? (
                            <a
                              href={item.href}
                              role="menuitem"
                              ref={setRowRef}
                              onClick={() =>
                                setDropdown(CLOSED_DROPDOWN)
                              }
                              onKeyDown={(e) =>
                                handleItemKeyDown(e, group.id, index)
                              }
                              className={rowClassName}
                            >
                              <Icon className="h-4 w-4" /> {label}
                            </a>
                          ) : (
                            <button
                              type="button"
                              role="menuitem"
                              ref={setRowRef}
                              onClick={() => activateItem(item)}
                              onKeyDown={(e) =>
                                handleItemKeyDown(e, group.id, index)
                              }
                              aria-current={
                                isCurrent ? "page" : undefined
                              }
                              className={rowClassName}
                            >
                              <Icon className="h-4 w-4" /> {label}
                              {item.section === "review" && dueCount > 0 && (
                                <span className="ml-auto rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                                  {dueCount}
                                </span>
                              )}
                            </button>
                          )}
                        </Fragment>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
}
