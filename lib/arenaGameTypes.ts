/**
 * Wave 86 — Battle Arena game-type catalogue (Aarav Dec 27).
 *
 * ONE dropdown — "What type of game do you want to be generated?" —
 * lists every Battle Arena game type. This catalogue is the single
 * source for that dropdown, for the concepts API prompt (ideas must
 * be of the chosen type), and for how the finished game opens.
 * Scattered type pickers were consolidated into the dropdown.
 *
 * Flow for `ideas` types: pick type + topic -> AI generates game
 * ideas of that type (real /api/generate-game concepts, honest
 * error/retry) -> pick an idea -> full game built with the exact
 * question count -> opens full screen.
 * `dedicated` types keep their own generated-game screens (Infinite
 * Practice, Royale, Tournament bracket) — the dropdown routes to
 * them instead of pretending they are idea-pick games.
 */

export type ArenaGameTypeId =
  | "brainstorm"
  | "trivia"
  | "flashcards"
  | "matching"
  | "blitz"
  | "spot-the-lie"
  | "infinite"
  | "realm"
  | "boss"
  | "royale"
  | "two-player"
  | "multiplayer"
  | "bounty"
  | "relay"
  | "tournament";

export type ArenaGameType = {
  id: ArenaGameTypeId;
  name: string;
  group: string;
  desc: string;
  route: "ideas" | "dedicated";
  /** Play mode the finished game opens in (ideas route). */
  opensIn?: "trivia" | "flashcards" | "matching" | "blitz" | "spot-the-lie" | "realm";
  /** Player mode applied when this type is chosen. */
  playerMode: "1 Player" | "2 Player Local" | "Multiplayer";
  /** Instruction for the ideas generator: every idea must be this type. */
  ideaInstruction: string;
};

