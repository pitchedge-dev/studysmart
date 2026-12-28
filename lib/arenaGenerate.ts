/**
 * Battle Arena full-game generation helpers — pure, no network, no DB.
 *
 * The Dec 5 live re-test found the Arena setup screen only offered
 * template previews ("Input or Output?", "Photosynthesis Pair-Up",
 * "One-Minute Plant Showdown") — the API was only ever asked for
 * IDEAS, and the full game came only after the student picked one.
 * The user asked for the API to generate the FULL arena, not just
 * ideas. These helpers are the single place the full-game request is
 * built, so "Generate Game" and "60-Second Blitz" both ask
 * /api/generate-game for step=full with the exact question count for
 * the chosen length — and the response is checked against that count
 * instead of silently serving a shorter game.
 *
 * Nothing here is hardcoded content: every question, card, and title
 * comes from the model at generation time. These functions only
 * shape, count, and verify what the model returned.
 */
import { z } from "zod";
import type { CoreMessage } from "ai";
import { findContradictoryQuestions, normalizeAnswer, normalizeCardText } from "./arenaQuestions";
import type { AgeTierId } from "./ageTier";

/**
 * Wave 15, Job 2 — Battle Arena rebuild: the student chooses the
 * EXACT number of questions for a game. There is no 20-question
 * floor here (that floor is a GUIDE floor, not an Arena floor) and
 * no 5-question ceiling: a game can be any whole number from 1 to
 * 100. Preset buttons offer the common counts; a custom number
 * covers anything in between.
 */
/** The largest game the Arena builds: 100 questions. */
export const MAX_ARENA_QUESTIONS = 100;
/** The smallest game: a single question. No minimum is forced. */
export const MIN_ARENA_QUESTIONS = 1;
/** Preset question counts on the setup screen (plus a custom
 *  number up to MAX_ARENA_QUESTIONS). */
export const ARENA_QUESTION_COUNT_OPTIONS = [10, 15, 20, 30, 50, 100] as const;

/**
 * Validate a requested Arena question count. Returns the count when
 * it is a whole number inside [MIN_ARENA_QUESTIONS,
 * MAX_ARENA_QUESTIONS]; otherwise an error naming the limit. Over
 * 100 is REJECTED, not silently clamped — the student asked for a
 * number and must know it cannot be built.
 */
export function validateArenaQuestionCount(value: unknown):
  | { count: number }
  | { error: string } {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return { error: "Pick a whole number of questions." };
  }
  if (value < MIN_ARENA_QUESTIONS) {
    return { error: "A game needs at least 1 question." };
  }
  if (value > MAX_ARENA_QUESTIONS) {
    return {
      error: `Arena games have up to ${MAX_ARENA_QUESTIONS} questions — pick ${MAX_ARENA_QUESTIONS} or fewer.`,
    };
  }
  return { count: value };
}

/** @deprecated The old fixed lengths (10/20/30) — the Arena now
 *  takes any count 1–100 (see MAX_ARENA_QUESTIONS). Kept as a
 *  number alias so older callers still type-check. */
export type ArenaGameLength = number;
/** @deprecated The old fixed lengths — use
 *  ARENA_QUESTION_COUNT_OPTIONS. */
export const ARENA_GAME_LENGTHS: ArenaGameLength[] = [10, 20, 30];

/** One playable question of a generated game. */
export type ArenaGameQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation?: string;
  points?: number;
};

/** One front/back card of a generated game. */
export type ArenaGameCard = { front: string; back: string };

/** A generated game as /api/generate-game returns it. */
export type ArenaGeneratedGame = {
  title: string;
  gameType?: string;
  gameDescription?: string;
  timedSecondsPerQuestion?: number;
  cards?: ArenaGameCard[];
  questions: ArenaGameQuestion[];
  /** Questions missing vs the requested count (0 = full game). */
  shortfall?: number;
  /** The count that was requested. */
  requestedCount?: number;
};

/** Everything the full-game request needs — the Arena form state. */
export type FullGameRequestInput = {
  /** Topic or notes (or guide content) to build the game from. */
  source: string;
  /** Chosen question count — any whole number 1–100 (Wave 15:
   *  the exact count the student picked, never a fixed length). */
  gameLength: number;
  /** 1, 2, or 4 players. */
  playerCount: number;
  topicType?: string;
  educationLevel?: string;
  /** The player's age tier (Batch 4, B8) — threaded to
   *  /api/generate-game so the game's vocabulary matches the
   *  player. When omitted, derived from educationLevel. */
  ageTier?: AgeTierId;
  testTiming?: string;
  studyHours?: string;
  includeQuiz?: boolean;
  includeConcepts?: boolean;
  /** Downscaled data-URL images (max 3) for vision models. */
  images?: string[];
  /** Small thumbnails of the same photos (max 3, ~320px) — sent
   *  ONLY to Pollinations, whose free tier caps the whole prompt at
   *  16,000 chars and 413s on a full-size photo. */
  imageThumbs?: string[];
  /** A template the student picked (secondary path only). */
  chosenTemplate?: unknown;
  /** A game CONCEPT the student picked (Wave 9, item 4 — the new
   *  front door): the full game is built as this concept. An
   *  ArenaConcept (name / pitch / mechanic / howItPlays / realmLook);
   *  the route validates it and folds it into the game prompt. */
  chosenConcept?: unknown;
  /** Wave 97: chosen game type — its pipeline builds the game. */
  gameType?: string;
  gameTypeOptions?: Record<string, string>;
  /** Open the finished game straight in the Blitz round. */
  blitz?: boolean;
};

/**
 * Resolve the age tier for a game request (Batch 4, B8 — Wave 10):
 * an explicit tier wins; otherwise derive it from the education
 * level the player picked (ageTierForEducationLevel); when neither
 * is given, return undefined so the key is left out entirely and
 * the route keeps its "general student" default instead of forcing
 * Middle on a player who picked no level.
 */
function resolveArenaAgeTier(
  ageTier?: AgeTierId,
  educationLevel?: string
): AgeTierId | undefined {
  if (ageTier) return ageTier;
  if (educationLevel && educationLevel.trim()) {
    return ageTierForEducationLevel(educationLevel);
  }
  return undefined;
}

/**
 * The request body for a FULL game (step=full): the exact question
 * count for the chosen length, real questions grounded in the
 * topic — never a template preview. `blitz` is NOT sent to the
 * route (the Blitz round is a play mode, not a different game); the
 * caller keeps it in a ref and applies it when the game lands.
 */
