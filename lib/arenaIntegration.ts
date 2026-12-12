/**
 * Battle Arena integration core — Wave 43 Jobs D3 + K + S + F.
 *
 * The pure glue between the cores that already exist:
 *  - D1 live rooms (lib/arenaRoom.ts + arenaRoomClient.ts): bands,
 *    pacing, snapshots, the opaque `realmState` slot.
 *  - D2 realms (lib/arenaRealms.ts): the four mechanics + reducers.
 *  - S game spec (lib/arenaGameSpec.ts): realm choice IS a spec
 *    (specForRealm), concept choice locks a blueprint; both pass
 *    assertArenaLaunch before anything launches.
 *  - K Royale (lib/arenaRoyale.ts): host-authoritative state carried
 *    in the same opaque room slot.
 *
 * Everything here is pure and JSON-only so the host can sync it
 * through the room's `realm-state` action (version-checked) and
 * every client renders the identical state. No React, no fetch,
 * no Date.now() — timestamps arrive on events.
 *
 * Host-authoritative model (documented honestly):
 *  - The room server scores answers (keys never leave it) and owns
 *    phases/timers/leaderboard. It does NOT interpret realmState.
 *  - Each player's own answer event comes back in their answer
 *    response; non-hosts broadcast that event to the host over a
 *    Supabase broadcast channel (components/ArenaLiveRoom.tsx).
 *  - The HOST applies applyRealmAnswer / answerRoyale per event
 *    (deduped by appliedKeys, so a resend never double-counts) and
 *    syncs the envelope via realm-state with expectedVersion.
 *  - If a broadcast is missed (host tab asleep), the host reconciles
 *    at reveal from leaderboard score deltas: points > 0 means the
 *    answer was correct, and the speed bonus encodes an approximate
 *    speed. Reconciled events are marked in appliedKeys exactly like
 *    broadcast ones, so the two paths can never double-apply.
 *  - Power-up / purchase / cheer requests from non-hosts travel the
 *    same broadcast channel; the host validates them through the D2
 *    / K reducers (charges, coins, hearts, rate limits) before
 *    syncing. A client can never grant itself anything.
 */
import {
  bandPacing,
  formatArenaCode,
  parseArenaCode,
  type ArenaPlayerBand,
  type ArenaRoomSnapshot,
} from "./arenaRoom";
import {
  REALM_BY_ID,
  REALM_PACING,
  applyRealmAnswer,
  applyRealmPowerUp,
  applyRealmPurchase,
  applyRealmTick,
  createRealmState,
  isRealmId,
  validateRealmQuestionCount,
  type RealmBand,
  type RealmId,
  type RealmState,
  type TycoonPurchaseEvent,
  type VaultPowerUpEvent,
} from "./arenaRealms";
import {
  assertArenaLaunch,
  realmIdForSpec,
  specForRealm,
  type ArenaFlavorText,
  type BattleArenaGameSpec,
} from "./arenaGameSpec";
import {
  answerRoyale,
  cheerRoyale,
  createRoyale,
  deserializeRoyaleState,
  endRoyale,
  joinRoyale,
  serializeRoyaleState,
  setRoyalePacing,
  startRoyale,
  type RoyaleState,
} from "./arenaRoyale";

// ---------------------------------------------------------------------------
// Creation flow step 1: "How many people are playing?"
// ---------------------------------------------------------------------------

export type ArenaSubMode =
  | "solo-ai-boss"
  | "solo-speed-run"
  | "duo-relay"
  | "duo-duel"
  | "group"
  | "classroom";

export type ArenaBandOption = {
  band: ArenaPlayerBand;
  label: string;
  playersLabel: string;
  blurb: string;
  subModes: Array<{ id: ArenaSubMode; label: string; blurb: string }>;
};

/** The ONE clear first step (replaces the old 1/2/3/4 ask). */
export const ARENA_BAND_OPTIONS: readonly ArenaBandOption[] = [
  {
    band: "solo",
    label: "Solo",
    playersLabel: "Just me",
    blurb: "Play on this device against the realm itself.",
    subModes: [
      {
        id: "solo-ai-boss",
        label: "AI Boss",
        blurb: "Face the dragon — every correct answer damages the boss.",
      },
      {
        id: "solo-speed-run",
        label: "Speed Run",
        blurb: "A faster clock. Fast correct answers earn the most.",
      },
    ],
  },
  {
    band: "duo",
    label: "Duo",
    playersLabel: "2 players",
    blurb: "Two devices, one code — or pass this device in classic modes.",
    subModes: [
      {
        id: "duo-relay",
        label: "Relay",
        blurb: "One team score: both players' points add together.",
      },
      {
        id: "duo-duel",
        label: "Duel",
        blurb: "Head-to-head: highest score wins.",
      },
    ],
  },
  {
    band: "group",
    label: "Small Group",
    playersLabel: "3–6 players",
    blurb: "Friends join with the battle code on their own devices.",
    subModes: [
      {
        id: "group",
        label: "Small Group",
        blurb: "Everyone answers every question, live leaderboard.",
      },
    ],
  },
  {
    band: "classroom",
    label: "Full Classroom",
    playersLabel: "7–40+ players",
    blurb: "Projector pacing and a compact multi-column leaderboard.",
    subModes: [
      {
        id: "classroom",
        label: "Full Classroom",
        blurb: "Built for a whole class answering at once.",
      },
    ],
  },
];

