import {
  Activity,
  BookOpen,
  Bookmark,
  Bug,
  Calculator,
  CalendarClock,
  CalendarDays,
  Clapperboard,
  ClipboardCheck,
  ClipboardList,
  CreditCard,
  Crosshair,
  Crown,
  Eye,
  Feather,
  FlaskConical,
  Gauge,
  Globe,
  GraduationCap,
  Handshake,
  Languages,
  Layers,
  LayoutDashboard,
  Library,
  Lightbulb,
  LogOut,
  MessageSquareHeart,
  Music,
  NotebookPen,
  PenLine,
  Quote,
  Repeat,
  RotateCcw,
  School,
  ScrollText,
  ShieldCheck,
  Sigma,
  Siren,
  Skull,
  Smile,
  Sparkles,
  Swords,
  Tag,
  Timer,
  TrendingUp,
  Trophy,
  User,
  Users,
  Wand2,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { HomeworkToolId } from "@/components/HomeworkSubTools";
import type { NavLabels } from "./ageLabels";

/**
 * Nav bar (Dec 5 nav rework, Wave 5): the nav is data-driven —
 * NAV_GROUPS below is rendered by components/SectionNav.tsx
 * (desktop, lg+) and the hamburger menu in app/page.tsx (mobile).
 * Eight top-level groups, with subheadings inside the dropdowns:
 *
 *   Study Hub     → Study Hub + its on-hub tools (Study Buddy,
 *                    Focus Timer, Panic Mode, Syllabus Scanner,
 *                    Lab Simulator, Mega-Merge, Bookmarklet)
 *   Learn         → Guides (Your Study Guides, Browse),
 *                    Memory (Flashcards, Review),
 *                    Research (Video & Research Hub)
 *   Homework Help → Ask a question + the 12 Homework Help sub-tools,
 *                    grouped under Ask / Write / Understand /
 *                    Speak & create
 *   Play          → Battle Arena (plain + Co-Op Relay, 60-Second
 *                    Blitz, Multiplayer, Bounty Hunter, Boss Battle,
 *                    Tournament Bracket setups) and Make music &
 *                    video (Music Studio + its deep-link anchors,
 *                    Video Studio)
 *   Friends       → Friends (direct button; group chats live inside
 *                    the Friends section)
 *   Teacher       → Classroom (Teacher Dashboard + /school-admin
 *                    deep-links) and School (For Schools)
 *   You           → Progress (Progress, Achievements, My Tasks) and
 *                    Account (Account-modal sections + Pricing +
 *                    the permanent Give feedback / Sign out rows)
 *
 * Every section id still exists exactly once as a PLAIN item (section
 * set, no payload) — that is the section's one home. Other items
 * carry a payload that opens the same section in a specific state:
 * `homeworkTool` preselects a Homework Help sub-tool, `arenaSetup`
 * preselects a Battle Arena setup, `anchor` scrolls to an element
 * after landing. `href` items are real routes (only "/school-admin",
 * "/schools", or "/school-admin?tab=<tab id>"); `accountSection`
 * items open the Account modal to that section. `action` items are
 * the two account actions that live in the You menu permanently
 * (Wave 19 Job C): "give-feedback" opens the full feedback modal,
 * "sign-out" signs out. Every item has exactly one target: section
 * XOR href XOR accountSection XOR action.
 *
 * Deliberately NOT in the nav: /schools-partner (unlisted by user
 * spec, noindex/nofollow — never link it), /admin/outreach
 * (founder-only, passcode-gated; lives in the Account modal only),
 * the demo video (not built), money prizes (cancelled), and the
 * deep-link-only routes /final-test/[id], /guide/[id], /share/[token].
 *
 * The grouping is presentation only: keyboard shortcuts (G then X)
 * and command-palette entries still address the sections directly.
 * Every section is reachable in ≤2 taps from the hub: one tap for a
 * top-level tab, two for an item inside a dropdown (open, tap).
 * See lib/navGroups.test.ts for the invariants this data must keep.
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

export type ArenaSetup = {
  mode?: "1 Player" | "2 Player Local" | "Multiplayer";
  /** Exact question count for the game (Wave 15: any number 1–100). */
  gameLength?: number;
  bounty?: boolean;
  relay?: boolean;
  boss?: boolean;
  bossDifficulty?: "easy" | "medium" | "hard";
  tournament?: boolean;
  blitz?: boolean;
};