export function buildFullGameRequest(
  input: FullGameRequestInput
): Record<string, unknown> {
  // The count is validated here, not clamped: a request for 101
  // questions is a caller bug, and silently building 100 would
  // lie about the count. The UI validates first with the same
  // helper and shows the error; the route 400s with it.
  const validated = validateArenaQuestionCount(input.gameLength);
  if ("error" in validated) {
    throw new Error(validated.error);
  }
  const resolvedAgeTier = resolveArenaAgeTier(
    input.ageTier,
    input.educationLevel
  );
  const body: Record<string, unknown> = {
    topicOrNotes: input.source,
    step: "full",
    playerCount: input.playerCount,
    questionCount: validated.count,
    topicType: input.topicType,
    educationLevel: input.educationLevel || undefined,
    ...(resolvedAgeTier ? { ageTier: resolvedAgeTier } : {}),
    testTiming: input.testTiming || undefined,
    studyHours: input.studyHours || undefined,
    includeQuiz: input.includeQuiz,
    includeConcepts: input.includeConcepts,
    ...(input.gameType ? { gameType: input.gameType } : {}),
    ...(input.gameTypeOptions ? { gameTypeOptions: input.gameTypeOptions } : {}),
    ...(input.gameTypeOptions ? { gameTypeOptions: input.gameTypeOptions } : {}),
    ...(input.images && input.images.length > 0
      ? { images: input.images }
      : {}),
    ...(input.imageThumbs && input.imageThumbs.length > 0
      ? { imageThumbs: input.imageThumbs }
      : {}),
  };
  if (input.chosenTemplate !== undefined) {
    body.chosenTemplate = input.chosenTemplate;
  }
  if (input.chosenConcept !== undefined) {
    body.chosenConcept = input.chosenConcept;
    // Wave 43 Job S: the picked idea id travels explicitly so the
    // route can assert it against the blueprint (mismatch = 400,
    // never a generic build).
    const c = input.chosenConcept as {
      ideaId?: unknown;
      blueprint?: { ideaId?: unknown };
    } | null;
    const selectedIdeaId =
      typeof c?.blueprint?.ideaId === "string"
        ? c.blueprint.ideaId
        : typeof c?.ideaId === "string"
          ? c.ideaId
          : undefined;
    if (selectedIdeaId) body.selectedIdeaId = selectedIdeaId;
  }
  return body;
}

/**
 * The request body for template previews (step=templates) — the
 * secondary "Browse game ideas" path. Three INCOMPLETE ideas, 1–2
 * sample questions each; never a full game.
 */
export function buildTemplatesRequest(input: {
  source: string;
  topicType?: string;
  educationLevel?: string;
  ageTier?: AgeTierId;
  testTiming?: string;
  studyHours?: string;
  includeQuiz?: boolean;
  includeConcepts?: boolean;
  images?: string[];
  imageThumbs?: string[];
}): Record<string, unknown> {
  const resolvedAgeTier = resolveArenaAgeTier(
    input.ageTier,
    input.educationLevel
  );
  return {
    topicOrNotes: input.source,
    step: "templates",
    topicType: input.topicType,
    educationLevel: input.educationLevel || undefined,
    ...(resolvedAgeTier ? { ageTier: resolvedAgeTier } : {}),
    testTiming: input.testTiming || undefined,
    studyHours: input.studyHours || undefined,
    includeQuiz: input.includeQuiz,
    includeConcepts: input.includeConcepts,
    ...(input.images && input.images.length > 0
      ? { images: input.images }
      : {}),
    ...(input.imageThumbs && input.imageThumbs.length > 0
      ? { imageThumbs: input.imageThumbs }
      : {}),
  };
}

/**
 * The request body for game CONCEPTS (step=concepts) — the new
 * front door (Wave 9, item 4): 3–4 DIFFERENT interactive game
 * concepts in the spirit of Kahoot / Blooket, generated from the
 * study material, for the user to pick from. Concepts are ideas,
 * not a game build: no question count, no player count. The full
 * game comes only after the pick (buildFullGameRequest with
 * chosenConcept). Mirrors buildTemplatesRequest's option pass-through
 * so the concepts are written for the same level / timing / study
 * time as the game that follows.
 */
export function buildConceptsRequest(input: {
  source: string;
  topicType?: string;
  educationLevel?: string;
  ageTier?: AgeTierId;
  testTiming?: string;
  studyHours?: string;
  includeQuiz?: boolean;
  includeConcepts?: boolean;
  images?: string[];
  imageThumbs?: string[];
  /**
   * Wave 27 Job D — "New ideas": a regenerate asks for a FRESH
   * set, not the cached one. `regenerate` tells the route to skip
   * the cache read (the identical request would otherwise hit the
   * cache and return the same four concepts — the Dec 9 re-test's
   * "New ideas did not visibly refresh"); `avoidConcepts` is the
   * current set's names, so the model is told not to repeat them
   * and the route refuses a set that does.
   */
  regenerate?: boolean;
  avoidConcepts?: string[];
  /** Wave 86 dropdown game type — ideas must be of this type. */
  gameType?: string;
  /** Wave 97 type-specific options from the options screen. */
  gameTypeOptions?: Record<string, string>;
}): Record<string, unknown> {
  const resolvedAgeTier = resolveArenaAgeTier(
    input.ageTier,
    input.educationLevel
  );
  const avoid = (input.avoidConcepts ?? [])
    .map((n) => n.trim())
    .filter(Boolean);
  return {
    topicOrNotes: input.source,
    step: "concepts",
    topicType: input.topicType,
    educationLevel: input.educationLevel || undefined,
    ...(resolvedAgeTier ? { ageTier: resolvedAgeTier } : {}),
    testTiming: input.testTiming || undefined,
    studyHours: input.studyHours || undefined,
    includeQuiz: input.includeQuiz,
    includeConcepts: input.includeConcepts,
    ...(input.images && input.images.length > 0
      ? { images: input.images }
      : {}),
    ...(input.imageThumbs && input.imageThumbs.length > 0
      ? { imageThumbs: input.imageThumbs }
      : {}),
    ...(input.gameType ? { gameType: input.gameType } : {}),
    ...(input.regenerate ? { regenerate: true } : {}),
    ...(avoid.length > 0 ? { avoidConcepts: avoid } : {}),
  };
}

/**
 * Merge question batches of one game, in order, dropping exact
 * duplicates by normalized question text (keep the first). Used by
 * the route when it assembles chunked batches, and by the tests to
 * prove a Marathon game's 30 questions are 30 DIFFERENT questions.
 */
