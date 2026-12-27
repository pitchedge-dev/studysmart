"use client";
import { BookOpen, ClipboardList, Globe, Layers, Library, RotateCcw, Swords, Trophy } from "lucide-react";
import type { SectionId } from "@/lib/navGroups";

/**
 * Wave 91 addendum — Learn and Practice are organised as separate
 * screens with a tab bar, not one long scroll pile. Same taxonomy
 * on computer and phone (the bar scrolls sideways on small screens,
 * every tab ≥44px):
 *
 *   Learn    → Study Guides · My Guides · Flashcards · Review ·
 *              Browse Library   (guides / flashcards / review / browse)
 *   Practice → Battle Arena · Tests & Worksheets · Quests
 *              (arena / tests / quests)
 *
 * Each tab is its own existing section screen; Tests lands on the
 * worksheets tool and Quests on the quests panel. The bar shows
 * only inside its own area so other sections stay clean.
 */
const LEARN_TABS: Array<{ label: string; icon: typeof BookOpen; section: SectionId }> = [
  { label: "Study Guides", icon: BookOpen, section: "generate" },
  { label: "My Guides", icon: Library, section: "my-guides" },
  { label: "Flashcards", icon: Layers, section: "flashcards" },
  { label: "Review", icon: RotateCcw, section: "review" },
  { label: "Browse Library", icon: Globe, section: "browse" },
];

export default function LearnPracticeTabs({
  section,
  onSection,
  onAnchor,
}: {
  section: SectionId;
  onSection: (s: SectionId) => void;
  onAnchor: (s: SectionId, anchor: string) => void;
}) {
  const inLearn = section !== "generate" && LEARN_TABS.some((t) => t.section === section);
  const inPractice = section === "arena" || section === "practice";
  if (!inLearn && !inPractice) return null;

  const tabClass = (active: boolean) =>
    `inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-sm font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
      active
        ? "bg-brand-600 text-white shadow-sm"
        : "bg-white text-ink-600 ring-1 ring-inset ring-ink-200 hover:text-brand-700 hover:ring-brand-300"
    }`;

  return (
    <nav
      aria-label={inLearn ? "Learn sections" : "Practice sections"}
      className="sticky top-[8.25rem] z-40 mx-auto mt-4 flex max-w-3xl flex-wrap items-center justify-center gap-1.5 rounded-3xl border border-ink-100 bg-white/95 p-2 shadow-sm backdrop-blur lg:top-[8.75rem]"
    >
      <span className="shrink-0 text-[11px] font-extrabold uppercase tracking-[0.16em] text-ink-400">
        {inLearn ? "Study Guides" : "Practice"}
      </span>
      {inLearn &&
        LEARN_TABS.map((t) => (
          <button
            key={t.section}
            type="button"
            onClick={() => onSection(t.section)}
            aria-current={section === t.section ? "page" : undefined}
            className={tabClass(section === t.section)}
          >
            <t.icon className="h-4 w-4" aria-hidden /> {t.label}
          </button>
        ))}
      {inPractice && (
        <>
          <button type="button" onClick={() => onSection("practice")} aria-current={section === "practice" ? "page" : undefined} className={tabClass(section === "practice")}>
            <Swords className="h-4 w-4" aria-hidden /> Choose
          </button>
          <button type="button" onClick={() => onSection("arena")} aria-current={section === "arena" ? "page" : undefined} className={tabClass(section === "arena")}>
            <Swords className="h-4 w-4" aria-hidden /> Battle Arena
          </button>
          <button
            type="button"
            onClick={() => onAnchor("generate", "practice-worksheet")}
            className={tabClass(false)}
          >
            <ClipboardList className="h-4 w-4" aria-hidden /> Tests &amp; Worksheets
          </button>
          <button
            type="button"
            onClick={() => onAnchor("friends", "friends-quests")}
            className={tabClass(false)}
          >
            <Trophy className="h-4 w-4" aria-hidden /> Quests
          </button>
        </>
      )}
    </nav>
  );
}