export const ARENA_GAME_TYPES: ArenaGameType[] = [
  { id: "brainstorm", name: "Surprise me — AI invents the game", group: "Start here", desc: "The AI dreams up brand-new game ideas from your topic. Pick your favourite.", route: "ideas", opensIn: "realm", playerMode: "1 Player", ideaInstruction: "" },
  { id: "trivia", name: "Trivia Battle", group: "Level 1 · Learn the material", desc: "Answer questions, earn speed + streak points and Arena Coins for the shop.", route: "ideas", opensIn: "trivia", playerMode: "1 Player", ideaInstruction: "Every idea must be a trivia battle: timed questions, points for speed and streaks, Arena Coins to earn and spend." },
  { id: "flashcards", name: "Flashcards", group: "Level 1 · Learn the material", desc: "Flip cards built from your material and mark what you know.", route: "ideas", opensIn: "flashcards", playerMode: "1 Player", ideaInstruction: "Every idea must be a flashcard game: flip cards from the material, mark known/unknown, review what you miss." },
  { id: "matching", name: "Matching", group: "Level 1 · Learn the material", desc: "Pair every term with its meaning against the clock.", route: "ideas", opensIn: "matching", playerMode: "1 Player", ideaInstruction: "Every idea must be a matching game: pair terms with their meanings against the clock, mistakes cost points." },
  { id: "blitz", name: "60-Second Blitz", group: "Level 2 · Speed & streaks", desc: "Rapid-fire: as many correct answers as you can in 60 seconds.", route: "ideas", opensIn: "blitz", playerMode: "1 Player", ideaInstruction: "Every idea must be a 60-second rapid-fire blitz: as many correct answers as possible before the clock runs out, streak combos." },
  { id: "spot-the-lie", name: "Spot the Lie", group: "Level 2 · Speed & streaks", desc: "Five statements from your material — one is a lie. Find it.", route: "ideas", opensIn: "spot-the-lie", playerMode: "1 Player", ideaInstruction: "Every idea must be Spot the Lie: rounds of five statements from the material where exactly one is a lie built from a real misconception." },
  { id: "infinite", name: "Infinite Practice", group: "Level 2 · Speed & streaks", desc: "Endless adaptive questions: Survival (3 hearts) or Chill Zen.", route: "dedicated", playerMode: "1 Player", ideaInstruction: "" },
  { id: "realm", name: "Realm Worlds", group: "Level 3 · Worlds & bosses", desc: "Play inside a game world — shops, power-up tiles, win conditions.", route: "ideas", opensIn: "realm", playerMode: "1 Player", ideaInstruction: "Every idea must be a realm world game: a themed world with its own currency, upgrade shop, power-up tiles and a clear win condition." },
  { id: "boss", name: "Boss Battle", group: "Level 3 · Worlds & bosses", desc: "Fight a boss with real HP. Correct answers damage it; misses let it hit you.", route: "ideas", opensIn: "trivia", playerMode: "1 Player", ideaInstruction: "Every idea must be a boss battle: a boss with real HP, correct answers damage it (more on a streak), misses let it hit back." },
  { id: "royale", name: "Endless Royale", group: "Level 3 · Worlds & bosses", desc: "3 hearts each, wrong answers cost a heart, last one standing wins.", route: "dedicated", playerMode: "Multiplayer", ideaInstruction: "" },
  { id: "two-player", name: "2 Players — Pass & Play", group: "Multiplayer · Friends & class", desc: "Two players, one device, alternating turns on the same questions.", route: "ideas", opensIn: "trivia", playerMode: "2 Player Local", ideaInstruction: "Every idea must be a two-player pass-and-play game on one device: alternating turns, head-to-head scoring, a final-round wager." },
  { id: "multiplayer", name: "Live Room", group: "Multiplayer · Friends & class", desc: "Host a room, share the battle code or QR — everyone plays live.", route: "ideas", opensIn: "trivia", playerMode: "Multiplayer", ideaInstruction: "Every idea must be a live multiplayer room game: everyone answers the same questions live, fastest correct answers score most." },
  { id: "bounty", name: "Bounty Hunter", group: "Multiplayer · Friends & class", desc: "The top scorer holds a bounty — beat them next round to steal it.", route: "ideas", opensIn: "trivia", playerMode: "Multiplayer", ideaInstruction: "Every idea must be Bounty Hunter: the top scorer holds a bounty, beating them next round steals it for double bonus points." },
  { id: "relay", name: "Co-Op Relay", group: "Multiplayer · Friends & class", desc: "One team, one shared score — pass the device each turn.", route: "ideas", opensIn: "trivia", playerMode: "Multiplayer", ideaInstruction: "Every idea must be a co-op relay: one team, one shared score, the device passes to whoever's turn it is, team streaks." },
  { id: "tournament", name: "Class Tournament", group: "Multiplayer · Friends & class", desc: "Bracket play for the whole class, plus the Weekend Cup.", route: "dedicated", playerMode: "Multiplayer", ideaInstruction: "" },
];

export function arenaGameType(id: string | null | undefined): ArenaGameType {
  return ARENA_GAME_TYPES.find((t) => t.id === id) ?? ARENA_GAME_TYPES[0];
}

export function isArenaGameTypeId(v: unknown): v is ArenaGameTypeId {
  return typeof v === "string" && ARENA_GAME_TYPES.some((t) => t.id === v);
}

/** Groups in dropdown order, each with its types. */
export function arenaGameTypeGroups(): Array<{ group: string; types: ArenaGameType[] }> {
  const out: Array<{ group: string; types: ArenaGameType[] }> = [];
  for (const t of ARENA_GAME_TYPES) {
    const g = out.find((x) => x.group === t.group);
    if (g) g.types.push(t);
    else out.push({ group: t.group, types: [t] });
  }
  return out;
}

/**
 * Wave 86 flow state machine: dropdown -> ideas -> building ->
 * full-screen game. Pure so the flow is testable without a browser.
 */
export type ArenaFlowStep = "choose-type" | "ideas" | "building" | "playing-fullscreen";
export function arenaFlowStep(s: {
  hasGame: boolean;
  building: boolean;
  hasIdeas: boolean;
}): ArenaFlowStep {
  if (s.hasGame) return "playing-fullscreen";
  if (s.building) return "building";
  if (s.hasIdeas) return "ideas";
  return "choose-type";
}

/** Final game is ALWAYS full screen: overlay whenever a game is live. */
export function arenaFullscreenActive(s: {
  hasGame: boolean;
  liveActive: boolean;
}): boolean {
  return s.hasGame || s.liveActive;
}
