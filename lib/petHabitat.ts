/**
 * Pet growth + habitat (Dec 23 2026) — pure logic.
 *
 * The pet GROWS: evolution stages at streak milestones (same species,
 * older/stronger form). The HABITAT starts as a small natural
 * enclosure with a little house and upgrades with earned coins only —
 * never real money, never monetary prizes.
 */

export type EvolutionStage = {
  id: "baby" | "young" | "adult" | "legend";
  label: string;
  /** Evolve at every big streak number. Natural growth only. */
  minStreak: number;
  /** Clothing unlocked at this age stage. */
  clothing: string;
  /** 3D scale of the pet at this stage. */
  scale: number;
  blurb: string;
};

export const EVOLUTION_STAGES: readonly EvolutionStage[] = [
  { id: "baby", label: "Baby", minStreak: 1, scale: 0.68, clothing: "Bandana", blurb: "Just hatched — small, curious, yours." },
  { id: "young", label: "Young", minStreak: 7, scale: 0.9, clothing: "Scarf", blurb: "Growing up — more study time, bigger pet." },
  { id: "adult", label: "Adult", minStreak: 30, scale: 1.15, clothing: "Sweater", blurb: "Fully grown and mature." },
  { id: "legend", label: "Elder", minStreak: 100, scale: 1.32, clothing: "Golden collar + crown", blurb: "Old, wise and well-loved." },
];

export function evolutionStageForStreak(streak: number): EvolutionStage {
  const xp = Math.max(0, Math.floor(streak));
  let current = EVOLUTION_STAGES[0];
  for (const stage of EVOLUTION_STAGES) if (xp >= stage.minStreak) current = stage;
  return current;
}

export function nextEvolutionStage(
  streak: number
): { next: EvolutionStage; daysLeft: number } | null {
  const xp = Math.max(0, Math.floor(streak));
  const next = EVOLUTION_STAGES.find((stage) => stage.minStreak > xp);
  return next ? { next, daysLeft: next.minStreak - xp } : null;
}

export type HabitatTier = {
  tier: number;
  label: string;
  /** coins cost to upgrade TO this tier (tier 0 is the starting home). */
  upgradeCostXp: number;
  blurb: string;
};

export const HABITAT_TIERS: readonly HabitatTier[] = [
  { tier: 0, label: "Starter Home", upgradeCostXp: 0, blurb: "A small natural enclosure and a little home." },
  { tier: 1, label: "Cozy Upgrade", upgradeCostXp: 200, blurb: "Bigger, with a fence and flowers." },
  { tier: 2, label: "Two Areas", upgradeCostXp: 500, blurb: "A second room or area to explore." },
  { tier: 3, label: "Whole Home", upgradeCostXp: 1000, blurb: "The full home, pond and trees." },
  { tier: 4, label: "Grand Home", upgradeCostXp: 1800, blurb: "Spacious grounds and a campfire." },
  { tier: 5, label: "Deluxe Estate", upgradeCostXp: 3000, blurb: "Towers, banners and the best view." },
  { tier: 6, label: "Legendary Realm", upgradeCostXp: 5000, blurb: "The maxed-out dream home. Time to adopt another pet!" },
];

export const MAX_HABITAT_TIER = HABITAT_TIERS.length - 1;

export function habitatTierInfo(tier: number): HabitatTier {
  const t = Math.min(MAX_HABITAT_TIER, Math.max(0, Math.floor(tier) || 0));
  return HABITAT_TIERS[t];
}

/** Next upgrade, or null at the top tier. */
export function nextHabitatUpgrade(
  tier: number
): { next: HabitatTier; costXp: number } | null {
  const t = Math.min(MAX_HABITAT_TIER, Math.max(0, Math.floor(tier) || 0));
  if (t >= MAX_HABITAT_TIER) return null;
  const next = HABITAT_TIERS[t + 1];
  return { next, costXp: next.upgradeCostXp };
}

/** Species home progression (Aarav Dec 23): every species' home
 *  grows the same pattern — small starter home → bigger → extra
 *  rooms/areas → whole home → grand version — in its own style:
 *  dog house → whole house, bird cage → aviary, and so on. */
export type HomeKind = "house" | "cage" | "pond" | "dock" | "pod" | "stable";

export function homeKindForSpecies(speciesId: string): HomeKind {
  if (speciesId === "owl" || speciesId === "penguin") return "cage";
  if (speciesId === "frog") return "pond";
  if (speciesId === "robot") return "dock";
  if (speciesId === "alien") return "pod";
  if (speciesId === "unicorn") return "stable";
  return "house"; // dog, cat, fox, tiger, lion, monkey, koala, panda
}