export function mergeGameBatches(
  batches: ArenaGameQuestion[][]
): ArenaGameQuestion[] {
  const seen = new Set<string>();
  const out: ArenaGameQuestion[] = [];
  for (const batch of batches) {
    for (const q of batch ?? []) {
      const key = normalizeAnswer(q?.question ?? "");
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(q);
    }
  }
  return out;
}

/**
 * Cards derived from a generated question set: one front/back card
 * per question (front = the question, back = its correct answer).
 * The route only derives cards when the model returned none AND the
 * student asked for concept cards — so matching and flashcards can
 * always play from the generated set instead of vanishing when a
 * matching-type game comes back card-less. Capped at 12 pairs and
 * deduped by normalized front AND normalized back, so a repeated
 * question never makes a duplicate card — and two different
 * questions with the SAME correct answer never make two identical
 * answer cards (Wave 25 Job B, Dec 9 re-test: Callisto ×2 and
 * Ganymede ×2 in the Matching view made pairs non-unique — the
 * player could not tell which "Callisto" went with which front).
 * Wave 31 Job D: the comparison is normalizeCardText, so a leading
 * article no longer makes a duplicate look different ("The
 * thylakoid membrane" vs "Thylakoid membrane").
 */
export function deriveCardsFromQuestions(
  questions: ArenaGameQuestion[],
  maxCards = 12
): ArenaGameCard[] {
  const seenFronts = new Set<string>();
  const seenBacks = new Set<string>();
  const cards: ArenaGameCard[] = [];
  for (const q of questions ?? []) {
    const front = (q?.question ?? "").trim();
    const back = (q?.correctAnswer ?? "").trim();
    if (!front || !back) continue;
    const frontKey = normalizeCardText(front);
    const backKey = normalizeCardText(back);
    if (seenFronts.has(frontKey) || seenBacks.has(backKey)) continue;
    seenFronts.add(frontKey);
    seenBacks.add(backKey);
    cards.push({ front, back });
    if (cards.length >= maxCards) break;
  }
  return cards;
}

/**
 * Wave 25 Job B — dedupe a card set the model returned directly.
 * Model-provided cards bypass deriveCardsFromQuestions (the route
 * uses them as-is), so the same duplicate-back defect reached play
 * from that path too. Keep the first card for each normalized front
 * and each normalized back; drop cards with an empty front or back.
 * Wave 31 Job D: the comparison is normalizeCardText, so a leading
 * article no longer makes a duplicate look different ("The
 * thylakoid membrane" vs "Thylakoid membrane", "Stroma" vs "The
 * stroma" — Dec 10 re-test, deployment 935c6a0).
 * Pure — the route applies it before caching/serving, and cleanGame
 * applies it to games loaded from anywhere else (saved, browsed).
 */
export function dedupeArenaCards(
  cards: ArenaGameCard[] | null | undefined
): ArenaGameCard[] {
  const seenFronts = new Set<string>();
  const seenBacks = new Set<string>();
  const out: ArenaGameCard[] = [];
  for (const c of cards ?? []) {
    const front = (c?.front ?? "").trim();
    const back = (c?.back ?? "").trim();
    if (!front || !back) continue;
    const frontKey = normalizeCardText(front);
    const backKey = normalizeCardText(back);
    if (seenFronts.has(frontKey) || seenBacks.has(backKey)) continue;
    seenFronts.add(frontKey);
    seenBacks.add(backKey);
    out.push({ front, back });
  }
  return out;
}

/**
 * Wave 25 Job B — true when a card front is a "which of these"
 * stem ("Which of these moons is known for being heavily
 * cratered?", "Which of the following …?"). A stem like that is a
 * multiple-choice question WITHOUT its options: as a matching
 * front it is unanswerable — the player sees the stem and one
 * answer with no options to choose from — so it never belongs in
 * the matching pool. The trivia question itself is untouched (with
 * its four options it is a fair question); only the matching pool
 * filters it.
 */
export function isWhichOfTheseQuestion(text: string | null | undefined): boolean {
  return /^\s*which of (these|the following)\b/i.test(text ?? "");
}

/**
 * Wave 25 Job B — the matching pool for a card set: the pairs
 * Matching actually plays from. "Which of these" stems are
 * filtered out (see isWhichOfTheseQuestion), and each answer
 * appears exactly once (dedupe by normalized back, keep first) —
 * so the right-hand column can never show the same answer twice
 * and every pair is unique. Wave 31 Job D: the back comparison is
 * normalizeCardText, so "The stroma" and "Stroma" count as the
 * same answer. The full card set is untouched:
 * flashcards keep every card; only Matching plays from this pool.
 */
export function matchingPairsFromCards(
  cards: ArenaGameCard[] | null | undefined
): ArenaGameCard[] {
  const seenBacks = new Set<string>();
  const out: ArenaGameCard[] = [];
  for (const c of cards ?? []) {
    const front = (c?.front ?? "").trim();
    const back = (c?.back ?? "").trim();
    if (!front || !back) continue;
    if (isWhichOfTheseQuestion(front)) continue;
    const backKey = normalizeCardText(back);
    if (seenBacks.has(backKey)) continue;
    seenBacks.add(backKey);
    out.push({ front, back });
  }
  return out;
}

/**
 * Wave 25 Job B — the per-question timer's start gate, as a pure
 * decision (the component wires it into the timer effect). The
 * timer starts ONLY while the current question is actually on
 * screen and answerable — the same rule the Realm already had via
 * worldReady, now extended to trivia ("Quiz showdown"):
 *
 * - no game, no timer, a selected answer, a finished game, or a
 *   game still loading: never start;
 * - Realm on a 3D browser: wait for worldReady (the lazily-loaded
 *   world — Wave 23 Job C);
 * - Realm on the 2D fallback: the board renders synchronously, so
 *   no wait;
 * - Trivia: wait for triviaPanelReady — the Q1 panel mounts only
 *   when the build spinner is gone and the question is displayed,
 *   so the timer can no longer tick while Q1 is still behind the
 *   spinner or before its first paint.
 *
 * Wave 26 Job B — the Realm gets the same panel rule it was
 * missing: trivia waited for its panel, but the Realm only waited
 * for worldReady in 3D mode. In the 2D fallback — and while WebGL
 * support was still being probed ("loading" mode, when the Realm
 * shows "Checking for 3D support…" and no question is on screen
 * at all) — the timer started with no panel check, so a freshly
 * built concept game ("Quiz showdown" opens in the Realm) could
 * arrive at Q1 already timed out. The Realm now waits for
 * realmPanelReady — the Realm's question panel mount — in EVERY
 * world mode, and still waits for worldReady in 3D on top of it.
 */
