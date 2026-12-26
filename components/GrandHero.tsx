"use client";
import { useState } from "react";
import { ArrowRight, BookOpen, Calculator, Music, NotebookPen, PawPrint, School, Swords, UserPlus, Users } from "lucide-react";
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
  const allTiles: { label: string; desc: string; icon: typeof BookOpen; run: () => void }[] = [
    { label: "Study Guides", desc: "Notes or a topic → a full guide, practice & quiz", icon: BookOpen, run: () => onTopic(topic) },
    { label: "Battle Arena", desc: "Quiz battles, boss fights & multiplayer", icon: Swords, run: () => onSection("arena") },
    { label: "AI Tutor", desc: "Homework Help — talk or type, hints first", icon: NotebookPen, run: () => onSection("homework") },
    { label: "Music Studio", desc: "Tuner, scales, sheet music & duets", icon: Music, run: () => onSection("music") },
    { label: "Calculator", desc: "Graphing & scientific, opens anywhere", icon: Calculator, run: () => window.dispatchEvent(new Event("calculator-open")) },
    { label: "My Pet", desc: "Your study pet, its home & streak", icon: PawPrint, run: () => onSection("pet") },
    { label: "Friends", desc: "Squads, daily quests, chats & invites", icon: Users, run: () => onSection("friends") },
    hasClassroom
      ? { label: "My Classroom", desc: "Teacher tasks, messages & study squads", icon: School, run: () => onSection("tasks") }
      : { label: "For Schools & Families", desc: "Classrooms, pilots & family plans", icon: School, run: () => { window.location.href = "/schools"; } },
  ];
  const ordered = orderHeroTiles(allTiles, personalization ?? null);
  // Wave 71 (Aarav): AI Tutor + Calculator + My Pet sit together as one
  // tidy "Tools & friends" row instead of scattering through the grid.
  const TRIO = ["AI Tutor", "Calculator", "My Pet"];
  const trio = TRIO.map((label) => allTiles.find((t) => t.label === label)!).filter(Boolean);
  const tiles = ordered.filter((t) => !TRIO.includes(t.label));
  return (
    <section aria-label="Welcome to StudySMART" className="relative -mx-4 overflow-hidden px-4 pb-10 pt-12 sm:-mx-6 sm:px-6 sm:pt-16">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60rem_28rem_at_50%_-10%,rgba(79,70,229,0.16),transparent_65%),radial-gradient(40rem_20rem_at_90%_10%,rgba(20,184,166,0.12),transparent_60%)]" />
      <p className="text-center text-[11px] font-extrabold uppercase tracking-[0.22em] text-brand-600">
        {signedIn && displayName ? `Welcome back, ${displayName}` : "Your notes in · A full study kit out"}
      </p>
      <h1 className="mx-auto mt-4 max-w-3xl text-center text-5xl font-extrabold leading-[1.04] tracking-tight text-ink-900 sm:text-6xl">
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
          placeholder="What do you want to learn today?"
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
          to save guides and keep your streak.
        </p>
      )}
      <div className="mx-auto mt-10 grid max-w-4xl grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((t) => (
          <button key={t.label} type="button" onClick={t.run}
            data-tour={`tile-${t.label.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "")}`}
            className="rounded-2xl border border-ink-100 bg-white/90 p-4 text-left shadow-sm transition hover:border-brand-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
            <t.icon className="h-5 w-5 text-brand-600" aria-hidden />
            <span className="mt-2 block text-sm font-extrabold tracking-tight text-ink-900">{t.label}</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">{t.desc}</span>
          </button>
        ))}
      </div>
      <div className="mx-auto mt-3 max-w-4xl">
        <p className="mb-2 text-center text-[11px] font-extrabold uppercase tracking-[0.18em] text-ink-400">Tools &amp; friends</p>
        <div className="grid grid-cols-3 gap-3" aria-label="Tools and friends: AI Tutor, Calculator, My Pet">
          {trio.map((t) => (
            <button key={t.label} type="button" onClick={t.run}
              className="rounded-2xl border border-brand-100 bg-brand-50/70 p-4 text-left shadow-sm transition hover:border-brand-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
              <t.icon className="h-5 w-5 text-brand-600" aria-hidden />
              <span className="mt-2 block text-sm font-extrabold tracking-tight text-ink-900">{t.label}</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">{t.desc}</span>
            </button>
          ))}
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
