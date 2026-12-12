/**
 * Wave 43 Job S — Arena idea-selection lock + game-spec architecture.
 *
 * ROOT CAUSE this module exists to kill (traced Dec 12):
 * a brainstormed concept used to be free text only (name/pitch/
 * mechanic/howItPlays/realmLook — no id, no blueprint), so every
 * downstream stage re-guessed it: the generate route silently
 * IGNORED an invalid chosenConcept and built a generic game from
 * the topic, its system prompt told the model to "first decide
 * the game type that fits", the response echoed no concept back
 * for the client to check, and the 3D world keyword-guessed a
 * theme (default "adventure") while the mechanic never actually
 * changed — every game was the same tile-advance board.
 *
 * The fix is one strict, validated spec. The brainstorm step
 * emits a full blueprint per concept (theme, coreMechanic,
 * currency, 4 shop upgrades, 3 sabotages/power-ups, win
 * condition, 3D preset); picking a card locks that blueprint
 * into active state by ideaId; the AI then fills ONLY flavour
 * already inside the blueprint plus verified questions inside
 * this schema — never raw 3D code, never a different game.
 * Invalid output is a validation error + retry, never a silent
 * generic fallback. Launch is gated by assertArenaLaunch().
 *
 * UNIFICATION WITH JOB D (one path, no duplicate math):
 * Job D2 built lib/arenaRealms.ts (crystal-vault / dragons-keep /
 * cyber-factory / magma-climb pure mechanics; not in this tree).
 * Those realms are NOT a second system: each maps onto exactly
 * one (environmentTheme, mechanicType) pair below, and
 * realmIdForSpec()/specForRealm() are the adapter contract D1/D3
 * integrate through. When D2 lands, its realm math is called
 * with the spec's mechanicType — this module deliberately does
 * not re-implement realm scoring; the small pure effect helpers
 * here are the spec-level contract (chest/turret/tycoon/race/
 * boss outcomes) D2's richer state machines must agree with.
 *
 * Pure: no network, no DB, no three.js.
 */
import { z } from "zod";

// ---------------------------------------------------------------------------
// Enums — the ONLY themes/mechanics a spec may name. The AI picks
// from these; it cannot invent a sixth mechanic the assembler
// does not know how to build.
// ---------------------------------------------------------------------------

export const ARENA_ENVIRONMENT_THEMES = [
  "cyber_vault",
  "fantasy_castle",
  "space_station",
  "volcano_island",
  "underwater_lab",
  "neon_city",
] as const;
export type ArenaEnvironmentTheme = (typeof ARENA_ENVIRONMENT_THEMES)[number];

export const ARENA_MECHANIC_TYPES = [
  "mystery_chest_heist",
  "tower_defense_waves",
  "factory_tycoon_upgrades",
  "vertical_race_climb",
  "boss_hp_raid",
] as const;
export type ArenaMechanicType = (typeof ARENA_MECHANIC_TYPES)[number];

/** Spec games are 10–100 questions, exact (Job D/S). The classic
 *  non-concept path keeps its own 1–100 rule in arenaGenerate. */
export const SPEC_MIN_QUESTIONS = 10;
export const SPEC_MAX_QUESTIONS = 100;

// ---------------------------------------------------------------------------
// Flavour items. Names/descriptions are AI-written and topic-
// tailored; the effect kind is from a closed enum so the engine
// always knows what an item DOES. A themed name can never smuggle
// in an unimplemented effect.
// ---------------------------------------------------------------------------

export const SHOP_EFFECT_KINDS = [
  "score_multiplier",
  "currency_generator",
  "shield",
  "extra_time",
  "steal_guard",
  "turret_power",
  "climb_boost",
  "boss_damage",
] as const;
export type ShopEffectKind = (typeof SHOP_EFFECT_KINDS)[number];

export const POWER_UP_KINDS = [
  "double_points",
  "freeze_timer",
  "fifty_fifty",
  "steal_currency",
  "swap_positions",
  "shield",
  "boss_damage",
  "extra_time",
] as const;
export type ArenaPowerUpEffectKind = (typeof POWER_UP_KINDS)[number];