export function shouldStartArenaTimer(input: {
  hasGame: boolean;
  playMode: string;
  timedSeconds: number | undefined;
  selected: string | null;
  finished: boolean;
  loading: boolean;
  arenaWorldMode: string;
  worldReady: boolean;
  triviaPanelReady: boolean;
  realmPanelReady: boolean;
}): boolean {
  if (!input.hasGame) return false;
  if (input.playMode !== "trivia" && input.playMode !== "realm") return false;
  if (!input.timedSeconds) return false;
  if (input.selected) return false;
  if (input.finished) return false;
  if (input.loading) return false;
  if (
    input.playMode === "realm" &&
    input.arenaWorldMode === "3d" &&
    !input.worldReady
  )
    return false;
  if (input.playMode === "trivia" && !input.triviaPanelReady) return false;
  if (input.playMode === "realm" && !input.realmPanelReady) return false;
  return true;
}

/**
 * Check a generated game against what was requested. Returns every
 * problem found — empty means the game is exactly what the student
 * asked for: the FULL question count for the chosen length, each
 * question with exactly 4 distinct options, one correct answer among
 * them, an explanation, points in the 100–500 band, no repeated
 * question, and no two questions asking the same fact with different
 * answers (Wave 21 Job C — the Dec 8 "most moons" contradiction:
 * one tile graded Saturn right, another graded it wrong). A game
 * with problems is still playable where possible; the caller shows
 * the shortfall honestly instead of pretending the game is complete.
 */
export function validateFullGame(
  game: ArenaGeneratedGame | null | undefined,
  requestedCount: number
): string[] {
  const problems: string[] = [];
  if (!game) return ["No game was returned."];
  const questions = game.questions ?? [];
  if (questions.length !== requestedCount) {
    problems.push(
      `Expected ${requestedCount} questions, got ${questions.length}.`
    );
  }
  const seen = new Set<string>();
  questions.forEach((q, i) => {
    const label = `Question ${i + 1}`;
    const text = (q?.question ?? "").trim();
    if (!text) {
      problems.push(`${label} has no question text.`);
      return;
    }
    const key = normalizeAnswer(text);
    if (seen.has(key)) problems.push(`${label} repeats an earlier question.`);
    seen.add(key);
    const options = (q?.options ?? []).map((o) => (o ?? "").trim()).filter(Boolean);
    if (options.length !== 4) {
      problems.push(`${label} has ${options.length} options, not 4.`);
    }
    const distinct = new Set(options.map((o) => normalizeAnswer(o)));
    if (distinct.size !== options.length) {
      problems.push(`${label} has duplicate options.`);
    }
    const answer = (q?.correctAnswer ?? "").trim();
    if (!answer) {
      problems.push(`${label} has no correct answer.`);
    } else if (
      options.length > 0 &&
      !options.some((o) => normalizeAnswer(o) === normalizeAnswer(answer))
    ) {
      problems.push(`${label}'s correct answer is not one of its options.`);
    }
    if (!(q?.explanation ?? "").trim()) {
      problems.push(`${label} has no explanation.`);
    }
    if (
      typeof q?.points !== "number" ||
      !Number.isInteger(q.points) ||
      q.points < 100 ||
      q.points > 500
    ) {
      problems.push(`${label} has no points value in the 100–500 range.`);
    }
  });
  // Wave 21 Job C — same-fact contradictions: two questions asking
  // the same thing with different answers would grade one fact two
  // ways in a single game. The scrub in lib/arenaQuestions.ts
  // removes these before play; the validator flags them so a game
  // that was never scrubbed (a saved / browsed game) is caught
  // here instead of reaching a player.
  for (const pair of findContradictoryQuestions(questions)) {
    problems.push(
      `Question ${pair.second + 1} contradicts Question ${pair.first + 1}: both ask the same thing but give different answers.`
    );
  }
  return problems;
}

/** How many questions short of the requested count a game is (0 = full). */
export function shortfallFor(
  game: ArenaGeneratedGame | null | undefined,
  requestedCount: number
): number {
  if (!game) return requestedCount;
  return Math.max(0, requestedCount - (game.questions ?? []).length);
}

/**
 * Wave 19 Job D — whether a built arena game may be cached.
 *
 * The Dec 8 re-test's Bastille Breakout build landed 19/20 and
 * stayed 19/20: the route cached the SHORT game, so every retry of
 * the same concept + topic + count was served the same short game
 * from cache and the fill never ran again. A short game is never
 * cached — only a game that actually reached the requested count.
 * A full game is cached as before; anything else (short, empty, or
 * a count that disagrees with what was asked for) is rebuilt next
 * time, which is exactly what lets a retry reach the exact count.
 */
export function shouldCacheArenaGame(
  game: ArenaGeneratedGame | null | undefined,
  requestedCount: number
): boolean {
  if (!game) return false;
  const questions = game.questions ?? [];
  if (questions.length === 0) return false;
  if (questions.length !== requestedCount) return false;
  return shortfallFor(game, requestedCount) === 0;
}

/**
 * Wave 19 Job D — whether a full-game build that landed short gets
 * ONE automatic client-side retry of the same request. The retry is
 * bounded (alreadyRetried) and never fires for a game served from
 * cache — a cached game is always full now (see
 * shouldCacheArenaGame), so a short cached game would mean a stale
 * entry, not a build worth repeating. A short fresh build retries
 * once: the providers get a second chance to fill the last
 * question(s) instead of the student staring at a shortfall notice
 * for a game that was one question away.
 */
export function shouldRetryShortGame(input: {
  shortfall: number;
  alreadyRetried: boolean;
  servedFromCache: boolean;
}): boolean {
  if (input.alreadyRetried) return false;
  if (input.servedFromCache) return false;
  return input.shortfall > 0;
}