export type AccountSection = "account" | "avatar" | "plan" | "ai-health" | "grade";

/** The two account actions in the You menu (Wave 19 Job C).
 *  "give-feedback" opens the full feedback modal — never the toast,
 *  never capped by the automatic-prompt daily rule. "sign-out" signs
 *  the account out. Both are permanent rows in the You group: they
 *  are never gated on feedback state, prompt state, the time of day,
 *  or anything else that can flip between sessions — the Dec 8
 *  re-test found the menu ending at "Grade level" with both items
 *  gone, because neither row existed in this data at all: "Give
 *  feedback" lived only on the mobile menu's tail button and the
 *  command palette, and "Sign out" only inside the Account modal. */
export type NavAction = "give-feedback" | "sign-out";

export type NavItem = {
  key: string;                    // unique within the whole nav (React key)
  label: string;
  icon: LucideIcon;
  subheading?: string;            // small-caps heading rendered above this item in dropdowns
  section?: SectionId;            // section to open (omit for href/account-only items)
  href?: string;                  // real route: ONLY "/school-admin", "/schools", "/founder", or "/school-admin?tab=<valid tab id>"
  homeworkTool?: HomeworkToolId;  // (section must be "homework")
  arenaSetup?: ArenaSetup;        // (section must be "arena")
  anchor?: string;                // element id to scroll to after landing (section must be set)
  accountSection?: AccountSection; // opens the Account modal to that section (no section/href)
  action?: NavAction;             // account action: give-feedback | sign-out (no section/href)
};
export type NavGroup = {
  id: string;
  label: string;
  icon: LucideIcon;
  items: NavItem[];
};

/**
 * A plain item is a section of its own — only these can be the
 * current page. Anchor / arena-setup / homework-tool / href /
 * account items are actions that open a section (or the modal)
 * in a specific state, not pages of their own. (Same rule the
 * renderers use for the current-page highlight; kept here so the
 * label rule and the highlight rule can't drift apart.)
 */
export function isPlainNavItem(item: NavItem): boolean {
  return (
    item.section !== undefined &&
    item.homeworkTool === undefined &&
    item.arenaSetup === undefined &&
    item.anchor === undefined &&
    item.href === undefined &&
    item.accountSection === undefined &&
    item.action === undefined
  );
}

/** Whether a nav item is shown for this session (Wave 19 Job C).
 *  Only "Sign out" is conditional: a signed-out visitor has
 *  nothing to sign out of, so the row is hidden until someone
 *  signs in. Every other row is unconditional — in particular
 *  "Give feedback" is never gated on feedback state, prompt state,
 *  or the time of day. The renderers filter through this helper
 *  (via visibleNavGroups), never by hand, so the desktop dropdown
 *  and the mobile menu can never disagree. */
export function isNavItemVisible(item: NavItem, signedIn: boolean): boolean {
  if (item.action === "sign-out") return signedIn;
  return true;
}

/**
 * The nav groups a user may see (Wave 8): sections listed in
 * `hiddenSections` are omitted entirely — e.g. "tasks" for
 * individual learners, who have no Tasks section
 * (lib/studentPortal.ts). Items without a section (href /
 * account-only actions) are never hidden by this; a group left
 * with no items is dropped. SectionNav renders these, never
 * NAV_GROUPS directly, when a filter is active.
 *
 * `signedIn` (Wave 19 Job C) hides only the "Sign out" row for a
 * signed-out visitor — every other row, including "Give feedback",
 * is unconditional. Defaults to true so existing callers keep the
 * full signed-in nav; both renderers pass the real value.
 */
