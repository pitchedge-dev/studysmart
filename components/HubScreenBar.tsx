"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { hubForAnchor, hubForSection } from "@/lib/hubScreens";

/**
 * Wave 111 — the sub-nav is ONE slim line, centered, never wrapping
 * into a block that eats half the screen or covers text (Aarav
 * Dec 27). Main + up to 3 screens inline; the rest live behind a
 * "More" menu. The active screen is always inline. Sticky directly
 * under the header with an opaque background, so content scrolls
 * cleanly underneath instead of showing through.
 */
const INLINE = 3;

export default function HubScreenBar({
  section,
  screen,
  onMain,
  onScreen,
}: {
  section: string;
  screen: string | null;
  onMain: () => void;
  onScreen: (anchor: string) => void;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  // Owner hub: when a screen is open, its owner decides the bar —
  // Worksheets show the Battle Arena bar even though the generator
  // hosts the element.
  const hub = (screen ? hubForAnchor(screen) : null) ?? hubForSection(section);
  // Only hubs whose main screen needs a bar show it when no screen
  // is open (Friends/My Plan/Battle Arena have their own main UI).
  const showOnMain = hub?.section === "generate" || hub?.section === "music";

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [moreOpen]);

  if (!hub || (!screen && !showOnMain)) return null;

  const inline = hub.screens.slice(0, INLINE);
  if (screen && !inline.some((s) => s.anchor === screen)) {
    const active = hub.screens.find((s) => s.anchor === screen);
    if (active) inline[INLINE - 1] = active;
  }
  const overflow = hub.screens.filter((s) => !inline.some((i) => i.anchor === s.anchor));

  const tab = (active: boolean) =>
    `inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-[13px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
      active
        ? "bg-brand-600 text-white"
        : "text-ink-600 hover:bg-ink-100 hover:text-brand-700 dark:text-ink-300 dark:hover:bg-ink-800"
    }`;

  return (
    <div ref={wrapRef} className="hub-screen-bar sticky top-[4.25rem] z-40 mt-3 flex justify-center lg:top-[7.25rem]">
      <nav
        aria-label="Screens in this section"
        className="relative flex h-11 max-w-full flex-nowrap items-center justify-center gap-0.5 rounded-full border border-ink-100 bg-white p-1 shadow-sm dark:border-ink-800 dark:bg-ink-900"
      >
        {screen && (
          <button type="button" onClick={onMain} className={tab(false)} aria-label={`Back to ${hub.mainLabel}`}>
            <ArrowLeft className="h-4 w-4" aria-hidden />
          </button>
        )}
        <button type="button" onClick={onMain} aria-current={!screen ? "page" : undefined} className={tab(!screen)}>
          <span className="sm:hidden">{hub.mainShort ?? hub.mainLabel}</span>
          <span className="hidden sm:inline">{hub.mainLabel}</span>
        </button>
        {inline.map((s) => (
          <button
            key={s.anchor}
            type="button"
            onClick={() => onScreen(s.anchor)}
            aria-current={screen === s.anchor ? "page" : undefined}
            className={tab(screen === s.anchor)}
          >
            <span className="sm:hidden">{s.short ?? s.label}</span>
            <span className="hidden sm:inline">{s.label}</span>
          </button>
        ))}
        {overflow.length > 0 && (
          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            aria-haspopup="menu"
            className={tab(false)}
          >
            More <ChevronDown className={`ml-0.5 h-3.5 w-3.5 transition ${moreOpen ? "rotate-180" : ""}`} aria-hidden />
          </button>
        )}
        {moreOpen && overflow.length > 0 && (
          <div
            role="menu"
            aria-label="More screens"
            className="absolute right-0 top-full z-50 mt-1.5 min-w-48 rounded-2xl border border-ink-100 bg-white py-1.5 shadow-lg dark:border-ink-800 dark:bg-ink-900"
          >
            {overflow.map((s) => (
              <button
                key={s.anchor}
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  onScreen(s.anchor);
                }}
                aria-current={screen === s.anchor ? "page" : undefined}
                className={`flex w-full items-center px-3.5 py-2.5 text-left text-sm font-semibold transition ${
                  screen === s.anchor ? "bg-brand-50 text-brand-700" : "text-ink-600 hover:bg-ink-100/70 dark:text-ink-300"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
      </nav>
    </div>
  );
}