/**
 * Wave 18 Job C — how one parallel fill round splits the missing
 * questions across concurrent top-up workers. Each worker asks for
 * at most `maxPerWorker` questions (default 5, the slice size that
 * reliably finishes inside its cap); the last worker takes the
 * remainder. `maxWorkers` caps the concurrency so a small shortfall
 * does not fan out — a 2-question shortfall is one worker, not
 * three. E.g. fillWorkerCounts(12, 3) === [5, 5, 2],
 * fillWorkerCounts(3, 3) === [3], fillWorkerCounts(37, 3) ===
 * [5, 5, 5]. The route re-checks the real shortfall after each
 * round and the final slice(0, count) trims any over-delivery, so
 * a round that over-asks is harmless.
 *
 * Wave 23 Job C — `maxPerWorker` is the ask taper: when a fill
 * round nets NOTHING (every top-up came back a paraphrase the
 * scrub dropped), the next round asks for fewer questions per
 * worker (5 → 3 → 2 → 1). A 5-question ask on a nearly-exhausted
 * topic mostly rephrases what is already in the bank; a 1–2
 * question ask is far more likely to finish inside its cap with
 * something genuinely new — and a top-up that lands 1 question
 * still moves the count, where a 5-question paraphrase nets 0.
 */
export function fillWorkerCounts(
  missing: number,
  maxWorkers = 3,
  maxPerWorker = 5
): number[] {
  if (missing <= 0) return [];
  const perWorker = Math.max(1, Math.floor(maxPerWorker));
  const workers = Math.max(
    1,
    Math.min(maxWorkers, Math.ceil(missing / perWorker))
  );
  const asks: number[] = [];
  let left = missing;
  for (let i = 0; i < workers; i++) {
    const ask = Math.min(perWorker, left);
    asks.push(ask);
    left -= ask;
  }
  return asks;
}

/**
 * Wave 23 Job C — the per-question time floor. The model chooses
 * `timedSecondsPerQuestion` freely (the schema has no bounds), and
 * a 5–10s limit times Q1 out before a player can read the question
 * and the four options — the Dec 9 re-test's Q1 timeout in classic
 * games, where the panel renders the moment the timer starts.
 * Fifteen seconds is the floor: a timed question must leave time
 * to read it. Sixty is the cap: a "timed" game that allows more
 * is not timed in any meaningful sense. Undefined stays undefined
 * (an untimed game). The generation prompt asks for ≥15s too; the
 * clamp is the enforcement when the model ignores the prompt.
 */
export function clampArenaSeconds(
  seconds: number | null | undefined
): number | undefined {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) {
    return undefined;
  }
  return Math.min(60, Math.max(15, Math.floor(seconds)));
}

/**
 * Wave 23 Job C — the factual self-check the generation prompt
 * carries (Dec 9 Q9: the model keyed Triton for "atmosphere
 * composed primarily of carbon dioxide" — factually wrong, since
 * Triton's atmosphere is mostly nitrogen — with a confident,
 * internally consistent explanation no local text check can
 * catch). The scrub cannot fact-check the world, so the prompt
 * is the defence: the model must check each question's claims —
 * above all numbers, dates, and atmosphere/composition claims —
 * before returning it, and ask a different question instead of
 * guessing when it is unsure. A question the model is unsure of
 * is worse than no question: the fill can replace a dropped
 * question, but nothing repairs a confidently wrong one that
 * ships.
 */
export const ARENA_FACT_SELF_CHECK =
  "Before returning, fact-check every question's claims — especially numbers, dates, and atmosphere or composition claims (what a planet or moon's atmosphere is mostly made of, what a body is mostly composed of): if you are not sure a claim is right, ask a different question instead of guessing. A question whose explanation states a fact you are unsure of is worse than no question at all.";

/**
 * Wave 18 Job C — honest label for the matching-mode progress chip.
 * `matched` counts the front/back PAIRS the player has matched so
 * far (matched.size), out of the pairs in play (cards.length, capped
 * at 12 by deriveCardsFromQuestions). The old chip said only "0 of
 * 12 matched" — no noun, no verb, and 12 unexplained next to a
 * 37-question game — which read as a broken score. Pairs, not
 * cards: one matched index is one finished pair.
 */
export function matchingProgressLabel(matched: number, total: number): string {
  return `Matched ${matched} of ${total} pairs`;
}

/** One slice of a full-game build: the route generates the slices in
 *  PARALLEL (Dec 5 fix — the Marathon 30 failure). The old code built
 *  3 sequential 10-question batches behind one loading state, each
 *  trying up to 5 models at 15s apiece: worst case 225s of provider
 *  time against Vercel's 60s function limit, so the function was
 *  killed and the student got a generic error and no game at all.
 *  Parallel slices share one wall-clock deadline instead, and the
 *  merge dedupes across slices (a question repeated in another slice
 *  is dropped there) with a top-up pass afterwards for the gaps. */
export type GameBatchPlan = {
  /** 1-based slice number. */
  part: number;
  /** Total slices in this game. */
  of: number;
  /** First question number this slice writes (1-based, inclusive). */
  from: number;
  /** Last question number this slice writes (inclusive). */
  to: number;
  /** How many questions this slice must write (to - from + 1). */
  wanted: number;
};

/** Split a requested question count into 5-question slices.
 *
 * Wave 15: the count is now any whole number 1–100 (not just
 * 10/20/30), so a 100-question game plans 20 slices. The slice
 * size stays 5 — the smallest useful unit (see below).
 *
 * SECOND SHORTFALL FIX (live re-test Dec 5 10:25–11:06): with
 * 10-question slices, Marathon built 20/30 and Standard 10/20 —
 * exactly one slice each landed and the rest failed. The batching
 * math: one slice asks a model for ~2,500–3,000 output tokens
 * inside a 12s per-attempt cap, so a slow free-tier provider times
 * out mid-slice and the whole slice is lost (the next model starts
 * the same 10-question ask from scratch). A 5-question slice needs
 * roughly half the output tokens, so it is roughly twice as likely
 * to finish inside the 12s cap — and with 6 parallel slices for a
 * Marathon, one lost slice costs 5 questions, not 10, and the
 * top-up pass (also 5 at a time now) can refill it. The 50s
 * function deadline still bounds everything; smaller slices are
 * strictly more time-efficient within it, not more work. If free
 * provider capacity is still the ceiling, the honest shortfall
 * stays — but each slice is now the smallest useful unit, so the
 * gap is the providers', not the batching's. */
export function planGameBatches(count: number): GameBatchPlan[] {
  const CHUNK = 5;
  const total = Math.max(1, Math.floor(count));
  const n = Math.max(1, Math.ceil(total / CHUNK));
  return Array.from({ length: n }, (_, i) => {
    const from = i * CHUNK + 1;
    const to = Math.min((i + 1) * CHUNK, total);
    return { part: i + 1, of: n, from, to, wanted: to - from + 1 };
  });
}

