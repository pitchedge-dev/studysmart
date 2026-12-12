/**
 * Scratchpad "Explain This Step Visually" (Wave 43 Job P, user
 * Dec 12): the line checker flags the first wrong step and says
 * what broke there; this turns that ONE flagged step into a
 * ~15-second animated micro-video — hook → teach → recap,
 * compressed Psychology-of-People style (lib/videoStyle.ts),
 * captions on, the exact rule taught with the student's OWN
 * numbers, played by the shared ExplainerPlayer.
 *
 * GENERATION — reuses the existing endpoint, with its limit
 * documented: POST /api/video-explainer only offers
 * quick/story/deep-dive styles; even "quick" is contracted as a
 * ~60s hook → teach → practice → recap → closing script
 * (STYLE_LENGTH_BUDGETS.quick: 60s target / 75s ceiling), and the
 * route always inserts a practice scene after each teach scene —
 * a scene the player WAITS on indefinitely for an answer. That
 * contract cannot itself produce a 15s micro-video. So this lib
 * (a) builds the request so the script is about this one step and
 * this one rule only, then (b) deterministically compresses the
 * returned script to hook → first teach → recap (practice and
 * closing stripped), sentence-trimming narration to a 15s word
 * budget. If the returned script cannot be compressed honestly
 * (no teach scene, or the teach scene never uses the student's
 * numbers), compression FAILS and the caller shows the text hint
 * instead — a video is never faked, padded, or claimed to be 15s
 * when it is not (the component shows the real counted length).
 *
 * NARRATION CLAIM: the only narration is the browser's built-in
 * speechSynthesis voice inside ExplainerPlayer. There is no
 * recorded voice, no server TTS and no paid voice service, and
 * nothing here may claim otherwise.
 *
 * CACHE: keyed by rule + step pattern (numbers abstracted to #),
 * with the student's exact numbers as a variant suffix — the same
 * pattern with different numbers must never replay a video that
 * speaks someone else's numbers. Session-scoped, in-memory only.
 */
import {
  isPracticeScene,
  roleOf,
  totalVideoSeconds,
  trimNarrationToWords,
  type ExplainerScene,
} from "./videoExplainer";
import { ensureScriptStructure } from "./videoStyle";
import type { AgeTierId } from "./ageTier";

/** The one flagged step, exactly as the checker reported it. */
export type FlaggedStepContext = {
  /** The problem the student typed, when they gave one. */
  problem?: string;
  /** The line right before the flagged one (the last good step). */
  previousLine?: string;
  /** The flagged (first wrong) line, verbatim. */
  flaggedLine: string;
  /** 1-based line number in the student's working. */
  lineNumber: number;
  /** The checker's note naming what broke — the exact rule. */
  checkerNote: string;
};

/** ~15s at the player's 150 wpm: hook 7w (3s) + teach 22w (9s) +
 *  recap 7w (3s) = 15s counted by sceneDurationSeconds. */
export const EXPLAIN_STEP_TARGET_SECONDS = 15;
export const EXPLAIN_STEP_WORD_BUDGETS = {
  hook: 7,
  teach: 22,
  recap: 7,
} as const;

/** Numbers as the student wrote them (digits, decimals, simple
 *  fractions), in order, de-duplicated. */
export function extractStepNumbers(text: string): string[] {
  const found = text.match(/-?\d+(?:\.\d+)?(?:\/\d+)?/g) ?? [];
  return [...new Set(found)];
}

/** The student's own numbers across the good line + flagged line. */
export function studentNumbers(ctx: FlaggedStepContext): string[] {
  return extractStepNumbers(`${ctx.previousLine ?? ""} ${ctx.flaggedLine}`);
}

/**
 * A step/rule pattern: numbers abstracted to #, whitespace and
 * case normalised — "2x = 14 + 6" and "3x = 20 + 5" share the
 * pattern "#x = # + #", so the cache identity is the rule and
 * the shape of the mistake, not one student's arithmetic.
 */
