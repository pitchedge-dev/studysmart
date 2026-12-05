"use client";

import { useEffect, useRef, useState } from "react";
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
  NAV_GROUPS,
  type SectionId,
} from "@/lib/navGroups";
import { ageLabelsFor } from "@/lib/ageLabels";
import type { AgeTierId } from "@/lib/ageTier";
import type { HomeworkToolId } from "@/components/HomeworkSubTools";

/**
 * Desktop section navigation (lg+): a few MAIN headings with dropdown
 * submenus instead of the old nine-item flat row. Groups with one item
 * (Play, Friends) render as a plain button — a one-item dropdown would
 * be silly. Groups with several items (Learn, You) render as a
 * dropdown: click or tap the heading to open (hover on desktop opens
 * it too), click an item to go there, and it closes on selection,
 * outside click, Escape, or Tab away. Keyboard: ArrowDown on a
 * heading opens the menu and focuses the first item; ArrowUp/Down
 * move between items; Escape closes and returns focus to the heading.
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
  ageTier,
}: {
  section: SectionId;
  goToSection: (next: SectionId) => void;
  dueCount: number;
  /** When a Homework Help dropdown item names a sub-tool, open
   *  Homework Help with that tool preselected (the parent also
   *  navigates to the "homework" section). */
  onHomeworkTool?: (tool: HomeworkToolId) => void;
  /** Age/grade tier for the nav labels (lib/ageLabels.ts) — K–2
   *  gets simpler words, 9–12 exam terms, 18+ plain academic
   *  labels. Defaults to Middle when the caller does not pass it. */
  ageTier?: AgeTierId;
}) {
  // Age-tier labels: the tier affects the words on screen, not just
  // AI prompts. A missing key falls back to the canonical label, so
  // a label lookup can never blank a tab.
  const labels = ageLabelsFor(ageTier);
  // Open state is the lib/navDropdown.ts machine: it remembers HOW
  // the menu was opened (hover / click / keyboard), so a click can
  // never close the menu that hover just opened.
  const [dropdown, setDropdown] = useState<DropdownState>(CLOSED_DROPDOWN);
  const openGroup = dropdown.openGroup;
  const navRef = useRef<HTMLElement | null>(null);
  const headingRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});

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
    const group = NAV_GROUPS.find((g) => g.id === groupId);
    if (!group) return;
    const clamped = Math.max(0, Math.min(group.items.length - 1, index));
    itemRefs.current[`${groupId}:${group.items[clamped].id}`]?.focus();
  }

  return (
    <nav
      ref={navRef}
      aria-label="Sections"
      className="hidden border-t border-ink-100/80 lg:block"
    >
      {/* Six headings now fit without scrolling, so no overflow-x
          here — an overflow container would clip the dropdown panels
          below. */}
      <div className="mx-auto flex max-w-5xl items-center gap-1 px-4 py-1.5 sm:px-6">
        {NAV_GROUPS.map((group) => {
          const GroupIcon = group.icon;
          // Single-item groups are a direct button, not a dropdown.
          if (!isDropdownGroup(group)) {
            const item = group.items[0];
            const Icon = item.icon;
            return (
              <button
                key={group.id}
                type="button"
                onClick={() => goToSection(item.id)}
                aria-current={section === item.id ? "page" : undefined}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-2.5 text-sm font-semibold transition ${
                  section === item.id
                    ? "bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100"
                    : "text-ink-500 hover:bg-ink-100/70 hover:text-ink-900"
                }`}
              >
                <Icon className="h-4 w-4" /> {labels.nav[item.id] ?? item.label}
              </button>
            );
          }

          const isOpen = openGroup === group.id;
          // Dropdown heading label, tier-adapted: Homework Help and
          // More are the only multi-item groups.
          const groupLabel =
            group.id === "homework"
              ? labels.nav.homework
              : group.id === "more"
                ? labels.nav.more
                : group.label;
          const groupActive = group.items.some((i) => i.id === section);
          const groupDue =
            group.items.some((i) => i.id === "review") && dueCount > 0;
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
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-2.5 text-sm font-semibold transition ${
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
                <div className="absolute left-0 top-full z-40 min-w-56 pt-1">
                  <div
                    role="menu"
                    aria-label={groupLabel}
                    className="overflow-hidden rounded-2xl border border-ink-100 bg-white py-1.5 shadow-lg"
                  >
                    {group.items.map((item, index) => {
                    const Icon = item.icon;
                    // Tier-adapted label for plain section items.
                    // Homework sub-tool items keep their tool name,
                    // and "Ask a question" keeps its action wording —
                    // neither is a section label.
                    const itemLabel =
                      item.homeworkTool || item.label === "Ask a question"
                        ? item.label
                        : (labels.nav[item.id] ?? item.label);
                    return (
                      <button
                        key={item.id}
                        ref={(el) => {
                          itemRefs.current[`${group.id}:${item.id}`] = el;
                        }}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setDropdown(CLOSED_DROPDOWN);
                          if (item.homeworkTool) onHomeworkTool?.(item.homeworkTool);
                          goToSection(item.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "ArrowDown") {
                            e.preventDefault();
                            focusItem(group.id, index + 1);
                          } else if (e.key === "ArrowUp") {
                            e.preventDefault();
                            if (index === 0) {
                              closeAndRefocusHeading(group.id);
                            } else {
                              focusItem(group.id, index - 1);
                            }
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            closeAndRefocusHeading(group.id);
                          } else if (e.key === "Tab") {
                            setDropdown(CLOSED_DROPDOWN);
                          }
                        }}
                        aria-current={
                          // A sub-tool item is an action that opens a
                          // tool inside Homework Help, not a section of
                          // its own — only plain section items can be
                          // the current page.
                          item.homeworkTool
                            ? undefined
                            : section === item.id
                              ? "page"
                              : undefined
                        }
                        className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-semibold transition ${
                          section === item.id
                            ? "bg-brand-50 text-brand-700"
                            : "text-ink-600 hover:bg-ink-100/70"
                        }`}
                      >
                        <Icon className="h-4 w-4" /> {itemLabel}
                        {item.id === "review" && dueCount > 0 && (
                          <span className="ml-auto rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                            {dueCount}
                          </span>
                        )}
                      </button>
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
