"use client";

import Link from "next/link";
import { GraduationCap, LifeBuoy } from "lucide-react";
import CornerDock from "@/components/CornerDock";
import FloatingCalculator from "@/components/FloatingCalculator";

/**
 * Wave 102 — site header + corner dock for standalone pages
 * (Help Center first). The main app header lives in app/page.tsx;
 * standalone routes had no header/nav/dock at all, so landing on
 * /help-center felt like leaving StudySMART. Same section names
 * as the main nav (Aarav's final taxonomy), linking into the
 * home sections; the dock reuses CornerDock + FloatingCalculator
 * so Calculator works here too, AI Tutor / My Pet open their
 * home sections.
 */
const NAV: Array<{ label: string; href: string }> = [
  { label: "Study Guides", href: "/?section=generate" },
  { label: "Battle Arena", href: "/?section=practice" },
  { label: "Homework", href: "/?section=homework" },
  { label: "Studios", href: "/?section=music" },
  { label: "Friends", href: "/?section=friends" },
  { label: "My Pet", href: "/?section=pet" },
  { label: "My Plan", href: "/?section=tasks" },
];

export default function SiteHeader({ current }: { current?: string }) {
  return (
    <>
      <header className="sticky top-0 z-40 border-b border-ink-100 bg-white/90 backdrop-blur dark:border-ink-800 dark:bg-ink-950/90">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
          <Link
            href="/"
            className="flex min-h-11 shrink-0 items-center gap-2 font-extrabold tracking-tight text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 dark:text-white"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
              <GraduationCap className="h-5 w-5" aria-hidden />
            </span>
            Study<span className="text-brand-600">SMART</span>
          </Link>
          <nav
            aria-label="StudySMART sections"
            className="ml-2 hidden items-center gap-1 overflow-x-auto lg:flex"
          >
            {NAV.map((item) => (
              <Link
                key={item.label}
                href={item.href}
                className="whitespace-nowrap rounded-full px-3 py-2 text-sm font-bold text-ink-600 transition hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 dark:text-ink-300 dark:hover:bg-ink-800"
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <Link
            href="/help-center"
            aria-current={current === "help-center" ? "page" : undefined}
            className={`ml-auto inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
              current === "help-center"
                ? "bg-brand-600 text-white shadow-sm"
                : "bg-brand-50 text-brand-700 hover:bg-brand-100 dark:bg-ink-800 dark:text-brand-300"
            }`}
          >
            <LifeBuoy className="h-4 w-4" aria-hidden /> Help Center
          </Link>
        </div>
        {/* Phone: sections scroll sideways under the logo row —
            same names, nothing cut off. */}
        <nav
          aria-label="StudySMART sections"
          className="flex items-center gap-1 overflow-x-auto px-4 pb-2 [-ms-overflow-style:none] [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden"
        >
          {NAV.map((item) => (
            <Link
              key={item.label}
              href={item.href}
              className="flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full bg-ink-50 px-3.5 text-sm font-bold text-ink-600 dark:bg-ink-800 dark:text-ink-300"
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </header>
      <CornerDock
        onAiTutor={() => { window.location.href = "/?section=homework"; }}
        onPet={() => { window.location.href = "/?section=pet"; }}
        petLabel="My Pet"
        showBackToTop
      />
      <FloatingCalculator hidePill />
    </>
  );
}
