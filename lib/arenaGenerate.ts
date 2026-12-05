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
  /** Small thumbnails of the same photos (max 3, ~320px) — sent
   *  ONLY to Pollinations, whose free tier caps the whole prompt at
   *  16,000 chars and 413s on a full-size photo. */
  imageThumbs?: string[];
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
    ...(input.imageThumbs && input.imageThumbs.length > 0
      ? { imageThumbs: input.imageThumbs }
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
  imageThumbs?: string[];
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
    ...(input.imageThumbs && input.imageThumbs.length > 0
      ? { imageThumbs: input.imageThumbs }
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

/** Max images per game request (the browser downscales them first;
 *  the hosted function body limit is ~4.5 MB, so each image is also
 *  capped by length). */
export const MAX_GAME_IMAGES = 3;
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
  const images = raw
    .filter((v): v is string => typeof v === "string" && v.startsWith("data:image/"))
    .slice(0, MAX_GAME_IMAGES);
  if (images.length === 0)
    return { images: [], error: "No usable images were attached — upload a photo or screenshot image." };
  if (images.some((i) => i.length > MAX_GAME_IMAGE_CHARS)) {
    return {
      images: [],
      error: "One of the images is too large — use a smaller photo or screenshot.",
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
    text.includes("high demand")
  ) {
    return "overloaded";
  }
  return "provider";
}
