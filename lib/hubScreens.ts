/**
 * Wave 103 — separate screens everywhere.
 * Wave 111 — proper sections: every screen has an OWNER (the
 * top-level section it belongs to in the taxonomy Study Guides /
 * Battle Arena / Homework / Studios / Friends / My Pet / My Plan /
 * Profile) and a HOST (the section whose render tree physically
 * contains the tool element, kept where its state lives). The tab
 * bar always shows the OWNER's screens, so Worksheets never again
 * appear under Study Guides just because the generator hosts them.
 */
export interface HubScreen {
  anchor: string;
  label: string;
  /** Phone label so the one-line bar fits 390px centered. */
  short?: string;
  /** Section whose render tree contains the element (default: owner). */
  host?: string;
}
export interface Hub {
  /** Owner section id — the taxonomy home of these screens. */
  section: string;
  mainLabel: string;
  mainShort?: string;
  screens: HubScreen[];
}

export const HUBS: Hub[] = [
  { section: "home", mainLabel: "Home", screens: [
      { anchor: "exam-countdown", label: "Exam Countdown", short: "Exam" },
      { anchor: "your-path", label: "Your Path", short: "Path" },
  ]},
  { section: "generate", mainLabel: "Make a Guide", mainShort: "Guide", screens: [
      { anchor: "mega-merge", label: "Mega-Merge", short: "Merge" },
  ]},
  { section: "arena", mainLabel: "Battle Arena", mainShort: "Arena", screens: [
      { anchor: "practice-worksheet", label: "Worksheets", short: "Sheets", host: "arena" },
      { anchor: "brain-dump", label: "Brain Dump", short: "Dump", host: "arena" },
      { anchor: "infinite-practice", label: "Infinite Practice", short: "Infinite", host: "arena" },
  ]},
  { section: "focus", mainLabel: "Focus Timer", mainShort: "Focus", screens: [
      { anchor: "panic-mode", label: "Panic Mode", short: "Panic", host: "focus" },
  ]},
  { section: "homework", mainLabel: "Homework", screens: [
      { anchor: "lab-simulator", label: "Lab Simulator", short: "Lab", host: "homework" },
      { anchor: "bookmarklet", label: "Bookmarklet", short: "Clip", host: "homework" },
  ]},
  {
    section: "music",
    mainLabel: "Music Studio", mainShort: "Studio",
    screens: [
      { anchor: "music-tuner", label: "Tuner" },
      { anchor: "music-sight-reading", label: "Sight-Reading", short: "Sight" },
      { anchor: "music-warmup", label: "Warmup" },
      { anchor: "music-tricky-loop", label: "Tricky Loop", short: "Loop" },
      { anchor: "music-duet", label: "Duet" },
    ],
  },
  {
    section: "friends",
    mainLabel: "Friends",
    screens: [
      { anchor: "mascot-study-room", label: "Study Room", host: "focus" },
      { anchor: "study-buddy", label: "Study Pact", host: "friends" },
    ],
  },
  {
    section: "tasks",
    mainLabel: "My Plan", mainShort: "Plan",
    screens: [
      { anchor: "classroom", label: "My Classroom", short: "Classroom" },
      { anchor: "syllabus-scanner", label: "Syllabus Scanner", short: "Syllabus", host: "tasks" },
    ],
  },
];

export function hubForSection(section: string): Hub | null {
  return HUBS.find((h) => h.section === section) ?? null;
}
/** The hub that OWNS a screen anchor, wherever it is hosted. */
export function hubForAnchor(anchor: string): Hub | null {
  return HUBS.find((h) => h.screens.some((s) => s.anchor === anchor)) ?? null;
}
export function screenForAnchor(anchor: string): HubScreen | null {
  for (const h of HUBS) {
    const s = h.screens.find((x) => x.anchor === anchor);
    if (s) return s;
  }
  return null;
}
/** Section to render so the screen's element exists. */
export function hostSectionForAnchor(anchor: string): string | null {
  const hub = hubForAnchor(anchor);
  const screen = screenForAnchor(anchor);
  if (!hub || !screen) return null;
  return screen.host ?? hub.section;
}
export function isHubScreen(section: string, anchor: string): boolean {
  const hub = hubForAnchor(anchor);
  if (!hub) return false;
  return hub.section === section || hostSectionForAnchor(anchor) === section;
}
/** Owner section for an anchor (deep links). */
export function screenSectionForAnchor(anchor: string): string | null {
  return hubForAnchor(anchor)?.section ?? null;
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
