/**
 * Battle Arena Realm Ideas — Wave 43 Job D2 (+ F2/F3 pacing).
 *
 * Four genuinely different realm mechanics, chosen AFTER the player
 * count and the question count (10–100, zero 5-cap):
 *
 *  - Crystal Vault Heist (`crystal-vault`): fast answers earn gems,
 *    every 10 gems cracks a vault for a bonus, a 3-answer streak
 *    earns a power-up charge to STEAL points or raise a SHIELD.
 *  - Dragon's Keep Boss Raid (`dragons-keep`): every correct answer
 *    deals live damage to ONE shared giant Boss HP bar. The team
 *    wins by emptying it before the questions run out.
 *  - Cyber Factory Tycoon (`cyber-factory`): correct answers earn
 *    coins (a currency separate from score) to BUY multiplier tiers
 *    and automated point generators that pay out every question.
 *  - Magma Climb (`magma-climb`): a live vertical race track.
 *    Correct answers + streaks boost speed; a miss puts you in a
 *    recovery challenge — the next correct answer is a recovery
 *    boost, a second miss slips you back down.
 *
 * Contract for the UI/sync integration (Job D1 syncs this state):
 *  - State is plain JSON only (no functions, Dates, Maps, Sets,
 *    class instances) — safe to store in a Supabase jsonb column or
 *    broadcast over Realtime as-is.
 *  - Every reducer is PURE and deterministic: same state + same
 *    event = same result, on every device. No Date.now(), no
 *    Math.random() inside. Timestamps, if ever needed, arrive on
 *    the event (`atMs`) and are only echoed, never read for math.
 *  - Reducers never mutate their input; they return
 *    `{ state, effects }` where effects tell the UI what to play /
 *    show (sound names are ArenaSound values for playArenaSound).
 *  - Unknown players, answers after the game finished, and answers
 *    beyond the question count are ignored with a `rejected`
 *    effect — a late/duplicate synced event can never corrupt a
 *    game or double-count.
 *  - `score` exists on every realm state (the generic leaderboard
 *    number), even though each realm's real economy differs.
 *
 * Multiplayer assumption (documented for D1): in a synced game
 * EVERY player answers EVERY question, so a full game produces
 * `playerIds.length * questionCount` answer events. Boss HP and
 * the lose derivation scale on that. In a shared-device turn-based
 * game the integration should still feed one event per answer; the
 * boss simply takes proportionally longer — solo scaling is the
 * turn-based-safe tuning.
 */
import type { ArenaSound } from "./arenaSound";

export type RealmId =
  | "crystal-vault"
  | "dragons-keep"
  | "cyber-factory"
  | "magma-climb";

export const REALM_IDS: readonly RealmId[] = [
  "crystal-vault",
  "dragons-keep",
  "cyber-factory",
  "magma-climb",
];

export function isRealmId(value: unknown): value is RealmId {
  return (
    value === "crystal-vault" ||
    value === "dragons-keep" ||
    value === "cyber-factory" ||
    value === "magma-climb"
  );
}

/** Player-count band. Solo AI opponent / duo head-to-head /
 *  small-group / classroom compact rendering + pacing. */
export type RealmBand = "solo" | "duo" | "small-group" | "classroom";

export function bandForPlayerCount(playerCount: number): RealmBand {
  if (playerCount <= 1) return "solo";
  if (playerCount === 2) return "duo";
  if (playerCount <= 6) return "small-group";
  return "classroom";
}

/**
 * F3 — realm pacing by player count (timer + point scaling).
 *
 * | band        | players | seconds/question | point scale |
 * |-------------|---------|------------------|-------------|
 * | solo        | 1       | 15 (fast)        | 100%        |
 * | duo         | 2       | 20               | 100%        |
 * | small-group | 3–6     | 25               | 90%         |
 * | classroom   | 7–40+   | 30 (projector)   | 75%         |
 *
 * Solo is deliberately the fastest clock (one reader, no waiting)
 * and classroom the slowest (reading off a projector, 30+ students
 * answering at once). Point scale shrinks as the room grows so a
 * 30-player classroom game does not inflate scores versus a solo
 * game of the same length. `pointScalePct` is applied (rounded) to
 * score/coin gains in the vault and tycoon; boss DAMAGE and race
 * POSITION are not scaled (they are tuned per band instead — see
 * BOSS_HP_PER_PLAYER_QUESTION), so a classroom boss stays killable
 * and a classroom race stays finishable.
 */
export const REALM_PACING: Record<
  RealmBand,
  { label: string; players: string; secondsPerQuestion: number; pointScalePct: number }
