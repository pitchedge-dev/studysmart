/**
 * Wave 103 — separate screens everywhere.
 *
 * Aarav (repeated): a nav item / tab must NEVER scroll-jump to a
 * point lower on the same long page. Every tool is its own screen:
 * choosing it shows ONLY that tool, with its hub's tab bar sticky
 * and centered above it, a URL hash naming the screen, and Back
 * walking back through screens.
 *
 * This registry is the single source: section -> its screens.
 * `anchor` is the existing element id of the tool (kept so deep
 * links from /features, footer and search keep working — they now
 * open the screen instead of scrolling to it).
 */
export interface HubScreen {
  anchor: string;
  label: string;
}
export interface Hub {
  section: string;
  mainLabel: string;
  screens: HubScreen[];
}

export const HUBS: Hub[] = [
  {
    section: "generate",
    mainLabel: "Make a Guide",
    screens: [
      { anchor: "memorize-guide", label: "Memorize" },
      { anchor: "practice-worksheet", label: "Worksheets" },
      { anchor: "brain-dump", label: "Brain Dump" },
      { anchor: "panic-mode", label: "Panic Mode" },
      { anchor: "focus-timer", label: "Focus Timer" },
      { anchor: "mascot-study-room", label: "Study Room" },
      { anchor: "study-buddy", label: "Study Pact" },
      { anchor: "your-path", label: "Your Path" },
      { anchor: "exam-countdown", label: "Exam Countdown" },
      { anchor: "syllabus-scanner", label: "Syllabus Scanner" },
      { anchor: "lab-simulator", label: "Lab Simulator" },
      { anchor: "mega-merge", label: "Mega-Merge" },
      { anchor: "bookmarklet", label: "Bookmarklet" },
    ],
  },
  {
    section: "music",
    mainLabel: "Music Studio",
    screens: [
      { anchor: "music-tuner", label: "Tuner" },
      { anchor: "music-sight-reading", label: "Sight-Reading" },
      { anchor: "music-warmup", label: "Warmup" },
      { anchor: "music-tricky-loop", label: "Tricky Loop" },
      { anchor: "music-duet", label: "Duet" },
    ],
  },
  {
    section: "arena",
    mainLabel: "Battle Arena",
    screens: [{ anchor: "infinite-practice", label: "Infinite Practice" }],
  },
  {
    section: "tasks",
    mainLabel: "My Plan",
    screens: [
      { anchor: "classroom", label: "My Classroom" },
      { anchor: "exam-countdown", label: "Exam Countdown" },
    ],
  },
];

export function hubForSection(section: string): Hub | null {
  return HUBS.find((h) => h.section === section) ?? null;
}
export function isHubScreen(section: string, anchor: string): boolean {
  return hubForSection(section)?.screens.some((s) => s.anchor === anchor) ?? false;
}
/** Any anchor that names a tool screen in ANY hub (deep links). */
export function screenSectionForAnchor(anchor: string): string | null {
  for (const h of HUBS) if (h.screens.some((s) => s.anchor === anchor)) return h.section;
  return null;
}
export function hashForScreen(section: string, anchor: string): string {
  return `#${section}/${anchor}`;
}
export function parseScreenHash(hash: string): { section: string; anchor: string } | null {
  const m = /^#([a-z-]+)\/([a-z0-9-]+)$/.exec(hash);
  if (!m) return null;
  return isHubScreen(m[1], m[2]) ? { section: m[1], anchor: m[2] } : null;
}
/** CSS that isolates one screen: everything in <main> that is not
 *  the chosen tool (or an ancestor of it, or the tab bar) hides.
 *  The tool therefore renders as its own page, not a scroll target. */
export function screenIsolationCss(anchor: string): string {
  if (!/^[a-z0-9-]+$/.test(anchor)) return "";
  const id = `#${anchor}`;
  return [
    `main[data-hub-screen] > *:not(.hub-screen-bar):not(:has(${id})){display:none!important}`,
    `main[data-hub-screen] *:has(${id}) > *:not(${id}):not(:has(${id})):not(.hub-screen-bar){display:none!important}`,
    `main[data-hub-screen] ${id}{margin-top:0!important}`,
    `main[data-hub-screen] .collapsible-body{display:block!important;margin-top:0!important}`,
  ].join("\n");
}
