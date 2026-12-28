"use client";
import { BookOpen, ClipboardList, Globe, Layers, Library, RotateCcw, Trophy } from "lucide-react";
import type { SectionId } from "@/lib/navGroups";

/**
 * Wave 115 — Study Guides tabs only. Battle Arena goes straight
 * into arenas (no Choose / Worksheets / Quests tabs there);
 * Worksheets and Quests live here, with the guides they support.
 */
const LEARN_TABS: Array<{ label: string; short: string; icon: typeof BookOpen; section: SectionId }> = [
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
  const inLearn = LEARN_TABS.some((t) => t.section === section);
  if (!inLearn) return null;
  const tabClass = (active: boolean) =>
    `inline-flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
      active
        ? "bg-brand-600 text-white shadow-sm"
        : "bg-white text-ink-600 ring-1 ring-inset ring-ink-200 hover:text-brand-700 hover:ring-brand-300"
    }`;
  return (
    <nav aria-label="Study Guides sections" className="sticky top-[4.25rem] z-40 mx-auto mt-3 flex h-12 w-fit max-w-full flex-nowrap items-center justify-center gap-0.5 overflow-x-auto rounded-full border border-ink-100 bg-white p-1 shadow-sm dark:border-ink-800 dark:bg-ink-900 lg:top-[7.25rem]">
      <button type="button" onClick={() => onSection("generate")} className={tabClass(false)}>
        <BookOpen className="hidden h-4 w-4 sm:block" aria-hidden /> Guides
      </button>
      {LEARN_TABS.map((t) => (
        <button key={t.section} type="button" onClick={() => onSection(t.section)} aria-current={section === t.section ? "page" : undefined} className={tabClass(section === t.section)}>
          <t.icon className="hidden h-4 w-4 sm:block" aria-hidden /><span className="sm:hidden">{t.short}</span><span className="hidden sm:inline">{t.label}</span>
        </button>
      ))}
      <button type="button" onClick={() => onAnchor("generate", "practice-worksheet")} className={tabClass(false)}>
        <ClipboardList className="hidden h-4 w-4 sm:block" aria-hidden /> Worksheets
      </button>
      <button type="button" onClick={() => onAnchor("friends", "friends-quests")} className={tabClass(false)}>
        <Trophy className="hidden h-4 w-4 sm:block" aria-hidden /> Quests
      </button>
    </nav>
  );
}