> = {
  solo: { label: "Solo", players: "1 player", secondsPerQuestion: 15, pointScalePct: 100 },
  duo: { label: "Duo", players: "2 players", secondsPerQuestion: 20, pointScalePct: 100 },
  "small-group": { label: "Small group", players: "3–6 players", secondsPerQuestion: 25, pointScalePct: 90 },
  classroom: { label: "Full classroom", players: "7–40+ players", secondsPerQuestion: 30, pointScalePct: 75 },
};

export type RealmCatalogEntry = {
  id: RealmId;
  name: string;
  tagline: string;
  howItPlays: string;
  /** lucide-react icon name (no emoji in the picker/stage chrome). */
  icon: "gem" | "flame" | "factory" | "rocket";
  theme: { primary: string; secondary: string; background: string; text: string };
};

export const REALM_CATALOG: readonly RealmCatalogEntry[] = [
  {
    id: "crystal-vault",
    name: "Crystal Vault Heist",
    tagline: "Crack vaults, grab gems, steal the lead",
    howItPlays:
      "Fast correct answers earn gems. Every 10 gems cracks a vault for bonus points. A streak of 3 earns a power-up charge: steal points from a rival, or raise a shield that blocks one steal.",
    icon: "gem",
    theme: { primary: "#7c3aed", secondary: "#06b6d4", background: "#2e1065", text: "#ede9fe" },
  },
  {
    id: "dragons-keep",
    name: "Dragon's Keep Boss Raid",
    tagline: "Everyone attacks one giant dragon",
    howItPlays:
      "Every correct answer deals damage to the shared Boss HP bar — faster answers and longer streaks hit harder. Empty the bar before the questions run out to win together.",
    icon: "flame",
    theme: { primary: "#dc2626", secondary: "#f59e0b", background: "#450a0a", text: "#fee2e2" },
  },
  {
    id: "cyber-factory",
    name: "Cyber Factory Tycoon",
    tagline: "Build a point factory that pays you back",
    howItPlays:
      "Correct answers earn coins. Spend coins on multiplier tiers and automated generators that pay out points on every question — the best factory wins, not just the fastest finger.",
    icon: "factory",
    theme: { primary: "#0891b2", secondary: "#84cc16", background: "#083344", text: "#cffafe" },
  },
  {
    id: "magma-climb",
    name: "Magma Climb / Space Race",
    tagline: "Race up the volcano before it erupts",
    howItPlays:
      "Correct answers race you up the live vertical track and streaks boost your speed. Miss once and you are in a recovery challenge: the next correct answer launches you up, a second miss slips you back.",
    icon: "rocket",
    theme: { primary: "#ea580c", secondary: "#eab308", background: "#431407", text: "#ffedd5" },
  },
];

export const REALM_BY_ID: Record<RealmId, RealmCatalogEntry> = Object.fromEntries(
  REALM_CATALOG.map((r) => [r.id, r])
) as Record<RealmId, RealmCatalogEntry>;

// ---------------------------------------------------------------------------
// Question count: realm games are 10–100, zero 5-cap.
//
// Audit note (Wave 43 D2): there is NO 5-question cap anywhere in
// the generation path. lib/arenaGenerate.ts validateArenaQuestionCount
// accepts 1–100 (the general Arena range — old modes keep working
// below 10), app/api/generate-game/route.ts builds the game in
// 5-question SLICES (planGameBatches — a batching detail, 100
// questions = 20 slices), tops up shortfalls in parallel
// (fillMissing), and returns an honest `shortfall` + `requestedCount`
// instead of silently serving fewer. Realm games narrow the range
// to the owner's 10–100 via validateRealmQuestionCount below; the
// integration worker must gate the realm creation flow with it (the
// general Arena count picker in BattleArena still allows 1–9 for
// the old modes).
// ---------------------------------------------------------------------------

export const MIN_REALM_QUESTIONS = 10;
export const MAX_REALM_QUESTIONS = 100;

export function validateRealmQuestionCount(value: unknown):
  | { count: number }
  | { error: string } {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return { error: "Pick a whole number of questions." };
  }
  if (value < MIN_REALM_QUESTIONS) {
    return {
      error: `Realm games need at least ${MIN_REALM_QUESTIONS} questions — pick ${MIN_REALM_QUESTIONS} to ${MAX_REALM_QUESTIONS}.`,
    };
  }
  if (value > MAX_REALM_QUESTIONS) {
    return {
      error: `Realm games have up to ${MAX_REALM_QUESTIONS} questions — pick ${MAX_REALM_QUESTIONS} or fewer.`,
    };
  }
  return { count: value };
}

/**
 * Honest shortfall copy: a realm game that landed short says so
 * plainly instead of pretending the requested count was built.
 * Returns null when the full count arrived.
 */
export function realmShortfallMessage(
  requestedCount: number,
  receivedCount: number
): string | null {
  const missing = requestedCount - receivedCount;
  if (missing <= 0) return null;
  return `This game has ${receivedCount} of the ${requestedCount} questions you asked for (${missing} short) — the question builder could not fill the rest. You can play it as-is or rebuild for the full ${requestedCount}.`;
}

