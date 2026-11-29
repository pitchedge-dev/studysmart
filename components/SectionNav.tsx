"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  isDropdownGroup,
  NAV_GROUPS,
  type SectionId,
} from "@/lib/navGroups";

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
 * The grouping is presentation only — sections keep their ids, so
 * keyboard shortcuts (G then X), the command palette, and the mobile
 * menu all still address them directly.
 */
export default function SectionNav({
  section,
  goToSection,
  dueCount,
}: {
  section: SectionId;
  goToSection: (next: SectionId) => void;
  dueCount: number;
}) {
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const headingRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Close on outside click.
  useEffect(() => {
    if (!openGroup) return;
    const onPointerDown = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenGroup(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [openGroup]);

  function closeAndRefocusHeading(groupId: string) {
    setOpenGroup(null);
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
      {/* Four headings now fit without scrolling, so no overflow-x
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
                <Icon className="h-4 w-4" /> {item.label}
              </button>
            );
          }

          const isOpen = openGroup === group.id;
          const groupActive = group.items.some((i) => i.id === section);
          const groupDue =
            group.items.some((i) => i.id === "review") && dueCount > 0;
          return (
            <div
              key={group.id}
              className="relative shrink-0"
              onMouseEnter={() => setOpenGroup(group.id)}
              onMouseLeave={() => setOpenGroup(null)}
            >
              <button
                ref={(el) => {
                  headingRefs.current[group.id] = el;
                }}
                type="button"
                onClick={() => setOpenGroup(isOpen ? null : group.id)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setOpenGroup(group.id);
                    // Focus lands after the menu renders.
                    requestAnimationFrame(() => focusItem(group.id, 0));
                  } else if (e.key === "Escape" && isOpen) {
                    e.preventDefault();
                    setOpenGroup(null);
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
                <GroupIcon className="h-4 w-4" /> {group.label}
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
                    aria-label={group.label}
                    className="overflow-hidden rounded-2xl border border-ink-100 bg-white py-1.5 shadow-lg"
                  >
                    {group.items.map((item, index) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        ref={(el) => {
                          itemRefs.current[`${group.id}:${item.id}`] = el;
                        }}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpenGroup(null);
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
                            setOpenGroup(null);
                          }
                        }}
                        aria-current={
                          section === item.id ? "page" : undefined
                        }
                        className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm font-semibold transition ${
                          section === item.id
                            ? "bg-brand-50 text-brand-700"
                            : "text-ink-600 hover:bg-ink-100/70"
                        }`}
                      >
                        <Icon className="h-4 w-4" /> {item.label}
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
