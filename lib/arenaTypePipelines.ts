/**
 * Wave 97 — per-type Battle Arena generation pipelines (Aarav Dec 27).
 *
 * Each game type gets its OWN generation algorithm/prompt pipeline so
 * it comes out right for that type, instead of one generic quiz prompt
 * reskinned: matching pairs are built as unique term/meaning pairs,
 * Spot the Lie rounds are constructed as exactly-one-false statement
 * sets, Blitz is speed-tuned, Boss is phase-structured, and so on.
 *
 * This module is the single source for:
 *  - the type-specific full-game prompt instruction (route appends it),
 *  - the type-specific options shown on the generation screen,
 *  - the per-type validator run on the generated game before it is
 *    served (a game that fails its type's rules is refused, never
 *    silently played broken).
 * Pure + dependency-free so node tests exercise the real rules.
 */
import type { ArenaGameTypeId } from "./arenaGameTypes";

export type ArenaTypeOption = {
  key: string;
  label: string;
  choices: string[];
  defaultChoice: string;
};

export type ArenaPipelineGame = {
  questions?: Array<{
    question?: string;
    options?: string[];
    correctAnswer?: string;
    points?: number;
  }>;
  cards?: Array<{ front?: string; back?: string }>;
  timedSecondsPerQuestion?: number;
};

export type ArenaTypePipeline = {
  /** Full-game prompt instruction tuned to this type. */
  generationInstruction: string;
  /** Extra options shown only for this type on the options screen. */
  options: ArenaTypeOption[];
  /** Problems with a generated game for this type ([] = playable). */
  validate: (game: ArenaPipelineGame) => string[];
};

const norm = (s: unknown) =>
  typeof s === "string" ? s.trim().toLowerCase().replace(/\s+/g, " ") : "";

/** Rules every generated game must satisfy, whatever the type. */
export function validateArenaGameCommon(game: ArenaPipelineGame): string[] {
  const problems: string[] = [];
  const qs = game.questions ?? [];
  if (qs.length === 0) problems.push("The game has no questions.");
  qs.forEach((q, i) => {
    const opts = (q.options ?? []).map(norm).filter(Boolean);
    if (!norm(q.question)) problems.push(`Question ${i + 1} has no text.`);
    if (opts.length !== 4)
      problems.push(`Question ${i + 1} must have exactly 4 options.`);
    if (new Set(opts).size !== opts.length)
      problems.push(`Question ${i + 1} repeats an option.`);
    if (!opts.includes(norm(q.correctAnswer)))
      problems.push(`Question ${i + 1}'s correct answer is not an option.`);
  });
  const seen = new Set<string>();
  for (const q of qs) {
    const k = norm(q.question);
    if (k && seen.has(k)) problems.push("The game repeats a question.");
    seen.add(k);
  }
  return problems;
}

function cardProblems(game: ArenaPipelineGame, min: number, label: string): string[] {
  const problems: string[] = [];
  const cards = game.cards ?? [];
  if (cards.length < min)
    problems.push(`${label} needs at least ${min} cards, got ${cards.length}.`);
  const fronts = new Set<string>();
  const backs = new Set<string>();
  cards.forEach((c, i) => {
    const f = norm(c.front);
    const b = norm(c.back);
    if (!f || !b) problems.push(`Card ${i + 1} is missing a side.`);
    if (f && f === b) problems.push(`Card ${i + 1} has the same text both sides.`);
    if (f && fronts.has(f)) problems.push(`Card fronts repeat: "${c.front}".`);
    if (b && backs.has(b)) problems.push(`Card backs repeat: "${c.back}".`);
    fronts.add(f);
    backs.add(b);
  });
  return problems;
}

const opt = (key: string, label: string, choices: string[]): ArenaTypeOption => ({
  key,
  label,
  choices,
  defaultChoice: choices[0],
});