// ---------------------------------------------------------------------------
// Shared state / events / effects
// ---------------------------------------------------------------------------

export type RealmAnswerEvent = {
  playerId: string;
  correct: boolean;
  /** How long the player took, ms. Clamped; missing = steady tier. */
  speedMs?: number;
  /** Streak AFTER this answer (0 on a miss). Missing = derived. */
  streak?: number;
  /** Optional caller timestamp, echoed nowhere in the math. */
  atMs?: number;
};

export type RealmEffect =
  | { type: "sound"; sound: ArenaSound; playerId?: string }
  | { type: "message"; text: string; playerId?: string }
  | { type: "points"; playerId: string; amount: number; reason: string }
  | { type: "rejected"; reason: string; playerId?: string }
  | { type: "outcome"; outcome: string };

export type RealmResult<S extends RealmState = RealmState> = {
  state: S;
  effects: RealmEffect[];
};

type RealmStateBase = {
  band: RealmBand;
  questionCount: number;
  playerIds: string[];
  /** Generic leaderboard number, maintained by every realm. */
  score: Record<string, number>;
  answered: Record<string, number>;
  correctCount: Record<string, number>;
  streak: Record<string, number>;
  finished: boolean;
};

export type VaultState = RealmStateBase & {
  realm: "crystal-vault";
  gemsTotal: Record<string, number>;
  vaultsCracked: Record<string, number>;
  powerUpCharges: Record<string, number>;
  shieldUp: Record<string, boolean>;
  /** Solo only: the AI vault a lone player steals from. 0 otherwise. */
  aiVaultPool: number;
  aiShieldUp: boolean;
};

export type BossState = RealmStateBase & {
  realm: "dragons-keep";
  bossMaxHp: number;
  bossHp: number;
  damageBy: Record<string, number>;
  /** Wrong answers feed rage; at 10 the boss heals a little. */
  bossRage: number;
  enraged: boolean;
  outcome: "fighting" | "won" | "lost";
};

export type TycoonState = RealmStateBase & {
  realm: "cyber-factory";
  /** Spendable currency — separate from score, which never drops. */
  coins: Record<string, number>;
  multiplierTier: Record<string, number>;
  generatorLevel: Record<string, number>;
};

export type RaceState = RealmStateBase & {
  realm: "magma-climb";
  trackLength: number;
  position: Record<string, number>;
  /** In a recovery challenge after a miss. */
  recovering: Record<string, boolean>;
  /** Player ids in finish order. */
  finishOrder: string[];
  /** Solo only: the AI racer's position. -1 when not solo. */
  aiPosition: number;
};

export type RealmState = VaultState | BossState | TycoonState | RaceState;

// --- tuning constants (exported so tests/UI pin the same numbers) ---

export const VAULT_GEMS_PER_CRACK = 10;
export const VAULT_CRACK_BONUS = 150;
export const VAULT_MAX_CHARGES = 3;
export const VAULT_STEAL_CAP = 100;

/** Boss HP per player per question, by band. Solo is tuned so a
 *  perfect fast run wins with a wide margin and ~70% correct at a
 *  normal pace still wins (pinned by tests); bigger rooms get a
 *  slightly softer per-player bar because more answers land. */
export const BOSS_HP_PER_PLAYER_QUESTION: Record<RealmBand, number> = {
  solo: 42,
  duo: 40,
  "small-group": 38,
  classroom: 34,
};
export const BOSS_BASE_DAMAGE = 40;
export const BOSS_RAGE_HEAL_AT = 10;

export const TYCOON_START_COINS = 25;
/** Multiplier by tier: x1, x2, x3, x5. Cost to REACH the next tier. */
export const TYCOON_MULTIPLIERS = [1, 2, 3, 5] as const;
export const TYCOON_MULTIPLIER_COSTS = [100, 250, 600] as const;
export const TYCOON_GENERATOR_COSTS = [60, 120, 220, 360, 550] as const;
/** Coins+score per generator level, per question tick (pre-multiplier). */
export const TYCOON_GENERATOR_PAY = 4;

export const RACE_TRACK_PER_QUESTION = 14;
export const RACE_SLIP_BACK = 8;
export const RACE_RECOVERY_BOOST = 6;
/** Solo AI racer advance per question the player answers. */
export const RACE_AI_ADVANCE = 13;

// --- helpers ---

const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));

function clone<S extends RealmState>(state: S): S {
  // State is plain JSON by contract; a JSON round-trip is the
  // cheapest correct deep clone and proves serializability.
  return JSON.parse(JSON.stringify(state)) as S;
}

export type SpeedTier = "lightning" | "fast" | "steady" | "slow";

