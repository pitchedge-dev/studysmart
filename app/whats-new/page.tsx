import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Sparkles } from "lucide-react";
import { sortedEntries, type ChangelogTag } from "@/lib/changelog";

/**
 * Wave 61 — /whats-new: the public changelog. Entries live in
 * lib/changelog.ts and are added in the same commit that ships a
 * feature, so this page only ever lists things that are really live.
 */

export const metadata: Metadata = {
  title: "What's New | StudySMART",
  description:
    "Every StudySMART launch, in plain English: new features, improvements, and fixes — with a link to try each one.",
  alternates: { canonical: "/whats-new" },
};

const TAG_STYLES: Record<ChangelogTag, string> = {
  "New feature": "bg-brand-600 text-white",
  Improved: "bg-teal-600 text-white",
  Fixed: "bg-amber-500 text-white",
  Community: "bg-fuchsia-600 text-white",
};

function formatDate(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export default function WhatsNewPage() {
  const entries = sortedEntries();
  const byDate = new Map<string, typeof entries>();
  for (const entry of entries) {
    const list = byDate.get(entry.date) ?? [];
    list.push(entry);
    byDate.set(entry.date, list);
  }

  return (
    <main className="mx-auto max-w-3xl px-4 pb-24 pt-12 sm:px-6 sm:pt-16">
      <p className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.22em] text-brand-600">
        <Sparkles className="h-4 w-4" aria-hidden /> Changelog
      </p>
      <h1 className="mt-3 text-4xl font-extrabold tracking-tight text-ink-900 dark:text-white sm:text-5xl">
        What&apos;s new on <span className="gradient-text">StudySMART</span>
      </h1>
      <p className="mt-4 max-w-xl text-base leading-relaxed text-ink-500 sm:text-lg">
        Every launch, in plain English — what changed, why it helps, and
        where to try it. If it&apos;s on this page, it&apos;s live.
      </p>

      <div className="mt-12 space-y-12">
        {[...byDate.entries()].map(([date, dayEntries]) => (
          <section key={date} aria-label={formatDate(date)}>
            <div className="flex items-center gap-4">
              <h2 className="shrink-0 text-sm font-extrabold uppercase tracking-[0.14em] text-ink-400">
                {formatDate(date)}
              </h2>
              <div className="h-px flex-1 bg-ink-100 dark:bg-ink-800" />
            </div>
            <div className="relative mt-6 space-y-5 border-l-2 border-brand-100 pl-6 dark:border-ink-800 sm:pl-8">
              {dayEntries.map((entry) => (
                <article
                  key={entry.id}
                  className="relative rounded-3xl border border-ink-100 bg-white p-5 shadow-sm transition hover:shadow-lift dark:border-ink-800 dark:bg-ink-900 sm:p-6"
                >
                  <span
                    aria-hidden
                    className="absolute -left-[31px] top-7 h-3 w-3 rounded-full border-2 border-white bg-brand-500 shadow dark:border-ink-900 sm:-left-[39px]"
                  />
                  <span
                    className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide ${TAG_STYLES[entry.tag]}`}
                  >
                    {entry.tag}
                  </span>
                  <h3 className="mt-3 text-xl font-extrabold tracking-tight text-ink-900 dark:text-white">
                    {entry.title}
                  </h3>
                  <p className="mt-2 leading-relaxed text-ink-500">
                    {entry.body}
                  </p>
                  <Link
                    href={entry.href}
                    className="mt-4 inline-flex items-center gap-1.5 text-sm font-extrabold text-brand-600 hover:text-brand-700"
                  >
                    {entry.linkLabel}
                    <ArrowRight className="h-4 w-4" aria-hidden />
                  </Link>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>

      <div className="mt-16 rounded-3xl bg-gradient-to-r from-brand-700 via-brand-600 to-teal-600 p-6 text-white sm:p-8">
        <h2 className="text-2xl font-extrabold">Want these as they land?</h2>
        <p className="mt-2 max-w-lg text-white/90">
          Signed-in students see a short “New since you were here” card
          whenever something ships — no spam, just the good stuff.
        </p>
        <Link
          href="/"
          className="mt-5 inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-extrabold text-brand-700 transition hover:bg-brand-50"
        >
          Open StudySMART <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>
    </main>
  );
}