export function isArenaSubMode(v: unknown): v is ArenaSubMode {
  return (
    v === "solo-ai-boss" ||
    v === "solo-speed-run" ||
    v === "duo-relay" ||
    v === "duo-duel" ||
    v === "group" ||
    v === "classroom"
  );
}

export function bandForSubMode(subMode: ArenaSubMode): ArenaPlayerBand {
  switch (subMode) {
    case "solo-ai-boss":
    case "solo-speed-run":
      return "solo";
    case "duo-relay":
    case "duo-duel":
      return "duo";
    case "group":
      return "group";
    case "classroom":
      return "classroom";
  }
}

/** Room band -> D2 realm band (the two cores name the group band
 *  differently; this is the single translation point). */
export function realmBandForBand(band: ArenaPlayerBand): RealmBand {
  return band === "group" ? "small-group" : band;
}

/** Band -> the classic BattleArena mode, so old modes keep working
 *  exactly as before when a classic game is built instead. */
export function oldModeForBand(
  band: ArenaPlayerBand
): "1 Player" | "2 Player Local" | "Multiplayer" {
  if (band === "solo") return "1 Player";
  if (band === "duo") return "2 Player Local";
  return "Multiplayer";
}

/** Representative player count threaded into generation (the game is
 *  written for about this many players) and classic local arrays. */
export function generationPlayerCount(band: ArenaPlayerBand): number {
  switch (band) {
    case "solo":
      return 1;
    case "duo":
      return 2;
    case "group":
      return 4;
    case "classroom":
      return 30;
  }
}

export type ArenaBandPacingView = {
  questionSeconds: number;
  leaderboardLayout: "solo" | "head-to-head" | "grid" | "compact-multi-column";
  leaderboardColumns: number;
  leaderboardMaxRows: number;
  maxPlayers: number;
};

/**
 * Pacing + leaderboard layout for a band/sub-mode, composed from the
 * two cores (REALM_PACING seconds, room bandPacing layout) so the
 * creation flow, the room settings, and the stage never disagree.
 * Speed Run tightens the solo clock; everything else is the realm
 * pacing table.
 */
export function pacingForBand(
  band: ArenaPlayerBand,
  subMode?: ArenaSubMode
): ArenaBandPacingView {
  const realm = REALM_PACING[realmBandForBand(band)];
  const room = bandPacing(band);
  const questionSeconds =
    subMode === "solo-speed-run"
      ? Math.max(10, realm.secondsPerQuestion - 5)
      : realm.secondsPerQuestion;
  return {
    questionSeconds,
    leaderboardLayout:
      band === "solo"
        ? "solo"
        : band === "duo"
          ? "head-to-head"
          : band === "group"
            ? "grid"
            : "compact-multi-column",
    leaderboardColumns: room.leaderboardColumns,
    leaderboardMaxRows: room.leaderboardMaxRows,
    maxPlayers: room.maxPlayers,
  };
}

/** Step 2 of the creation flow: 10–100 for realm/live games. The
 *  classic modes keep their own 1–100 picker untouched. */
export function validateLiveQuestionCount(
  value: unknown
): { count: number } | { error: string } {
  return validateRealmQuestionCount(value);
}

// ---------------------------------------------------------------------------
// Questions + spec gate (S unification)
// ---------------------------------------------------------------------------

export type ArenaLiveQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  points?: number;
};

const clampText = (s: string, max: number) =>
  s.trim().length > max ? s.trim().slice(0, max).trim() : s.trim();

/**
 * Normalise generated questions into the strict spec shape (exactly
 * the fields ArenaSpecQuestionSchema allows, lengths inside its
 * bounds). Option text and the correct answer are clamped the same
 * way so the key still matches an option. Questions that cannot be
 * made spec-shaped (not 4 options, duplicate options) are returned
 * as-is for the gate to reject honestly — never silently rewritten
 * into a different question.
 */
export function specQuestionsFromLive(questions: ArenaLiveQuestion[]) {
  return questions.map((q) => {
    const options = q.options.map((o) => clampText(o, 300));
    const correct = clampText(q.correctAnswer, 300);
    const explanation = clampText(q.explanation || "", 600);
    return {
      question: clampText(q.question, 600),
      options,
      correctAnswer: correct,
      explanation:
        explanation.length >= 4
          ? explanation
          : "See the correct answer above.",
      points: Math.min(
        500,
        Math.max(100, Math.round(q.points ?? 200) || 200)
      ),
    };
  });
}

/**
 * Flavour for a realm-picked game, derived from the realm's REAL
 * mechanics (the D2 catalog) and the generated game's title — the
 * shop/power-up names describe effects that genuinely exist in the
 * realm reducers (steal/shield charges, multiplier/generator tiers,
 * boss damage, climb boost). This is the caller-supplied flavour
 * specForRealm requires; it is never a generic substitute for a
 * brainstormed blueprint (that path keeps its AI flavour).
 */