export const ARENA_TYPE_PIPELINES: Record<ArenaGameTypeId, ArenaTypePipeline> = {
  brainstorm: {
    generationInstruction:
      "Build the invented game exactly as its blueprint describes; questions must serve its core mechanic, not generic trivia.",
    options: [opt("wildness", "How wild should it be?", ["Balanced", "Wild", "Classic"])],
    validate: (g) => validateArenaGameCommon(g),
  },
  trivia: {
    generationInstruction:
      "TRIVIA BATTLE pipeline: timed questions with a difficulty ladder (recall -> application -> boss-tier), points 100-500 scaled to difficulty, every wrong option a real misconception, explanations naming why the tempting wrong option fails. Set timedSecondsPerQuestion between 15 and 30.",
    options: [opt("pace", "Question pace", ["Standard (20s)", "Fast (15s)", "Relaxed (30s)"])],
    validate: (g) => {
      const problems = validateArenaGameCommon(g);
      if (
        g.timedSecondsPerQuestion !== undefined &&
        (g.timedSecondsPerQuestion < 10 || g.timedSecondsPerQuestion > 60)
      )
        problems.push("Trivia timer must be 10-60 seconds per question.");
      return problems;
    },
  },
  flashcards: {
    generationInstruction:
      "FLASHCARDS pipeline: the cards ARE the game. Build front/back cards from the material's key terms and facts (front = term or prompt, back = precise meaning), ordered easy to hard, no card whose back merely repeats its front. Questions still included for the check round, drawn from the same cards.",
    options: [opt("cardStyle", "Card style", ["Term → meaning", "Question → answer", "Mixed"])],
    validate: (g) => [...validateArenaGameCommon(g), ...cardProblems(g, 6, "Flashcards")],
  },
  matching: {
    generationInstruction:
      "MATCHING pipeline: build unique term/meaning PAIRS as cards — every front unique, every back unique, no back that could also match another front (if two terms share a meaning, drop one). Pairs must be unambiguous one-to-one matches from the material. At least 8 pairs.",
    options: [opt("pairs", "Pairs on the board", ["8 pairs", "10 pairs", "12 pairs"])],
    validate: (g) => [...validateArenaGameCommon(g), ...cardProblems(g, 8, "Matching")],
  },
  blitz: {
    generationInstruction:
      "60-SECOND BLITZ pipeline: speed-tuned rapid-fire. Questions SHORT (one line), options short (1-4 words), answerable in under 5 seconds by someone who knows the material, no multi-step working. Set timedSecondsPerQuestion to 5. Difficulty stays recall/application — speed is the challenge, not depth.",
    options: [opt("blitzLength", "Blitz length", ["60 seconds", "90 seconds", "30 seconds"])],
    validate: (g) => {
      const problems = validateArenaGameCommon(g);
      if ((g.questions ?? []).some((q) => (q.question ?? "").length > 160))
        problems.push("Blitz questions must be short enough to read at speed.");
      if (
        (g.questions ?? []).some((q) =>
          (q.options ?? []).some((o) => o.trim().split(/\s+/).length > 6)
        )
      )
        problems.push("Blitz options must be short (6 words max).");
      return problems;
    },
  },
  "spot-the-lie": {
    generationInstruction:
      "SPOT THE LIE pipeline: construct each round as a statement set with EXACTLY ONE false statement. Write it as a question whose four options are statements from the material: three true, one lie built by mutating a real fact (swap a number, reverse a cause, misattribute) — the lie is the correctAnswer. The explanation must name the true fact the lie mutated. Never two lies, never a lie that is merely obscure.",
    options: [opt("lieTricky", "How sneaky is the lie?", ["Sneaky", "Obvious", "Evil"])],
    validate: (g) => {
      const problems = validateArenaGameCommon(g);
      if (
        (g.questions ?? []).some(
          (q) => new Set((q.options ?? []).map(norm)).size !== (q.options ?? []).length
        )
      )
        problems.push("Spot the Lie statements must all be different.");
      return problems;
    },
  },
  infinite: {
    generationInstruction:
      "INFINITE PRACTICE pipeline: adaptive ladder — questions ordered so difficulty climbs steadily, each testing a different facet, explanations teach the missed idea.",
    options: [opt("infiniteMode", "Mode", ["Survival (3 hearts)", "Chill Zen"])],
    validate: (g) => validateArenaGameCommon(g),
  },
  realm: {
    generationInstruction:
      "REALM WORLDS pipeline: questions are encounters inside the blueprint's world; currency, shop and win condition from the blueprint must be referenced in gameDescription; difficulty ladder maps to world zones (safe -> dangerous -> boss zone).",
    options: [opt("realmDanger", "World danger", ["Balanced", "Dangerous", "Cozy"])],
    validate: (g) => validateArenaGameCommon(g),
  },
  boss: {
    generationInstruction:
      "BOSS BATTLE pipeline: phase-structured fight. First third = warm-up strikes (100-200 pts), middle third = boss enrage (250-400 pts, application), final third = final phase (400-500 pts, multi-step traps). Points must climb across phases. At least 9 questions so all three phases exist.",
    options: [opt("bossTier", "Boss tier", ["Boss", "Elite Boss", "Final Boss"])],
    validate: (g) => {
      const problems = validateArenaGameCommon(g);
      const qs = g.questions ?? [];
      if (qs.length < 9) problems.push("A boss fight needs at least 9 questions (3 phases).");
      if (qs.length >= 3) {
        const third = Math.floor(qs.length / 3);
        const avg = (xs: typeof qs) =>
          xs.reduce((a, q) => a + (q.points ?? 0), 0) / Math.max(1, xs.length);
        if (avg(qs.slice(-third)) < avg(qs.slice(0, third)))
          problems.push("Boss phases must get harder: final-phase points below warm-up.");
      }
      return problems;
    },
  },
  royale: {
    generationInstruction:
      "ENDLESS ROYALE pipeline: elimination questions — fair but deadly, no ambiguous answers, difficulty climbs so hearts fall steadily.",
    options: [opt("royaleHearts", "Hearts each", ["3 hearts", "5 hearts", "1 heart"])],
    validate: (g) => validateArenaGameCommon(g),
  },
  "two-player": {
    generationInstruction:
      "PASS & PLAY pipeline: two players alternate turns on the SAME device, so questions come in matched pairs of equal difficulty (odd/even turns equally hard), an EVEN total question count, and a final pair worth the most for the wager finish.",
    options: [opt("wager", "Final-round wager", ["Wager on", "No wager"])],
    validate: (g) => {
      const problems = validateArenaGameCommon(g);
      if ((g.questions ?? []).length % 2 !== 0)
        problems.push(
          "Pass & Play needs an even question count so both players get equal turns."
        );
      return problems;
    },
  },
  multiplayer: {
    generationInstruction:
      "LIVE ROOM pipeline: everyone answers the same question at the same time — questions must read fast, options short, timer 15-20s, no question that needs writing or working out on paper.",
    options: [opt("roomPace", "Room pace", ["Standard", "Fast", "Relaxed"])],
    validate: (g) => validateArenaGameCommon(g),
  },
  bounty: {
    generationInstruction:
      "BOUNTY HUNTER pipeline: rounds of questions where the top scorer holds the bounty; build in comeback hooks — later questions worth more so the bounty can change hands, explanations short so rounds stay snappy.",
    options: [opt("bountyBonus", "Bounty bonus", ["Double points", "Triple points"])],
    validate: (g) => validateArenaGameCommon(g),
  },
  relay: {
    generationInstruction:
      "CO-OP RELAY pipeline: one team, shared score, device passes each turn — questions varied in style so different teammates shine (recall, application, visual/data), difficulty even so nobody gets only the hard ones.",
    options: [opt("teamSize", "Team size", ["2-4 players", "5-8 players"])],
    validate: (g) => validateArenaGameCommon(g),
  },
  tournament: {
    generationInstruction:
      "CLASS TOURNAMENT pipeline: bracket rounds — early rounds accessible, later rounds championship-hard, every question unambiguous under pressure.",
    options: [opt("bracket", "Bracket size", ["8 players", "16 players", "Whole class"])],
    validate: (g) => validateArenaGameCommon(g),
  },
};

