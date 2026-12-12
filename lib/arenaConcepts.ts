/**
 * Battle Arena redesign (Wave 9, item 4): game CONCEPTS first, then a
 * full REALM for the chosen concept.
 *
 * The old flow generated the full game straight from a topic (or
 * three template previews). The new front door is:
 *
 *   study material → 3–4 fun game CONCEPTS (Kahoot / Blooket spirit:
 *   competitive, visual, fast) → the user picks one → the AI builds
 *   the FULL game as that concept → the game plays in the Realm, an
 *   animated board world where each player's avatar token advances
 *   one tile per correct answer.
 *
 * Everything here is pure — no network, no DB — so the plain node
 * tests can pin the shape: 3–4 concepts with distinct mechanics,
 * the concept → full-game prompt mapping, the player-count prompt
 * values, and the play-mode list (the old modes stay listed).
 *
 * 3-D WORLD (Wave 17, Job 4): the Realm now has a real WebGL 3-D
 * world (components/ArenaWorld3D.tsx, three.js, lazily loaded)
 * themed to the picked concept — see lib/arenaWorldThemes.ts for
 * the concept → world mapping. This 2-D board (ArenaRealm.tsx)
 * stays as the honest fallback when the browser has no WebGL, and
 * BattleArena labels it as the 2D fallback on screen. Nothing is
 * faked as 3-D.
 */
import { z } from "zod";
import {
  ArenaConceptBlueprintSchema,
  ideaIdForConceptName,
  type ArenaConceptBlueprint,
} from "./arenaGameSpec";

export type { ArenaConceptBlueprint };

/** One game concept, generated from the study material. */
export type ArenaConcept = {
  /** Short, engaging name, e.g. "Volcano Sprint". */
  name: string;
  /** One line: why this game is fun. */
  pitch: string;
  /** The core mechanic in a few words — e.g. "race", "capture",
   *  "tower defence", "duel", "collection". Distinct per concept. */
  mechanic: string;
  /** Two or three sentences: how a round plays. */
  howItPlays: string;
  /** One line: what the game world looks like. */
  realmLook: string;
  /** Wave 15, Job 2 — one or two sentences: how POINTS,
   *  POWER-UPS/upgrades, and STRATEGY work in this game (e.g.
   *  harder questions pay more, a power-up tile grants a shield,
   *  saving a freeze for the boss round wins). The picker shows
   *  this on every idea card, so the student picks a mechanic they
   *  understand — not just a name. */
  pointsAndPowerUps: string;
  /** Wave 43 Job S — stable idea id + FULL blueprint. Fresh
   *  brainstorm output always carries both (validateConcepts
   *  requireBlueprint, enforced by the route); optional in the
   *  type only so pre-Wave-43 cached/saved concepts still parse.
   *  A pick without a blueprint is refused at generation, never
   *  silently turned into a generic game. */
  ideaId?: string;
  blueprint?: ArenaConceptBlueprint;
};

/** How many concepts the generator is asked for (4); 3 is accepted
 *  when the model can only manage three distinct ones. */
export const ARENA_CONCEPT_COUNT = 4;
export const ARENA_CONCEPT_MIN_COUNT = 3;

/**
 * Honest progress while concepts generate (Wave 26 Job D).
 *
 * The concepts step is one non-streaming JSON call, so the server
 * cannot report per-provider progress — the chain tries its
 * models one at a time, and under a provider cooldown that can
 * take minutes, while the old loader claimed "just a few seconds".
 * This is the honest substitute: silence under the threshold,
 * then the real elapsed time plus the true reason class (models
 * tried one at a time, a busy one is slow) — no provider names,
 * no fake progress bar, no invented percentage. Preferring a
 * non-cooled provider first needs no new code: the route resolves
 * its chain through serviceModels(), which already drops
 * breaker-cooled models before ordering (lib/ai/run.ts →
 * filterCooledModels).
 */
export const CONCEPT_WAIT_HONEST_AFTER_SEC = 15;

/** The wait line for the concepts loader, or null while it is still early. */
export function conceptWaitMessage(elapsedSec: number): string | null {
  if (elapsedSec < CONCEPT_WAIT_HONEST_AFTER_SEC) return null;
  return (
    `Still working — ${elapsedSec}s so far. The game ideas are tried one AI at a time ` +
    `and a busy one can be slow, so this can take a minute; they will appear here when they're ready.`
  );
}