const themedName = z.string().trim().min(2).max(60);
const themedText = z.string().trim().min(8).max(240);

export const ArenaShopUpgradeSchema = z
  .object({
    name: themedName.describe("Themed upgrade name, tailored to the topic and world."),
    description: themedText.describe("What buying it does, in one sentence."),
    cost: z.number().int().min(10).max(5000).describe("Cost in the game's currency."),
    effect: z.enum(SHOP_EFFECT_KINDS),
    magnitude: z.number().min(1).max(10).describe("Effect strength (multiplier, seconds, damage…)."),
  })
  .strict();
export type ArenaShopUpgrade = z.infer<typeof ArenaShopUpgradeSchema>;

export const ArenaPowerUpSchema = z
  .object({
    name: themedName.describe("Themed power-up/sabotage name, tailored to the topic."),
    description: themedText.describe("What using it does, in one sentence."),
    kind: z.enum(POWER_UP_KINDS),
  })
  .strict();
export type ArenaPowerUp = z.infer<typeof ArenaPowerUpSchema>;

// Fixed-length arrays, not z.tuple: tuple JSON-schema
// (prefixItems) is rejected by some providers' strict modes,
// which would kill the concepts call. .length() pins the count.
export const ArenaShopUpgradesSchema = z
  .array(ArenaShopUpgradeSchema)
  .length(4)
  .describe("Exactly 4 themed shop upgrades.");
export const ArenaPowerUpsSchema = z
  .array(ArenaPowerUpSchema)
  .length(3)
  .describe("Exactly 3 themed power-ups/sabotages.");
export const ArenaAnnouncerCalloutsSchema = z
  .array(z.string().trim().min(4).max(140))
  .min(3)
  .max(8)
  .describe("Topic-tailored announcer lines for streaks, leads and wins.");

export const ArenaFlavorTextSchema = z
  .object({
    currencyName: themedName.describe("Themed currency, e.g. 'Chloroplast Coins'."),
    shopUpgrades: ArenaShopUpgradesSchema,
    powerUps: ArenaPowerUpsSchema,
    announcerCallouts: ArenaAnnouncerCalloutsSchema,
  })
  .strict()
  .superRefine((flavor, ctx) => {
    const names = [
      ...flavor.shopUpgrades.map((u) => u.name.toLowerCase()),
      ...flavor.powerUps.map((p) => p.name.toLowerCase()),
    ];
    if (new Set(names).size !== names.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Shop upgrades and power-ups must all have different names.",
      });
    }
  });
export type ArenaFlavorText = z.infer<typeof ArenaFlavorTextSchema>;

// ---------------------------------------------------------------------------
// Questions — verified shape: exactly 4 distinct options and the
// correct answer IS one of them. A question that fails this can
// never enter a spec (and therefore never launch).
// ---------------------------------------------------------------------------

export const ArenaSpecQuestionSchema = z
  .object({
    question: z.string().trim().min(4).max(600),
    options: z.array(z.string().trim().min(1).max(300)).length(4),
    correctAnswer: z.string().trim().min(1).max(300),
    explanation: z.string().trim().min(4).max(600),
    points: z.number().int().min(100).max(500),
  })
  .strict()
  .superRefine((q, ctx) => {
    const norm = q.options.map((o) => o.trim().toLowerCase());
    if (new Set(norm).size !== 4) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Options must be 4 distinct answers." });
    }
    if (!norm.includes(q.correctAnswer.trim().toLowerCase())) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "correctAnswer must be one of the options." });
    }
  });
export type ArenaSpecQuestion = z.infer<typeof ArenaSpecQuestionSchema>;

// ---------------------------------------------------------------------------
// The blueprint a brainstorm card carries, and the full spec.
// Blueprint field names follow the Job S contract; the mapping to
// spec fields is blueprintToSpecSkeleton() below — one place.
// ---------------------------------------------------------------------------

