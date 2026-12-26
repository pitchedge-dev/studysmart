/**
 * Wave 65 — Teacher demo mode data + tour gating.
 *
 * HONESTY: everything in this file is SAMPLE data for a labelled
 * demo. Names carry "(sample)", numbers are illustrative, and the UI
 * shows a persistent DEMO banner. This data must never be written to
 * the database, mixed with real accounts, or presented as real
 * students/results/reviews. Real guides are still generated on
 * demand in real accounts — the demo only previews the workflow.
 */

export const DEMO_LABEL = "DEMO — sample classroom, sample students";

export type DemoStudent = {
  id: string;
  name: string;
  /** Illustrative sample numbers only. */
  guidesDone: number;
  accuracyPercent: number;
  streakDays: number;
  weakTopic: string;
};

export const DEMO_STUDENTS: DemoStudent[] = [
  { id: "s1", name: "Maya (sample)", guidesDone: 6, accuracyPercent: 88, streakDays: 5, weakTopic: "Fractions" },
  { id: "s2", name: "Leo (sample)", guidesDone: 4, accuracyPercent: 74, streakDays: 3, weakTopic: "Cell organelles" },
  { id: "s3", name: "Priya (sample)", guidesDone: 8, accuracyPercent: 93, streakDays: 9, weakTopic: "Essay structure" },
  { id: "s4", name: "Sam (sample)", guidesDone: 2, accuracyPercent: 61, streakDays: 1, weakTopic: "Photosynthesis" },
  { id: "s5", name: "Nora (sample)", guidesDone: 5, accuracyPercent: 81, streakDays: 4, weakTopic: "Map skills" },
  { id: "s6", name: "Ben (sample)", guidesDone: 3, accuracyPercent: 69, streakDays: 2, weakTopic: "Word problems" },
];

export const DEMO_CLASS = {
  name: "Sample Class 8B (demo)",
  subject: "Science",
  teacher: "You (demo teacher)",
};

export type DemoStepId =
  | "roster"
  | "assign"
  | "progress"
  | "arena"
  | "admin"
  | "cta";

export const DEMO_STEPS: Array<{
  id: DemoStepId;
  title: string;
  blurb: string;
  seconds: number;
}> = [
  {
    id: "roster",
    title: "Your classroom, at a glance",
    blurb:
      "Students join with a class code — no emails to collect. Tap a sample student to see what you'd see.",
    seconds: 10,
  },
  {
    id: "assign",
    title: "Assign a guide in seconds",
    blurb:
      "Type a topic or paste your notes. In a real account StudySMART generates the full guide, practice test and flashcards on demand — here we preview the assignment card.",
    seconds: 10,
  },
  {
    id: "progress",
    title: "See exactly who's stuck, and on what",
    blurb:
      "Every answer feeds a progress map by subject, so weak topics surface before the test — not after it.",
    seconds: 10,
  },
  {
    id: "arena",
    title: "Turn any guide into a Battle Arena game",
    blurb:
      "The same questions become a live quiz game with coins, streaks and a shop. Try answering the sample question.",
    seconds: 10,
  },
  {
    id: "admin",
    title: "School admin view",
    blurb:
      "Admins see every teacher, class and seat in one place, with one code per role — student, teacher, admin, tech.",
    seconds: 10,
  },
  {
    id: "cta",
    title: "That's the whole tour",
    blurb:
      "About 60 seconds, no signup. Your real classroom takes about as long to set up.",
    seconds: 10,
  },
];

export const DEMO_TOTAL_SECONDS = DEMO_STEPS.reduce(
  (n, s) => n + s.seconds,
  0
);

/** Clamp a tour step index into range (demo gating). */
export function clampDemoStep(index: number): number {
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(DEMO_STEPS.length - 1, Math.floor(index)));
}

export function demoStepAt(index: number) {
  return DEMO_STEPS[clampDemoStep(index)];
}

export function isLastDemoStep(index: number): boolean {
  return clampDemoStep(index) === DEMO_STEPS.length - 1;
}

/** Sample Your-Path lanes for the progress step (illustrative). */
export const DEMO_PATH_LANES = [
  {
    subject: "Science",
    mastered: 7,
    learning: 3,
    weak: 2,
    weakTopic: "Photosynthesis",
  },
  { subject: "Math", mastered: 5, learning: 4, weak: 3, weakTopic: "Fractions" },
  {
    subject: "English & Literature",
    mastered: 6,
    learning: 2,
    weak: 1,
    weakTopic: "Essay structure",
  },
] as const;

/** Sample arena question for the arena step (illustrative). */
export const DEMO_ARENA_QUESTION = {
  topic: "Photosynthesis (sample)",
  question: "Which gas do plants take in from the air for photosynthesis?",
  options: ["Oxygen", "Carbon dioxide", "Nitrogen", "Hydrogen"],
  correctIndex: 1,
  explanation:
    "Plants take in carbon dioxide and release oxygen — that's the swap at the heart of photosynthesis.",
} as const;

/** Sample school-admin rows (illustrative). */
export const DEMO_ADMIN_ROWS = [
  { label: "Teachers", value: "12 (sample)" },
  { label: "Classes", value: "18 (sample)" },
  { label: "Student seats used", value: "214 (sample)" },
  { label: "Guides made this week", value: "386 (sample)" },
] as const;
