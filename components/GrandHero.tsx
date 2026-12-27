"use client";
import { useState } from "react";
import { ArrowRight, BookOpen, Bot, Calculator, Heart, LayoutGrid, Music, NotebookPen, PawPrint, Swords, UserPlus } from "lucide-react";
import type { SectionId } from "@/lib/navGroups";
import {
  orderHeroTiles, subjectShortLabel, type Personalization,
} from "@/lib/personalization";

/**
 * Wave 55 — grand public entry. Every feature tile is visible
 * signed-out ("make everything public" = entry points public,
 * never private data). One primary action: type a topic, make a
 * guide. No decorative animation — hierarchy and space do the work.
 */
export default function GrandHero({ signedIn, displayName, hasClassroom, personalization, onTopic, onSection, onSignUp }: {
  signedIn: boolean;
  displayName?: string | null;
  hasClassroom: boolean;
  /** Wave 66 quiz answers: tiles reorder by goal/subjects and a
   *  "Your subjects" shortcut row appears. Null = default order. */
  personalization?: Personalization | null;
  onTopic: (topic: string) => void;
  onSection: (s: SectionId) => void;
  onSignUp: () => void;
}) {
  const [topic, setTopic] = useState("");
  // Wave 68 declutter (Aarav: homepage too cluttered, doesn't say
  // what exists): ONE row of the four main actions, each with a
  // one-line what-it-does. Everything else lives on /features
  // (searchable directory) and in the nav/account — Calculator,
  // My Pet, Founder and Schools keep quiet text links below.
  const allTiles: { label: string; desc: string; icon: typeof BookOpen; run: () => void }[] = [
    { label: "Study Guides", desc: "Notes or a topic → a full guide, practice & quiz", icon: BookOpen, run: () => onTopic(topic) },
    { label: "Battle Arena", desc: "Quiz battles, boss fights & multiplayer", icon: Swords, run: () => onSection("arena") },
    { label: "Homework Help", desc: "AI Video or text — hints first, never just answers", icon: NotebookPen, run: () => onSection("homework") },
    { label: "Music Studio", desc: "Tuner, scales, sheet music & duets", icon: Music, run: () => onSection("music") },
  ];
  const tiles = orderHeroTiles(allTiles, personalization ?? null);
  return (
    <section aria-label="Welcome to StudySMART" className="relative -mx-4 overflow-hidden px-4 pb-6 pt-6 sm:-mx-6 sm:px-6 sm:pb-10 sm:pt-16">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60rem_28rem_at_50%_-10%,rgba(79,70,229,0.16),transparent_65%),radial-gradient(40rem_20rem_at_90%_10%,rgba(20,184,166,0.12),transparent_60%)]" />
      <p className="text-center text-[11px] font-extrabold uppercase tracking-[0.22em] text-brand-600">
        {signedIn && displayName ? `Welcome back, ${displayName}` : "Your notes in · A full study kit out"}
      </p>
      <h1 className="mx-auto mt-3 max-w-3xl text-center text-4xl font-extrabold leading-[1.04] tracking-tight text-ink-900 sm:mt-4 sm:text-6xl">
        Learn anything.<br /><span className="gradient-text">Properly.</span>
      </h1>
      <p className="mx-auto mt-5 max-w-xl text-center text-base leading-relaxed text-ink-500 sm:text-lg">
        One place for study guides, homework help, quiz battles, music
        practice and your classroom — built fresh for you, every time.
      </p>
      <form
        data-tour="make-guide"
        className="mx-auto mt-8 flex max-w-2xl items-center gap-2 rounded-full border border-ink-200 bg-white p-2 shadow-lift focus-within:ring-2 focus-within:ring-brand-400"
        onSubmit={(e) => { e.preventDefault(); onTopic(topic); }}
      >
        <label className="sr-only" htmlFor="grand-hero-topic">What do you want to learn?</label>
        <input id="grand-hero-topic" value={topic} onChange={(e) => setTopic(e.target.value)}
          placeholder="Type a topic — we'll make your study guide"
          className="min-w-0 flex-1 bg-transparent px-4 py-2 text-base outline-none placeholder:text-ink-400" />
        <button type="submit" className="btn-primary shrink-0 px-5 py-2.5">
          Make my guide <ArrowRight className="h-4 w-4" />
        </button>
      </form>
      {personalization && personalization.subjects.length > 0 && (
        <div className="mx-auto mt-5 flex max-w-2xl flex-wrap items-center justify-center gap-2"
          aria-label="Your subjects">
          <span className="text-xs font-extrabold uppercase tracking-[0.14em] text-ink-400">
            Your subjects
          </span>
          {personalization.subjects.map((s) => (
            <button key={s} type="button"
              onClick={() => onTopic(`${subjectShortLabel(s)}: `)}
              className="rounded-full border border-brand-200 bg-white px-3.5 py-1.5 text-sm font-bold text-brand-700 shadow-sm transition hover:border-brand-400 hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
              {subjectShortLabel(s)}
            </button>
          ))}
        </div>
      )}
      {!signedIn && (
        <p className="mt-4 text-center text-sm font-medium text-ink-400">
          Free to start — no card.{" "}
          <button type="button" onClick={onSignUp} className="inline-flex items-center gap-1 font-bold text-brand-700 hover:underline">
            <UserPlus className="h-3.5 w-3.5" /> Make an account
          </button>{" "}
          to save guides and keep your streak.{" "}
          <a href="/upgrade-pricing" className="font-bold text-brand-700 hover:underline">Free vs Scholar pricing</a>
        </p>
      )}
      <div className="mx-auto mt-6 grid max-w-4xl grid-cols-2 gap-2.5 sm:mt-10 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5">
        {tiles.map((t) => (
          <button key={t.label} type="button" onClick={t.run}
            data-tour={`tile-${t.label.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "")}`}
            className="rounded-2xl border border-ink-100 bg-white/90 p-4 text-left shadow-sm transition hover:border-brand-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
            <t.icon className="h-5 w-5 text-brand-600" aria-hidden />
            <span className="mt-2 block text-sm font-extrabold tracking-tight text-ink-900">{t.label}</span>
            <span className="mt-0.5 hidden text-xs leading-relaxed text-ink-500 min-[420px]:block">{t.desc}</span>
          </button>
        ))}
      </div>
      {/* Wave 68 cluster (Aarav): AI Tutor, Calculator and My Pet
          sit together as one tidy "Everyday helpers" row — pet is
          1 tap away, none of the three scattered or cluttering. */}
      <div className="mx-auto mt-6 flex max-w-4xl flex-col items-center gap-3">
        <div className="flex flex-wrap items-center justify-center gap-2" role="group" aria-label="Everyday helpers">
          <span className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-ink-400">Everyday helpers</span>
          <span className="inline-flex overflow-hidden rounded-full border border-ink-200 bg-white shadow-sm">
            <button type="button" onClick={() => onSection("homework")} className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-bold text-ink-900 transition hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
              <Bot className="h-4 w-4 text-brand-600" aria-hidden /> AI Tutor
            </button>
            <button type="button" onClick={() => window.dispatchEvent(new Event("calculator-open"))} className="inline-flex items-center gap-1.5 border-l border-ink-100 px-4 py-2 text-sm font-bold text-ink-900 transition hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
              <Calculator className="h-4 w-4 text-brand-600" aria-hidden /> Calculator
            </button>
            <button type="button" onClick={() => onSection("pet")} className="inline-flex items-center gap-1.5 border-l border-ink-100 px-4 py-2 text-sm font-bold text-ink-900 transition hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
              <PawPrint className="h-4 w-4 text-brand-600" aria-hidden /> My Pet
            </button>
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm font-bold">
          <a href="/features" className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-4 py-2 text-white shadow-sm transition hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
            <LayoutGrid className="h-4 w-4" aria-hidden /> Browse all features
          </a>
          {hasClassroom ? (
            <button type="button" onClick={() => onSection("tasks")} className="text-brand-700 hover:underline">My Classroom</button>
          ) : (
            <a href="/schools" className="text-brand-700 hover:underline">For Schools — plans &amp; pilot</a>
          )}
          <a href="/founder" className="text-brand-700 hover:underline">Talk to the Founder</a>
        </div>
      </div>
      <div className="mx-auto mt-6 flex max-w-4xl flex-col items-center justify-between gap-3 rounded-2xl border border-amber-200/70 bg-amber-50/70 px-5 py-4 text-center dark:border-amber-900/50 dark:bg-amber-950/20 sm:flex-row sm:text-left">
        <p className="text-sm leading-relaxed text-ink-600 dark:text-ink-300">
          <span className="font-extrabold text-ink-900 dark:text-ink-100">Built by Aarav Khanna, an 8th grader</span>{" "}
          at The Rivers School — for students who want to study properly,
          without the test stress.
        </p>
        <a href="/founder" className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-bold text-brand-700 shadow-sm transition hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 dark:bg-ink-900">
          <Heart className="h-4 w-4" aria-hidden /> Read his story
        </a>
      </div>
    </section>
  );
}
