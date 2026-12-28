import { ageTierById, type AgeTierId } from "./ageTier";

/**
 * Age-tier UI labels (Dec 5 gap closure) — the tier must affect more
 * than AI prompts. These are the words the student actually sees:
 * nav labels and guide-section titles, adapted per tier.
 *
 * - K–2 / 3–5: simplified, shorter words a young student reads at a
 *   glance ("My Guides", "Find the Fib", "Need a Hint?").
 * - 9–12: exam terminology ("Exam Readiness", "Spaced Review",
 *   "Rapid-Fire Quiz Card", "60-Second Recall Drill").
 * - 18+: plain academic labels, no gamified wording ("Practice
 *   Arena", "Spot the Error", "Weekly Review").
 * - Middle (6–8) is the baseline — the labels already on screen.
 *
 * Keys are stable ids, never display text: callers look a label up
 * by section id / section key and fall back to the current label
 * when a key is missing, so a missing entry can never blank a tab.
 * Section ids and guide section keys are never renamed here — only
 * the words shown for them change with the tier.
 */

export type NavLabels = {
  home: string;
  generate: string;
  flashcards: string;
  homework: string;
  arena: string;
  music: string;
  "video-studio": string;
  more: string;
  "my-guides": string;
  browse: string;
  review: string;
  "video-hub": string;
  friends: string;
  progress: string;
  achievements: string;
  pricing: string;
  tasks: string;
  pet: string;
  practice: string;
  focus: string;
};

export type GuideLabels = {
  testReadiness: string;
  readingLevel: string;
  highlight: string;
  brainDump: string;
  spotTheLie: string;
  career: string;
  dinnerQuiz: string;
  whatIf: string;
  compare: string;
  prereq: string;
  hintLadder: string;
  brainSaver: string;
};

export type AgeLabels = {
  nav: NavLabels;
  guide: GuideLabels;
};

const BASE_NAV: NavLabels = {
  home: "Home",
  generate: "Study Guides",
  flashcards: "Flashcards",
  homework: "AI Tutor",
  arena: "Battle Arena",
  music: "Music Studio",
  "video-studio": "Video Studio",
  more: "More",
  "my-guides": "Your Study Guides",
  browse: "Browse Library",
  review: "Review",
  "video-hub": "Video & Research Hub",
  friends: "Friends",
  progress: "Progress",
  achievements: "Achievements",
  pricing: "Pricing",
  tasks: "My Tasks",
  pet: "My Pet",
  practice: "Practice",
  focus: "Focus Timer",
};

const BASE_GUIDE: GuideLabels = {
  testReadiness: "Test Readiness",
  readingLevel: "Reading level — ELI5 ↔ Honors/AP",
  highlight: "Highlight, sticky notes & key-term recall",
  brainDump: "60-Second Brain Dump",
  spotTheLie: "Spot the Lie",
  career: "Real-World Career & Pop-Culture Connector",
  dinnerQuiz: "Teach My Parent / Friend — Dinner-Table Quiz Card",
  whatIf: "What If? Counterfactual Sandbox",
  compare: "Compare Two Concepts",
  prereq: "Prerequisite Refresher",
  hintLadder: "Stuck on a question? 3-Level Hint Ladder",
  brainSaver: "Break Brain-Saver — 5-minute weekly drip",
};

export const AGE_LABELS: Record<AgeTierId, AgeLabels> = {
  "early-elementary": {
    nav: {
      ...BASE_NAV,
      generate: "Study Time",
      flashcards: "Word Cards",
      homework: "Homework",
      arena: "Quiz Game",
      music: "Music",
      "video-studio": "Videos",
      "my-guides": "My Guides",
      browse: "Look Around",
      review: "Practice",
      "video-hub": "Videos & Facts",
      progress: "My Stars",
      achievements: "My Awards",
      pricing: "Plans",
    },
    guide: {
      testReadiness: "Ready for My Test?",
      readingLevel: "Easy Words ↔ Hard Words",
      highlight: "Colour & Remember",
      brainDump: "Remember in 60 Seconds",
      spotTheLie: "Find the Fib",
      career: "Jobs That Use This",
      dinnerQuiz: "Quiz Card for Home",
      whatIf: "What If?",
      compare: "Which Is Which?",
      prereq: "Quick Catch-Up",
      hintLadder: "Need a Hint?",
      brainSaver: "Break-Time Practice",
    },
  },
  "upper-elementary": {
    nav: {
      ...BASE_NAV,
      flashcards: "Flash Cards",
      arena: "Quiz Battle",
      "my-guides": "My Study Guides",
      review: "Practice Again",
      "video-hub": "Videos & Research",
      progress: "My Progress",
      achievements: "My Awards",
      pricing: "Plans",
    },
    guide: {
      ...BASE_GUIDE,
      readingLevel: "Reading Level — Easy ↔ Hard",
      highlight: "Highlight & Remember",
      brainDump: "60-Second Remember",
      career: "Real Jobs That Use This",
      dinnerQuiz: "Dinner-Table Quiz Card",
      whatIf: "What If?",
      compare: "Compare Two Ideas",
      prereq: "Quick Refresher",
      hintLadder: "Stuck? Get a Hint",
      brainSaver: "Break-Time Review",
    },
  },
  middle: { nav: { ...BASE_NAV }, guide: { ...BASE_GUIDE } },
  high: {
    nav: {
      ...BASE_NAV,
      review: "Spaced Review",
    },
    guide: {
      ...BASE_GUIDE,
      testReadiness: "Exam Readiness",
      highlight: "Highlight, Notes & Key-Term Recall",
      brainDump: "60-Second Recall Drill",
      career: "Careers & Pop Culture",
      dinnerQuiz: "Rapid-Fire Quiz Card",
      whatIf: "Counterfactual Sandbox",
      hintLadder: "3-Level Hint Ladder",
      brainSaver: "Weekly Review Drip",
    },
  },
  "college-adult": {
    nav: {
      ...BASE_NAV,
      arena: "Practice Arena",
      "my-guides": "My Study Guides",
    },
    guide: {
      ...BASE_GUIDE,
      readingLevel: "Reading Level",
      highlight: "Highlighting & Key-Term Recall",
      brainDump: "60-Second Recall",
      spotTheLie: "Spot the Error",
      career: "Career Applications",
      dinnerQuiz: "Quick Quiz Card",
      whatIf: "Counterfactual Analysis",
      hintLadder: "Hint Ladder",
      brainSaver: "Weekly Review",
    },
  },
};

/** Labels for a tier — an unknown / missing id falls back to Middle,
 *  the same default ageTierById uses, so a label lookup never fails. */
export function ageLabelsFor(tierId: string | null | undefined): AgeLabels {
  return AGE_LABELS[ageTierById(tierId).id];
}