export function realmFlavorText(
  realm: RealmId,
  gameTitle: string
): ArenaFlavorText {
  const catalog = REALM_BY_ID[realm];
  const title = clampText(gameTitle || catalog.name, 40);
  const byRealm: Record<RealmId, ArenaFlavorText> = {
    "crystal-vault": {
      currencyName: "Vault Gems",
      shopUpgrades: [
        { name: "Gem Magnet", description: "Fast answers earn extra gems toward the next vault crack.", cost: 100, effect: "currency_generator", magnitude: 2 },
        { name: "Vault Shield", description: "Blocks one steal from a rival vault raider.", cost: 150, effect: "shield", magnitude: 1 },
        { name: "Crack Amplifier", description: "Vault cracks pay out a bigger bonus.", cost: 300, effect: "score_multiplier", magnitude: 2 },
        { name: "Steal Guard", description: "A raised shield also guards your gems.", cost: 200, effect: "steal_guard", magnitude: 1 },
      ],
      powerUps: [
        { name: "Vault Steal", description: "Steal points from a rival's vault.", kind: "steal_currency" },
        { name: "Raise Shield", description: "Block the next steal aimed at you.", kind: "shield" },
        { name: "Gem Surge", description: "Your next correct answer pays double.", kind: "double_points" },
      ],
      announcerCallouts: [
        `${title} — the vault is glittering!`,
        "A streak earns a power-up charge!",
        "Ten gems cracks a vault wide open!",
      ],
    },
    "dragons-keep": {
      currencyName: "Dragon Damage",
      shopUpgrades: [
        { name: "Dragonslayer Blade", description: "Correct answers deal extra boss damage.", cost: 300, effect: "boss_damage", magnitude: 2 },
        { name: "Keep Shield", description: "Blunts the dragon's rage heal.", cost: 200, effect: "shield", magnitude: 1 },
        { name: "Raid Banner", description: "Streaks hit the dragon even harder.", cost: 250, effect: "score_multiplier", magnitude: 2 },
        { name: "Siege Clock", description: "More time on every question.", cost: 150, effect: "extra_time", magnitude: 5 },
      ],
      powerUps: [
        { name: "Heavy Strike", description: "Your next hit deals bonus boss damage.", kind: "boss_damage" },
        { name: "Raid Shield", description: "Block the dragon's next recovery.", kind: "shield" },
        { name: "Fury Surge", description: "Your next correct answer pays double.", kind: "double_points" },
      ],
      announcerCallouts: [
        `${title} — the dragon is awake!`,
        "Every correct answer wounds the boss!",
        "Empty the HP bar before the questions run out!",
      ],
    },
    "cyber-factory": {
      currencyName: "Factory Coins",
      shopUpgrades: [
        { name: "Multiplier Tier", description: "Correct answers earn more coins.", cost: 100, effect: "score_multiplier", magnitude: 2 },
        { name: "Auto Generator", description: "Pays coins on every question.", cost: 60, effect: "currency_generator", magnitude: 1 },
        { name: "Overclock", description: "Generators pay out faster.", cost: 250, effect: "currency_generator", magnitude: 3 },
        { name: "Factory Shield", description: "Protects your coin stockpile.", cost: 200, effect: "shield", magnitude: 1 },
      ],
      powerUps: [
        { name: "Coin Surge", description: "Your next correct answer pays double coins.", kind: "double_points" },
        { name: "Coin Snatch", description: "Steal coins from a rival factory.", kind: "steal_currency" },
        { name: "Production Freeze", description: "Freeze a rival's timer for a few seconds.", kind: "freeze_timer" },
      ],
      announcerCallouts: [
        `${title} — the factory floor is humming!`,
        "Spend coins on multipliers and generators!",
        "The best factory wins, not just the fastest finger!",
      ],
    },
    "magma-climb": {
      currencyName: "Climb Height",
      shopUpgrades: [
        { name: "Summit Boots", description: "Correct answers climb higher.", cost: 200, effect: "climb_boost", magnitude: 2 },
        { name: "Lava Shield", description: "A slip back down is blocked once.", cost: 200, effect: "shield", magnitude: 1 },
        { name: "Thermal Boost", description: "Recovery answers launch you further.", cost: 250, effect: "climb_boost", magnitude: 3 },
        { name: "Climb Clock", description: "More time on every question.", cost: 150, effect: "extra_time", magnitude: 5 },
      ],
      powerUps: [
        { name: "Summit Surge", description: "Your next correct answer climbs double.", kind: "double_points" },
        { name: "Position Swap", description: "Swap places with the climber ahead.", kind: "swap_positions" },
        { name: "Lava Guard", description: "Block your next slip down the volcano.", kind: "shield" },
      ],
      announcerCallouts: [
        `${title} — the volcano is rumbling!`,
        "Streaks boost your climb speed!",
        "Miss once, then recover with a boost!",
      ],
    },
  };
  return byRealm[realm];
}

export function realmIdeaId(realm: RealmId): string {
  return `realm-${realm}`;
}

/**
 * Realm choice -> strict spec -> assertArenaLaunch gate. The realm
 * game launches only when the spec's ideaId is the picked realm and
 * the question count is exactly the requested 10–100.
 */
