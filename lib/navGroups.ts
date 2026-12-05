import {
  BookOpen,
  Bug,
  Calculator,
  Clapperboard,
  ClipboardCheck,
  ClipboardList,
  FlaskConical,
  Globe,
  Languages,
  Layers,
  Library,
  Lightbulb,
  MoreHorizontal,
  Music,
  NotebookPen,
  PenLine,
  Quote,
  RotateCcw,
  ScrollText,
  Sigma,
  Sparkles,
  Swords,
  Tag,
  TrendingUp,
  Trophy,
  Users,
  Wand2,
  type LucideIcon,
} from "lucide-react";
import type { HomeworkToolId } from "@/components/HomeworkSubTools";

/**
 * Nav bar (Dec 3 restructure, Batch 4 A2; Dec 5 gap closure): the
 * sections students use most are top-level tabs — Study Hub,
 * Flashcards, Homework Help (dropdown of its sub-tools), Battle
 * Arena, Music Studio, Video Studio — and everything else lives
 * under "More". Every old section still exists exactly once, with
 * the same id and label — they are only grouped, never removed
 * or renamed. The old "Learn / Play / Friends / You" grouping is
 * gone; keyboard shortcuts (G then X) and command-palette entries
 * still address the sections directly — the grouping is presentation
 * only. Every section is reachable in ≤2 taps from the hub: one tap
 * for a top-level tab, two for an item inside "More" (open, tap).
 *
 *   Study Hub    → Generate (direct button)
 *   Flashcards   → Flashcards (direct button)
 *   Homework Help → Ask a question + the 12 Homework Help sub-tools
 *                  (each opens Homework Help with that tool selected)
 *   Battle Arena → Battle Arena (direct button)
 *   Music Studio → Music Studio (direct button)
 *   Video Studio → Video Studio (direct button)
 *   More         → Your Study Guides, Browse, Review, My Tasks,
 *                  Video & Research Hub, Friends, Progress,
 *                  Achievements, Pricing
 *
 * Groups with more than one item render as a dropdown (see
 * components/SectionNav.tsx); single-item groups render as a direct
 * button. A nav item with `homeworkTool` set opens the Homework Help
 * section with that sub-tool preselected instead of navigating to a
 * different section — its `id` is still "homework".
 */

export type SectionId =
  | "generate"
  | "flashcards"
  | "my-guides"
  | "browse"
  | "arena"
  | "homework"
  | "review"
  | "music"
  | "video-hub"
  | "video-studio"
  | "progress"
  | "friends"
  | "achievements"
  | "pricing"
  | "tasks";

export type NavItem = {
  id: SectionId;
  label: string;
  icon: LucideIcon;
  /** When set, the item opens Homework Help with this sub-tool
   *  selected (the section id is still "homework"). */
  homeworkTool?: HomeworkToolId;
};
export type NavGroup = {
  id: string;
  label: string;
  icon: LucideIcon;
  items: NavItem[];
};

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "study-hub",
    label: "Study Hub",
    icon: Wand2,
    items: [{ id: "generate", label: "Study Hub", icon: Wand2 }],
  },
  {
    id: "flashcards",
    label: "Flashcards",
    icon: Layers,
    items: [{ id: "flashcards", label: "Flashcards", icon: Layers }],
  },
  {
    id: "homework",
    label: "Homework Help",
    icon: NotebookPen,
    items: [
      { id: "homework", label: "Ask a question", icon: NotebookPen },
      // Dec 5 fix — the calculator only existed as a button on the
      // Homework Help page itself, never in this dropdown, so the
      // live test found no calculator entry in the top nav.
      { id: "homework", label: "Graphing & Scientific Calculator", icon: Calculator, homeworkTool: "calculator" },
      { id: "homework", label: "Memory Tricks", icon: Lightbulb, homeworkTool: "mnemonics" },
      { id: "homework", label: "Citation Builder", icon: Quote, homeworkTool: "citation" },
      { id: "homework", label: "Step-by-Step Scratchpad", icon: PenLine, homeworkTool: "scratchpad" },
      { id: "homework", label: "Roast My Essay", icon: ClipboardCheck, homeworkTool: "roast-essay" },
      { id: "homework", label: "Thesis Outliner", icon: BookOpen, homeworkTool: "thesis" },
      { id: "homework", label: "Word Problem Translator", icon: Sigma, homeworkTool: "word-problem" },
      { id: "homework", label: "Code Bug Hunter", icon: Bug, homeworkTool: "bug-hunter" },
      { id: "homework", label: "Roleplay Café", icon: Languages, homeworkTool: "roleplay" },
      { id: "homework", label: "Lab Graph Builder", icon: FlaskConical, homeworkTool: "lab-graph" },
      { id: "homework", label: "Source Decoder", icon: ScrollText, homeworkTool: "source-decode" },
      { id: "homework", label: "Unit Converter", icon: Sparkles, homeworkTool: "unit-conversion" },
    ],
  },
  {
    id: "arena",
    label: "Battle Arena",
    icon: Swords,
    items: [{ id: "arena", label: "Battle Arena", icon: Swords }],
  },
  // Dec 5 gap closure — the spec says top-level: Music Studio and
  // Video Studio move out of "More" into their own direct buttons.
  // Same ids, same labels, only regrouped.
  {
    id: "music",
    label: "Music Studio",
    icon: Music,
    items: [{ id: "music", label: "Music Studio", icon: Music }],
  },
  {
    id: "video-studio",
    label: "Video Studio",
    icon: Clapperboard,
    items: [{ id: "video-studio", label: "Video Studio", icon: Clapperboard }],
  },
  {
    id: "more",
    label: "More",
    icon: MoreHorizontal,
    items: [
      { id: "my-guides", label: "Your Study Guides", icon: Library },
      { id: "browse", label: "Browse", icon: Globe },
      { id: "review", label: "Review", icon: RotateCcw },
      // Dec 5 fix — "My Tasks" (the school "From Your Teachers"
      // feed) used to live only at the top of the Study Hub's
      // generate section, so a student on any other section — or
      // looking in the menu / palette — found no Tasks view at all
      // (live test 2026-12-05). It is a real section now: More →
      // My Tasks, G then T, the command palette, and /tasks.
      { id: "tasks", label: "My Tasks", icon: ClipboardList },
      { id: "video-hub", label: "Video & Research Hub", icon: Clapperboard },
      { id: "friends", label: "Friends", icon: Users },
      { id: "progress", label: "Progress", icon: TrendingUp },
      { id: "achievements", label: "Achievements", icon: Trophy },
      { id: "pricing", label: "Pricing", icon: Tag },
    ],
  },
];

/** Every section id, in nav order, deduplicated — the Homework Help
 *  dropdown lists the same "homework" section once per sub-tool. */
export const ALL_NAV_SECTIONS: SectionId[] = Array.from(
  new Set(NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id))),
);

/** The group a section belongs to (every section belongs to exactly one). */
export function groupForSection(id: SectionId): NavGroup | undefined {
  return NAV_GROUPS.find((g) => g.items.some((i) => i.id === id));
}

/** True when the group renders as a dropdown rather than a direct button. */
export function isDropdownGroup(group: NavGroup): boolean {
  return group.items.length > 1;
}
