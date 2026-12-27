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
const LEARN_TABS: Array<{ label: string; short: string; icon: typeof BookOpen; section: SectionId }> = [
  { label: "Study Guides", short: "Guides", icon: BookOpen, section: "generate" },
  { label: "My Guides", short: "Mine", icon: Library, section: "my-guides" },
  { label: "Flashcards", short: "Cards", icon: Layers, section: "flashcards" },
  { label: "Review", short: "Review", icon: RotateCcw, section: "review" },
  { label: "Browse Library", short: "Browse", icon: Globe, section: "browse" },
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
    `inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
      active
        ? "bg-brand-600 text-white shadow-sm"
        : "bg-white text-ink-600 ring-1 ring-inset ring-ink-200 hover:text-brand-700 hover:ring-brand-300"
    }`;

  return (
    <nav
      aria-label={inLearn ? "Learn sections" : "Practice sections"}
      className="sticky top-[4.25rem] z-40 mx-auto mt-3 flex h-11 w-fit max-w-full flex-nowrap items-center justify-center gap-0.5 rounded-full border border-ink-100 bg-white p-1 shadow-sm dark:border-ink-800 dark:bg-ink-900 lg:top-[7.25rem]"
    >
      {inLearn &&
        LEARN_TABS.map((t) => (
          <button
            key={t.section}
            type="button"
            onClick={() => onSection(t.section)}
            aria-current={section === t.section ? "page" : undefined}
            className={tabClass(section === t.section)}
          >
            <t.icon className="hidden h-4 w-4 sm:block" aria-hidden /><span className="sm:hidden">{t.short}</span><span className="hidden sm:inline">{t.label}</span>
          </button>
        ))}
      {inPractice && (
        <>
          <button type="button" onClick={() => onSection("practice")} aria-current={section === "practice" ? "page" : undefined} className={tabClass(section === "practice")}>
            <Swords className="hidden h-4 w-4 sm:block" aria-hidden /> Choose
          </button>
          <button type="button" onClick={() => onSection("arena")} aria-current={section === "arena" ? "page" : undefined} className={tabClass(section === "arena")}>
            <Swords className="hidden h-4 w-4 sm:block" aria-hidden /><span className="sm:hidden">Arena</span><span className="hidden sm:inline">Battle Arena</span>
          </button>
          <button
            type="button"
            onClick={() => onAnchor("practice", "practice-worksheet")}
            className={tabClass(false)}
          >
            <ClipboardList className="hidden h-4 w-4 sm:block" aria-hidden /> Worksheets
          </button>
          <button
            type="button"
            onClick={() => onAnchor("friends", "friends-quests")}
            className={tabClass(false)}
          >
            <Trophy className="hidden h-4 w-4 sm:block" aria-hidden /> Quests
          </button>
        </>
      )}
    </nav>
  );
}
