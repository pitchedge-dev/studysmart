/**
 * Wave 45 — Family plan showcase copy (pure data). Age-stage
 * explanations describe how StudySMART's real age tiers adapt the
 * product (lib/ageTier.ts) — no invented stats, no testimonials.
 */
export const FAMILY_MONTHLY_USD = 9.99;
export const FAMILY_ANNUAL_USD = 89.99;
export const FAMILY_SEATS = 4;

export type FamilyInterval = "monthly" | "annual";
export function familyPriceLabel(i: FamilyInterval): string {
  return i === "annual" ? `$${FAMILY_ANNUAL_USD}/year` : `$${FAMILY_MONTHLY_USD}/month`;
}

export type FamilyAgeStage = {
  id: string;
  grades: string;
  label: string;
  headline: string;
  body: string;
  parentNote: string;
};

/** 5-stage age preview — mirrors the AGE_TIERS in lib/ageTier.ts. */
export const FAMILY_AGE_STAGES: FamilyAgeStage[] = [
  {
    id: "early-elementary",
    grades: "K–2",
    label: "Early Elementary",
    headline: "Simple words, big encouragement",
    body: "Guides and homework hints use very simple words, short sentences and concrete examples from everyday life — toys, animals, food, the playground. Strictest safety tier: scary, violent or grown-up topics never appear, and unverified external links are blocked.",
    parentNote: "You see activity in the Parent Portal and can switch off games, friends and video for this child.",
  },
  {
    id: "upper-elementary",
    grades: "3–5",
    label: "Upper Elementary",
    headline: "Clear language, relatable examples",
    body: "Explanations stay short and concrete with friendly, school-and-sports examples. Hints teach the next step instead of giving the answer, so homework stays their work. Extra-strict child safety still applies.",
    parentNote: "Per-child toggles let you allow or block Battle Arena, friends, video and music studio.",
  },
  {
    id: "middle",
    grades: "6–8",
    label: "Middle School",
    headline: "Supportive and direct — no baby talk",
    body: "Age-appropriate language with examples from school, sports, music and games. Sensitive topics are handled carefully, and the anti-cheat hint system keeps graded work honest while still unblocking them when they're stuck.",
    parentNote: "Strict hint-only mode is available if you want hints with even less given away.",
  },
  {
    id: "high",
    grades: "9–12",
    label: "High School / AP",
    headline: "Precise, exam-ready rigour",
    body: "Academic language, real-world examples and exam-style questions for high-school and AP courses — full study guides, graded final tests, the graphing calculator and essay rubric feedback.",
    parentNote: "You can follow progress and set an age-tier override if a child is ahead or catching up.",
  },
  {
    id: "college-adult",
    grades: "College",
    label: "College / Adult",
    headline: "Professional depth",
    body: "Precise, professional explanations for college and adult learners — the same unlimited guides, homework help, arena and music studio, pitched at adult level.",
    parentNote: "Great for an older sibling or a parent learning alongside the kids — all under one Family plan.",
  },
];