const HOME_PROGRESSION: Record<HomeKind, string[]> = {
  house: ["Small Dog House", "Bigger Dog House", "Two-Room House", "Whole House", "Grand House", "Deluxe Estate", "Legendary Realm"],
  cage: ["Small Cage", "Bigger Cage", "Cage + Feeding Area", "Aviary", "Grand Aviary", "Deluxe Aviary", "Legendary Sky Realm"],
  pond: ["Small Tank", "Bigger Tank", "Tank + Lily Pond", "Wetland Home", "Grand Lagoon", "Deluxe Lagoon", "Legendary Lagoon Realm"],
  dock: ["Charging Corner", "Charging Dock", "Dock + Workbench", "Robot Lab", "Grand Mech Bay", "Deluxe Mech Bay", "Legendary Mech Realm"],
  pod: ["Sleep Pod", "Bigger Pod", "Pod + Observatory", "Saucer Home", "Grand Mothership", "Deluxe Mothership", "Legendary Star Realm"],
  stable: ["Small Stable", "Bigger Stable", "Stable + Meadow", "Unicorn Manor", "Grand Manor", "Deluxe Manor", "Legendary Meadow Realm"],
};

export function speciesHabitatLabel(speciesId: string, tier: number): string {
  const t = Math.min(MAX_HABITAT_TIER, Math.max(0, Math.floor(tier) || 0));
  return HOME_PROGRESSION[homeKindForSpecies(speciesId)][t];
}

/** Pet mood (Aarav Dec 23): proud / excited / sleepy, driven by the
 *  overall question % across everything + missed-day sleepiness.
 *  Mood changes facial movement and habitat activity level. */
export type PetMood = "proud" | "excited" | "sleepy";

export function petMoodFor(accuracyPct: number | null, sleepy: boolean): PetMood {
  if (sleepy) return "sleepy";
  if (accuracyPct !== null && accuracyPct >= 80) return "proud";
  return "excited";
}

export const PET_MOOD_LABEL: Record<PetMood, string> = {
  proud: "Proud — great accuracy!",
  excited: "Excited to see you",
  sleepy: "Sleepy — missed a day",
};

/** Character-specific accessories, unlocked by age stage + habitat
 *  level, priced in reasonable coins. Natural clothing only. */
export type PetAccessory = {
  id: string; name: string; emoji: string; costXp: number;
  minStage: EvolutionStage["id"]; minHabitatTier: number;
  /** Species ids it suits, or "all". */
  species: string[] | "all";
};
export const PET_ACCESSORIES: readonly PetAccessory[] = [
  { id: "bell-collar", name: "Bell Collar", emoji: "🔔", costXp: 100, minStage: "baby", minHabitatTier: 0, species: ["dog","cat","fox","rabbit","hamster"] },
  { id: "bow", name: "Bow", emoji: "🎀", costXp: 120, minStage: "baby", minHabitatTier: 0, species: "all" },
  { id: "bandana-plus", name: "Star Bandana", emoji: "🧣", costXp: 150, minStage: "baby", minHabitatTier: 1, species: "all" },
  { id: "perch-toy", name: "Perch Toy", emoji: "🪶", costXp: 180, minStage: "young", minHabitatTier: 1, species: ["owl","penguin"] },
  { id: "saddle-blanket", name: "Saddle Blanket", emoji: "🟪", costXp: 250, minStage: "young", minHabitatTier: 2, species: ["unicorn","deer","giraffe","zebra"] },
  { id: "shell-polish", name: "Shiny Shell", emoji: "✨", costXp: 200, minStage: "young", minHabitatTier: 1, species: ["turtle"] },
  { id: "antenna-bow", name: "Antenna Bow", emoji: "🎗️", costXp: 200, minStage: "young", minHabitatTier: 1, species: ["robot","alien"] },
  { id: "winter-scarf", name: "Winter Scarf", emoji: "🧶", costXp: 300, minStage: "adult", minHabitatTier: 2, species: "all" },
  { id: "glasses", name: "Scholar Glasses", emoji: "👓", costXp: 400, minStage: "adult", minHabitatTier: 3, species: "all" },
  { id: "cap", name: "Study Cap", emoji: "🧢", costXp: 350, minStage: "adult", minHabitatTier: 2, species: "all" },
  { id: "crown", name: "Golden Crown", emoji: "👑", costXp: 1000, minStage: "legend", minHabitatTier: 5, species: "all" },
];
const STAGE_ORDER = ["baby","young","adult","legend"];
export function accessoriesForPet(speciesId: string, stageId: string, habitatTier: number) {
  return PET_ACCESSORIES.filter(a =>
    (a.species === "all" || a.species.includes(speciesId))
  ).map(a => ({
    ...a,
    unlocked: STAGE_ORDER.indexOf(stageId) >= STAGE_ORDER.indexOf(a.minStage) && habitatTier >= a.minHabitatTier,
  }));
}
/** Maxed out = Elder stage + top habitat. Then adopt another pet. */
export function isPetMaxed(streak: number, habitatTier: number): boolean {
  return evolutionStageForStreak(streak).id === "legend" && habitatTier >= MAX_HABITAT_TIER;
}