export function speedTier(speedMs: number | undefined): SpeedTier {
  const ms = typeof speedMs === "number" && Number.isFinite(speedMs)
    ? clamp(speedMs, 0, 600_000)
    : 8_000;
  if (ms <= 3_000) return "lightning";
  if (ms <= 6_000) return "fast";
  if (ms <= 10_000) return "steady";
  return "slow";
}

const SPEED_BONUS: Record<SpeedTier, number> = {
  lightning: 50,
  fast: 30,
  steady: 15,
  slow: 0,
};

function scaled(state: RealmStateBase, amount: number): number {
  return Math.round((amount * REALM_PACING[state.band].pointScalePct) / 100);
}

function recordOf<T>(playerIds: string[], value: T): Record<string, T> {
  return Object.fromEntries(playerIds.map((id) => [id, value]));
}

/**
 * Create the starting state for a realm game.
 * Throws (plain Error, message safe to show) on an unknown realm,
 * an empty/duplicate player list, or a question count outside
 * 10–100. `band` may be omitted — it is derived from the player
 * count; pass it only when the creation flow already chose one.
 */
export function createRealmState(
  realm: RealmId,
  playerIds: string[],
  questionCount: number,
  band?: RealmBand
): RealmState {
  if (!isRealmId(realm)) throw new Error("Pick one of the four realms.");
  const ids = (playerIds ?? []).filter((id) => typeof id === "string" && id);
  if (ids.length === 0) throw new Error("A realm game needs at least one player.");
  if (new Set(ids).size !== ids.length)
    throw new Error("Each player can only join a realm game once.");
  const validated = validateRealmQuestionCount(questionCount);
  if ("error" in validated) throw new Error(validated.error);

  const base: RealmStateBase = {
    band: band ?? bandForPlayerCount(ids.length),
    questionCount: validated.count,
    playerIds: [...ids],
    score: recordOf(ids, 0),
    answered: recordOf(ids, 0),
    correctCount: recordOf(ids, 0),
    streak: recordOf(ids, 0),
    finished: false,
  };
  const solo = ids.length === 1;

  switch (realm) {
    case "crystal-vault":
      return {
        ...base,
        realm,
        gemsTotal: recordOf(ids, 0),
        vaultsCracked: recordOf(ids, 0),
        powerUpCharges: recordOf(ids, 0),
        shieldUp: recordOf(ids, false),
        aiVaultPool: solo ? 300 + validated.count * 5 : 0,
        aiShieldUp: false,
      };
    case "dragons-keep": {
      const maxHp = Math.round(
        BOSS_HP_PER_PLAYER_QUESTION[base.band] * ids.length * validated.count
      );
      return {
        ...base,
        realm,
        bossMaxHp: maxHp,
        bossHp: maxHp,
        damageBy: recordOf(ids, 0),
        bossRage: 0,
        enraged: false,
        outcome: "fighting",
      };
    }
    case "cyber-factory":
      return {
        ...base,
        realm,
        coins: recordOf(ids, TYCOON_START_COINS),
        multiplierTier: recordOf(ids, 0),
        generatorLevel: recordOf(ids, 0),
      };
    case "magma-climb":
      return {
        ...base,
        realm,
        trackLength: validated.count * RACE_TRACK_PER_QUESTION,
        position: recordOf(ids, 0),
        recovering: recordOf(ids, false),
        finishOrder: [],
        aiPosition: solo ? 0 : -1,
      };
  }
}

/** Shared answer bookkeeping. Returns null when the event must be
 *  ignored (unknown player / game over / already answered all). */
function bookAnswer(
  state: RealmState,
  event: RealmAnswerEvent
): { streak: number } | { rejected: string } {
  if (!state.playerIds.includes(event.playerId))
    return { rejected: "That player is not in this game." };
  if (state.finished) return { rejected: "This game is already finished." };
  if (state.answered[event.playerId] >= state.questionCount)
    return { rejected: "That player has answered every question." };
  state.answered[event.playerId] += 1;
  const derived = event.correct ? state.streak[event.playerId] + 1 : 0;
  const streak =
    typeof event.streak === "number" && Number.isFinite(event.streak)
      ? clamp(Math.floor(event.streak), 0, state.questionCount)
      : derived;
  state.streak[event.playerId] = event.correct ? streak : 0;
  if (event.correct) state.correctCount[event.playerId] += 1;
  return { streak: state.streak[event.playerId] };
}

function maybeFinish(state: RealmState, effects: RealmEffect[]): void {
  const allAnswered = state.playerIds.every(
    (id) => state.answered[id] >= state.questionCount
  );
  if (allAnswered && !state.finished) {
    state.finished = true;
    effects.push({ type: "outcome", outcome: "finished" });
  }
}

