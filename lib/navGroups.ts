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
  MessageCircle,
  Languages,
  Layers,
  LifeBuoy,
  Home,
  LayoutDashboard,
  Library,
  Lightbulb,
  LogOut,
  MessageSquareHeart,
  Music,
  NotebookPen,
  PawPrint,
  Heart,
  PenLine,
  Quote,
  Repeat,
  RotateCcw,
  School,
  ScrollText,
  Search,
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
import PetMark from "./PetMark";
import type { ComponentType } from "react";
import type { NavLabels } from "./ageLabels";

/**
 * Nav bar — Wave 76 whole-site IA (Dec 26). Data-driven: NAV_GROUPS
 * renders in components/SectionNav.tsx (desktop dropdowns), the
 * mobile More sheet + bottom nav in app/page.tsx, and the footer
 * sitemap (components/FooterSitemap.tsx). The feature catalogue
 * (lib/hubDirectory.ts, /features) mirrors these seven sections.
 *
 *   Learn    → Make (Study Hub, Memorization), My guides (Your
 *              Study Guides, Browse Library), Remember
 *              (Flashcards, Review), Explore (Video & Research,
 *              Daily News, All Features), Study tools. Tab bar
 *              (components/LearnPracticeTabs.tsx) makes guides /
 *              flashcards / review / browse separate screens.
 *   Practice → Battle Arena setups, Tests (Worksheets, Brain
 *              Dump, Panic Mode, Focus Timer), Quests. Same tab
 *              bar: Arena / Tests & Worksheets / Quests.
 *   Study Tools → AI Tutor, Calculator & My Pet cluster first (
 *              Calculator, My Pet — Aarav: pet next to calculator
 *              and AI tutor), then Homework sub-tools
 *   Create   → Music Studio + anchors, Video Studio
 *   Friends  → Friends, Study Buddy & Pacts, Invite
 *   Tasks    → My Tasks / My Classroom (school accounts; hidden
 *              for individuals via hiddenSections), Your Path,
 *              Teacher Demo, For Schools, staff Classroom links
 *   You      → Progress, Achievements, What's New, Account modal
 *              sections, Pricing, Founder, feedback, sign out
 *
 * Every section id exists exactly once as a PLAIN item — its one
 * home. Other items carry a payload: homeworkTool / arenaSetup /
 * anchor deep-links, href real routes, accountSection modal rows,
 * action rows (pet, calculator, help-us-decide, feedback, sign
 * out). Exactly one target per item. Section ids and routes are
 * unchanged from before Wave 76 — only grouping/labels moved, so
 * old ?section= links and routes keep working.
 *
 * Deliberately NOT in the nav: /schools-partner (unlisted, never
 * link it), /admin/* (founder-only), deep-link-only routes
 * /final-test/[id], /guide/[id], /share/[token].
 * Every feature is reachable in ≤2 taps: dropdown open + item.
 */

export type SectionId =
  | "home"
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
  | "tasks"
  | "pet"
  | "focus"
  | "practice";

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
export type NavAction = "give-feedback" | "sign-out" | "open-pet" | "open-calculator" | "help-us-decide";

