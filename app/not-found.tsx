import Link from "next/link";
import { ArrowRight, Compass, LifeBuoy, Search } from "lucide-react";

/**
 * Wave 107 — helpful 404 (Google/Apple pattern): say what happened,
 * then give the fastest ways back instead of a dead end.
 */
const DESTINATIONS = [
  { label: "Study Guides", href: "/?section=generate", hint: "Make or open a guide" },
  { label: "Battle Arena", href: "/?section=arena", hint: "Play a review game" },
  { label: "Homework", href: "/?section=homework", hint: "AI Tutor and tools" },
  { label: "Browse Library", href: "/browse", hint: "Shared guides and games" },
];

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[70dvh] w-full max-w-2xl flex-col items-center justify-center px-4 py-16 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-brand-50 text-brand-600 ring-1 ring-brand-100">
        <Compass className="h-8 w-8" aria-hidden />
      </div>
      <p className="mt-6 text-sm font-extrabold tracking-widest text-brand-600 uppercase">
        404
      </p>
      <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-ink-900 sm:text-4xl">
        This page wandered off
      </h1>
      <p className="mt-3 max-w-md text-base font-medium text-ink-500">
        The link may be old, or the page may have moved when we reorganized.
        Everything you use is one tap away:
      </p>
      <div className="mt-8 grid w-full gap-3 text-left sm:grid-cols-2">
        {DESTINATIONS.map((d) => (
          <Link
            key={d.href}
            href={d.href}
            className="group flex items-center justify-between gap-3 rounded-2xl bg-white p-4 ring-1 ring-ink-100 transition hover:-translate-y-0.5 hover:shadow-lg hover:ring-brand-200"
          >
            <span>
              <span className="block font-extrabold text-ink-900">{d.label}</span>
              <span className="block text-sm font-medium text-ink-400">{d.hint}</span>
            </span>
            <ArrowRight
              className="h-5 w-5 shrink-0 text-ink-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600"
              aria-hidden
            />
          </Link>
        ))}
      </div>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/features"
          className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-brand-600 px-5 font-bold text-white transition hover:bg-brand-700"
        >
          <Search className="h-5 w-5" aria-hidden /> Search all features
        </Link>
        <Link
          href="/help-center"
          className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-white px-5 font-bold text-ink-700 ring-1 ring-ink-200 transition hover:ring-brand-300"
        >
          <LifeBuoy className="h-5 w-5" aria-hidden /> Help Center
        </Link>
      </div>
    </main>
  );
}