// ---------------------------------------------------------------------------
// Crystal Vault Heist
// ---------------------------------------------------------------------------

function vaultAnswer(state: VaultState, event: RealmAnswerEvent): RealmResult<VaultState> {
  const next = clone(state);
  const booked = bookAnswer(next, event);
  if ("rejected" in booked)
    return { state, effects: [{ type: "rejected", reason: booked.rejected, playerId: event.playerId }] };
  const effects: RealmEffect[] = [];
  const id = event.playerId;
  if (event.correct) {
    const tier = speedTier(event.speedMs);
    const gems = (tier === "lightning" ? 3 : tier === "fast" ? 2 : 1) +
      (booked.streak > 0 && booked.streak % 5 === 0 ? 1 : 0);
    next.gemsTotal[id] += gems;
    const points = scaled(next, 50 + SPEED_BONUS[tier]);
    next.score[id] += points;
    effects.push(
      { type: "sound", sound: "vault-gem", playerId: id },
      { type: "points", playerId: id, amount: points, reason: `+${gems} gems` }
    );
    const cracks = Math.floor(next.gemsTotal[id] / VAULT_GEMS_PER_CRACK);
    while (next.vaultsCracked[id] < cracks) {
      next.vaultsCracked[id] += 1;
      const bonus = scaled(next, VAULT_CRACK_BONUS);
      next.score[id] += bonus;
      effects.push(
        { type: "sound", sound: "vault-crack", playerId: id },
        { type: "message", text: "Vault cracked!", playerId: id },
        { type: "points", playerId: id, amount: bonus, reason: "Vault cracked" }
      );
    }
    if (booked.streak >= 3 && booked.streak % 3 === 0 &&
        next.powerUpCharges[id] < VAULT_MAX_CHARGES) {
      next.powerUpCharges[id] += 1;
      effects.push({
        type: "message",
        text: "Power-up charge earned — steal or shield!",
        playerId: id,
      });
    }
  } else {
    effects.push({ type: "sound", sound: "wrong", playerId: id });
  }
  maybeFinish(next, effects);
  return { state: next, effects };
}

export type VaultPowerUpEvent = {
  playerId: string;
  kind: "steal" | "shield";
  /** Steal target. Omit in solo (steals from the AI vault pool). */
  targetId?: string;
};

/**
 * Spend a vault power-up charge. Steal moves up to VAULT_STEAL_CAP
 * points from the target (or the solo AI pool); a raised shield
 * blocks the steal and is consumed instead. Rejections are plain
 * and never consume the charge — except a shield-blocked steal,
 * which spends it (that is the shield doing its job).
 */
export function applyRealmPowerUp(
  state: RealmState,
  event: VaultPowerUpEvent
): RealmResult & { ok: boolean; reason?: string } {
  const reject = (reason: string) => ({
    state,
    effects: [{ type: "rejected", reason, playerId: event.playerId } as RealmEffect],
    ok: false,
    reason,
  });
  if (state.realm !== "crystal-vault")
    return reject("Power-ups only exist in Crystal Vault Heist.");
  if (!state.playerIds.includes(event.playerId))
    return reject("That player is not in this game.");
  if (state.powerUpCharges[event.playerId] <= 0)
    return reject("No power-up charge — build a streak of 3 to earn one.");

  const next = clone(state);
  const id = event.playerId;
  const effects: RealmEffect[] = [];

  if (event.kind === "shield") {
    if (next.shieldUp[id]) return reject("Your shield is already up.");
    next.powerUpCharges[id] -= 1;
    next.shieldUp[id] = true;
    effects.push(
      { type: "sound", sound: "vault-shield", playerId: id },
      { type: "message", text: "Shield up — the next steal is blocked.", playerId: id }
    );
    return { state: next, effects, ok: true };
  }

  // steal
  const soloPool = next.playerIds.length === 1 && !event.targetId;
  const targetId = event.targetId;
  if (!soloPool) {
    if (!targetId || targetId === id || !next.playerIds.includes(targetId))
      return reject("Pick another player to steal from.");
    if (next.score[targetId] <= 0)
      return reject("That vault is empty — nothing to steal yet.");
  } else if (next.aiVaultPool <= 0) {
    return reject("The AI vault is empty — nothing left to steal.");
  }

  next.powerUpCharges[id] -= 1;
  const shielded = soloPool ? next.aiShieldUp : next.shieldUp[targetId as string];
  if (shielded) {
    if (soloPool) next.aiShieldUp = false;
    else next.shieldUp[targetId as string] = false;
    effects.push(
      { type: "sound", sound: "vault-shield", playerId: targetId },
      { type: "message", text: "Steal blocked by a shield!", playerId: id }
    );
    return { state: next, effects, ok: true };
  }
  const available = soloPool ? next.aiVaultPool : next.score[targetId as string];
  const amount = Math.min(VAULT_STEAL_CAP, available);
  if (soloPool) next.aiVaultPool -= amount;
  else next.score[targetId as string] -= amount;
  next.score[id] += amount;
  effects.push(
    { type: "sound", sound: "vault-steal", playerId: id },
    { type: "points", playerId: id, amount, reason: "Stole from a vault" },
    { type: "message", text: `Stole ${amount} points!`, playerId: id }
  );
  return { state: next, effects, ok: true };
}