/**
 * Round-robin rotation of a model chain (Wave 16 Job D).
 *
 * Parallel Arena slices used to walk the SAME chain from the top,
 * so every slice hit the first live model at once — with Groq
 * key-gated out, that is Pollinations (1 reply/45s per IP), and
 * all but one slice rate-limited in lockstep (Dec 8 re-test: 5 of
 * 20, 5 of 37). Slice i starts at chain position i, so parallel
 * slices spread across providers. Pure: the same input always
 * gives the same rotation, and an empty chain stays empty.
 */
export function rotateChain<T>(items: readonly T[], start: number): T[] {
  if (items.length === 0) return [];
  const n = ((start % items.length) + items.length) % items.length;
  return [...items.slice(n), ...items.slice(0, n)];
}

/**
 * Whether the Arena setup screen may generate a game (Dec 5 fix —
 * the image-upload failure). The buttons used to require a typed
 * topic (`disabled={!topic.trim()}`), so a photo of notes on its own
 * could never drive a game even though the route already accepts
 * images-only. A topic OR at least one attached image is enough:
 * with no topic the game is built from what the photo shows.
 */
export function canGenerateGame(input: {
  topic: string;
  imageCount: number;
}): boolean {
  return input.topic.trim().length > 0 || input.imageCount > 0;
}

/** Why a game build failed — so the student gets a SPECIFIC error
 *  (timeout vs providers-down) instead of one generic line. */
export type GameErrorKind = "timeout" | "overloaded" | "provider";

// ---------------------------------------------------------------------------
// Game description honesty (P2, live re-test Dec 5 10:25–11:06).
//
// The model's gameDescription comes from the FIRST slice, which was
// asked for its own slice size — so a 20-question game arrived
// described as "Race through 10 questions". The description is the
// model's words, but the COUNT in it must match the game actually
// served: any "N questions" mention is corrected to the served
// count, and a missing description gets a plain count-accurate one.
// ---------------------------------------------------------------------------

/**
 * Correct a generated game description's question count to the
 * number of questions actually served. Other wording is untouched.
 */
export function fixGameDescription(
  description: string | undefined | null,
  actualCount: number
): string {
  const count = Math.max(0, Math.floor(actualCount));
  if (!description || !description.trim()) {
    return `Play through ${count} questions.`;
  }
  const fixed = description.replace(
    /\b\d+\s+questions?\b/gi,
    `${count} questions`
  );
  return fixed;
}

// ---------------------------------------------------------------------------
// Vision read of attached photos (P1, live re-test Dec 5 10:25–11:06).
//
// An image-only game failed twice ("I couldn't read the photo") and
// image+topic fell back to topic-only in all 3 attempts — the photo
// was unreadable every time, although it is a clean PNG of notes.
// Three defects in the old read (all in the route):
//   1. The strict zod schema rejected a good read outright: a model
//      that listed 13 facts tripped `.max(12)`, and a truncated
//      512-token reply failed validation — the whole read was thrown
//      away instead of keeping the topic + the facts that did parse.
//      parseImageNotesText below is LENIENT: topic + facts, facts
//      clamped to 12, never a rejection of a usable read.
//   2. The attempt loop BROKE on the first non-retryable error —
//      and a 12s timeout is NOT in isRetryableProviderError's list,
//      so one slow first model skipped the second model entirely.
//      The route now tries every vision model it has, whatever the
//      first one's failure was.
//   3. maxTokens 512 was too small for topic + 12 facts (a truncated
//      reply is a failed reply); the route now allows 1024.
// ---------------------------------------------------------------------------

/** Max facts kept from one photo read (matches the prompt's ask). */
export const IMAGE_NOTES_MAX_FACTS = 12;

/** Wave 38 Job C — NO image-count cap per game. The honest limit
 *  is the total payload of one request (hosted body ~4.5 MB);
 *  the browser compresses every image first, and a request over
 *  the total budget gets a plain error naming the limit instead
 *  of silently dropping images past a count. */
export const MAX_GAME_IMAGES = Number.POSITIVE_INFINITY;
export const MAX_GAME_IMAGES_TOTAL_CHARS = 3_800_000;
export const MAX_GAME_IMAGE_CHARS = 2_000_000;

/** The vision read of attached photos: what the notes actually show. */
export const ImageNotesSchema = z.object({
  /** The topic the notes are about, in the student's own words. */
  topic: z.string(),
  /** The key facts, formulas, terms and labels visible in the photos. */
  keyFacts: z.array(z.string()).max(IMAGE_NOTES_MAX_FACTS),
});

export type ImageNotes = z.infer<typeof ImageNotesSchema>;

/**
 * Lenient parse of a vision model's raw reply: find the JSON object
 * in the text (whole text first, then the first {...} span), keep a
 * non-empty topic string and the string facts, clamped to
 * IMAGE_NOTES_MAX_FACTS. Returns null only when there is no usable
 * topic at all — a read with a topic but no facts is still a read
 * (the game is built from the topic). Never throws.
 */
export function parseImageNotesText(text: string | null | undefined): ImageNotes | null {
  if (!text || typeof text !== "string") return null;
  const candidates: string[] = [text];
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1));
  }
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (!parsed || typeof parsed !== "object") continue;
      const obj = parsed as Record<string, unknown>;
      const topic = typeof obj.topic === "string" ? obj.topic.trim() : "";
      if (!topic) continue;
      const facts = Array.isArray(obj.keyFacts)
        ? obj.keyFacts
            .filter((f): f is string => typeof f === "string" && f.trim().length > 0)
            .map((f) => f.trim())
            .slice(0, IMAGE_NOTES_MAX_FACTS)
        : [];
      return { topic, keyFacts: facts };
    } catch {
      // Not JSON — try the next candidate.
    }
  }
  return null;
}

/** Format a vision read as the topic text the game build runs on. */
export function formatImageNotes(notes: ImageNotes): string {
  const facts = (notes.keyFacts ?? []).filter(Boolean);
  return `Topic: ${notes.topic}\nKey facts:\n${facts
    .map((f) => `- ${f}`)
    .join("\n")}`;
}

/** How many vision models the photo read tries before giving up
 *  (first success wins; the shared 50s deadline is the real bound —
 *  at a 12s cap per attempt, ~3 attempts fit before the game build
 *  still needs its budget). Was 2: with only Gemini 3.8 + 3.6 tried,
 *  one bad day for Gemini meant the photo was unreadable, full stop.
 *  Five covers the key-gated leaders AND the keyless safety net
 *  (Pollinations) in the effective chain order. */
export const MAX_VISION_ATTEMPTS = 5;

