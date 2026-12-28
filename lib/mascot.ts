/**
 * Evolving Mascot (Batch 3, item 1) — pure logic.
 *
 * The mascot evolves by TOTAL coins earned from real activity only
 * (guides, Pomodoro sessions, Brain Dumps, Music Studio scores —
 * all recorded through lib/activity.ts). A brand-new student starts
 * as an Egg at 0 coins. Accessories / themes unlock at coins thresholds
 * and are bought with earned coins only — never real money.
 *
 * Streak Shield: spend 50 coins to protect a streak through one missed
 * day. The shield is a stored count; whether a day counts as "missed"
 * is decided by the caller from real activity days.
 */

export type MascotTier = "Egg" | "Rookie" | "Scholar" | "Sage" | "Grandmaster";

export const MASCOT_TIERS: Array<{ tier: MascotTier; minXp: number; emoji: string; blurb: string }> = [
  { tier: "Egg", minXp: 0, emoji: "🥚", blurb: "A brand-new mascot egg. Earn coins to hatch it!" },
  { tier: "Rookie", minXp: 100, emoji: "🐣", blurb: "It hatched! A curious Rookie, ready to learn." },
  { tier: "Scholar", minXp: 500, emoji: "🦉", blurb: "A wise Scholar — 500 coins of real studying." },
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

/** coins cost of one Streak Shield. */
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

/** Spend coins on a shield. Returns the new coins, or null when unaffordable. */
export function buyStreakShield(xp: number, shieldsOwned: number): { xp: number; shieldsOwned: number } | null {
  if (xp < STREAK_SHIELD_COST_XP) return null;
  return { xp: xp - STREAK_SHIELD_COST_XP, shieldsOwned: shieldsOwned + 1 };
}

/** Which mascot story the widget is telling (Wave 35 Job D):
 *  "legacy" = no egg entity (coins tier alone), "unhatched" = the
 *  account's egg has not hatched, "hatched" = it has, "guest" =
 *  signed out (Wave 36 Job C — no account, no egg of their own, so
 *  a generic egg and no coins-tier story: the signed-out home used to
 *  read "Evolved! A brand-new mascot egg." as if a pet had just
 *  evolved for a visitor who has none). */
export type MascotPhase = "legacy" | "unhatched" | "hatched" | "guest";

export type MascotDisplay = {
  tier: (typeof MASCOT_TIERS)[number];
  blurb: string;
  next: (typeof MASCOT_TIERS)[number] | null;
  remaining: number;
};

/**
 * The ONE deterministic mascot display for a phase + coins balance
 * (Wave 35 Job D). The widget used to render the coins tier's blurb
 * next to the egg's streak-based state, and the two contradicted
 * each other: a hatched pet under 100 coins read "A brand-new mascot
 * egg. Earn coins to hatch it!" above "Hatched … after a 1-day
 * streak", while an unhatched egg over 100 coins read "It hatched!"
 * above "study one day to hatch it" — alternating as coins and egg
 * state loaded. Hatching is streak-based (1-day streak, Wave 34),
 * never coins-based, so:
 *   - unhatched: always the Egg tier/emoji and the streak
 *     instruction, whatever the coins balance; no coins-to-next-tier
 *     line (coins does not hatch the egg);
 *   - hatched: at least Rookie (never the egg again), blurb from
 *     the coins tier once past Rookie;
 *   - legacy (no egg): the coins tier exactly as before.
 */
export function mascotDisplay(xp: number, phase: MascotPhase): MascotDisplay {
  const balance = Math.max(0, Math.floor(xp));
  if (phase === "guest") {
    // Signed out: a generic egg, whatever coins the device happens to
    // carry — the visitor has no mascot yet and nothing has evolved.
    return {
      tier: MASCOT_TIERS[0],
      blurb:
        "A mascot egg. Sign in to get your own — it hatches after a 1-day streak.",
      next: null,
      remaining: 0,
    };
  }
  if (phase === "unhatched") {
    return {
      tier: MASCOT_TIERS[0],
      blurb: "Your mascot egg. Study one day — a 1-day streak — to hatch it!",
      next: null,
      remaining: 0,
    };
  }
  const xpTier = mascotTierForXp(balance);
  const tier =
    phase === "hatched" && xpTier.tier === "Egg" ? MASCOT_TIERS[1] : xpTier;
  const { next, remaining } = xpToNextTier(Math.max(balance, tier.minXp));
  return { tier, blurb: tier.blurb, next, remaining };
}