export function stepPattern(text: string): string {
  return text
    .toLowerCase()
    .replace(/-?\d+(?:\.\d+)?(?:\/\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Cache key: rule pattern + step pattern + the exact numbers
 * variant. Two students (or two attempts) with the same rule and
 * step shape but different numbers get different keys, so a
 * cached video always speaks the numbers of the step it was made
 * for; the identical step re-clicked is served from cache with
 * no new generation call.
 */
export function explainStepCacheKey(ctx: FlaggedStepContext): string {
  const rule = stepPattern(ctx.checkerNote);
  const step = `${stepPattern(ctx.previousLine ?? "")}>${stepPattern(ctx.flaggedLine)}`;
  const numbers = studentNumbers(ctx).join(",");
  return `explain-step-v1|rule=${rule}|step=${step}|numbers=${numbers}`;
}

export type ExplainStepVideo = {
  title: string;
  scenes: ExplainerScene[];
  totalSeconds: number;
};

/** Session cache, oldest-first eviction. In-memory only — a
 *  reload regenerates; nothing is persisted or sent anywhere. */
export function createExplainStepCache(maxEntries = 20) {
  const map = new Map<string, ExplainStepVideo>();
  return {
    get(key: string): ExplainStepVideo | null {
      return map.get(key) ?? null;
    },
    set(key: string, video: ExplainStepVideo): void {
      map.delete(key);
      map.set(key, video);
      while (map.size > maxEntries) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
    },
    get size(): number {
      return map.size;
    },
  };
}

/** The shared session cache the component uses. */
export const explainStepCache = createExplainStepCache();

/**
 * The request for the existing /api/video-explainer endpoint.
 * The endpoint's own system prompt mandates its full script
 * shape, so the step context travels in `notes` (which the route
 * treats as the source material the script must teach from) with
 * hard micro-video constraints: this one rule, this student's
 * numbers as digits, no new example, short sentences sized for
 * the 15s budget. The correct final answer is deliberately NOT
 * sent — the video teaches the broken step, it does not re-solve
 * the problem.
 */
export function buildExplainStepRequest(
  ctx: FlaggedStepContext,
  ageTier?: AgeTierId
): { topic: string; notes: string; style: "quick"; ageTier?: AgeTierId } {
  const numbers = studentNumbers(ctx);
  const notes = [
    `MICRO-VIDEO ABOUT ONE FLAGGED STEP ONLY. A line checker flagged line ${ctx.lineNumber} of this student's working as the first wrong step. Teach ONLY the exact rule that broke there — nothing else from the topic.`,
    ctx.problem?.trim() ? `The problem: ${ctx.problem.trim()}` : null,
    ctx.previousLine?.trim()
      ? `The last correct line before it: ${ctx.previousLine.trim()}`
      : null,
    `The flagged wrong line, exactly as the student wrote it: ${ctx.flaggedLine.trim()}`,
    `What the checker said broke there (the exact rule to teach): ${ctx.checkerNote.trim()}`,
    numbers.length > 0
      ? `The student's own numbers are: ${numbers.join(", ")}. Use THESE numbers, written as digits exactly as shown, in the teach scene. Do not invent a new example and do not use different numbers.`
      : `Use the student's own symbols from the flagged line exactly as written. Do not invent a new example.`,
    `LENGTH — this becomes a 15-second micro-video, so write tiny: hook narration 6–7 words; the FIRST teach scene exactly two short sentences totalling 20–22 words (sentence 1 names the rule, sentence 2 applies it to the student's numbers above); recap narration 6–7 words restating the rule. Short sentences only — a longer script will be cut at sentence boundaries.`,
    `On-screen text for the teach scene: the flagged line itself. Never give the final answer to the whole problem — only fix this one step.`,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    topic: `The exact rule in this flagged step: ${ctx.checkerNote.trim()}`,
    notes,
    style: "quick",
    ...(ageTier ? { ageTier } : {}),
  };
}

/**
 * Trim narration to a word budget without cutting mid-sentence
 * when that is possible: whole sentences first (the shared
 * trimNarrationToWords), then whole clauses at , ; — boundaries.
 * A single clause still over budget is returned whole and the
 * caller's duration check decides — narration is never chopped
 * mid-thought to fake the length.
 */
export function trimStepNarration(narration: string, maxWords: number): string {
  const bySentence = trimNarrationToWords(narration, maxWords);
  const count = (t: string) => t.split(/\s+/).filter(Boolean).length;
  if (count(bySentence) <= maxWords) return bySentence;
  const clauses = bySentence
    .split(/(?<=[,;—])\s+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const kept: string[] = [];
  let words = 0;
  for (const clause of clauses) {
    const n = count(clause);
    if (kept.length > 0 && words + n > maxWords) break;
    kept.push(clause);
    words += n;
  }
  const joined = kept.join(" ").replace(/[,;—]\s*$/, "");
  return /[.!?]$/.test(joined) ? joined : `${joined}.`;
}

/**
 * Pick whole sentences within a word budget, preferring the
 * sentences that carry the student's numbers — a plain
 * first-sentences trim can drop the very sentence that applies
 * the rule to their working and keep only the generic rule.
 * Original order is preserved in the output.
 */
export function selectStepNarration(
  narration: string,
  maxWords: number,
  preferredTokens: string[]
): string {
  const count = (t: string) => t.split(/\s+/).filter(Boolean).length;
  if (count(narration) <= maxWords) return narration.trim();
  const sentences = narration
    .split(/(?<=[.!?])\s+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (sentences.length <= 1) return trimStepNarration(narration, maxWords);
  const preferred = sentences.map((x) =>
    preferredTokens.some((t) => x.includes(t))
  );
  const kept = new Set<number>();
  let words = 0;
  const tryKeep = (i: number) => {
    const n = count(sentences[i]);
    if (words + n <= maxWords) {
      kept.add(i);
      words += n;
    }
  };
  sentences.forEach((_, i) => {
    if (preferred[i]) tryKeep(i);
  });
  sentences.forEach((_, i) => {
    if (!preferred[i]) tryKeep(i);
  });
  if (kept.size === 0) return trimStepNarration(narration, maxWords);
  return sentences.filter((_, i) => kept.has(i)).join(" ");
}

export type CompressResult =
  | { ok: true; video: ExplainStepVideo }
  | { ok: false; problems: string[] };

/**
 * Compress a script from /api/video-explainer to the 15s
 * hook → teach → recap micro-video, or fail honestly.
 *
 * - Practice scenes (the player waits on them indefinitely) and
 *   the closing question are stripped; only the first teach
 *   scene survives — one step, one rule.
 * - A missing hook/recap is built by ensureScriptStructure from
 *   the teach scene's own words only (never a new fact).
 * - Narration sentence-trims to EXPLAIN_STEP_WORD_BUDGETS; the
 *   counted total must fit EXPLAIN_STEP_TARGET_SECONDS. The
 *   endpoint contracts hook/recap narration at 10–30 words, so
 *   when model framing cannot sentence-trim into budget it is
 *   replaced by deterministic framing built only from the line
 *   number / teach title (no new fact) rather than chopped
 *   mid-sentence. The teach scene is always the model's own.
 * - The teach narration must actually use the student's numbers
 *   (when the step has any) — a generic rule video that ignores
 *   their working is rejected, not shown.
 * - The teach on-screen text is the flagged line verbatim, so
 *   frame-by-frame the student sees their own step.
 */
export function compressToExplainStepVideo(
  title: string,
  scenes: ExplainerScene[],
  ctx: FlaggedStepContext
): CompressResult {
  const problems: string[] = [];
  const conceptOnly = scenes.filter((s) => !isPracticeScene(s));
  const structured = ensureScriptStructure(conceptOnly);
  const hook = structured.find((s) => roleOf(s) === "hook");
  const teach = structured.find((s) => roleOf(s) === "teach");
  const recap = structured.find((s) => roleOf(s) === "recap");
  if (!teach) problems.push("the generated script has no teach scene");
  if (!hook) problems.push("the generated script has no hook scene");
  if (!recap) problems.push("the generated script has no recap scene");
  if (!hook || !teach || !recap) return { ok: false, problems };

  const numbers = studentNumbers(ctx);
  const teachNarration = selectStepNarration(
    teach.narration,
    EXPLAIN_STEP_WORD_BUDGETS.teach,
    numbers
  );
  if (
    numbers.length > 0 &&
    !numbers.some((n) => teachNarration.includes(n))
  ) {
    problems.push(
      "the teach scene never uses the student's own numbers"
    );
  }

  const wordCount = (t: string) => t.split(/\s+/).filter(Boolean).length;
  const hookTrimmed = trimStepNarration(
    hook.narration,
    EXPLAIN_STEP_WORD_BUDGETS.hook
  );
  const hookNarration =
    wordCount(hookTrimmed) <= EXPLAIN_STEP_WORD_BUDGETS.hook
      ? hookTrimmed
      : `Wait — line ${ctx.lineNumber} breaks one rule!`;
  const recapTrimmed = trimStepNarration(
    recap.narration,
    EXPLAIN_STEP_WORD_BUDGETS.recap
  );
  const recapNarration =
    wordCount(recapTrimmed) <= EXPLAIN_STEP_WORD_BUDGETS.recap
      ? recapTrimmed
      : `Remember: ${teach.title
          .replace(/[.!?]+$/, "")
          .trim()
          .split(/\s+/)
          .slice(0, 3)
          .join(" ")
          .toLowerCase()}. That's the fix!`;

  const compressed: ExplainerScene[] = [
    {
      ...hook,
      kind: "concept",
      role: "hook",
      narration: hookNarration,
    },
    {
      ...teach,
      kind: "concept",
      role: "teach",
      conceptId: "concept-1",
      narration: teachNarration,
      onScreenText: ctx.flaggedLine.trim(),
    },
    {
      ...recap,
      kind: "concept",
      role: "recap",
      narration: recapNarration,
    },
  ];
  const totalSeconds = totalVideoSeconds(compressed);
  if (totalSeconds > EXPLAIN_STEP_TARGET_SECONDS) {
    problems.push(
      `the compressed script still runs ${totalSeconds}s, over the ${EXPLAIN_STEP_TARGET_SECONDS}s budget`
    );
  }
  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    video: {
      title: title.trim() || `Line ${ctx.lineNumber}: what broke here`,
      scenes: compressed,
      totalSeconds,
    },
  };
}

/**
 * The text hint shown when generation fails or the script cannot
 * be compressed honestly: the checker's own note — the same hint
 * already beside the flagged line, never a made-up explanation.
 */
export function explainStepFallbackHint(ctx: FlaggedStepContext): string {
  const note = ctx.checkerNote.trim();
  if (note) return note;
  return ctx.previousLine?.trim()
    ? `Compare line ${ctx.lineNumber} with the line above it (${ctx.previousLine.trim()}) — one rule changed between them. Fix that step, then check again.`
    : `Re-check line ${ctx.lineNumber} on its own — one rule broke there. Fix that step, then check again.`;
}