/** The zod schema the /api/generate-game step=concepts call uses —
 *  the same generateObjectSafe path as the template and full-game
 *  steps, through the arena-generation service. */
export const ArenaConceptSchema = z.object({
  name: z
    .string()
    .describe(
      "A short, engaging name for this game concept, derived from the supplied topic/notes."
    ),
  pitch: z
    .string()
    .describe(
      "One line: why this game is fun — the hook that makes a student pick it."
    ),
  mechanic: z
    .string()
    .describe(
      "The core mechanic in a few words — for example race, capture, tower defence, duel, or collection. Each concept must have a DIFFERENT mechanic from the others."
    ),
  howItPlays: z
    .string()
    .describe(
      "Two or three sentences: how a round plays — what the players do, how answering questions moves them, and how someone wins."
    ),
  realmLook: z
    .string()
    .describe(
      "One line describing what the game world looks like — the board, the setting, the player tokens."
    ),
  // Optional in the SCHEMA so a concept generated before Wave 15
  // (no such field) still parses and still builds a game — the
  // field is REQUIRED by validateConcepts for fresh generations
  // below, so new idea sets always carry it.
  pointsAndPowerUps: z
    .string()
    .optional()
    .describe(
      "One or two sentences: how points, power-ups/upgrades, and strategy work in this game — how points are earned, what power-ups do, and what smart play looks like."
    ),
  // Wave 43 Job S: the full blueprint. Optional in the zod schema
  // so a pre-Wave-43 cached concept still parses; REQUIRED for
  // fresh generations by validateConcepts(requireBlueprint) in
  // the route, and required to build a full game from a pick.
  ideaId: z.string().optional().describe("Stable lowercase slug id, unique in this set."),
  blueprint: ArenaConceptBlueprintSchema.optional().describe(
    "FULL game blueprint: ideaId, title (= name), theme, coreMechanic, currencyName, exactly 4 upgradeShopItems, exactly 3 sabotageActions, announcerCallouts, winCondition, environmentPreset3d (= theme). Themed to the topic; effect kinds from the enums."
  ),
});

export const ArenaConceptsSchema = z.object({
  concepts: z
    .array(ArenaConceptSchema)
    .min(ARENA_CONCEPT_MIN_COUNT)
    .max(ARENA_CONCEPT_COUNT)
    .describe(
      "Three or four DIFFERENT interactive game concepts for the supplied topic, in the spirit of Kahoot and Blooket — competitive, visual, fast. Each concept must have a different mechanic from the others."
    ),
});

/**
 * Problems with one concept's points / power-ups / strategy
 * description (Wave 15): it must say, in at least a sentence, how
 * points work — the word "point" has to appear, so a description
 * that never mentions scoring cannot pass as one. Power-ups and
 * strategy wording varies too much to keyword-gate (shield, boost,
 * freeze, upgrade, save, risk, plan…), so the prompt instructs
 * them and this check pins the scoring half plus a real sentence
 * of content. Empty when the description is fine.
 */
export function mechanicsDetailProblems(
  text: unknown,
  conceptIndex: number
): string[] {
  const label = `Concept ${conceptIndex + 1}`;
  if (typeof text !== "string" || !text.trim()) {
    return [`${label} does not say how points, power-ups, and strategy work.`];
  }
  const trimmed = text.trim();
  if (trimmed.length < 20) {
    return [
      `${label}'s points, power-ups, and strategy description is too short to pick a game from.`,
    ];
  }
  if (!/point/i.test(trimmed)) {
    return [
      `${label}'s points, power-ups, and strategy description never says how points are earned.`,
    ];
  }
  return [];
}

/**
 * Validate a generated concept set: 3–4 concepts, each with a
 * non-empty name, pitch, mechanic and how-it-plays, a points /
 * power-ups / strategy description (Wave 15), and DISTINCT
 * mechanics (case-insensitive) — four concepts that are all "race"
 * are not four concepts. Returns the cleaned concepts only when
 * fully valid; a malformed set is never shown to the picker.
 */