export function visibleNavGroups(
  hiddenSections?: SectionId[],
  signedIn = true,
  opts?: { canSeeTeacherPortal?: boolean },
): NavGroup[] {
  const hidden = new Set<SectionId>(hiddenSections ?? []);
  // Wave 38 Job C — the Teacher group (Teacher Dashboard and the
  // /school-admin deep links) is staff-only. Default is HIDDEN:
  // students, signed-out visitors and still-loading accounts see
  // no Teacher links at all; the caller passes true only for a
  // settled staff account (lib/portalGuard.ts).
  const canSeeTeacherPortal = opts?.canSeeTeacherPortal === true;
  return NAV_GROUPS.filter(
    (group) => canSeeTeacherPortal || group.id !== "teacher",
  )
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          isNavItemVisible(item, signedIn) &&
          (item.section === undefined || !hidden.has(item.section)),
      ),
    }))
    .filter((group) => group.items.length > 0);
}

/**
 * The label a nav row shows. The age-tier label is the SECTION's
 * name, so it applies only to the one plain item that IS that
 * section's home entry (e.g. "Study Hub" for section generate —
 * "Study Time" for K–2). Every action item keeps its own name:
 * before this fix the anchor and arena items all rendered their
 * section's name, so every Study Hub row read "Study Hub" and
 * every Battle Arena row read "Battle Arena" (live re-test,
 * Dec 5 21:00 EST).
 */