// ---------------------------------------------------------------------------
// Dragon's Keep Boss Raid
// ---------------------------------------------------------------------------

function bossAnswer(state: BossState, event: RealmAnswerEvent): RealmResult<BossState> {
  const next = clone(state);
  const booked = bookAnswer(next, event);
  if ("rejected" in booked)
    return { state, effects: [{ type: "rejected", reason: booked.rejected, playerId: event.playerId }] };
  const effects: RealmEffect[] = [];
  const id = event.playerId;

  if (event.correct) {
    const tier = speedTier(event.speedMs);
    const speedDamage = tier === "lightning" ? 30 : tier === "fast" ? 20 : tier === "steady" ? 10 : 0;
    let damage = BOSS_BASE_DAMAGE + speedDamage + Math.min(booked.streak, 10) * 2;
    if (next.enraged) damage = Math.round(damage * 1.25);
    damage = Math.min(damage, next.bossHp);
    next.bossHp -= damage;
    next.damageBy[id] += damage;
    next.score[id] += damage;
    effects.push(
      { type: "sound", sound: "boss-hit", playerId: id },
      { type: "points", playerId: id, amount: damage, reason: "Boss damage" }
    );
    if (next.bossHp <= 0 && next.outcome === "fighting") {
      next.bossHp = 0;
      next.outcome = "won";
      next.finished = true;
      effects.push(
        { type: "sound", sound: "boss-defeated" },
        { type: "message", text: "The dragon is defeated — raid won!" },
        { type: "outcome", outcome: "won" }
      );
      return { state: next, effects };
    }
  } else {
    next.bossRage += 1;
    effects.push({ type: "sound", sound: "wrong", playerId: id });
    if (next.bossRage >= BOSS_RAGE_HEAL_AT) {
      next.bossRage = 0;
      const heal = Math.round(next.bossMaxHp * 0.02);
      next.bossHp = Math.min(next.bossMaxHp, next.bossHp + heal);
      effects.push(
        { type: "sound", sound: "boss-roar" },
        { type: "message", text: "The dragon roars and recovers a little health!" }
      );
    }
  }

  // Enrage / timer pressure: three-quarters of all answers spent
  // and the boss still above a quarter health — damage rises 25%
  // so a comeback stays possible, and the UI can flash the timer.
  const totalAnswers = next.playerIds.length * next.questionCount;
  const spent = next.playerIds.reduce((sum, pid) => sum + next.answered[pid], 0);
  if (
    !next.enraged &&
    spent >= totalAnswers * 0.75 &&
    next.bossHp > next.bossMaxHp * 0.25
  ) {
    next.enraged = true;
    effects.push(
      { type: "sound", sound: "boss-roar" },
      { type: "message", text: "The dragon is enraged — your hits now deal 25% more damage!" }
    );
  }

  maybeFinish(next, effects);
  if (next.finished && next.outcome === "fighting") {
    next.outcome = "lost";
    effects.push(
      { type: "sound", sound: "boss-roar" },
      { type: "message", text: "Out of questions — the dragon survives this time." },
      { type: "outcome", outcome: "lost" }
    );
  }
  return { state: next, effects };
}

/** Win/lose derivation for UI that only has the state. */
export function deriveBossOutcome(state: BossState): "fighting" | "won" | "lost" {
  if (state.bossHp <= 0) return "won";
  const allAnswered = state.playerIds.every(
    (id) => state.answered[id] >= state.questionCount
  );
  return allAnswered ? "lost" : "fighting";
}

// ---------------------------------------------------------------------------
// Cyber Factory Tycoon
// ---------------------------------------------------------------------------

export function tycoonMultiplier(state: TycoonState, playerId: string): number {
  return TYCOON_MULTIPLIERS[clamp(state.multiplierTier[playerId] ?? 0, 0, TYCOON_MULTIPLIERS.length - 1)];
}