export function buildRealmSpec(args: {
  realm: RealmId;
  title: string;
  questions: ArenaLiveQuestion[];
  requestedCount: number;
}): { ok: true; spec: BattleArenaGameSpec } | { ok: false; error: string } {
  const catalog = REALM_BY_ID[args.realm];
  const rawTitle = clampText(args.title || catalog.name, 60) || catalog.name;
  const skeleton = specForRealm(args.realm, {
    ideaId: realmIdeaId(args.realm),
    title: rawTitle.includes(catalog.name)
      ? rawTitle
      : clampText(`${catalog.name}: ${rawTitle}`, 60),
    customFlavorText: realmFlavorText(args.realm, args.title),
    winCondition: clampText(catalog.howItPlays, 240),
  });
  const gate = assertArenaLaunch(
    { ...skeleton, questionsArray: specQuestionsFromLive(args.questions) },
    { selectedIdeaId: realmIdeaId(args.realm), requestedCount: args.requestedCount }
  );
  return gate.ok ? { ok: true, spec: gate.spec } : { ok: false, error: gate.error };
}

/**
 * Wave 43.1: where a finished creation flow goes. A Realm Idea pick
 * ALWAYS builds that realm directly from generated questions + the
 * realm's built-in blueprint flavour (realmFlavorText) — it must
 * never depend on brainstorm concepts succeeding, whatever entry
 * opened the flow (the main create entry opens it as "concepts",
 * which used to swallow the realm pick and dead-end on the
 * concepts provider error). Only an explicit brainstorm choice
 * goes through concepts.
 */
export function creationRoute(
  choice: { brainstorm?: boolean; realm?: unknown },
  pendingKind: string
): "realm" | "concepts" {
  void pendingKind;
  return choice.realm && !choice.brainstorm ? "realm" : "concepts";
}

export type SoloShopEffect =
  | "hint"
  | "extra-time"
  | "streak-shield"
  | "second-chance"
  | "bonus-points";
export type SoloShopItem = {
  name: string;
  description: string;
  cost: number;
  effect: SoloShopEffect;
  effectLabel: string;
};

/**
 * Wave 43.2 — shop label/effect alignment. The solo shop used to
 * keep each themed upgrade's name + description but assign effects
 * by INDEX (hint, extra-time, shield, second-chance), so e.g.
 * "Gem Magnet — +50% gems this question" actually removed two
 * wrong answers. Now every item is derived from the upgrade's
 * declared spec effect, the description IS the exact effect text,
 * and the themed name is kept only when it semantically matches
 * that effect (otherwise the plain effect name is used). Label,
 * description, and actual behaviour can never disagree.
 */
const SOLO_EFFECT_LABEL: Record<SoloShopEffect, string> = {
  hint: "Removes two wrong answers on this question",
  "extra-time": "Adds 15 seconds to this question",
  "streak-shield": "Your streak survives your next miss",
  "second-chance": "A wrong pick once doesn't lock — try again",
  "bonus-points": "+50% points on your next correct answer",
};

const SOLO_EFFECT_NAME: Record<SoloShopEffect, string> = {
  hint: "Hint Reveal",
  "extra-time": "Extra Time",
  "streak-shield": "Streak Shield",
  "second-chance": "Second Chance",
  "bonus-points": "Points Boost",
};

/** Spec upgrade effect -> the real solo-wrapper effect it performs. */
function soloEffectForSpecEffect(specEffect: string): SoloShopEffect {
  switch (specEffect) {
    case "extra_time":
      return "extra-time";
    case "shield":
    case "steal_guard":
      return "streak-shield";
    case "score_multiplier":
    case "currency_generator":
    case "boss_damage":
    case "climb_boost":
      return "bonus-points";
    default:
      return "hint";
  }
}

/** Themed names that honestly describe each solo effect. */
const SOLO_NAME_MATCH: Record<SoloShopEffect, RegExp> = {
  hint: /hint|reveal|clue|insight/i,
  "extra-time": /clock|time|hourglass|sand/i,
  "streak-shield": /shield|guard|armor|armour|barrier/i,
  "second-chance": /second|retry|revive|phoenix/i,
  "bonus-points":
    /magnet|amplifier|multiplier|generator|overclock|blade|banner|boost|boots|surge|gem|coin|damage/i,
};

/**
 * Solo realm shop: the spec's themed shop upgrades, each mapped by
 * its declared effect to a real wrapper-level effect, bought with
 * realm points earned from score gains. Falls back to the realm
 * blueprint flavour when no spec flavour exists. Duplicate effects
 * are de-duplicated (first wins) and the shop is topped up with
 * plainly-named hint/second-chance items so there are always
 * distinct, honestly-labelled choices.
 */
export function soloShopItems(
  spec: BattleArenaGameSpec | null | undefined,
  realm: RealmId
): SoloShopItem[] {
  const upgrades =
    spec?.customFlavorText?.shopUpgrades?.length
      ? spec.customFlavorText.shopUpgrades
      : realmFlavorText(realm, REALM_BY_ID[realm].name).shopUpgrades;
  const items: SoloShopItem[] = [];
  const used = new Set<SoloShopEffect>();
  for (const u of upgrades) {
    if (items.length >= 4) break;
    const effect = soloEffectForSpecEffect(u.effect);
    if (used.has(effect)) continue;
    used.add(effect);
    const label = SOLO_EFFECT_LABEL[effect];
    items.push({
      name: SOLO_NAME_MATCH[effect].test(u.name)
        ? u.name
        : SOLO_EFFECT_NAME[effect],
      description: label,
      cost: Math.max(10, Math.round(u.cost) || 100),
      effect,
      effectLabel: label,
    });
  }
  for (const effect of ["hint", "second-chance"] as SoloShopEffect[]) {
    if (items.length >= 4) break;
    if (used.has(effect)) continue;
    used.add(effect);
    items.push({
      name: SOLO_EFFECT_NAME[effect],
      description: SOLO_EFFECT_LABEL[effect],
      cost: 100,
      effect,
      effectLabel: SOLO_EFFECT_LABEL[effect],
    });
  }
  return items;
}