/** Pollinations' free tier caps the WHOLE prompt at 16,000 chars
 *  (proven live Dec 5: a 95KB base64 photo 413d). A thumbnail is
 *  ~13.5KB, so ONE thumbnail plus the prompt fits; two do not.
 *  The route therefore sends Pollinations the first thumbnail only,
 *  and only when it fits this budget — otherwise that model is
 *  skipped, not fed a payload guaranteed to 413. */
export const POLLINATIONS_FREE_MAX_CHARS = 15000;

/**
 * Which images one vision model gets — the per-provider payload
 * rule for the photo read. Every model gets the full 1024px images
 * EXCEPT Pollinations, whose free tier cannot take them: it gets
 * the first thumbnail only, and nothing at all when no thumbnail
 * fits the free-tier budget (the route skips that model instead of
 * sending a payload guaranteed to fail). `modelLabel` is the
 * "provider/model" label (see lib/providers.ts modelLabel).
 * Never throws; never returns a payload over the Pollinations cap.
 */
export function imagesForVisionModel(
  modelLabel: string,
  images: string[],
  thumbs: string[]
): string[] {
  if (modelLabel.toLowerCase().startsWith("pollinations/")) {
    const first = (thumbs ?? [])[0];
    if (!first || first.length > POLLINATIONS_FREE_MAX_CHARS) return [];
    return [first];
  }
  return images;
}

/** Validate the optional images array: data-URL images only. */
export function parseGameImages(body: Record<string, unknown>): {
  images: string[];
  error?: string;
} {
  const raw = body.images;
  if (raw === undefined) return { images: [] };
  if (!Array.isArray(raw))
    return { images: [], error: "Images must be an array of image data URLs." };
  const images: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string" || !v.startsWith("data:image/")) {
      return {
        images: [],
        error: "One of the attached images couldn't be read — remove it and try again. No images were used.",
      };
    }
    images.push(v);
  }
  if (images.length === 0)
    return { images: [], error: "No usable images were attached — upload a photo or screenshot image." };
  if (images.some((i) => i.length > MAX_GAME_IMAGE_CHARS)) {
    return {
      images: [],
      error: "One of the images is too large — use a smaller photo or screenshot.",
    };
  }
  const totalChars = images.reduce((n, i) => n + i.length, 0);
  if (totalChars > MAX_GAME_IMAGES_TOTAL_CHARS) {
    return {
      images: [],
      error:
        "Those images are too large to send in one batch — remove a few or use smaller photos, and every image you keep will be read.",
    };
  }
  return { images };
}

/** Build the user message for a vision-capable model: the text
 *  prompt plus the attached images as image content parts. */
export function buildImageMessage(textPrompt: string, images: string[]): CoreMessage[] {
  return [
    {
      role: "user",
      content: [
        { type: "text", text: textPrompt },
        ...images.map((image) => ({ type: "image" as const, image })),
      ],
    },
  ];
}

/**
 * Classify a generation failure for the student-facing message.
 * Mirrors lib/providers.ts (isOverloadedError / isTimeoutError) —
 * the patterns are duplicated here on purpose so this pure helper
 * stays dependency-free for the plain node test harness.
 */
export function classifyGameError(err: unknown): GameErrorKind {
  const text = (
    err instanceof Error
      ? `${err.name} ${err.message} ${JSON.stringify(
          (err as { cause?: unknown }).cause ?? ""
        )}`
      : String(err)
  ).toLowerCase();
  if (
    text.includes("timed out") ||
    text.includes("timeout") ||
    text.includes("timedout") ||
    text.includes("aborted") ||
    text.includes("deadline")
  ) {
    return "timeout";
  }
  if (
    text.includes("503") ||
    text.includes("429") ||
    text.includes("overloaded") ||
    text.includes("quota") ||
    text.includes("rate limit") ||
    text.includes("rate_limit") ||
    text.includes("resource exhausted") ||
    text.includes("too many requests") ||
    text.includes("unavailable") ||
    text.includes("high demand") ||
    // Wave 25 Job B — Pollinations' free-tier 429 carries only its
    // body text ("Free limit reached: 1 reply every 45 seconds per
    // IP") — no code, no "rate limit" — so a rate-limited chain
    // used to be classified as a generic provider failure instead
    // of overload. Match the body text (same patterns as
    // isOverloadedError in lib/providers.ts).
    text.includes("free limit reached") ||
    text.includes("1 reply every")
  ) {
    return "overloaded";
  }
  return "provider";
}

// ---------------------------------------------------------------------------
// Spot the Lie Arena round + Bounty Hunter coins (Wave 2).
//
// Spot the Lie existed only as a guide extra (GuideExtras, kind
// "spot-the-lie" on /api/guide-extra); Battle Arena had no round
// type for it. And the Bounty Hunter steal's double bonus was
// in-game points only — no account coins. Both are fixed here, in pure
// helpers the component reuses, so the node tests can prove them.
// ---------------------------------------------------------------------------

/** One statement of a Spot the Lie round: exactly one per round is the lie. */
export type SpotTheLieStatement = {
  text: string;
  isLie: boolean;
  /** Which part of the guide contradicts the lie (empty for true statements). */
  why: string;
};

/** A Spot the Lie round: five statements, exactly one lie. */
export type SpotTheLieRound = {
  statements: SpotTheLieStatement[];
};

/** How many statements a round has (matches the guide-extra schema). */
export const SPOT_THE_LIE_STATEMENT_COUNT = 5;

/**
 * Base points for a correct lie pick — the floor of the trivia
 * 100–500 band (validateFullGame), so a lie pick scores like a
 * lowest-value trivia question. No new scoring currency: the pick
 * runs through the same correct-answer award as trivia.
 */
export const SPOT_THE_LIE_BASE_POINTS = 100;

/**
 * The /api/guide-extra request body for a Spot the Lie round — the
 * SAME kind GuideExtras uses ("spot-the-lie"), so the five
 * statements come from the guide's real content, not from a new
 * prompt or canned lines. `ageTier` is the guide-extra tier id
 * ("middle" default, as the route does).
 */
export function buildSpotTheLieRequest(input: {
  guideText: string;
  ageTier?: string;
}): Record<string, unknown> {
  return {
    kind: "spot-the-lie",
    guideText: (input.guideText ?? "").slice(0, 6000),
    ageTier: input.ageTier ?? "middle",
  };
}

/**
 * Validate a Spot the Lie round from the API: exactly 5 statements,
 * exactly one lie, every statement non-empty, and the lie explained
 * (the "why" names what contradicts it). Returns the round only
 * when it is fully valid — a malformed set is never played.
 */