/** Next purchase options for the shop UI; cost null = maxed out. */
export function tycoonShop(state: TycoonState, playerId: string) {
  const tier = state.multiplierTier[playerId] ?? 0;
  const level = state.generatorLevel[playerId] ?? 0;
  return {
    multiplier: {
      current: TYCOON_MULTIPLIERS[tier],
      next: tier + 1 < TYCOON_MULTIPLIERS.length ? TYCOON_MULTIPLIERS[tier + 1] : null,
      cost: tier < TYCOON_MULTIPLIER_COSTS.length ? TYCOON_MULTIPLIER_COSTS[tier] : null,
    },
    generator: {
      level,
      payPerQuestion: level * TYCOON_GENERATOR_PAY * tycoonMultiplier(state, playerId),
      cost: level < TYCOON_GENERATOR_COSTS.length ? TYCOON_GENERATOR_COSTS[level] : null,
    },
  };
}

function tycoonAnswer(state: TycoonState, event: RealmAnswerEvent): RealmResult<TycoonState> {
  const next = clone(state);
  const booked = bookAnswer(next, event);
  if ("rejected" in booked)
    return { state, effects: [{ type: "rejected", reason: booked.rejected, playerId: event.playerId }] };
  const effects: RealmEffect[] = [];
  const id = event.playerId;
  if (event.correct) {
    const tier = speedTier(event.speedMs);
    const speedCoins = tier === "lightning" ? 20 : tier === "fast" ? 12 : tier === "steady" ? 6 : 0;
    const earned = scaled(next, (20 + speedCoins) * tycoonMultiplier(next, id));
    next.coins[id] += earned;
    next.score[id] += earned;
    effects.push(
      { type: "sound", sound: "correct", playerId: id },
      { type: "points", playerId: id, amount: earned, reason: "Coins earned" }
    );
    void booked;
  } else {
    effects.push({ type: "sound", sound: "wrong", playerId: id });
  }
  maybeFinish(next, effects);
  return { state: next, effects };
}

export type TycoonPurchaseEvent = {
  playerId: string;
  item: "multiplier" | "generator";
};

/** Buy an upgrade with coins. Insufficient funds / maxed tiers are
 *  plain rejections — coins and score are untouched. */
export function applyRealmPurchase(
  state: RealmState,
  event: TycoonPurchaseEvent
): RealmResult & { ok: boolean; reason?: string } {
  const reject = (reason: string) => ({
    state,
    effects: [{ type: "rejected", reason, playerId: event.playerId } as RealmEffect],
    ok: false,
    reason,
  });
  if (state.realm !== "cyber-factory")
    return reject("Upgrades only exist in Cyber Factory Tycoon.");
  if (!state.playerIds.includes(event.playerId))
    return reject("That player is not in this game.");
  const shop = tycoonShop(state, event.playerId);
  const cost = event.item === "multiplier" ? shop.multiplier.cost : shop.generator.cost;
  if (cost === null)
    return reject(
      event.item === "multiplier"
        ? "Your multiplier is already at its highest tier."
        : "Your generators are already at their highest level."
    );
  if (state.coins[event.playerId] < cost)
    return reject(
      `Not enough coins — that costs ${cost} and you have ${state.coins[event.playerId]}.`
    );

  const next = clone(state);
  const id = event.playerId;
  next.coins[id] -= cost;
  if (event.item === "multiplier") next.multiplierTier[id] += 1;
  else next.generatorLevel[id] += 1;
  return {
    state: next,
    effects: [
      { type: "sound", sound: "factory-purchase", playerId: id },
      {
        type: "message",
        text:
          event.item === "multiplier"
            ? `Multiplier upgraded to x${tycoonMultiplier(next, id)}!`
            : `Generator level ${next.generatorLevel[id]} online!`,
        playerId: id,
      },
    ],
    ok: true,
  };
}

/**
 * Passive generator payout, once per question. Call for every
 * player (omit playerId) or one player as their question ends.
 * Deterministic; a player with no generators gains nothing.
 */
export function applyRealmTick(
  state: RealmState,
  event: { playerId?: string } = {}
): RealmResult {
  if (state.realm !== "cyber-factory" || state.finished)
    return { state, effects: [] };
  const ids = event.playerId ? [event.playerId] : state.playerIds;
  const next = clone(state);
  const effects: RealmEffect[] = [];
  for (const id of ids) {
    if (!next.playerIds.includes(id)) continue;
    const pay = scaled(
      next,
      next.generatorLevel[id] * TYCOON_GENERATOR_PAY * tycoonMultiplier(next, id)
    );
    if (pay > 0) {
      next.coins[id] += pay;
      next.score[id] += pay;
      effects.push({ type: "points", playerId: id, amount: pay, reason: "Generator payout" });
    }
  }
  if (effects.length > 0)
    effects.unshift({ type: "sound", sound: "factory-hum" });
  return { state: next, effects };
}

// ---------------------------------------------------------------------------
// Magma Climb
// ---------------------------------------------------------------------------

