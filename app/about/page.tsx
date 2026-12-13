import type { Metadata } from "next";
import Link from "next/link";
import { SAME_AS } from "@/lib/seo";

export const metadata: Metadata = {
  title: "Our Story: How an 8th Grader Built StudySMART to Fix AI in Schools | StudySMART",
  description: "Aarav Khanna, an 8th-grade founder in Weston, Massachusetts, built StudySMART so AI helps students learn — active-recall guides, anti-cheat classroom tools, 3D Battle Arena, and Music Studio.",
  alternates: { canonical: "/about" },
};

export default function AboutPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
      <p className="text-sm font-semibold uppercase tracking-wide text-indigo-600">Our Story</p>
      <h1 className="mt-2 text-4xl font-extrabold">How an 8th Grader Built StudySMART to Fix AI in Schools</h1>
      <div className="mt-6 space-y-4 text-lg text-ink-600 dark:text-ink-300">
        <p>StudySMART was built by Aarav Khanna, an 8th-grade founder in Weston, Massachusetts,
          who watched classmates use AI to copy answers instead of learning — and decided to build
          the opposite: an AI study platform with code-level anti-cheat guardrails.</p>
        <p>Students turn notes, textbook photos, or any topic into active-recall study guides with
          20+ practice questions and hints instead of answers, review in a 3D Battle Arena game,
          and practice band, orchestra, and choir parts note-by-note in Music Studio with a /100
          scorecard. Teachers get Activate Study Mode tab-lock controls, assignment tools, and a
          symbol keyboard; admins and tech departments get their own portals.</p>
        <p>One platform replaces the five separate tabs students juggle — guides, flashcards,
          calculator, timer, and games — for students, families, and whole schools.</p>
      </div>
      <Link href="/" className="mt-10 inline-block rounded-full bg-indigo-600 px-6 py-3 font-semibold text-white">
        Try StudySMART free
      </Link>
      <nav className="mt-12 flex flex-wrap gap-4 text-sm underline">
        <Link href="/features/study-guides">Study Guides</Link>
        <Link href="/features/battle-arena">Battle Arena</Link>
        <Link href="/features/music-studio">Music Studio</Link>
        <Link href="/browse">Browse Guides</Link>
        <a href={SAME_AS[0]}>YouTube</a>
        <a href={SAME_AS[1]}>Instagram</a>
      </nav>
    </main>
  );
}