export function validateConcepts(
  data: unknown,
  opts: { requireBlueprint?: boolean } = {}
): {
  concepts: ArenaConcept[] | null;
  problems: string[];
} {
  const problems: string[] = [];
  const list = (data as { concepts?: unknown } | null)?.concepts;
  if (!Array.isArray(list)) {
    return { concepts: null, problems: ["No game concepts were returned."] };
  }
  if (
    list.length < ARENA_CONCEPT_MIN_COUNT ||
    list.length > ARENA_CONCEPT_COUNT
  ) {
    problems.push(
      `Expected ${ARENA_CONCEPT_MIN_COUNT}–${ARENA_CONCEPT_COUNT} game concepts, got ${list.length}.`
    );
  }
  const mechanics = new Set<string>();
  const mechanicTypes = new Set<string>();
  const ideaIds = new Set<string>();
  const clean: ArenaConcept[] = [];
  list.forEach((c, i) => {
    const obj = (c ?? {}) as Record<string, unknown>;
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    const pitch = typeof obj.pitch === "string" ? obj.pitch.trim() : "";
    const mechanic =
      typeof obj.mechanic === "string" ? obj.mechanic.trim() : "";
    const howItPlays =
      typeof obj.howItPlays === "string" ? obj.howItPlays.trim() : "";
    const realmLook =
      typeof obj.realmLook === "string" ? obj.realmLook.trim() : "";
    const pointsAndPowerUps =
      typeof obj.pointsAndPowerUps === "string"
        ? obj.pointsAndPowerUps.trim()
        : "";
    if (!name) problems.push(`Concept ${i + 1} has no name.`);
    if (!pitch) problems.push(`Concept ${i + 1} has no pitch.`);
    if (!mechanic) problems.push(`Concept ${i + 1} has no mechanic.`);
    if (!howItPlays)
      problems.push(`Concept ${i + 1} does not say how it plays.`);
    problems.push(...mechanicsDetailProblems(pointsAndPowerUps, i));
    const key = mechanic.toLowerCase();
    if (key) {
      if (mechanics.has(key)) {
        problems.push(
          `Concepts ${i + 1} repeats the "${mechanic}" mechanic — each concept needs its own mechanic.`
        );
      }
      mechanics.add(key);
    }
    // Wave 43 Job S — blueprint lock fields. When present they
    // must be a valid blueprint whose ideaId/title match the card;
    // fresh sets must carry one (route passes requireBlueprint).
    const rawBlueprint = (obj as { blueprint?: unknown }).blueprint;
    const parsedBlueprint =
      rawBlueprint !== undefined
        ? ArenaConceptBlueprintSchema.safeParse(rawBlueprint)
        : null;
    let blueprint: ArenaConceptBlueprint | undefined;
    if (parsedBlueprint && !parsedBlueprint.success) {
      problems.push(
        `Concept ${i + 1}'s blueprint is invalid: ${parsedBlueprint.error.issues[0]?.message ?? "bad blueprint"}`
      );
    } else if (parsedBlueprint?.success) {
      blueprint = parsedBlueprint.data;
      if (blueprint.title.trim().toLowerCase() !== name.toLowerCase()) {
        problems.push(`Concept ${i + 1}'s blueprint title does not match its name.`);
      }
      if (ideaIds.has(blueprint.ideaId)) {
        problems.push(`Concept ${i + 1} repeats ideaId "${blueprint.ideaId}".`);
      }
      ideaIds.add(blueprint.ideaId);
      if (mechanicTypes.has(blueprint.coreMechanic)) {
        problems.push(
          `Concept ${i + 1} repeats the "${blueprint.coreMechanic}" core mechanic — each idea needs its own.`
        );
      }
      mechanicTypes.add(blueprint.coreMechanic);
    } else if (opts.requireBlueprint) {
      problems.push(`Concept ${i + 1} has no game blueprint.`);
    }
    const ideaId =
      blueprint?.ideaId ??
      (typeof obj.ideaId === "string" && obj.ideaId.trim()
        ? obj.ideaId.trim()
        : undefined);
    clean.push({
      name, pitch, mechanic, howItPlays, realmLook, pointsAndPowerUps,
      ...(ideaId ? { ideaId } : {}),
      ...(blueprint ? { blueprint } : {}),
    });
  });
  if (problems.length > 0) return { concepts: null, problems };
  return { concepts: clean, problems: [] };
}

