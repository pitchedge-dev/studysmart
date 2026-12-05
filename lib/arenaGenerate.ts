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
import { normalizeAnswer } from "./arenaQuestions";

/** Game lengths the setup screen offers (BattleArena GAME_LENGTHS). */
export type ArenaGameLength = 10 | 20 | 30;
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
  /** Chosen length — the question count must match this exactly. */
  gameLength: ArenaGameLength;
  /** 1, 2, or 4 players. */
  playerCount: number;
  topicType?: string;
  educationLevel?: string;
  testTiming?: string;
  studyHours?: string;
  includeQuiz?: boolean;
  includeConcepts?: boolean;
  /** Downscaled data-URL images (max 3) for vision models. */
  images?: string[];
  /** A template the student picked (secondary path only). */
  chosenTemplate?: unknown;
  /** Open the finished game straight in the Blitz round. */
  blitz?: boolean;
};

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
  const body: Record<string, unknown> = {
    topicOrNotes: input.source,
    step: "full",
    playerCount: input.playerCount,
    questionCount: input.gameLength,
    topicType: input.topicType,
    educationLevel: input.educationLevel || undefined,
    testTiming: input.testTiming || undefined,
    studyHours: input.studyHours || undefined,
    includeQuiz: input.includeQuiz,
    includeConcepts: input.includeConcepts,
    ...(input.images && input.images.length > 0
      ? { images: input.images }
      : {}),
  };
  if (input.chosenTemplate !== undefined) {
    body.chosenTemplate = input.chosenTemplate;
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
  testTiming?: string;
  studyHours?: string;
  includeQuiz?: boolean;
  includeConcepts?: boolean;
  images?: string[];
}): Record<string, unknown> {
  return {
    topicOrNotes: input.source,
    step: "templates",
    topicType: input.topicType,
    educationLevel: input.educationLevel || undefined,
    testTiming: input.testTiming || undefined,
    studyHours: input.studyHours || undefined,
    includeQuiz: input.includeQuiz,
    includeConcepts: input.includeConcepts,
    ...(input.images && input.images.length > 0
      ? { images: input.images }
      : {}),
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
 * deduped by normalized front, so a repeated question never makes a
 * duplicate card.
 */
export function deriveCardsFromQuestions(
  questions: ArenaGameQuestion[],
  maxCards = 12
): ArenaGameCard[] {
  const seen = new Set<string>();
  const cards: ArenaGameCard[] = [];
  for (const q of questions ?? []) {
    const front = (q?.question ?? "").trim();
    const back = (q?.correctAnswer ?? "").trim();
    if (!front || !back) continue;
    const key = normalizeAnswer(front);
    if (seen.has(key)) continue;
    seen.add(key);
    cards.push({ front, back });
    if (cards.length >= maxCards) break;
  }
  return cards;
}

/**
 * Check a generated game against what was requested. Returns every
 * problem found — empty means the game is exactly what the student
 * asked for: the FULL question count for the chosen length, each
 * question with exactly 4 distinct options, one correct answer among
 * them, an explanation, points in the 100–500 band, and no repeated
 * question. A game with problems is still playable where possible;
 * the caller shows the shortfall honestly instead of pretending the
 * game is complete.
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