function raceAnswer(state: RaceState, event: RealmAnswerEvent): RealmResult<RaceState> {
  const next = clone(state);
  const booked = bookAnswer(next, event);
  if ("rejected" in booked)
    return { state, effects: [{ type: "rejected", reason: booked.rejected, playerId: event.playerId }] };
  const effects: RealmEffect[] = [];
  const id = event.playerId;

  if (event.correct) {
    const tier = speedTier(event.speedMs);
    const speedAdvance = tier === "lightning" ? 6 : tier === "fast" ? 4 : tier === "steady" ? 2 : 0;
    let advance = 10 + speedAdvance + Math.min(booked.streak, 5);
    if (next.recovering[id]) {
      advance += RACE_RECOVERY_BOOST;
      next.recovering[id] = false;
      effects.push(
        { type: "sound", sound: "race-boost", playerId: id },
        { type: "message", text: "Recovery boost!", playerId: id }
      );
    } else {
      effects.push({ type: "sound", sound: "correct", playerId: id });
    }
    next.position[id] = Math.min(next.trackLength, next.position[id] + advance);
    if (next.position[id] >= next.trackLength && !next.finishOrder.includes(id)) {
      next.finishOrder.push(id);
      effects.push(
        { type: "sound", sound: "race-finish", playerId: id },
        { type: "message", text: "Reached the summit!", playerId: id }
      );
    }
  } else if (next.recovering[id]) {
    // Second miss in a row: slip back down, recovery ends.
    next.recovering[id] = false;
    next.position[id] = Math.max(0, next.position[id] - RACE_SLIP_BACK);
    effects.push(
      { type: "sound", sound: "race-slip", playerId: id },
      { type: "message", text: "Slipped back down the volcano!", playerId: id }
    );
  } else {
    next.recovering[id] = true;
    effects.push(
      { type: "sound", sound: "wrong", playerId: id },
      {
        type: "message",
        text: "Recovery challenge — answer the next one right for a boost!",
        playerId: id,
      }
    );
  }
  next.score[id] = next.position[id];

  // Solo AI racer advances on every question the player answers,
  // a touch faster when the player misses — a real opponent, not a
  // rubber band: its pace never reads the player's position.
  if (next.aiPosition >= 0) {
    next.aiPosition = Math.min(
      next.trackLength,
      next.aiPosition + RACE_AI_ADVANCE + (event.correct ? 0 : 2)
    );
  }

  const everyoneHome = next.playerIds.every((pid) =>
    next.finishOrder.includes(pid)
  );
  if (everyoneHome && !next.finished) {
    next.finished = true;
    effects.push({ type: "outcome", outcome: "finished" });
  }
  maybeFinish(next, effects);
  return { state: next, effects };
}

/** Race winner: first finisher, else highest position (ties keep
 *  player order). Null while nobody has moved. Solo: "ai" can win. */
export function deriveRaceWinner(state: RaceState): string | null {
  if (state.finishOrder.length > 0) return state.finishOrder[0];
  let best: string | null = null;
  let bestPos = 0;
  for (const id of state.playerIds) {
    if (state.position[id] > bestPos) {
      best = id;
      bestPos = state.position[id];
    }
  }
  if (state.aiPosition > bestPos) return "ai";
  return best;
}

// ---------------------------------------------------------------------------
// Dispatch + leaderboard
// ---------------------------------------------------------------------------

/** Apply one answer event to any realm state. */
export function applyRealmAnswer(
  state: RealmState,
  event: RealmAnswerEvent
): RealmResult {
  switch (state.realm) {
    case "crystal-vault":
      return vaultAnswer(state, event);
    case "dragons-keep":
      return bossAnswer(state, event);
    case "cyber-factory":
      return tycoonAnswer(state, event);
    case "magma-climb":
      return raceAnswer(state, event);
  }
}

export type RealmLeaderboardRow = { playerId: string; rank: number; score: number };

/** Full leaderboard, score descending, ties keep player order. */
export function realmLeaderboard(state: RealmState): RealmLeaderboardRow[] {
  return state.playerIds
    .map((playerId, order) => ({ playerId, score: state.score[playerId] ?? 0, order }))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((row, i) => ({ playerId: row.playerId, rank: i + 1, score: row.score }));
}

/**
 * F3 classroom render window: top-N rows plus the current player's
 * own row when they are outside the top N, so a 30+ player stage
 * renders ~11 rows instead of 40 and never churns the full list.
 */
export function realmLeaderboardWindow(
  state: RealmState,
  currentPlayerId: string | undefined,
  topN = 10
): { rows: RealmLeaderboardRow[]; ownRank: number | null; total: number } {
  const board = realmLeaderboard(state);
  const rows = board.slice(0, Math.max(1, topN));
  const own = currentPlayerId
    ? board.find((r) => r.playerId === currentPlayerId)
    : undefined;
  if (own && !rows.some((r) => r.playerId === own.playerId)) rows.push(own);
  return { rows, ownRank: own ? own.rank : null, total: board.length };
}