// ---------------------------------------------------------------------------
// "New ideas" regenerate — the avoid list (Wave 29 Job D).
//
// The Dec 9 re-test's second "New ideas" click returned the SAME
// four names the first click had just produced. The route trusted
// the client's avoid list alone: the client names the set it is
// replacing, and the route refuses any returned set containing a
// rejected name. That holds when the client's list names the set
// currently on screen — but it is the ONLY copy of that list, and
// the first click had already overwritten the cached set with the
// new names, so a stale client list (the ORIGINAL set's names)
// lets the model hand the just-shown set straight back and the
// refusal — which can only reject names it was told about — waves
// it through. Two layers close it:
//
//   (a) Client: the picker passes the names it is DISPLAYING on
//       the click — the button and the cards render from the same
//       `concepts` prop in the same render, so the names are the
//       displayed set by construction, not a state snapshot from
//       an older render (avoidNamesForRegenerate below).
//   (b) Route: the set the server last wrote under this request's
//       cache key IS the set on the student's screen for this
//       topic/options, so its names join the client's list
//       (mergeAvoidConceptNames + cachedConceptNames). A second
//       click refreshes even if the client's list is stale: the
//       cached names are authoritative and are checked first. The
//       cached set is never SERVED on a regenerate — its names
//       only join the avoid list and the prompt note.
// ---------------------------------------------------------------------------

/** Normalize a concept name for comparison: case, spacing and
 *  punctuation are display noise — "Chloroplast Climb",
 *  "chloroplast-climb" and "Chloroplast Climb!" are the same
 *  concept — and so is a leading article ("The Chloroplast
 *  Climb"). Two names that normalize equal are a repeat. */
export function normalizeConceptName(name: string): string {
  const lowered = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return lowered.replace(/^(the|a|an) /, "");
}

/** True when a generated set contains a name the student already
 *  rejected (normalized, so a repeat under new punctuation or a
 *  leading article still counts). An empty rejected list rejects
 *  nothing — a plain first load has nothing to avoid. */
export function conceptSetRepeatsRejected(
  concepts: readonly { name: string }[],
  rejectedNames: readonly string[]
): boolean {
  const rejected = new Set(
    rejectedNames.map(normalizeConceptName).filter(Boolean)
  );
  if (rejected.size === 0) return false;
  return concepts.some((c) =>
    rejected.has(normalizeConceptName(c?.name ?? ""))
  );
}

/** The names of the concepts in a cached arena-generation record
 *  (the `{ concepts: [...] }` shape the concepts step writes), or
 *  [] when the record holds no concept set — a cache miss, a full
 *  game record, or a stale shape. Never throws on junk input. */
export function cachedConceptNames(cached: unknown): string[] {
  const list = (cached as { concepts?: unknown } | null)?.concepts;
  if (!Array.isArray(list)) return [];
  return list
    .map((c) => (c as { name?: unknown } | null)?.name)
    .filter((n): n is string => typeof n === "string")
    .map((n) => n.trim())
    .filter(Boolean);
}

/** Cap on the merged avoid list: a full set is 4 names, so 8
 *  covers the client's set plus the cached set exactly, and the
 *  prompt note stays short. */
export const MAX_AVOID_CONCEPT_NAMES = 8;

/** Merge the client's avoid list with the names of the set the
 *  server last wrote under this request's cache key. The cached
 *  names come FIRST — they are the set currently on the
 *  student's screen, so when the client's list is stale (the
 *  previous set, not the current one) the cached names are the
 *  ones that must not be repeated. Deduped by normalized name,
 *  capped at MAX_AVOID_CONCEPT_NAMES. */
export function mergeAvoidConceptNames(
  clientNames: readonly string[],
  cachedNames: readonly string[]
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of [...cachedNames, ...clientNames]) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    const key = normalizeConceptName(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= MAX_AVOID_CONCEPT_NAMES) break;
  }
  return out;
}

/** The names a "New ideas" click must avoid: the names of the set
 *  currently displayed. Pure derivation, so the click 1 → click 2
 *  replay can pin it: after the first refresh the displayed set
 *  is the NEW set, so the second click avoids the NEW names —
 *  never the original set's. Blank names are dropped, never sent. */
