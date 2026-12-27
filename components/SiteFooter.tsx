"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Heart } from "lucide-react";

/**
 * Wave 77 — site-wide footer. Before this, only the homepage had a
 * footer (in app/page.tsx), so /founder, /demo, /browse etc. were
 * dead ends with no way to discover the founder page. The homepage
 * keeps its own footer (with the reviews band), so this renders on
 * every route EXCEPT "/" to avoid a duplicate.
 */
const COLUMNS: { heading: string; links: { label: string; href: string }[] }[] = [
  {
    heading: "About",
    links: [
      { label: "About the Founder", href: "/founder" },
      { label: "Talk to the Founder", href: "/founder#note" },
      { label: "Our Story", href: "/about" },
      { label: "What's New", href: "/whats-new" },
      { label: "Help Center", href: "/help-center" },
    ],
  },
  {
    heading: "Try it",
    links: [
      { label: "StudySMART home", href: "/" },
      { label: "Teacher demo (60 seconds)", href: "/demo" },
      { label: "For Schools", href: "/schools" },
      { label: "Browse guides", href: "/browse" },
    ],
  },
];

export default function SiteFooter() {
  const pathname = usePathname();
  if (pathname === "/") return null;
  return (
    <footer className="mt-16 border-t border-ink-100 bg-white/60 dark:border-ink-800 dark:bg-ink-900/40">
      <div className="mx-auto grid max-w-5xl gap-8 px-4 py-10 sm:grid-cols-[1.4fr_1fr_1fr] sm:px-6">
        <div>
          <p className="text-base font-extrabold tracking-tight">
            Study<span className="text-brand-600">SMART</span>
          </p>
          <p className="mt-2 max-w-sm text-sm leading-relaxed text-ink-500 dark:text-ink-400">
            Built by Aarav Khanna, an 8th grader at The Rivers School, to
            help students study properly — without the test stress.
          </p>
          <Link
            href="/founder"
            className="mt-3 inline-flex items-center gap-1.5 text-sm font-bold text-brand-700 hover:underline dark:text-brand-300"
          >
            <Heart className="h-4 w-4" aria-hidden />
            Read Aarav&apos;s story
          </Link>
        </div>
        {COLUMNS.map((col) => (
          <nav key={col.heading} aria-label={col.heading}>
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-ink-400">
              {col.heading}
            </p>
            <ul className="mt-3 space-y-2 text-sm">
              {col.links.map((l) => (
                <li key={l.label}>
                  <Link
                    href={l.href}
                    className="font-medium text-ink-600 hover:text-brand-700 hover:underline dark:text-ink-300"
                  >
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <p className="border-t border-ink-100 py-4 text-center text-xs text-ink-400 dark:border-ink-800">
        StudySMART — learn anything, smarter. Free to start, no card.
      </p>
    </footer>
  );
}
