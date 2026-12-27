"use client";
import { useState } from "react";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { hubForSection } from "@/lib/hubScreens";

/**
 * Wave 103 — the hub tab bar: sticky, centered, always visible
 * without scrolling/swiping to find it. Tabs wrap (never a swipe
 * rail) so every destination is visible at once, phone + desktop.
 * Choosing a tab swaps the whole screen below — it never scrolls.
 */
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
  const [expanded, setExpanded] = useState(false);
  const hub = hubForSection(section);
  if (!hub) return null;
  const tab = (active: boolean) =>
    `inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-3.5 py-2 text-[13px] font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
      active
        ? "bg-brand-600 text-white shadow-sm"
        : "bg-white text-ink-600 ring-1 ring-inset ring-ink-200 hover:text-brand-700 hover:ring-brand-300"
    }`;
  return (
    <div className="hub-screen-bar sticky top-[8.25rem] z-40 -mx-1 mt-3 lg:top-[8.75rem]">
      <nav
        aria-label="Screens in this section"
        className="mx-auto flex max-h-[7.5rem] max-w-3xl flex-wrap items-center justify-center gap-1.5 overflow-y-auto rounded-3xl border border-ink-100 bg-white p-2 shadow-md backdrop-blur dark:bg-ink-900"
      >
        {screen && (
          <button type="button" onClick={onMain} className={tab(false)} aria-label={`Back to ${hub.mainLabel}`}>
            <ArrowLeft className="mr-1 h-4 w-4" aria-hidden /> Back
          </button>
        )}
        <button type="button" onClick={onMain} aria-current={!screen ? "page" : undefined} className={tab(!screen)}>
          {hub.mainLabel}
        </button>
        {(expanded || hub.screens.length <= 6
          ? hub.screens
          : hub.screens.filter((s, i) => i < 5 || s.anchor === screen)
        ).map((s) => (
          <button
            key={s.anchor}
            type="button"
            onClick={() => onScreen(s.anchor)}
            aria-current={screen === s.anchor ? "page" : undefined}
            className={tab(screen === s.anchor)}
          >
            {s.label}
          </button>
        ))}
        {hub.screens.length > 6 && (
          <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} className={tab(false)}>
            {expanded ? "Fewer tools" : "More tools"} <ChevronDown className={`ml-1 h-4 w-4 transition ${expanded ? "rotate-180" : ""}`} aria-hidden />
          </button>
        )}
      </nav>
    </div>
  );
}