export function avoidNamesForRegenerate(
  displayedNames: readonly string[] | null | undefined
): string[] {
  return (displayedNames ?? []).map((n) => n.trim()).filter(Boolean);
}

/**
 * Wave 31 Job F — the set the picker shows after a "New ideas"
 *  attempt. A fresh set replaces the old one; a FAILED attempt
 *  (`fresh === null` — the provider was busy, the fetch failed,
 *  the returned set did not validate) KEEPS the old set. The Dec
 *  10 combined re-test's click 1 failed with the provider-busy
 *  error AND wiped the four ideas on screen, because the caller
 *  cleared the set before the fetch and only a success ever
 *  replaced it — the student lost the ideas they were choosing
 *  from and had nothing to retry from. A failed refresh shows its
 *  error alongside the old ideas, never an empty picker.
 */
export function conceptsAfterRefresh(
  previous: ArenaConcept[] | null,
  fresh: ArenaConcept[] | null,
): ArenaConcept[] | null {
  return fresh ?? previous;
}

/**
 * The instruction the full-game build gets for a chosen concept —
 * the same shape as the chosen-template instruction in the route:
 * keep this concept's name, mechanic and style, and build the FULL
 * game as it. The questions still come strictly from the supplied
 * material; the concept only decides how the game plays.
 * `pointsAndPowerUps` is optional here because the zod schema
 * leaves it optional (a concept generated before Wave 15 has no
 * such field) — the instruction just omits that line then.
 */
export function conceptGameInstruction(
  concept: Omit<ArenaConcept, "pointsAndPowerUps"> & {
    pointsAndPowerUps?: string;
  }
): string {
  const b = concept.blueprint;
  const lock = b
    ? `LOCKED BLUEPRINT (ideaId "${b.ideaId}"): environmentTheme=${b.theme}, ` +
      `mechanicType=${b.coreMechanic}, currency="${b.currencyName}", ` +
      `shop upgrades=[${b.upgradeShopItems.map((u) => u.name).join("; ")}], ` +
      `power-ups/sabotages=[${b.sabotageActions.map((p) => p.name).join("; ")}], ` +
      `win condition: ${b.winCondition} ` +
      `Build EXACTLY this game: do not rename it, do not change the mechanic, theme, currency, upgrades or win condition, and do not substitute generic labels (no generic points/coins/Freeze/50/50 unless those exact names are in the blueprint). `
    : ``;
  return (
    `The user chose this game concept — build the FULL game as this concept, keeping its name, mechanic, and style: ` +
    `concept "${concept.name}" (${concept.mechanic}) — ${concept.pitch} ` +
    `How it plays: ${concept.howItPlays} ` +
    (concept.pointsAndPowerUps
      ? `Points, power-ups, and strategy: ${concept.pointsAndPowerUps} `
      : ``) +
    lock +
    `The world looks like: ${concept.realmLook || "a game board"}. ` +
    `Keep the concept's title and mechanic; the questions must still come strictly from the supplied material.`
  );
}

/**
 * Wave 43 Job S — the picker callback contract: a click writes
 * the FULL blueprint into active state. Returns null when the
 * concept carries no blueprint (pre-Wave-43 cache) — the caller
 * must refuse/regenerate, never launch a generic substitute.
 */
export function lockConceptSelection(concept: ArenaConcept): {
  selectedIdeaId: string;
  blueprint: ArenaConceptBlueprint;
  concept: ArenaConcept;
} | null {
  if (!concept.blueprint) return null;
  return {
    selectedIdeaId: concept.blueprint.ideaId,
    blueprint: concept.blueprint,
    concept,
  };
}

/** The selected idea id for a concept (blueprint first, then the
 *  card's ideaId, then a deterministic legacy slug). */
export function selectedIdeaIdForConcept(concept: ArenaConcept): string {
  return (
    concept.blueprint?.ideaId ??
    concept.ideaId ??
    ideaIdForConceptName(concept.name, concept.mechanic)
  );
}

// ---------------------------------------------------------------------------
// Player-count prompt (guide → Arena conversion).
//
// When a study guide is turned into a Battle Arena game, the Arena
// asks FIRST how many people are playing — before any generation
// starts — instead of silently building a 1-player game. The count
// maps onto the Arena's existing modes: 1 = "1 Player", 2 = "2 Player
// Local" (shared device), 3–4 = "Multiplayer" (lobby / shared
// device, up to 4 local players).
// ---------------------------------------------------------------------------