export function arenaTypePipeline(id: string | null | undefined): ArenaTypePipeline {
  return (
    ARENA_TYPE_PIPELINES[id as ArenaGameTypeId] ?? ARENA_TYPE_PIPELINES.brainstorm
  );
}

/** Selected type options -> one prompt sentence (only known keys/choices). */
export function arenaTypeOptionsInstruction(
  id: string | null | undefined,
  selected: Record<string, string> | null | undefined
): string {
  if (!selected) return "";
  const parts: string[] = [];
  for (const o of arenaTypePipeline(id).options) {
    const v = selected[o.key];
    if (v && o.choices.includes(v)) parts.push(`${o.label}: ${v}`);
  }
  return parts.length ? `Student's type options — ${parts.join("; ")}. ` : "";
}

/**
 * Wave 97 flow: home (Join first, Generate cards below) -> options
 * (separate screen) -> ideas (three options) -> building -> playing
 * full screen. Back walks one step up, never scrolls.
 */
export type ArenaFlow97Step =
  | "home"
  | "options"
  | "ideas"
  | "building"
  | "playing-fullscreen";

export function arenaFlow97Back(step: ArenaFlow97Step): ArenaFlow97Step {
  switch (step) {
    case "options":
      return "home";
    case "ideas":
      return "options";
    case "building":
      return "ideas";
    case "playing-fullscreen":
      return "home";
    default:
      return "home";
  }
}

/** Exactly three game options are shown (Aarav Dec 27). */
export const ARENA_IDEA_OPTION_COUNT = 3;
export function threeArenaOptions<T>(ideas: T[]): T[] {
  return ideas.slice(0, ARENA_IDEA_OPTION_COUNT);
}