export type NavItem = {
  key: string;                    // unique within the whole nav (React key)
  label: string;
  icon: LucideIcon | ComponentType<{ className?: string }>;
  subheading?: string;            // small-caps heading rendered above this item in dropdowns
  section?: SectionId;            // section to open (omit for href/account-only items)
  href?: string;                  // real route: ONLY "/school-admin", "/schools", "/founder", or "/school-admin?tab=<valid tab id>"
  homeworkTool?: HomeworkToolId;  // (section must be "homework")
  arenaSetup?: ArenaSetup;        // (section must be "arena")
  anchor?: string;                // element id to scroll to after landing (section must be set)
  accountSection?: AccountSection; // opens the Account modal to that section (no section/href)
  action?: NavAction;
  staffOnly?: boolean;             // account action: give-feedback | sign-out (no section/href)
};
export type NavGroup = {
  id: string;
  /** Full descriptive name (dropdown header, footer, directory):
   *  says what lives here so nothing could belong anywhere. */
  label: string;
  /** Desktop top-bar label — descriptive but fits the row. */
  navLabel: string;
  /** Phone bottom-nav / compact label. */
  shortLabel: string;
  /** One-line "what's in here" shown under the dropdown header. */
  tagline: string;
  icon: LucideIcon | ComponentType<{ className?: string }>;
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
  return NAV_GROUPS
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          (canSeeTeacherPortal || !item.staffOnly) &&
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
    id: "home", label: "Home", navLabel: "Home", shortLabel: "Home",
    tagline: "Start here — your day at a glance", icon: Home,
    items: [
      { key: "home", label: "Home", icon: Home, subheading: "Home", section: "home" },
      { key: "home-exam", label: "Exam Countdown", icon: CalendarClock, subheading: "Your day", section: "home", anchor: "exam-countdown" },
      { key: "home-path", label: "Your Path", icon: TrendingUp, subheading: "Your day", section: "home", anchor: "your-path" },
    ],
  },
  {
    id: "learn",
    label: "Study Guides",
    navLabel: "Guides",
    shortLabel: "Guides",
    tagline: "Guides, flashcards & review",
    icon: BookOpen,
    items: [
      { key: "study-hub", label: "Make a Study Guide", subheading: "Make", icon: Wand2, section: "generate" },
      { key: "your-study-guides", label: "Your Study Guides", icon: Library, subheading: "My guides", section: "my-guides" },
      { key: "browse", label: "Browse Library", icon: Globe, subheading: "My guides", section: "browse" },
      { key: "flashcards", label: "Flashcards", icon: Layers, subheading: "Remember", section: "flashcards" },
      { key: "review", label: "Review", icon: RotateCcw, subheading: "Remember", section: "review" },
      { key: "video-hub", label: "Video & Research Hub", icon: Clapperboard, subheading: "Explore", section: "video-hub" },
      { key: "daily-news", label: "Daily News", icon: Globe, subheading: "Explore", href: "/news" },
      { key: "all-features", label: "All Features", icon: LayoutDashboard, subheading: "Explore", href: "/features" },
      { key: "hub-mega-merge", label: "Mega-Merge", icon: Layers, subheading: "Study tools", section: "generate", anchor: "mega-merge" },
    ],
  },
  {
    id: "practice",
    label: "Battle Arena",
    navLabel: "Arena",
    shortLabel: "Arena",
    tagline: "Quiz battles & live rooms",
    icon: Swords,
    items: [
      { key: "battle-arena", label: "Battle Arena", icon: Swords, subheading: "Battle Arena", section: "arena" },
      { key: "arena-co-op-relay", label: "Co-Op Relay", icon: Handshake, subheading: "Battle Arena", section: "arena", arenaSetup: { mode: "Multiplayer", relay: true } },
      { key: "arena-blitz", label: "60-Second Blitz", icon: Zap, subheading: "Battle Arena", section: "arena", arenaSetup: { blitz: true } },
      { key: "arena-multiplayer", label: "Multiplayer", icon: Users, subheading: "Battle Arena", section: "arena", arenaSetup: { mode: "Multiplayer" } },
      { key: "arena-bounty-hunter", label: "Bounty Hunter", icon: Crosshair, subheading: "Battle Arena", section: "arena", arenaSetup: { mode: "Multiplayer", bounty: true } },
      { key: "arena-boss-battle", label: "Boss Battle", icon: Skull, subheading: "Battle Arena", section: "arena", arenaSetup: { mode: "1 Player", boss: true } },
      { key: "arena-tournament", label: "Tournament Bracket", icon: Crown, subheading: "Battle Arena", section: "arena", arenaSetup: { tournament: true } },
      { key: "practice-worksheet", label: "Worksheets", icon: ClipboardList, subheading: "Practice", section: "arena", anchor: "practice-worksheet" },
      { key: "brain-dump", label: "60-Second Brain Dump", icon: Zap, subheading: "Practice", section: "arena", anchor: "brain-dump" },
      { key: "infinite-practice", label: "Infinite Practice", icon: Repeat, subheading: "Practice", section: "arena", anchor: "infinite-practice" },
    ],
  },
  {
    id: "help",
    label: "Homework",
    navLabel: "Homework",
    shortLabel: "Homework",
    tagline: "AI Tutor, Calculator & homework helpers",
    icon: NotebookPen,
    items: [
      { key: "homework-ask", label: "AI Tutor", icon: NotebookPen, subheading: "Everyday helpers", section: "homework" },
      { key: "calculator", label: "Calculator", icon: Calculator, subheading: "Everyday helpers", action: "open-calculator" },
      { key: "homework-video-studio", label: "Video Generation Studio", icon: Clapperboard, subheading: "Make", section: "homework", homeworkTool: "video-studio" },
      { key: "homework-research", label: "Research Help", icon: Search, subheading: "Additional features — Write", section: "homework", homeworkTool: "research" },
      { key: "homework-roast-essay", label: "Roast My Essay", icon: ClipboardCheck, subheading: "Additional features — Write", section: "homework", homeworkTool: "roast-essay" },
      { key: "homework-thesis", label: "Thesis Outliner", icon: BookOpen, subheading: "Additional features — Write", section: "homework", homeworkTool: "thesis" },
      { key: "homework-citation", label: "Citation Builder", icon: Quote, subheading: "Additional features — Write", section: "homework", homeworkTool: "citation" },
      { key: "homework-mnemonics", label: "Memory Tricks", icon: Lightbulb, subheading: "Additional features — Understand", section: "homework", homeworkTool: "mnemonics" },
      { key: "homework-scratchpad", label: "Step-by-Step Scratchpad", icon: PenLine, subheading: "Additional features — Understand", section: "homework", homeworkTool: "scratchpad" },
      { key: "homework-word-problem", label: "Word Problem Translator", icon: Sigma, subheading: "Additional features — Understand", section: "homework", homeworkTool: "word-problem" },
      { key: "homework-bug-hunter", label: "Code Bug Hunter", icon: Bug, subheading: "Additional features — Understand", section: "homework", homeworkTool: "bug-hunter" },
      { key: "homework-source-decode", label: "Source Decoder", icon: ScrollText, subheading: "Additional features — Understand", section: "homework", homeworkTool: "source-decode" },
      { key: "homework-unit-conversion", label: "Unit Converter", icon: Sparkles, subheading: "Additional features — Understand", section: "homework", homeworkTool: "unit-conversion" },
      { key: "homework-roleplay", label: "Roleplay Café", icon: Languages, subheading: "Additional features — Speak & create", section: "homework", homeworkTool: "roleplay" },
      { key: "homework-lab-graph", label: "Lab Graph Builder", icon: FlaskConical, subheading: "Additional features — Speak & create", section: "homework", homeworkTool: "lab-graph" },
      { key: "hub-lab-simulator", label: "Lab Simulator", icon: FlaskConical, subheading: "Additional features — Labs", section: "homework", anchor: "lab-simulator" },
      { key: "hub-bookmarklet", label: "Bookmarklet", icon: Bookmark, subheading: "Additional features — Labs", section: "homework", anchor: "bookmarklet" },
    ],
  },
  {
    id: "music",
    label: "Music",
    navLabel: "Music",
    shortLabel: "Music",
    tagline: "Music studio, tuner & practice tools",
    icon: Music,
    items: [
      { key: "music-studio", label: "Music Studio", icon: Music, subheading: "Music Studio", section: "music" },
      { key: "music-tuner", label: "Smart Tuner", icon: Gauge, subheading: "Music Studio", section: "music", anchor: "music-tuner" },
      { key: "music-sight-reading", label: "Sight-Reading Challenge", icon: Eye, subheading: "Music Studio", section: "music", anchor: "music-sight-reading" },
      { key: "music-warmup", label: "Warmup & Scale Builder", icon: Activity, subheading: "Music Studio", section: "music", anchor: "music-warmup" },
      { key: "music-tricky-loop", label: "Tricky Measure Loop", icon: Repeat, subheading: "Music Studio", section: "music", anchor: "music-tricky-loop" },
      { key: "music-duet", label: "Duet Accompaniment", icon: Users, subheading: "Music Studio", section: "music", anchor: "music-duet" },
      { key: "music-teacher", label: "Music Teacher Dashboard", icon: Music, subheading: "Music Studio", href: "/music-teacher", staffOnly: true },
    ],
  },
  {
    id: "video", label: "Video Studio", navLabel: "Video", shortLabel: "Video",
    tagline: "Make study videos", icon: Clapperboard,
    items: [
      { key: "video-studio", label: "Video Studio", icon: Clapperboard, subheading: "Video", section: "video-studio" },
    ],
  },
  {
    id: "friends",
    label: "Friends",
    navLabel: "Friends",
    shortLabel: "Friends",
    tagline: "Friends, chats & squads",
    icon: Users,
    items: [
      { key: "friends", label: "My Friends", subheading: "People", icon: Users, section: "friends" },
      { key: "friends-people", label: "My Friends", icon: Users, subheading: "People", section: "friends", anchor: "friends-people" },
      { key: "friends-squads", label: "Squads & Pact", icon: Handshake, subheading: "People", section: "friends", anchor: "friends-squads" },
      { key: "friends-messages", label: "Messages", icon: MessageCircle, subheading: "People", section: "friends", anchor: "friends-messages" },
      { key: "friends-leaderboard", label: "Class Leaderboard", icon: Trophy, subheading: "Together", section: "friends", anchor: "friends-leaderboard" },
      { key: "friends-invite", label: "Invite a Friend", icon: Sparkles, subheading: "Together", section: "friends", anchor: "friends-invite" },
      { key: "friends-quests", label: "Quests & Challenges", icon: Trophy, subheading: "Together", section: "friends", anchor: "friends-quests" },
      { key: "hub-study-buddy", label: "Study Buddy & Pacts", icon: Handshake, subheading: "Together", section: "friends", anchor: "study-buddy" },
    ],
  },
  {
    id: "pet",
    label: "My Pet",
    navLabel: "My Pet",
    shortLabel: "My Pet",
    tagline: "Your pet, its home & store",
    icon: PetMark,
    items: [
      { key: "my-pet", label: "My Pet", icon: PetMark, subheading: "My Pet", section: "pet" },
    ],
  },
  {
    id: "focus",
    label: "Focus Timer",
    navLabel: "Focus",
    shortLabel: "Focus",
    tagline: "Timed focus, coins while you study",
    icon: Timer,
    items: [
      { key: "focus-timer", label: "Focus Timer", icon: Timer, subheading: "Focus", section: "focus" },
      { key: "hub-panic-mode", label: "Panic Mode", icon: Siren, subheading: "Focus", section: "focus", anchor: "panic-mode" },
    ],
  },
  {
    id: "tasks",
    label: "My Plan",
    navLabel: "Plan",
    shortLabel: "Plan",
    tagline: "Your plan & tasks",
    icon: ClipboardList,
    items: [
      { key: "my-tasks", label: "My Tasks", icon: ClipboardList, subheading: "Assignments & Pacts", section: "tasks" },
      { key: "my-classroom", label: "My Classroom", icon: School, subheading: "Assignments & Pacts", section: "tasks", anchor: "classroom" },
      { key: "hub-syllabus-scanner", label: "Syllabus Scanner", icon: CalendarDays, subheading: "Your plan", section: "tasks", anchor: "syllabus-scanner" },
      { key: "teacher-dashboard", label: "Teacher Dashboard", icon: LayoutDashboard, subheading: "Classroom (staff)", href: "/school-admin" , staffOnly: true },
      { key: "teacher-assignment-builder", label: "Assignment Builder", icon: ClipboardList, subheading: "Classroom (staff)", href: "/school-admin?tab=assignment-builder" , staffOnly: true },
      { key: "teacher-student-tracker", label: "Student Tracker", icon: Users, subheading: "Classroom (staff)", href: "/school-admin?tab=tracker" , staffOnly: true },
      { key: "teacher-class-tools", label: "Class Tools", icon: Wrench, subheading: "Classroom (staff)", href: "/school-admin?tab=class-tools" , staffOnly: true },
      { key: "teacher-schedules", label: "Schedules & Rosters", icon: CalendarClock, subheading: "Classroom (staff)", href: "/school-admin?tab=schedule" , staffOnly: true },
      { key: "teacher-ai-material", label: "AI Material", icon: Sparkles, subheading: "Classroom (staff)", href: "/school-admin?tab=ai" , staffOnly: true },
    ],
  },
  {
    id: "you",
    label: "Profile",
    navLabel: "Profile",
    shortLabel: "Profile",
    tagline: "Progress, badges & settings",
    icon: User,
    items: [
      { key: "progress", label: "Progress", icon: TrendingUp, subheading: "Progress", section: "progress" },
      { key: "achievements", label: "Achievements", icon: Trophy, subheading: "Progress", section: "achievements" },
      { key: "whats-new", label: "What's New", icon: Sparkles, subheading: "Progress", href: "/whats-new" },
      { key: "founder-story", label: "About the Founder", subheading: "About", icon: Feather, href: "/founder" },
      { key: "teacher-demo", label: "Teacher Demo (60 seconds)", icon: Eye, subheading: "About", href: "/demo" },
      { key: "for-schools", label: "For Schools — school plans & pilot", icon: School, subheading: "About", href: "/schools" },
      { key: "talk-to-founder", label: "Talk to the Founder", icon: Heart, subheading: "About", href: "/founder#note" },
      { key: "my-profile", label: "My Profile", icon: User, subheading: "Account", href: "/profile/me" },
      { key: "your-account", label: "Your Account", icon: User, subheading: "Account", accountSection: "account" },
      { key: "change-avatar", label: "Change avatar", icon: Smile, subheading: "Account", accountSection: "avatar" },
      { key: "plan-billing", label: "Plan & billing", icon: CreditCard, subheading: "Account", accountSection: "plan" },
      { key: "pricing", label: "Pricing — Free vs Scholar", icon: Tag, subheading: "Account", section: "pricing" },
      { key: "ai-health", label: "AI services health", icon: Activity, subheading: "Account", accountSection: "ai-health" },
      { key: "grade-level", label: "Grade level", icon: GraduationCap, subheading: "Account", accountSection: "grade" },
      { key: "help-us-decide", label: "Help us decide", icon: Heart, subheading: "Account", action: "help-us-decide" },
      { key: "help-center", label: "Help Center", icon: LifeBuoy, subheading: "Account", href: "/help-center" },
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
  new Set<SectionId>([
    // Legacy "practice" (old Choose screen) still resolves — it
    // renders Battle Arena now (Wave 115).
    "practice",
    ...NAV_GROUPS.flatMap((g) =>
      g.items
        .filter((i) => i.section !== undefined)
        .map((i) => i.section as SectionId),
    ),
  ]),
);

/** The group a section belongs to (every section belongs to exactly one). */
export function groupForSection(id: SectionId): NavGroup | undefined {
  return NAV_GROUPS.find((g) => g.items.some((i) => i.section === id));
}

/** True when the group renders as a dropdown rather than a direct button. */
export function isDropdownGroup(group: NavGroup): boolean {
  return group.items.length > 1;
}
