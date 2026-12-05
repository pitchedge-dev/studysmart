/**
 * Evolving Mascot (Batch 3, item 1) — pure logic.
 *
 * The mascot evolves by TOTAL XP earned from real activity only
 * (guides, Pomodoro sessions, Brain Dumps, Music Studio scores —
 * all recorded through lib/activity.ts). A brand-new student starts
 * as an Egg at 0 XP. Accessories / themes unlock at XP thresholds
 * and are bought with earned XP only — never real money.
 *
 * Streak Shield: spend 50 XP to protect a streak through one missed
 * day. The shield is a stored count; whether a day counts as "missed"
 * is decided by the caller from real activity days.
 */

export type MascotTier = "Egg" | "Rookie" | "Scholar" | "Sage" | "Grandmaster";

export const MASCOT_TIERS: Array<{ tier: MascotTier; minXp: number; emoji: string; blurb: string }> = [
  { tier: "Egg", minXp: 0, emoji: "🥚", blurb: "A brand-new mascot egg. Earn XP to hatch it!" },
  { tier: "Rookie", minXp: 100, emoji: "🐣", blurb: "It hatched! A curious Rookie, ready to learn." },
  { tier: "Scholar", minXp: 500, emoji: "🦉", blurb: "A wise Scholar — 500 XP of real studying." },
  { tier: "Sage", minXp: 1500, emoji: "🦊", blurb: "A clever Sage. Few students ever get here." },
  { tier: "Grandmaster", minXp: 4000, emoji: "🐉", blurb: "A Grandmaster. The rarest mascot of all." },
];

export function mascotTierForXp(xp: number): (typeof MASCOT_TIERS)[number] {
  const safe = Math.max(0, Math.floor(xp));
  let current = MASCOT_TIERS[0];
  for (const t of MASCOT_TIERS) if (safe >= t.minXp) current = t;
  return current;
}

export function xpToNextTier(xp: number): { next: (typeof MASCOT_TIERS)[number] | null; remaining: number } {
  const safe = Math.max(0, Math.floor(xp));
  const next = MASCOT_TIERS.find((t) => t.minXp > safe) ?? null;
  return { next, remaining: next ? next.minXp - safe : 0 };
}

export type MascotAccessory = {
  id: string;
  name: string;
  emoji: string;
  xpCost: number;
  kind: "outfit" | "theme" | "banner";
};

export const MASCOT_ACCESSORIES: MascotAccessory[] = [
  { id: "cap", name: "Study Cap", emoji: "🧢", xpCost: 50, kind: "outfit" },
  { id: "glasses", name: "Scholar Glasses", emoji: "👓", xpCost: 150, kind: "outfit" },
  { id: "cape", name: "Sage Cape", emoji: "🦸", xpCost: 400, kind: "outfit" },
  { id: "crown", name: "Grandmaster Crown", emoji: "👑", xpCost: 1000, kind: "outfit" },
  { id: "theme-neon", name: "Dark Neon Board", emoji: "🌃", xpCost: 200, kind: "theme" },
  { id: "theme-arcade", name: "Retro Arcade Theme", emoji: "🕹️", xpCost: 300, kind: "theme" },
  { id: "banner-arena", name: "Battle Arena Entrance Banner", emoji: "⚔️", xpCost: 250, kind: "banner" },
];

export function unlockedAccessories(xp: number): MascotAccessory[] {
  return MASCOT_ACCESSORIES.filter((a) => xp >= a.xpCost);
}

export function canAffordAccessory(xp: number, accessoryId: string): boolean {
  const a: MascotAccessory | undefined = MASCOT_ACCESSORIES.find((x) => x.id === accessoryId);
  return Boolean(a) && xp >= (a as MascotAccessory).xpCost;
}

/** XP cost of one Streak Shield. */
export const STREAK_SHIELD_COST_XP = 50;

/** True when the mascot is "sleepy": the last study day was before
 *  yesterday (today or yesterday with activity = awake). `lastStudyDate`
 *  is a YYYY-MM-DD key or null when the student has never studied. */
export function isMascotSleepy(lastStudyDate: string | null, todayKey: string): boolean {
  if (!lastStudyDate) return false; // Egg has nothing to miss yet.
  if (lastStudyDate === todayKey) return false;
  const d = new Date(`${todayKey}T12:00:00`);
  d.setDate(d.getDate() - 1);
  const y = d.toISOString().slice(0, 10);
  return lastStudyDate !== y;
}

/** Spend XP on a shield. Returns the new XP, or null when unaffordable. */
export function buyStreakShield(xp: number, shieldsOwned: number): { xp: number; shieldsOwned: number } | null {
  if (xp < STREAK_SHIELD_COST_XP) return null;
  return { xp: xp - STREAK_SHIELD_COST_XP, shieldsOwned: shieldsOwned + 1 };
}