export function navItemDisplayLabel(item: NavItem, nav: NavLabels): string {
  if (!isPlainNavItem(item)) return item.label;
  return item.section ? (nav[item.section] ?? item.label) : item.label;
}

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "study-hub",
    label: "Study Hub",
    icon: Wand2,
    items: [
      { key: "study-hub", label: "Study Hub", icon: Wand2, section: "generate" },
      { key: "hub-study-buddy", label: "Study Buddy", icon: Users, subheading: "On the hub", section: "generate", anchor: "study-buddy" },
      { key: "hub-focus-timer", label: "Focus Timer", icon: Timer, subheading: "On the hub", section: "generate", anchor: "focus-timer" },
      { key: "hub-panic-mode", label: "Panic Mode", icon: Siren, subheading: "On the hub", section: "generate", anchor: "panic-mode" },
      { key: "hub-syllabus-scanner", label: "Syllabus Scanner", icon: CalendarDays, subheading: "On the hub", section: "generate", anchor: "syllabus-scanner" },
      { key: "hub-lab-simulator", label: "Lab Simulator", icon: FlaskConical, subheading: "On the hub", section: "generate", anchor: "lab-simulator" },
      { key: "hub-mega-merge", label: "Mega-Merge", icon: Layers, subheading: "On the hub", section: "generate", anchor: "mega-merge" },
      { key: "hub-bookmarklet", label: "Bookmarklet", icon: Bookmark, subheading: "On the hub", section: "generate", anchor: "bookmarklet" },
    ],
  },
  {
    id: "learn",
    label: "Learn",
    icon: GraduationCap,
    items: [
      { key: "your-study-guides", label: "Your Study Guides", icon: Library, subheading: "Guides", section: "my-guides" },
      { key: "browse", label: "Browse", icon: Globe, subheading: "Guides", section: "browse" },
      { key: "flashcards", label: "Flashcards", icon: Layers, subheading: "Memory", section: "flashcards" },
      { key: "review", label: "Review", icon: RotateCcw, subheading: "Memory", section: "review" },
      { key: "video-hub", label: "Video & Research Hub", icon: Clapperboard, subheading: "Research", section: "video-hub" },
    ],
  },
  {
    id: "homework",
    label: "Homework Help",
    icon: NotebookPen,
    items: [
      { key: "homework-ask", label: "Ask a question", icon: NotebookPen, subheading: "Ask", section: "homework" },
      // Dec 5 fix — the calculator only existed as a button on the
      // Homework Help page itself, never in this dropdown, so the
      // live test found no calculator entry in the top nav.
      { key: "homework-calculator", label: "Graphing & Scientific Calculator", icon: Calculator, subheading: "Ask", section: "homework", homeworkTool: "calculator" },
      { key: "homework-roast-essay", label: "Roast My Essay", icon: ClipboardCheck, subheading: "Write", section: "homework", homeworkTool: "roast-essay" },
      { key: "homework-thesis", label: "Thesis Outliner", icon: BookOpen, subheading: "Write", section: "homework", homeworkTool: "thesis" },
      { key: "homework-citation", label: "Citation Builder", icon: Quote, subheading: "Write", section: "homework", homeworkTool: "citation" },
      { key: "homework-mnemonics", label: "Memory Tricks", icon: Lightbulb, subheading: "Understand", section: "homework", homeworkTool: "mnemonics" },
      { key: "homework-scratchpad", label: "Step-by-Step Scratchpad", icon: PenLine, subheading: "Understand", section: "homework", homeworkTool: "scratchpad" },
      { key: "homework-word-problem", label: "Word Problem Translator", icon: Sigma, subheading: "Understand", section: "homework", homeworkTool: "word-problem" },
      { key: "homework-bug-hunter", label: "Code Bug Hunter", icon: Bug, subheading: "Understand", section: "homework", homeworkTool: "bug-hunter" },
      { key: "homework-source-decode", label: "Source Decoder", icon: ScrollText, subheading: "Understand", section: "homework", homeworkTool: "source-decode" },
      { key: "homework-unit-conversion", label: "Unit Converter", icon: Sparkles, subheading: "Understand", section: "homework", homeworkTool: "unit-conversion" },
      { key: "homework-roleplay", label: "Roleplay Café", icon: Languages, subheading: "Speak & create", section: "homework", homeworkTool: "roleplay" },
      { key: "homework-lab-graph", label: "Lab Graph Builder", icon: FlaskConical, subheading: "Speak & create", section: "homework", homeworkTool: "lab-graph" },
    ],
  },
  {
    id: "play",
    label: "Play",
    icon: Swords,
    items: [
      { key: "battle-arena", label: "Battle Arena", icon: Swords, subheading: "Battle Arena", section: "arena" },
      { key: "arena-co-op-relay", label: "Co-Op Relay", icon: Handshake, subheading: "Battle Arena", section: "arena", arenaSetup: { mode: "Multiplayer", relay: true } },
      { key: "arena-blitz", label: "60-Second Blitz", icon: Zap, subheading: "Battle Arena", section: "arena", arenaSetup: { blitz: true } },
      { key: "arena-multiplayer", label: "Multiplayer", icon: Users, subheading: "Battle Arena", section: "arena", arenaSetup: { mode: "Multiplayer" } },
      { key: "arena-bounty-hunter", label: "Bounty Hunter", icon: Crosshair, subheading: "Battle Arena", section: "arena", arenaSetup: { mode: "Multiplayer", bounty: true } },
      { key: "arena-boss-battle", label: "Boss Battle", icon: Skull, subheading: "Battle Arena", section: "arena", arenaSetup: { mode: "1 Player", boss: true } },
      { key: "arena-tournament", label: "Tournament Bracket", icon: Crown, subheading: "Battle Arena", section: "arena", arenaSetup: { tournament: true } },
      { key: "music-studio", label: "Music Studio", icon: Music, subheading: "Make music & video", section: "music" },
      { key: "music-tuner", label: "Smart Tuner", icon: Gauge, subheading: "Make music & video", section: "music", anchor: "music-tuner" },
      { key: "music-sight-reading", label: "Sight-Reading Challenge", icon: Eye, subheading: "Make music & video", section: "music", anchor: "music-sight-reading" },
      { key: "music-warmup", label: "Warmup & Scale Builder", icon: Activity, subheading: "Make music & video", section: "music", anchor: "music-warmup" },
      { key: "music-tricky-loop", label: "Tricky Measure Loop", icon: Repeat, subheading: "Make music & video", section: "music", anchor: "music-tricky-loop" },
      { key: "music-duet", label: "Duet Accompaniment", icon: Users, subheading: "Make music & video", section: "music", anchor: "music-duet" },
      { key: "video-studio", label: "Video Studio", icon: Clapperboard, subheading: "Make music & video", section: "video-studio" },
    ],
  },
  {
    id: "friends",
    label: "Friends",
    icon: Users,
    items: [
      { key: "friends", label: "Friends", icon: Users, section: "friends" },
    ],
  },
  {
    id: "founder",
    label: "Founder's Story",
    icon: Feather,
    items: [
      { key: "founder-story", label: "Founder's Story", icon: Feather, href: "/founder" },
    ],
  },
  {
    id: "teacher",
    label: "Teacher",
    icon: ShieldCheck,
    items: [
      { key: "teacher-dashboard", label: "Teacher Dashboard", icon: LayoutDashboard, subheading: "Classroom", href: "/school-admin" },
      { key: "teacher-assignment-builder", label: "Assignment Builder", icon: ClipboardList, subheading: "Classroom", href: "/school-admin?tab=assignment-builder" },
      { key: "teacher-student-tracker", label: "Student Tracker", icon: Users, subheading: "Classroom", href: "/school-admin?tab=tracker" },
      { key: "teacher-class-tools", label: "Class Tools", icon: Wrench, subheading: "Classroom", href: "/school-admin?tab=class-tools" },
      { key: "teacher-schedules", label: "Schedules & Rosters", icon: CalendarClock, subheading: "Classroom", href: "/school-admin?tab=schedule" },
      { key: "teacher-ai-material", label: "AI Material", icon: Sparkles, subheading: "Classroom", href: "/school-admin?tab=ai" },
      { key: "for-schools", label: "For Schools", icon: School, subheading: "School", href: "/schools" },
    ],
  },
  {
    id: "you",
    label: "You",
    icon: User,
    items: [
      { key: "progress", label: "Progress", icon: TrendingUp, subheading: "Progress", section: "progress" },
      { key: "achievements", label: "Achievements", icon: Trophy, subheading: "Progress", section: "achievements" },
      { key: "my-tasks", label: "My Tasks", icon: ClipboardList, subheading: "Progress", section: "tasks" },
      { key: "your-account", label: "Your Account", icon: User, subheading: "Account", accountSection: "account" },
      { key: "change-avatar", label: "Change avatar", icon: Smile, subheading: "Account", accountSection: "avatar" },
      { key: "plan-billing", label: "Plan & billing", icon: CreditCard, subheading: "Account", accountSection: "plan" },
      { key: "pricing", label: "Pricing", icon: Tag, subheading: "Account", section: "pricing" },
      { key: "ai-health", label: "AI services health", icon: Activity, subheading: "Account", accountSection: "ai-health" },
      { key: "grade-level", label: "Grade level", icon: GraduationCap, subheading: "Account", accountSection: "grade" },
      // Wave 19 Job C — permanent account actions at the foot of
      // the You menu. "Give feedback" always opens the full
      // feedback modal (never the toast, never capped); "Sign out"
      // is always there while signed in (hidden for signed-out
      // visitors by visibleNavGroups). Both rows are data here, so
      // the desktop dropdown and the mobile menu render the same
      // menu — the Dec 8 re-test found them gone because neither
      // row existed in this group at all.
      { key: "give-feedback", label: "Give feedback", icon: MessageSquareHeart, subheading: "Account", action: "give-feedback" },
      { key: "sign-out", label: "Sign out", icon: LogOut, subheading: "Account", action: "sign-out" },
    ],
  },
];

/** Every section id, in nav order, deduplicated — the Homework Help
 *  dropdown lists the same "homework" section once per sub-tool, and
 *  the Study Hub / Play dropdowns list "generate" / "arena" / "music"
 *  once per deep-link. */
export const ALL_NAV_SECTIONS: SectionId[] = Array.from(
  new Set(
    NAV_GROUPS.flatMap((g) =>
      g.items
        .filter((i) => i.section !== undefined)
        .map((i) => i.section as SectionId),
    ),
  ),
);

/** The group a section belongs to (every section belongs to exactly one). */
export function groupForSection(id: SectionId): NavGroup | undefined {
  return NAV_GROUPS.find((g) => g.items.some((i) => i.section === id));
}

/** True when the group renders as a dropdown rather than a direct button. */
export function isDropdownGroup(group: NavGroup): boolean {
  return group.items.length > 1;
}