export const ArenaConceptBlueprintSchema = z
  .object({
    ideaId: z
      .string()
      .trim()
      .min(3)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9-]*$/, "ideaId must be a lowercase slug")
      .describe("Stable slug id for this idea, unique within the set."),
    title: themedName,
    theme: z.enum(ARENA_ENVIRONMENT_THEMES),
    coreMechanic: z.enum(ARENA_MECHANIC_TYPES),
    currencyName: themedName,
    upgradeShopItems: ArenaShopUpgradesSchema,
    sabotageActions: ArenaPowerUpsSchema,
    announcerCallouts: ArenaAnnouncerCalloutsSchema,
    winCondition: themedText,
    environmentPreset3d: z.enum(ARENA_ENVIRONMENT_THEMES),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (b.environmentPreset3d !== b.theme) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "environmentPreset3d must match theme — the 3D world is the picked world.",
      });
    }
  });
export type ArenaConceptBlueprint = z.infer<typeof ArenaConceptBlueprintSchema>;

export const BattleArenaGameSpecSchema = z
  .object({
    ideaId: z.string().trim().min(3).max(80),
    title: themedName,
    environmentTheme: z.enum(ARENA_ENVIRONMENT_THEMES),
    mechanicType: z.enum(ARENA_MECHANIC_TYPES),
    customFlavorText: ArenaFlavorTextSchema,
    winCondition: themedText,
    questionsArray: z
      .array(ArenaSpecQuestionSchema)
      .min(SPEC_MIN_QUESTIONS)
      .max(SPEC_MAX_QUESTIONS),
  })
  .strict()
  .superRefine((spec, ctx) => {
    const seen = new Set<string>();
    for (const q of spec.questionsArray) {
      const key = q.question.trim().toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate question: "${q.question}"` });
        break;
      }
      seen.add(key);
    }
  });
export type BattleArenaGameSpec = z.infer<typeof BattleArenaGameSpecSchema>;

/** Spec minus questions — what a blueprint locks in before the
 *  question build runs. */
export type ArenaSpecSkeleton = Omit<BattleArenaGameSpec, "questionsArray">;

export function blueprintToSpecSkeleton(b: ArenaConceptBlueprint): ArenaSpecSkeleton {
  return {
    ideaId: b.ideaId,
    title: b.title,
    environmentTheme: b.theme,
    mechanicType: b.coreMechanic,
    customFlavorText: {
      currencyName: b.currencyName,
      shopUpgrades: b.upgradeShopItems,
      powerUps: b.sabotageActions,
      announcerCallouts: b.announcerCallouts,
    },
    winCondition: b.winCondition,
  };
}

export function specToBlueprint(spec: BattleArenaGameSpec): ArenaConceptBlueprint {
  return {
    ideaId: spec.ideaId,
    title: spec.title,
    theme: spec.environmentTheme,
    coreMechanic: spec.mechanicType,
    currencyName: spec.customFlavorText.currencyName,
    upgradeShopItems: spec.customFlavorText.shopUpgrades,
    sabotageActions: spec.customFlavorText.powerUps,
    announcerCallouts: spec.customFlavorText.announcerCallouts,
    winCondition: spec.winCondition,
    environmentPreset3d: spec.environmentTheme,
  };
}

/** Deterministic ideaId for a concept name+mechanic (legacy
 *  concepts and test fixtures). New brainstorm output supplies
 *  its own slug; this is never a silent substitute in the route. */
export function ideaIdForConceptName(name: string, mechanic: string): string {
  const slug = `${name} ${mechanic}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug.length >= 3 ? slug : `idea-${slug || "arena"}`;
}

/** Build + validate a full spec from a locked blueprint and the
 *  verified questions. Throws nothing: returns problems so the
 *  caller can retry honestly instead of launching generic. */
export function buildSpecFromBlueprint(
  blueprint: unknown,
  questions: unknown
): { spec: BattleArenaGameSpec | null; problems: string[] } {
  const bp = ArenaConceptBlueprintSchema.safeParse(blueprint);
  if (!bp.success) {
    return { spec: null, problems: bp.error.issues.map((i) => `blueprint.${i.path.join(".")}: ${i.message}`) };
  }
  const candidate = { ...blueprintToSpecSkeleton(bp.data), questionsArray: questions };
  const parsed = BattleArenaGameSpecSchema.safeParse(candidate);
  if (!parsed.success) {
    return { spec: null, problems: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  }
  return { spec: parsed.data, problems: [] };
}

export function validateGameSpec(data: unknown): {
  spec: BattleArenaGameSpec | null;
  problems: string[];
} {
  const parsed = BattleArenaGameSpecSchema.safeParse(data);
  if (!parsed.success) {
    return { spec: null, problems: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  }
  return { spec: parsed.data, problems: [] };
}

// ---------------------------------------------------------------------------
// Job D realm unification — the adapter contract. D2's realms
// (lib/arenaRealms.ts, w43-job-d2) map 1:1 onto mechanic types;
// themes are their canonical worlds. Integration rule: ONE path —
// a realm game IS a spec whose mechanicType/theme come from this
// table (flavour still AI/topic-tailored), and D2 math is keyed
// by mechanicType, never by a parallel realm state shape.
// ---------------------------------------------------------------------------

export const ARENA_REALM_IDS = [
  "crystal-vault",
  "dragons-keep",
  "cyber-factory",
  "magma-climb",
] as const;
export type ArenaRealmId = (typeof ARENA_REALM_IDS)[number];

export const REALM_SPEC_MAP: Record<
  ArenaRealmId,
  { environmentTheme: ArenaEnvironmentTheme; mechanicType: ArenaMechanicType }
> = {
  "crystal-vault": { environmentTheme: "cyber_vault", mechanicType: "mystery_chest_heist" },
  "dragons-keep": { environmentTheme: "fantasy_castle", mechanicType: "boss_hp_raid" },
  "cyber-factory": { environmentTheme: "neon_city", mechanicType: "factory_tycoon_upgrades" },
  "magma-climb": { environmentTheme: "volcano_island", mechanicType: "vertical_race_climb" },
};

/** Which D2 realm a spec plays as. Mechanic is the identity;
 *  tower_defense_waves is the dragons-keep defence variant (same
 *  realm math family: waves vs boss HP, chosen by mechanicType). */
export function realmIdForSpec(
  spec: Pick<BattleArenaGameSpec, "mechanicType" | "environmentTheme">
): ArenaRealmId {
  switch (spec.mechanicType) {
    case "mystery_chest_heist":
      return "crystal-vault";
    case "boss_hp_raid":
    case "tower_defense_waves":
      return "dragons-keep";
    case "factory_tycoon_upgrades":
      return "cyber-factory";
    case "vertical_race_climb":
      return "magma-climb";
  }
}

/** The spec skeleton for a D2 realm: canonical theme/mechanic
 *  from the map, flavour/title/win supplied by the caller (the
 *  picked blueprint). No realm flavour is hardcoded here — a
 *  realm launched without a blueprint is a caller bug, and the
 *  missing fields make that a type error, not a generic game. */
export function specForRealm(
  realmId: ArenaRealmId,
  locked: {
    ideaId: string;
    title: string;
    customFlavorText: ArenaFlavorText;
    winCondition: string;
  }
): ArenaSpecSkeleton {
  const mapped = REALM_SPEC_MAP[realmId];
  return { ...locked, environmentTheme: mapped.environmentTheme, mechanicType: mapped.mechanicType };
}

// ---------------------------------------------------------------------------
// Pre-launch assertion gate (pure). The SAME function gates the
// host launch and every multiplayer client: spec.ideaId must be
// the picked idea and the question count must be EXACTLY the
// requested 10–100. Failure blocks launch with a plain error +
// retry — a short or wrong-idea game is never launched quietly.
// ---------------------------------------------------------------------------

export type ArenaLaunchGateResult =
  | { ok: true; spec: BattleArenaGameSpec }
  | {
      ok: false;
      /** Plain-language, student-facing. */
      error: string;
      problems: string[];
      /** Questions missing vs requested (0 when the failure is not count). */
      shortfall: number;
      retryable: true;
    };

export function assertArenaLaunch(
  specInput: unknown,
  gate: { selectedIdeaId: string; requestedCount: number }
): ArenaLaunchGateResult {
  const { selectedIdeaId, requestedCount } = gate;
  if (
    !Number.isInteger(requestedCount) ||
    requestedCount < SPEC_MIN_QUESTIONS ||
    requestedCount > SPEC_MAX_QUESTIONS
  ) {
    return {
      ok: false,
      error: `Pick between ${SPEC_MIN_QUESTIONS} and ${SPEC_MAX_QUESTIONS} questions for this game.`,
      problems: [`requestedCount ${requestedCount} outside ${SPEC_MIN_QUESTIONS}–${SPEC_MAX_QUESTIONS}`],
      shortfall: 0,
      retryable: true,
    };
  }
  const { spec, problems } = validateGameSpec(specInput);
  if (!spec) {
    const rawCount = (specInput as { questionsArray?: unknown } | null)?.questionsArray;
    const have = Array.isArray(rawCount) ? rawCount.length : 0;
    return {
      ok: false,
      error: "That game didn't build as the idea you picked — tap retry and we'll rebuild it.",
      problems,
      shortfall: Math.max(0, requestedCount - have),
      retryable: true,
    };
  }
  if (spec.ideaId !== selectedIdeaId) {
    return {
      ok: false,
      error: "That game isn't the idea you picked, so it won't launch — tap retry to rebuild your pick.",
      problems: [`ideaId lock: spec "${spec.ideaId}" !== selected "${selectedIdeaId}"`],
      shortfall: 0,
      retryable: true,
    };
  }
  if (spec.questionsArray.length !== requestedCount) {
    const shortfall = Math.max(0, requestedCount - spec.questionsArray.length);
    return {
      ok: false,
      error:
        shortfall > 0
          ? `Only ${spec.questionsArray.length} of ${requestedCount} questions built — tap retry to top it up to exactly ${requestedCount}.`
          : `Built ${spec.questionsArray.length} questions instead of exactly ${requestedCount} — tap retry.`,
      problems: [`questionsArray ${spec.questionsArray.length} !== requested ${requestedCount}`],
      shortfall,
      retryable: true,
    };
  }
  return { ok: true, spec };
}

/** Exact top-up plan: batch sizes (≤5, the proven slice size)
 *  that fill `have` up to exactly `requested`. Empty when full;
 *  honest shortfall is requested-have, never rounded away. */
export function arenaTopUpPlan(have: number, requested: number): number[] {
  const missing = Math.max(0, Math.floor(requested) - Math.floor(have));
  const batches: number[] = [];
  let left = missing;
  while (left > 0) {
    const take = Math.min(5, left);
    batches.push(take);
    left -= take;
  }
  return batches;
}

// ---------------------------------------------------------------------------
// Mechanic effect math (pure contract). D3/D2 wire these outcomes
// into live state; the numbers here are the single source both
// the HUD and the 3D assembler read.
// ---------------------------------------------------------------------------

export type ChestRewardKind = "currency_500" | "double_next" | "swap_positions" | "steal_25";
export const CHEST_REWARDS: readonly ChestRewardKind[] = [
  "currency_500",
  "double_next",
  "swap_positions",
  "steal_25",
];

/** The 3 chest choices offered after a correct answer — seeded so
 *  every multiplayer client shows the same 3 chests for the same
 *  question (seed = question index + ideaId hash upstream). */
export function chestChoicesFor(seed: number): [ChestRewardKind, ChestRewardKind, ChestRewardKind] {
  let a = (seed >>> 0) || 1;
  const next = () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
  const pool = [...CHEST_REWARDS];
  const out: ChestRewardKind[] = [];
  while (out.length < 3) {
    out.push(pool.splice(Math.floor(next() * pool.length), 1)[0]);
  }
  return out as [ChestRewardKind, ChestRewardKind, ChestRewardKind];
}

export type MechanicPlayerState = {
  currency: number;
  score: number;
  /** Multiplier armed for the next correct answer (1 = none). */
  nextMultiplier: number;
  /** Vertical-race height / tower-defence integrity / boss damage dealt. */
  progress: number;
};

/** Apply a picked chest. Steal takes 25% of the richest opponent's
 *  currency (floor, never below 0); swap exchanges score+progress
 *  with the leader (no-op when already leading — stated, not faked). */
export function applyChestReward(
  players: MechanicPlayerState[],
  playerIndex: number,
  reward: ChestRewardKind
): { players: MechanicPlayerState[]; note: string } {
  const next = players.map((p) => ({ ...p }));
  const me = next[playerIndex];
  if (!me) return { players: next, note: "No such player." };
  switch (reward) {
    case "currency_500":
      me.currency += 500;
      return { players: next, note: "+500 currency" };
    case "double_next":
      me.nextMultiplier = Math.max(me.nextMultiplier, 2);
      return { players: next, note: "Next correct answer pays 2x" };
    case "steal_25": {
      let victim = -1;
      let richest = 0;
      next.forEach((p, i) => {
        if (i !== playerIndex && p.currency > richest) {
          richest = p.currency;
          victim = i;
        }
      });
      if (victim < 0) return { players: next, note: "Nobody has currency to steal yet" };
      const amount = Math.floor(richest * 0.25);
      next[victim].currency -= amount;
      me.currency += amount;
      return { players: next, note: `Stole ${amount} (25%) from the richest player` };
    }
    case "swap_positions": {
      let leader = playerIndex;
      next.forEach((p, i) => {
        if (p.score > next[leader].score) leader = i;
      });
      if (leader === playerIndex) return { players: next, note: "Already leading — swap does nothing" };
      const mine = { score: me.score, progress: me.progress };
      me.score = next[leader].score;
      me.progress = next[leader].progress;
      next[leader].score = mine.score;
      next[leader].progress = mine.progress;
      return { players: next, note: "Swapped positions with the leader" };
    }
  }
}

/** Boss raid: damage from a correct answer scales with points and
 *  any armed multiplier; HP floors at 0 and defeat is explicit. */
export function applyBossDamage(hp: number, points: number, multiplier = 1) {
  const damage = Math.round((points / 10) * Math.max(1, multiplier));
  const remaining = Math.max(0, hp - damage);
  return { damage, remaining, defeated: remaining === 0 };
}

/** Tower defence: a correct answer powers turrets (damage to the
 *  wave); a miss lets the wave hit the gate. Integrity floors 0. */
export function applyTowerWave(
  state: { waveHp: number; gateIntegrity: number },
  correct: boolean,
  turretPower = 1
) {
  if (correct) {
    const damage = 10 * Math.max(1, turretPower);
    return { waveHp: Math.max(0, state.waveHp - damage), gateIntegrity: state.gateIntegrity, damage };
  }
  return { waveHp: state.waveHp, gateIntegrity: Math.max(0, state.gateIntegrity - 10), damage: 0 };
}

/** Factory tycoon: generators pay per correct answer, multiplied
 *  by owned multiplier upgrades. Pure tick, no idle timer income
 *  is ever invented between answers. */
export function factoryTick(
  state: { currency: number; generators: number; multiplier: number },
  correct: boolean
) {
  if (!correct) return { ...state, earned: 0 };
  const earned = Math.round(state.generators * 10 * Math.max(1, state.multiplier));
  return { ...state, currency: state.currency + earned, earned };
}

/** Vertical race: correct climbs, a miss slips (recovery = the
 *  next correct climbs double until back to the pre-slip height). */
export function applyClimb(
  state: { height: number; recovering: boolean },
  correct: boolean,
  climbBoost = 1
) {
  if (correct) {
    const gain = (state.recovering ? 2 : 1) * Math.max(1, climbBoost);
    return { height: state.height + gain, recovering: false, gain };
  }
  return { height: Math.max(0, state.height - 1), recovering: true, gain: -1 };
}

// ---------------------------------------------------------------------------
// HUD derivation — every label comes from spec flavour. Rank,
// currency, streak, question progress and the shop (with real
// affordability) are derived, never hardcoded per game.
// ---------------------------------------------------------------------------

export function deriveArenaHud(
  spec: BattleArenaGameSpec,
  state: {
    players: Array<{ label: string; score: number; currency: number; streak: number }>;
    currentPlayer: number;
    questionIndex: number;
  }
) {
  const ranked = state.players
    .map((p, i) => ({ ...p, index: i }))
    .sort((a, b) => b.score - a.score || b.currency - a.currency)
    .map((p, rank) => ({ ...p, rank: rank + 1 }));
  const me = state.players[state.currentPlayer];
  const myRank = ranked.find((p) => p.index === state.currentPlayer)?.rank ?? ranked.length;
  const callouts = spec.customFlavorText.announcerCallouts;
  return {
    title: spec.title,
    currencyName: spec.customFlavorText.currencyName,
    currencyBalance: me?.currency ?? 0,
    currencyLabel: `${me?.currency ?? 0} ${spec.customFlavorText.currencyName}`,
    rank: myRank,
    rankLabel: `#${myRank} of ${state.players.length}`,
    streak: me?.streak ?? 0,
    streakLabel: `${me?.streak ?? 0} in a row`,
    questionLabel: `Question ${Math.min(state.questionIndex + 1, spec.questionsArray.length)} of ${spec.questionsArray.length}`,
    winCondition: spec.winCondition,
    shop: spec.customFlavorText.shopUpgrades.map((u) => ({
      ...u,
      affordable: (me?.currency ?? 0) >= u.cost,
      priceLabel: `${u.cost} ${spec.customFlavorText.currencyName}`,
    })),
    powerUps: spec.customFlavorText.powerUps,
    announcerCallout:
      callouts.length > 0
        ? callouts[Math.abs(state.questionIndex) % callouts.length]
        : "",
    ranked,
  };
}

/** Hardcoded generic labels that must never contradict a picked
 *  idea. If the UI shows one of these and it is not part of the
 *  spec's own flavour, it is a leftover generic label (audit). */
export const GENERIC_ARENA_LABELS = [
  "Freeze Opponent's Timer 3s",
  "Double Points Shield",
  "50/50",
  "Shield armed",
  "Adventure World",
  "Gold Rush World",
  "points",
  "coins",
] as const;

export function findGenericLabelConflicts(
  spec: BattleArenaGameSpec,
  uiLabels: readonly string[]
): string[] {
  const flavorText = [
    spec.title,
    spec.customFlavorText.currencyName,
    ...spec.customFlavorText.shopUpgrades.map((u) => u.name),
    ...spec.customFlavorText.powerUps.map((p) => p.name),
  ]
    .join(" ")
    .toLowerCase();
  return uiLabels.filter((label) => {
    const isGeneric = (GENERIC_ARENA_LABELS as readonly string[]).includes(label);
    return isGeneric && !flavorText.includes(label.toLowerCase());
  });
}

// ---------------------------------------------------------------------------
// Multiplayer spec broadcast contract (for D1 realtime).
// The host broadcasts ONE validated spec; every client runs the
// same assertArenaLaunch gate and compares fingerprints, so a
// mismatched or tampered spec cannot launch on any client.
// Answer keys are stripped pre-reveal: clients get questions
// without correctAnswer/explanation until the host reveals.
// ---------------------------------------------------------------------------

/** Canonical JSON: sorted keys at every level, so equality is
 *  byte equality regardless of key order on the wire. */
export function canonicalSpecJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalSpecJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalSpecJson(v)}`).join(",")}}`;
}

/** Small stable fingerprint (FNV-1a over canonical JSON). Not a
 *  security hash — an equality check every client can recompute. */
export function specFingerprint(spec: unknown): string {
  const text = canonicalSpecJson(spec);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `spec-${(h >>> 0).toString(16).padStart(8, "0")}`;
}

export function specsEqual(a: unknown, b: unknown): boolean {
  return canonicalSpecJson(a) === canonicalSpecJson(b);
}

export type ArenaSpecBroadcast = {
  kind: "arena-spec";
  version: 1;
  ideaId: string;
  requestedCount: number;
  fingerprint: string;
  /** Full spec with answer keys stripped (see stripAnswerKeys). */
  spec: BattleArenaGameSpec;
};

export function stripAnswerKeys(spec: BattleArenaGameSpec): BattleArenaGameSpec {
  return {
    ...spec,
    questionsArray: spec.questionsArray.map((q) => ({
      ...q,
      correctAnswer: "",
      explanation: "",
    })),
  } as BattleArenaGameSpec;
}

export function makeSpecBroadcast(
  spec: BattleArenaGameSpec,
  requestedCount: number
): ArenaSpecBroadcast {
  const stripped = stripAnswerKeys(spec);
  return {
    kind: "arena-spec",
    version: 1,
    ideaId: spec.ideaId,
    requestedCount,
    fingerprint: specFingerprint(stripped),
    spec: stripped,
  };
}

/** Late join = the same broadcast plus the host's current state
 *  snapshot; the spec half is identical, never rebuilt. */
export function makeLateJoinPayload(
  spec: BattleArenaGameSpec,
  requestedCount: number,
  state: { questionIndex: number; scores: number[]; currency: number[] }
) {
  return { ...makeSpecBroadcast(spec, requestedCount), lateJoinState: state };
}

/** Client-side acceptance of a broadcast: shape, fingerprint,
 *  idea lock and exact count. Keys must already be stripped —
 *  a broadcast carrying answers pre-reveal is refused. */
export function validateSpecBroadcast(
  payload: unknown,
  gate: { selectedIdeaId: string; requestedCount: number }
): { ok: true; spec: BattleArenaGameSpec } | { ok: false; error: string; problems: string[] } {
  const p = payload as Partial<ArenaSpecBroadcast> | null;
  if (!p || p.kind !== "arena-spec" || p.version !== 1 || !p.spec) {
    return { ok: false, error: "That game update wasn't a valid arena spec.", problems: ["bad broadcast shape"] };
  }
  if (p.fingerprint !== specFingerprint(p.spec)) {
    return { ok: false, error: "That game spec didn't match its fingerprint — not launching.", problems: ["fingerprint mismatch"] };
  }
  const leaked = p.spec.questionsArray?.some((q) => q.correctAnswer || q.explanation);
  if (leaked) {
    return { ok: false, error: "That spec carried answer keys before reveal — refused.", problems: ["answer keys present"] };
  }
  // Gate on identity/count with keys stripped: temporarily accept
  // the stripped shape by checking the lock fields directly (the
  // full assertArenaLaunch runs host-side on the unstripped spec
  // and client-side again at reveal with keys restored).
  const problems: string[] = [];
  if (p.spec.ideaId !== gate.selectedIdeaId) problems.push(`ideaId ${p.spec.ideaId} !== selected ${gate.selectedIdeaId}`);
  if (p.spec.questionsArray?.length !== gate.requestedCount)
    problems.push(`count ${p.spec.questionsArray?.length} !== requested ${gate.requestedCount}`);
  if (p.requestedCount !== gate.requestedCount) problems.push("requestedCount mismatch");
  if (problems.length > 0) {
    return { ok: false, error: "That spec isn't the game everyone picked — not launching.", problems };
  }
  return { ok: true, spec: p.spec };
}

/** Legacy power-up kind -> spec flavour name. The engine still
 *  grants freeze/fifty/shield tiles; the LABEL the student sees
 *  is the picked idea's own power-up name when one matches. */
export function powerUpLabelFor(
  spec: BattleArenaGameSpec | null | undefined,
  legacyKind: "freeze" | "fifty" | "shield",
  fallback: string
): string {
  if (!spec) return fallback;
  const wanted: ArenaPowerUpEffectKind[] =
    legacyKind === "freeze"
      ? ["freeze_timer"]
      : legacyKind === "fifty"
        ? ["fifty_fifty"]
        : ["shield", "double_points"];
  return (
    spec.customFlavorText.powerUps.find((p) => wanted.includes(p.kind))?.name ??
    fallback
  );
}
