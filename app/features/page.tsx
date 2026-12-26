import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, LayoutGrid } from "lucide-react";
import FeaturesDirectory from "@/components/FeaturesDirectory";

/**
 * Wave 68 — /features: every StudySMART feature in one searchable
 * place, grouped by what you're trying to do. Moved off the
 * homepage (Aarav Dec 26: homepage too cluttered, doesn't tell
 * users what exists). The homepage now shows the four main actions
 * + Continue; this page is the full catalogue.
 */

export const metadata: Metadata = {
  title: "All Features | StudySMART",
  description:
    "Every StudySMART feature in one searchable place: study guides, Battle Arena, Homework Help, Music Studio, flashcards, timers, your pet and more.",
  alternates: { canonical: "/features" },
};

const GUIDES: { href: string; label: string }[] = [
  { href: "/features/study-guides", label: "AI Study Guides" },
  { href: "/features/battle-arena", label: "3D Battle Arena" },
  { href: "/features/music-studio", label: "Music Studio" },
  { href: "/features/graphing-calculator", label: "Graphing Calculator" },
  { href: "/features/live-tutor", label: "AI Video Tutor" },
  { href: "/features/memorize", label: "Memorize" },
  { href: "/features/homework-help", label: "Homework Help" },
];

export default function FeaturesPage() {
  return (
    <main className="mx-auto max-w-5xl px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm font-bold text-brand-700 hover:underline"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden /> Back to StudySMART
      </Link>
      <p className="mt-8 flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.22em] text-brand-600">
        <LayoutGrid className="h-4 w-4" aria-hidden /> Feature directory
      </p>
      <h1 className="mt-3 text-4xl font-extrabold tracking-tight text-ink-900 dark:text-white sm:text-5xl">
        Everything on <span className="gradient-text">StudySMART</span>
      </h1>
      <p className="mt-4 max-w-xl text-base leading-relaxed text-ink-500 sm:text-lg">
        One place for all of it — search by name, or browse by what
        you&apos;re trying to do. Tap anything to open it.
      </p>

      <FeaturesDirectory />

      <section aria-label="Feature guides" className="mt-16">
        <h2 className="text-lg font-extrabold tracking-tight text-ink-900 dark:text-white">
          Want the tour first?
        </h2>
        <p className="mt-1 text-sm text-ink-500">
          Short pages explaining the big features, plus what just launched.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {GUIDES.map((g) => (
            <Link
              key={g.href}
              href={g.href}
              className="rounded-full border border-ink-200 bg-white px-4 py-2 text-sm font-bold text-brand-700 shadow-sm transition hover:border-brand-400 dark:border-ink-700 dark:bg-ink-800"
            >
              {g.label}
            </Link>
          ))}
          <Link
            href="/whats-new"
            className="rounded-full border border-ink-200 bg-white px-4 py-2 text-sm font-bold text-brand-700 shadow-sm transition hover:border-brand-400 dark:border-ink-700 dark:bg-ink-800"
          >
            What&apos;s New
          </Link>
          <Link
            href="/demo"
            className="rounded-full border border-ink-200 bg-white px-4 py-2 text-sm font-bold text-brand-700 shadow-sm transition hover:border-brand-400 dark:border-ink-700 dark:bg-ink-800"
          >
            60-second teacher demo
          </Link>
        </div>
      </section>
    </main>
  );
}
