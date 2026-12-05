import {
  BookOpen,
  Clapperboard,
  Globe,
  Layers,
  Library,
  Music,
  NotebookPen,
  RotateCcw,
  Swords,
  Tag,
  TrendingUp,
  Trophy,
  Users,
  Wand2,
  type LucideIcon,
} from "lucide-react";

/**
 * Nav bar grouping (2026-11-29): nine sections were too many for one
 * flat row, so the bar is a few MAIN headings with dropdown submenus.
 * Every old section still exists exactly once, with the same id and
 * label — they are only grouped, never removed or renamed.
 *
 *   Learn    → Generate, Flashcards, Your Study Guides, Browse, Homework Help, Review,
 *              Music Studio, Video & Research Hub
 *   Play     → Battle Arena (one item, so a plain button, no dropdown)
 *   Friends  → Friends (one item, so a plain button, no dropdown)
 *   You      → Progress, Achievements, Pricing
 *
 * Groups with more than one item render as a dropdown (see
 * components/SectionNav.tsx); single-item groups render as a direct
 * button. Keyboard shortcuts (G then X) and command-palette entries
 * still address the sections directly — the grouping is presentation
 * only.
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
  | "pricing";

export type NavItem = { id: SectionId; label: string; icon: LucideIcon };
export type NavGroup = {
  id: string;
  label: string;
  icon: LucideIcon;
  items: NavItem[];
};

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "learn",
    label: "Learn",
    icon: BookOpen,
    items: [
      { id: "generate", label: "Generate", icon: Wand2 },
      { id: "flashcards", label: "Flashcards", icon: Layers },
      { id: "my-guides", label: "Your Study Guides", icon: Library },
      { id: "browse", label: "Browse", icon: Globe },
      { id: "homework", label: "Homework Help", icon: NotebookPen },
      { id: "review", label: "Review", icon: RotateCcw },
      { id: "music", label: "Music Studio", icon: Music },
      { id: "video-hub", label: "Video & Research Hub", icon: Clapperboard },
      { id: "video-studio", label: "Video Studio", icon: Clapperboard },
    ],
  },
  {
    id: "play",
    label: "Play",
    icon: Swords,
    items: [{ id: "arena", label: "Battle Arena", icon: Swords }],
  },
  {
    id: "friends",
    label: "Friends",
    icon: Users,
    items: [{ id: "friends", label: "Friends", icon: Users }],
  },
  {
    id: "you",
    label: "You",
    icon: TrendingUp,
    items: [
      { id: "progress", label: "Progress", icon: TrendingUp },
      { id: "achievements", label: "Achievements", icon: Trophy },
      { id: "pricing", label: "Pricing", icon: Tag },
    ],
  },
];

/** Every section id, in nav order — the full set the old flat list had. */
export const ALL_NAV_SECTIONS: SectionId[] = NAV_GROUPS.flatMap((g) =>
  g.items.map((i) => i.id),
);

/** The group a section belongs to (every section belongs to exactly one). */
export function groupForSection(id: SectionId): NavGroup | undefined {
  return NAV_GROUPS.find((g) => g.items.some((i) => i.id === id));
}

/** True when the group renders as a dropdown rather than a direct button. */
export function isDropdownGroup(group: NavGroup): boolean {
  return group.items.length > 1;
}