export function validateSpotTheLieRound(data: unknown): {
  round: SpotTheLieRound | null;
  problems: string[];
} {
  const problems: string[] = [];
  const statements = (data as { statements?: unknown } | null)?.statements;
  if (!Array.isArray(statements)) {
    return { round: null, problems: ["No statements were returned."] };
  }
  if (statements.length !== SPOT_THE_LIE_STATEMENT_COUNT) {
    problems.push(
      `Expected ${SPOT_THE_LIE_STATEMENT_COUNT} statements, got ${statements.length}.`
    );
  }
  let lieCount = 0;
  const clean: SpotTheLieStatement[] = [];
  statements.forEach((s, i) => {
    const obj = (s ?? {}) as Record<string, unknown>;
    const text = typeof obj.text === "string" ? obj.text.trim() : "";
    const isLie = obj.isLie === true;
    const why = typeof obj.why === "string" ? obj.why.trim() : "";
    if (!text) problems.push(`Statement ${i + 1} has no text.`);
    if (isLie) {
      lieCount += 1;
      if (!why) {
        problems.push(
          `The lie (statement ${i + 1}) has no explanation of what contradicts it.`
        );
      }
    }
    clean.push({ text, isLie, why });
  });
  if (lieCount !== 1) {
    problems.push(`Expected exactly 1 lie, got ${lieCount}.`);
  }
  if (problems.length > 0) return { round: null, problems };
  return { round: { statements: clean }, problems: [] };
}

/**
 * Source text for a lie round, best source first: the guide itself,
 * then the topic/notes the game was built from, then the game's own
 * questions + answers (real content, never invented). Empty when
 * there is nothing to build statements from — the caller says so
 * honestly instead of generating from nothing.
 */
export function lieRoundSourceText(input: {
  guideContent?: string | null;
  topicOrNotes?: string | null;
  gameQuestions?: Array<{ question: string; correctAnswer: string }>;
}): string {
  const guide = (input.guideContent ?? "").trim();
  if (guide) return guide.slice(0, 6000);
  const topic = (input.topicOrNotes ?? "").trim();
  if (topic) return topic.slice(0, 6000);
  const lines = (input.gameQuestions ?? [])
    .map((q) => {
      const question = (q?.question ?? "").trim();
      const answer = (q?.correctAnswer ?? "").trim();
      return question && answer ? `${question} — ${answer}` : "";
    })
    .filter(Boolean);
  return lines.join("\n").slice(0, 6000);
}

/**
 * Map the Arena setup's education-level label to the guide-extra
 * age-tier id (lib/ageTier.ts). Unknown / empty levels fall back to
 * "middle", the route's own default. NOTE: the label "Elementary
 * School" cannot tell K–2 from 3–5 apart, so it maps to
 * upper-elementary; a player whose profile tier is early-elementary
 * should pass ageTier explicitly instead.
 */
export function ageTierForEducationLevel(level: string): AgeTierId {
  const v = (level ?? "").toLowerCase();
  if (v.includes("elementary")) return "upper-elementary";
  if (v.includes("middle")) return "middle";
  if (v.includes("high")) return "high";
  if (v.includes("college") || v.includes("university") || v.includes("adult"))
    return "college-adult";
  return "middle";
}

/**
 * The ONE correct-answer points formula trivia and Spot the Lie
 * share: base points + speed bonus + streak combo (3 in a row =
 * +25, 4 = +50, and so on), doubled by a Double Points Shield.
 * Trivia passes its question's points + speed bonus; a lie pick
 * passes SPOT_THE_LIE_BASE_POINTS and no speed bonus (no timer in
 * a lie round). Extracted so the two paths cannot drift apart.
 */
export function correctAnswerAward(input: {
  basePoints: number;
  speedBonus?: number;
  streakAfter: number;
  shieldActive: boolean;
}): { total: number; comboBonus: number } {
  const comboBonus =
    input.streakAfter >= 3 ? 25 * (input.streakAfter - 2) : 0;
  const total =
    (input.basePoints + (input.speedBonus ?? 0) + comboBonus) *
    (input.shieldActive ? 2 : 1);
  return { total, comboBonus };
}

// ---------------------------------------------------------------------------
// Bounty Hunter coins.
//
// The bounty steal's double bonus (+100) was in-game points only:
// finishGame added it to the on-screen score and the stored holder
// target, and nothing ever reached account coins. The steal now also
// awards ONE correct-answer equivalent of real coins — +10, the same
// XP_PER_CORRECT in lib/activity.ts that every correct answer earns
// through the onAnswer/recordQuestion path — exactly once per steal,
// and only when Player 1 (the signed-in account holder) is the one
// who steals it. A steal by another local player is their win, not
// the account holder's, so it earns no account coins.
//
// The +100 in-game points STAY: in-game score (the leaderboard) and
// account coins are separate currencies the code already counts
// separately, so keeping both is not double-counting the same
// reward — and the +100 is the bounty mechanic itself (the stored
// holder target is topScore + 100, the score the next round must
// beat). Removing it would remove the bounty.
// ---------------------------------------------------------------------------

/** Real account coins for a bounty steal: one correct-answer equivalent. */
export const BOUNTY_STEAL_XP = 10;

/** Inputs to the bounty-steal coins decision (mirrors finishGame's guards). */
export type BountyStealInput = {
  bountyMode: boolean;
  playerCount: number;
  relayActive: boolean;
  /** Index of the top scorer this game (0 = Player 1, the account holder). */
  topIndex: number;
  /** The current holder, if any (null = the bounty is unclaimed). */
  holder: { playerIndex: number; score: number } | null;
  topScore: number;
};

/**
 * Whether a bounty steal awards real account coins, and how much.
 * Awards only on a STEAL (a holder exists and the top score beats
 * theirs — taking an unclaimed bounty earns no bonus, in-game or
 * coins) and only to Player 1. After a steal the stored holder score
 * rises to topScore + 100, so the same finish can never award
 * twice: a repeat check with the same topScore finds the holder
 * unbeaten and returns award: false.
 */
export function bountyStealXp(input: BountyStealInput): {
  award: boolean;
  xp: number;
} {
  const steals =
    input.bountyMode &&
    input.playerCount >= 4 &&
    !input.relayActive &&
    input.holder !== null &&
    input.topScore > input.holder.score;
  const mine = steals && input.topIndex === 0;
  return { award: mine, xp: mine ? BOUNTY_STEAL_XP : 0 };
}
