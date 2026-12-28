"use client";
import {
  BookOpen,
  ClipboardList,
  Flame,
  Layers,
  Library,
  RotateCcw,
  Siren,
  Swords,
  Timer,
  Trophy,
  Zap,
} from "lucide-react";
import type { SectionId } from "@/lib/navGroups";

/**
 * Wave 91 addendum — Practice landing: one clear choice.
 * Study Guides vs Battle Arena as two big options; choosing one
 * opens that separate screen (never a scroll pile of both).
 * Secondary practice tools sit tidy below. Same on computer and
 * phone (cards stack on small screens, every target ≥44px).
 */
export default function PracticeLanding({
  onSection,
  onAnchor,
}: {
  onSection: (s: SectionId) => void;
  onAnchor: (s: SectionId, anchor: string) => void;
}) {
  const secondary: Array<{
    label: string;
    desc: string;
    icon: typeof Zap;
    run: () => void;
  }> = [
    { label: "Tests & Worksheets", desc: "Printable worksheets with answer keys", icon: ClipboardList, run: () => onAnchor("generate", "practice-worksheet") },
    { label: "Flashcards", desc: "Decks built from your own guides", icon: Layers, run: () => onSection("flashcards") },
    { label: "Review", desc: "Spaced review queue due today", icon: RotateCcw, run: () => onSection("review") },
    { label: "60-Second Brain Dump", desc: "Recall everything, against the clock", icon: Zap, run: () => onAnchor("generate", "brain-dump") },
    { label: "Panic Mode", desc: "Test soon? Cram the essentials", icon: Siren, run: () => onAnchor("generate", "panic-mode") },
    { label: "Focus Timer", desc: "Pomodoro sessions with your pet", icon: Timer, run: () => onAnchor("generate", "focus-timer") },
    { label: "Quests & Challenges", desc: "Friend quests and head-to-heads", icon: Trophy, run: () => onAnchor("friends", "friends-quests") },
    { label: "Infinite Practice", desc: "Endless questions until it sticks", icon: Flame, run: () => onAnchor("arena", "infinite-practice") },
  ];

  return (
    <section aria-label="Practice" className="mt-6 animate-fade-up">
      <h2 className="text-2xl font-extrabold tracking-tight text-ink-900 sm:text-3xl">
        How do you want to practice?
      </h2>
      <p className="mt-1 text-sm text-ink-500">Pick one — each opens its own screen.</p>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onSection("generate")}
          className="group rounded-3xl border border-brand-100 bg-gradient-to-br from-brand-50 to-white p-6 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-sm">
            <BookOpen className="h-6 w-6" aria-hidden />
          </span>
          <span className="mt-4 block text-xl font-extrabold tracking-tight text-ink-900">
            Study Guides
          </span>
          <span className="mt-1 block text-sm leading-relaxed text-ink-500">
            Make a guide from your notes or a topic, then flashcards, review and a final test.
          </span>
          <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-extrabold text-brand-700">
            <Library className="h-4 w-4" aria-hidden /> Start a study guide →
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSection("arena")}
          className="group rounded-3xl border border-amber-100 bg-gradient-to-br from-amber-50 to-white p-6 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500 text-white shadow-sm">
            <Swords className="h-6 w-6" aria-hidden />
          </span>
          <span className="mt-4 block text-xl font-extrabold tracking-tight text-ink-900">
            Battle Arena
          </span>
          <span className="mt-1 block text-sm leading-relaxed text-ink-500">
            Quiz battles, boss fights, multiplayer and coins — pick a game type and play.
          </span>
          <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-extrabold text-amber-700">
            <Trophy className="h-4 w-4" aria-hidden /> Enter Battle Arena →
          </span>
        </button>
      </div>

      <h3 className="mt-8 text-[11px] font-extrabold uppercase tracking-[0.16em] text-ink-400">
        More practice tools
      </h3>
      <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {secondary.map((t) => (
          <button
            key={t.label}
            type="button"
            onClick={t.run}
            className="rounded-2xl border border-ink-100 bg-white p-4 text-left shadow-sm transition hover:border-brand-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
          >
            <t.icon className="h-5 w-5 text-brand-600" aria-hidden />
            <span className="mt-2 block text-sm font-extrabold tracking-tight text-ink-900">{t.label}</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">{t.desc}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