export function soloShopCurrencyName(
  spec: BattleArenaGameSpec | null | undefined,
  realm: RealmId
): string {
  return (
    spec?.customFlavorText?.currencyName ||
    realmFlavorText(realm, REALM_BY_ID[realm].name).currencyName
  );
}

/** Which realm a locked concept spec plays as (S -> D2 adapter). */
export function realmForConceptSpec(
  spec: Pick<BattleArenaGameSpec, "mechanicType" | "environmentTheme">
): RealmId {
  return realmIdForSpec(spec);
}

// ---------------------------------------------------------------------------
// Join codes / links (landing + lobby + pinned corner)
// ---------------------------------------------------------------------------

/** Join link for QR + Copy Join Link. `?arena=ARENA-XXXXXX` is read
 *  by the Arena landing on mount; the legacy `?join=` lobby link is
 *  left exactly as it was. */
export function arenaJoinUrl(origin: string, displayCode: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}/?arena=${encodeURIComponent(displayCode)}`;
}

/**
 * Parse a battle code out of anything a player might paste or scan:
 * "ARENA-ABC234", "arena abc234", a bare 6-char code, or a join URL
 * carrying ?arena= / ?join= / ?code=. Returns the bare code the
 * room API accepts, or null when there is no code in the text.
 */
export function parseBattleCodeInput(input: unknown): string | null {
  if (typeof input !== "string" || !input.trim()) return null;
  const raw = input.trim();
  try {
    const url = new URL(raw);
    const fromQuery =
      url.searchParams.get("arena") ??
      url.searchParams.get("join") ??
      url.searchParams.get("code");
    if (fromQuery) return parseArenaCode(fromQuery);
    if (/^https?:$/i.test(url.protocol)) return null;
  } catch {
    // Not a URL — fall through to plain-code parsing.
  }
  return parseArenaCode(raw);
}

export function displayBattleCode(code: string): string {
  return formatArenaCode(code);
}

// ---------------------------------------------------------------------------
// The synced envelope (room realmState slot)
// ---------------------------------------------------------------------------

export type ArenaSpecSkeletonView = {
  ideaId: string;
  title: string;
  environmentTheme: string;
  mechanicType: string;
  winCondition: string;
  currencyName: string;
};

export type ArenaLiveEnvelope = {
  v: 1;
  kind: "realm" | "royale";
  band: ArenaPlayerBand;
  subMode: ArenaSubMode;
  realm: RealmId;
  title: string;
  /** Spec identity only — NEVER questions or answer keys. */
  spec: ArenaSpecSkeletonView | null;
  /** D2 realm state (kind=realm), null until the host starts. */
  realmState: RealmState | null;
  /** K Royale state, serialized (kind=royale). */
  royale: string | null;
  /** Dedupe keys for applied answer/request events: "a:<player>:<q>"
   *  for answers, "r:<requestId>" for power-up/purchase/cheer. */
  appliedKeys: string[];
  /** Leaderboard scores at the last reveal reconciliation, so the
   *  next reveal can derive who answered correctly from deltas. */
  reconciledScores: Record<string, number>;
  /** Highest question index already reconciled at reveal. */
  reconciledQuestion: number;
};

export function specSkeletonView(
  spec: BattleArenaGameSpec | null | undefined
): ArenaSpecSkeletonView | null {
  if (!spec) return null;
  return {
    ideaId: spec.ideaId,
    title: spec.title,
    environmentTheme: spec.environmentTheme,
    mechanicType: spec.mechanicType,
    winCondition: spec.winCondition,
    currencyName: spec.customFlavorText.currencyName,
  };
}

export function createEnvelope(args: {
  kind: "realm" | "royale";
  band: ArenaPlayerBand;
  subMode: ArenaSubMode;
  realm: RealmId;
  title: string;
  spec?: BattleArenaGameSpec | null;
}): ArenaLiveEnvelope {
  return {
    v: 1,
    kind: args.kind,
    band: args.band,
    subMode: args.subMode,
    realm: args.realm,
    title: args.title,
    spec: specSkeletonView(args.spec),
    realmState: null,
    royale: null,
    appliedKeys: [],
    reconciledScores: {},
    reconciledQuestion: -1,
  };
}

/** Parse the opaque room slot. Anything unrecognisable returns null
 *  (a plain room with no envelope renders the classic live game). */
export function parseEnvelope(raw: unknown): ArenaLiveEnvelope | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1) return null;
  if (r.kind !== "realm" && r.kind !== "royale") return null;
  if (!isRealmId(r.realm)) return null;
  const band = r.band;
  if (
    band !== "solo" && band !== "duo" && band !== "group" && band !== "classroom"
  )
    return null;
  const subMode = isArenaSubMode(r.subMode) ? r.subMode : "group";
  const realmState =
    r.realmState && typeof r.realmState === "object"
      ? (r.realmState as RealmState)
      : null;
  if (realmState && !isRealmId(realmState.realm)) return null;
  return {
    v: 1,
    kind: r.kind,
    band,
    subMode,
    realm: r.realm,
    title: typeof r.title === "string" ? r.title : "",
    spec:
      r.spec && typeof r.spec === "object"
        ? (r.spec as ArenaSpecSkeletonView)
        : null,
    realmState,
    royale: typeof r.royale === "string" ? r.royale : null,
    appliedKeys: Array.isArray(r.appliedKeys)
      ? r.appliedKeys.filter((k): k is string => typeof k === "string")
      : [],
    reconciledScores:
      r.reconciledScores && typeof r.reconciledScores === "object"
        ? (r.reconciledScores as Record<string, number>)
        : {},
    reconciledQuestion:
      typeof r.reconciledQuestion === "number" ? r.reconciledQuestion : -1,
  };
}

export function envelopeToRoomState(
  envelope: ArenaLiveEnvelope
): Record<string, unknown> {
  return JSON.parse(JSON.stringify(envelope)) as Record<string, unknown>;
}

const answerKey = (playerId: string, questionIndex: number) =>
  `a:${playerId}:${questionIndex}`;
const requestKey = (requestId: string) => `r:${requestId}`;

// ---------------------------------------------------------------------------
// Realm state: start, late-join add, host answer application
// ---------------------------------------------------------------------------

/** Host start: build the D2 state for the lobby roster. */
export function startRealmEnvelope(
  envelope: ArenaLiveEnvelope,
  playerIds: string[],
  questionCount: number
): ArenaLiveEnvelope {
  const ids = [...new Set(playerIds.filter(Boolean))];
  return {
    ...envelope,
    realmState: createRealmState(
      envelope.realm,
      ids,
      questionCount,
      realmBandForBand(envelope.band)
    ),
    appliedKeys: [],
    reconciledScores: Object.fromEntries(ids.map((id) => [id, 0])),
    reconciledQuestion: -1,
  };
}

const REALM_RECORD_FIELDS: Record<string, string[]> = {
  "crystal-vault": ["gemsTotal", "vaultsCracked", "powerUpCharges", "shieldUp"],
  "dragons-keep": ["damageBy"],
  "cyber-factory": ["coins", "multiplierTier", "generatorLevel"],
  "magma-climb": ["position", "recovering"],
};

/**
 * A late joiner enters the realm state with fresh records (score 0,
 * current question ahead of them). Shared totals (boss HP, track
 * length) do not rescale mid-game — that is stated in the docs.
 * Returns the same state when the player is already in.
 */
export function addRealmPlayer(
  state: RealmState,
  playerId: string
): RealmState {
  if (!playerId || state.playerIds.includes(playerId)) return state;
  const next = JSON.parse(JSON.stringify(state)) as RealmState &
    Record<string, unknown>;
  next.playerIds = [...state.playerIds, playerId];
  const baseDefaults: Record<string, unknown> = {
    score: 0,
    answered: 0,
    correctCount: 0,
    streak: 0,
    gemsTotal: 0,
    vaultsCracked: 0,
    powerUpCharges: 0,
    shieldUp: false,
    damageBy: 0,
    coins: 25,
    multiplierTier: 0,
    generatorLevel: 0,
    position: 0,
    recovering: false,
  };
  for (const field of [
    "score",
    "answered",
    "correctCount",
    "streak",
    ...(REALM_RECORD_FIELDS[state.realm] ?? []),
  ]) {
    const record = next[field] as Record<string, unknown>;
    if (record && typeof record === "object" && !(playerId in record)) {
      record[playerId] = baseDefaults[field] ?? 0;
    }
  }
  // Solo AI opponents switch off once a second human is in.
  if (next.realm === "magma-climb") next.aiPosition = -1;
  return next as RealmState;
}

export type HostAnswerEvent = {
  playerId: string;
  questionIndex: number;
  correct: boolean;
  speedMs?: number;
  streak?: number;
  points?: number;
};

/**
 * Host applies one player's answer event to the envelope. Deduped
 * by (player, question): a broadcast resend, the host's own event,
 * and reveal reconciliation all funnel through here and only the
 * first lands. Tycoon generator payout ticks once per applied
 * answer for that player (their question ended).
 */
export function applyHostAnswer(
  envelope: ArenaLiveEnvelope,
  event: HostAnswerEvent
): { envelope: ArenaLiveEnvelope; applied: boolean; messages: string[] } {
  const key = answerKey(event.playerId, event.questionIndex);
  if (envelope.appliedKeys.includes(key)) {
    return { envelope, applied: false, messages: [] };
  }
  if (envelope.kind === "royale") {
    const royale = envelope.royale
      ? deserializeRoyaleState(envelope.royale)
      : null;
    if (!royale) return { envelope, applied: false, messages: [] };
    const result = answerRoyale(royale, {
      playerId: event.playerId,
      questionId: `room-q${event.questionIndex}`,
      correct: event.correct,
      nowMs: 0,
    });
    return {
      envelope: {
        ...envelope,
        royale: serializeRoyaleState(result.state),
        appliedKeys: [...envelope.appliedKeys, key],
      },
      applied: result.outcome.accepted,
      messages: result.outcome.eliminatedNow
        ? ["A player lost their last Heart and is now spectating."]
        : [],
    };
  }
  if (!envelope.realmState) {
    return { envelope, applied: false, messages: [] };
  }
  let state = addRealmPlayer(envelope.realmState, event.playerId);
  const result = applyRealmAnswer(state, {
    playerId: event.playerId,
    correct: event.correct,
    speedMs: event.speedMs,
    streak: event.streak,
  });
  state = result.state;
  if (state.realm === "cyber-factory") {
    state = applyRealmTick(state, { playerId: event.playerId }).state;
  }
  const messages = result.effects
    .filter((e) => e.type === "message")
    .map((e) => (e as { text: string }).text);
  return {
    envelope: {
      ...envelope,
      realmState: state,
      appliedKeys: [...envelope.appliedKeys, key],
    },
    applied: true,
    messages,
  };
}

/**
 * Reveal reconciliation (the missed-broadcast safety net). At reveal
 * the host compares leaderboard scores with the last reconciled
 * scores: a player whose score rose answered correctly; no rise
 * means wrong or no answer — both are a miss for realm purposes
 * EXCEPT a player who never answered should not be charged a realm
 * miss they did not make... but the realm reducers book every event
 * as an answer. The honest compromise, documented: reconciliation
 * only books players the room counted as answered
 * (answeredThisQuestion is a count, not identities), so it books
 * exactly the players with a score rise as correct, and books
 * misses only up to the answered count, choosing connected players
 * first. In practice broadcasts land and this path books nothing;
 * it exists so a sleeping host tab cannot freeze realm state.
 * Speed is estimated from the speed bonus inside the points delta
 * (500 base + up to 500 speed + streak bonus, streak unknown ->
 * assume the minimum, so speed is an upper bound, never flattering).
 */
export function reconcileReveal(
  envelope: ArenaLiveEnvelope,
  snapshot: Pick<
    ArenaRoomSnapshot,
    "questionIndex" | "leaderboard" | "answeredThisQuestion" | "settings"
  >
): { envelope: ArenaLiveEnvelope; applied: number } {
  const q = snapshot.questionIndex;
  if (q <= envelope.reconciledQuestion) return { envelope, applied: 0 };
  let next: ArenaLiveEnvelope = {
    ...envelope,
    reconciledQuestion: q,
    reconciledScores: Object.fromEntries(
      snapshot.leaderboard.map((r) => [r.userId, r.score])
    ),
  };
  let applied = 0;
  const windowMs = Math.max(1, snapshot.settings.questionSeconds * 1000);
  const correctIds: string[] = [];
  for (const row of snapshot.leaderboard) {
    const before = envelope.reconciledScores[row.userId] ?? 0;
    const delta = row.score - before;
    if (delta > 0) {
      correctIds.push(row.userId);
      const speedBonus = Math.min(500, Math.max(0, delta - 500));
      const speedMs = Math.round(windowMs * (1 - speedBonus / 500));
      const r = applyHostAnswer(next, {
        playerId: row.userId,
        questionIndex: q,
        correct: true,
        speedMs,
        points: delta,
      });
      next = { ...r.envelope, reconciledQuestion: q, reconciledScores: next.reconciledScores };
      if (r.applied) applied += 1;
    }
  }
  // Misses: answered count minus correct count, connected first,
  // skipping anyone already booked for this question.
  let missesToBook = Math.max(
    0,
    snapshot.answeredThisQuestion - correctIds.length
  );
  const candidates = snapshot.leaderboard
    .filter(
      (r) =>
        !correctIds.includes(r.userId) &&
        !next.appliedKeys.includes(answerKey(r.userId, q))
    )
    .sort((a, b) => Number(b.connected) - Number(a.connected));
  for (const row of candidates) {
    if (missesToBook <= 0) break;
    const r = applyHostAnswer(next, {
      playerId: row.userId,
      questionIndex: q,
      correct: false,
      speedMs: windowMs,
    });
    next = { ...r.envelope, reconciledQuestion: q, reconciledScores: next.reconciledScores };
    if (r.applied) {
      applied += 1;
      missesToBook -= 1;
    }
  }
  return { envelope: next, applied };
}

// ---------------------------------------------------------------------------
// Host-validated requests (power-ups, purchases, cheers, pacing)
// ---------------------------------------------------------------------------

export type ArenaLiveRequest =
  | { requestId: string; playerId: string; kind: "power-up"; event: VaultPowerUpEvent }
  | { requestId: string; playerId: string; kind: "purchase"; event: TycoonPurchaseEvent }
  | { requestId: string; playerId: string; kind: "cheer"; cheer: string; nowMs: number };

/**
 * The host validates a non-host request through the real reducers.
 * The request's playerId must match the event's player (a client
 * cannot spend someone else's charge/coins), and each requestId is
 * applied at most once.
 */
export function applyHostRequest(
  envelope: ArenaLiveEnvelope,
  request: ArenaLiveRequest
): { envelope: ArenaLiveEnvelope; ok: boolean; reason?: string } {
  const key = requestKey(request.requestId);
  if (envelope.appliedKeys.includes(key)) {
    return { envelope, ok: false, reason: "Already applied." };
  }
  const mark = (env: ArenaLiveEnvelope): ArenaLiveEnvelope => ({
    ...env,
    appliedKeys: [...env.appliedKeys, key],
  });
  if (request.kind === "cheer") {
    if (envelope.kind !== "royale" || !envelope.royale) {
      return { envelope, ok: false, reason: "Cheers are for Royale spectators." };
    }
    const royale = deserializeRoyaleState(envelope.royale);
    if (!royale) return { envelope, ok: false, reason: "Royale state unavailable." };
    const result = cheerRoyale(royale, {
      playerId: request.playerId,
      cheer: request.cheer,
      nowMs: request.nowMs,
    });
    if (!result.accepted) {
      return { envelope: mark(envelope), ok: false, reason: result.reason };
    }
    return {
      envelope: mark({
        ...envelope,
        royale: serializeRoyaleState(result.state),
      }),
      ok: true,
    };
  }
  if (!envelope.realmState) {
    return { envelope, ok: false, reason: "The game has not started yet." };
  }
  if (request.event.playerId !== request.playerId) {
    return { envelope, ok: false, reason: "That request is not yours to make." };
  }
  const result =
    request.kind === "power-up"
      ? applyRealmPowerUp(envelope.realmState, request.event)
      : applyRealmPurchase(envelope.realmState, request.event);
  if (!result.ok) {
    return { envelope: mark(envelope), ok: false, reason: result.reason };
  }
  return {
    envelope: mark({ ...envelope, realmState: result.state }),
    ok: true,
  };
}

// ---------------------------------------------------------------------------
// Royale envelope lifecycle (K, host-authoritative via the room slot)
// ---------------------------------------------------------------------------

export function startRoyaleEnvelope(
  envelope: ArenaLiveEnvelope,
  args: {
    hostId: string;
    hostName: string;
    joinCode: string;
    players: Array<{ id: string; name: string }>;
    secondsPerQuestion: number;
    nowMs: number;
  }
): ArenaLiveEnvelope {
  let royale: RoyaleState = createRoyale({
    hostId: args.hostId,
    hostName: args.hostName,
    joinCode: args.joinCode,
    nowMs: args.nowMs,
  });
  for (const p of args.players) {
    if (p.id === args.hostId) continue;
    royale = joinRoyale(royale, { id: p.id, name: p.name, nowMs: args.nowMs }).state;
  }
  royale = setRoyalePacing(royale, {
    byId: args.hostId,
    secondsPerQuestion: args.secondsPerQuestion,
  }).state;
  royale = startRoyale(royale, { byId: args.hostId, nowMs: args.nowMs }).state;
  return {
    ...envelope,
    royale: serializeRoyaleState(royale),
    appliedKeys: [],
    reconciledScores: Object.fromEntries(args.players.map((p) => [p.id, 0])),
    reconciledQuestion: -1,
  };
}

/** A player who joins the room after the Royale started enters as a
 *  spectator (K rule); a lobby joiner is seated. Host applies this
 *  when a new player appears in the snapshot. */
export function syncRoyaleRoster(
  envelope: ArenaLiveEnvelope,
  players: Array<{ id: string; name: string }>,
  nowMs: number
): { envelope: ArenaLiveEnvelope; changed: boolean } {
  if (envelope.kind !== "royale" || !envelope.royale) {
    return { envelope, changed: false };
  }
  let royale = deserializeRoyaleState(envelope.royale);
  if (!royale) return { envelope, changed: false };
  let changed = false;
  for (const p of players) {
    if (!royale.players.some((x) => x.id === p.id)) {
      royale = joinRoyale(royale, { id: p.id, name: p.name, nowMs }).state;
      changed = true;
    }
  }
  return changed
    ? { envelope: { ...envelope, royale: serializeRoyaleState(royale) }, changed }
    : { envelope, changed };
}

export function endRoyaleEnvelope(
  envelope: ArenaLiveEnvelope,
  hostId: string,
  nowMs: number
): ArenaLiveEnvelope {
  if (!envelope.royale) return envelope;
  const royale = deserializeRoyaleState(envelope.royale);
  if (!royale) return envelope;
  const result = endRoyale(royale, { byId: hostId, nowMs });
  return { ...envelope, royale: serializeRoyaleState(result.state) };
}

export function royaleFromEnvelope(
  envelope: ArenaLiveEnvelope | null
): RoyaleState | null {
  if (!envelope?.royale) return null;
  return deserializeRoyaleState(envelope.royale);
}

// ---------------------------------------------------------------------------
// Solo realm (local, no room) + solo Royale AI pace
// ---------------------------------------------------------------------------

export function createSoloRealmState(
  realm: RealmId,
  questionCount: number,
  playerId = "you"
): RealmState {
  return createRealmState(realm, [playerId], questionCount, "solo");
}

/**
 * Solo-vs-AI Royale: AI opponents answer each question with a fixed,
 * seeded pattern (deterministic per AI + question number, roughly
 * 2-in-3 correct for the strongest, 1-in-2 for the weakest). This
 * is an opponent pace, not a claim about real players — the UI
 * labels them AI. No Math.random: same run shape every time.
 */
export const SOLO_ROYALE_AI: ReadonlyArray<{ id: string; name: string; skill: number }> = [
  { id: "ai-1", name: "AI Nova", skill: 3 },
  { id: "ai-2", name: "AI Pixel", skill: 2 },
  { id: "ai-3", name: "AI Orbit", skill: 1 },
];

export function soloRoyaleAiCorrect(
  aiId: string,
  skill: number,
  questionNumber: number
): boolean {
  // Deterministic hash of (ai, question) -> 0..5; correct when the
  // hash falls under the skill band (skill 3 = 4/6, 2 = 3/6, 1 = 2/6).
  let h = 0;
  const s = `${aiId}:${questionNumber}`;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 6 < skill + 1;
}