/** The player counts the prompt offers. */
export const PLAYER_COUNT_OPTIONS = [1, 2, 3, 4] as const;
export type PlayerCountOption = (typeof PLAYER_COUNT_OPTIONS)[number];

/** The Arena mode for a chosen player count. */
export type ArenaPlayerMode = "1 Player" | "2 Player Local" | "Multiplayer";

export function modeForPlayerCount(n: number): ArenaPlayerMode {
  if (n <= 1) return "1 Player";
  if (n === 2) return "2 Player Local";
  return "Multiplayer";
}

/** The prompt button label for a count. */
export function playerCountLabel(n: number): string {
  if (n <= 1) return "Just me";
  return `${n} players`;
}

/** Whether the count needs the player-count override (the Arena's
 *  Multiplayer mode is 4 local players by default — a 3-player game
 *  keeps Multiplayer but plays with 3). */
export function playerCountOverrideFor(n: number): number | null {
  return n === 3 ? 3 : null;
}

// ---------------------------------------------------------------------------
// The Realm board.
//
// One tile per question, plus a START tile: a player's token sits on
// the tile matching their correct-answer count (0 = START, N = the
// last question's tile). Every 5th question's tile is a POWER-UP
// tile: a correct answer on that question earns the player a
// power-up (the same mystery-box power-ups the Arena already has:
// 50/50, Double Points Shield, Freeze). The kind cycles so the
// board is not the same tile twice in a row.
// ---------------------------------------------------------------------------

/** A power-up tile appears every Nth question. */
export const POWER_UP_TILE_EVERY = 5;

export type ArenaPowerUpKind = "freeze" | "fifty" | "shield";

/** The power-up a correct answer on this question (0-based index)
 *  earns — null when this question's tile is an ordinary tile. */
export function powerUpTileKind(
  questionIndex: number
): ArenaPowerUpKind | null {
  const tileNumber = Math.floor(questionIndex) + 1;
  if (tileNumber < 1 || tileNumber % POWER_UP_TILE_EVERY !== 0) return null;
  const kinds: ArenaPowerUpKind[] = ["fifty", "shield", "freeze"];
  return kinds[Math.floor(tileNumber / POWER_UP_TILE_EVERY - 1) % kinds.length];
}

/** Whether this question's tile is a power-up tile. */
export function isPowerUpTile(questionIndex: number): boolean {
  return powerUpTileKind(questionIndex) !== null;
}

/**
 * Which board tile a player's token sits on: their correct-answer
 * count, clamped to the board (0 = START, totalQuestions = the
 * finish tile). A player who has never answered correctly is still
 * at START — the token never sits on a question they did not earn.
 */
export function realmTileForCorrectCount(
  correct: number,
  totalQuestions: number
): number {
  const total = Math.max(0, Math.floor(totalQuestions));
  return Math.max(0, Math.min(total, Math.floor(correct)));
}

// ---------------------------------------------------------------------------
// Play modes.
//
// The Realm is the new front door; the old modes stay reachable from
// the play-mode toggle row and from the setup screen's direct
// buttons. This list is the single source the tests pin: the old
// modes (Standard trivia, Blitz, Marathon lengths are lengths, not
// modes — the modes are trivia / blitz / flashcards / matching /
// spot-the-lie) must still be listed alongside the new realm.
// ---------------------------------------------------------------------------

export const ARENA_PLAY_MODES = [
  "realm",
  "trivia",
  "blitz",
  "flashcards",
  "matching",
  "spot-the-lie",
] as const;
export type ArenaPlayMode = (typeof ARENA_PLAY_MODES)[number];

/** The modes that existed before the redesign — all still playable. */
export const LEGACY_ARENA_PLAY_MODES = [
  "trivia",
  "blitz",
  "flashcards",
  "matching",
  "spot-the-lie",
] as const;

export const ARENA_PLAY_MODE_LABELS: Record<ArenaPlayMode, string> = {
  realm: "Realm",
  trivia: "Trivia",
  blitz: "Blitz",
  flashcards: "Flashcards",
  matching: "Matching",
  "spot-the-lie": "Spot the Lie",
};
