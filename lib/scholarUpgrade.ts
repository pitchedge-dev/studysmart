/**
 * Wave 44 — Upgrade to Scholar conversion experience (pure logic).
 * Modal unlocks, bento benefits, savings card, trigger/dismissal
 * rules. No React, no Supabase — tested in w44 test.
 */
export const SCHOLAR_MONTHLY_USD = 5.99;
export const SCHOLAR_ANNUAL_USD = 49.99;
export const SCHOLAR_ANNUAL_SAVE_PCT = 30; // 49.99 vs 71.88 = 30.4%

export type ScholarInterval = "monthly" | "annual";
export function scholarPriceLabel(i: ScholarInterval): string {
  return i === "annual" ? `$${SCHOLAR_ANNUAL_USD}/year` : `$${SCHOLAR_MONTHLY_USD}/month`;
}

export const UPGRADE_MODAL_UNLOCKS = [
  { icon: "BookOpen", title: "Unlimited Study Guides & Popup Videos", detail: "No weekly cap — every topic, every test." },
  { icon: "Calculator", title: "Unlimited Homework Help & Desmos Calculator", detail: "Anti-cheat hints that teach, never just answer." },
  { icon: "Swords", title: "Unlimited 3D Battle Arena & Music Studio", detail: "All realms, Endless Practice, note-by-note coaching." },
  { icon: "Sparkles", title: "2x coins Boost & Custom Study Mascot Gear", detail: "Golden crown, exclusive outfits and themes." },
] as const;

export const SCHOLAR_BENTO = [
  {
    title: "Unlimited AI Study Guides & Animated Popup Videos",
    free: "2 guides/week",
    scholar: "Unlimited — zero weekly caps, unlimited textbook photo uploads, 60-Second Brain Dumps, Graded Final Tests, Notability exports.",
  },
  {
    title: "Unlimited Anti-Cheat Homework Help & Math Suite",
    free: "4 problems/day",
    scholar: "Essay Rubric Grader, Line-by-Line Scratchpad, Foreign Language Roleplay Coach, full Desmos-style Graphing & Scientific Calculator.",
  },
  {
    title: "Unlimited 3D Battle Arena & Endless Practice",
    free: "10 games/week",
    scholar: "All 3D Realms, AI Boss Battles, Infinite Practice survival runs, bonus coins multipliers.",
  },
  {
    title: "Full Music Studio & AI Video Studio",
    free: "Limited",
    scholar: "Note-by-note camera & mic pitch coaching, /100 scorecards, accompaniment backing tracks, full narrated video exports.",
  },
  {
    title: "Exclusive Scholar Perks",
    free: "—",
    scholar: "Golden Scholar Profile Crown, exclusive Mascot outfits/themes, priority AI speed.",
  },
] as const;

/** Illustrative categories only — no competitor price claimed as fact. */
export const SUBSCRIPTIONS_REPLACED = [
  "AI chatbot / homework helper",
  "Flashcard app",
  "Graphing calculator app",
  "Language practice app",
  "Music practice app",
] as const;
export const REPLACED_ILLUSTRATIVE_MONTHLY = 60;

export type UpgradeTrigger = "guide-limit" | "homework-limit" | "arena-limit" | "upgrade-badge";
export const UPGRADE_EVENT = "studysmart:upgrade-scholar";
export const UPGRADE_DISMISS_KEY = "studysmart-upgrade-dismissed-v1";

/** Never interrupt a test/exam surface. */
export function isTestSurface(pathname: string): boolean {
  return /final-test|graded|exam|test-mode/i.test(pathname);
}
export function shouldShowUpgradeModal(opts: {
  pathname: string;
  dismissedThisSession: boolean;
  isScholarOrSchool: boolean;
}): boolean {
  if (opts.isScholarOrSchool) return false;
  if (opts.dismissedThisSession) return false;
  if (isTestSurface(opts.pathname)) return false;
  return true;
}
export function dispatchUpgradeModal(trigger: UpgradeTrigger): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(UPGRADE_EVENT, { detail: { trigger } }));
}
export function triggerHeadline(trigger: UpgradeTrigger | null): string {
  switch (trigger) {
    case "guide-limit": return "You've used your 2 free study guides this week";
    case "homework-limit": return "You've used your 4 free Homework Helper problems today";
    case "arena-limit": return "You've used your 10 free Battle Arena games this week";
    default: return "Unlock everything with Scholar";
  }
}
