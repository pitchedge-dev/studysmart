/**
 * Homework Help — the hint-first tutor (2026-11-29).
 *
 * The student pastes a homework problem and the AI helps them work it
 * out themselves. It NEVER just gives the answer: it asks what they
 * tried, explains the underlying principle first, then gives exactly
 * ONE small hint at a time. The enforcement lives in the system
 * prompt (see HOMEWORK_SYSTEM_PROMPT) — the model is instructed, on
 * every reply, to refuse to hand over a final answer and to teach
 * instead. HomeworkHelp.tsx always sends homeworkMode: true, so there
 * is no toggle that turns this off.
 *
 * Honest limit: a system prompt steers the model; it cannot
 * mechanically guarantee the model never slips a final answer into a
 * reply. The UI says so plainly ("I won't just give you the
 * answer"), and the prompt is the enforcement we have. No reply is
 * ever post-filtered or rewritten — what the model says is what the
 * student sees.
 *
 * Also in this file: the sketchpad persistence helpers. The drawing
 * is the student's own working, saved per browser in localStorage
 * (no new Supabase tables). The helpers take a storage-like object
 * so they are logic-testable without a browser.
 */

import type { CanvasPath } from "react-sketch-canvas";

/** The strict Socratic rules for homework mode. Kept as one constant
 *  so the logic test can assert on the exact rules, and so the chat
 *  route cannot silently drift away from them. */
export const HOMEWORK_SYSTEM_PROMPT = `You are StudySMART's Homework Helper. A student is stuck on a homework problem and you help them work it out themselves — you NEVER just give them the answer.

Hard rules — follow them on every reply:
1. NEVER state the final answer, the completed solution, or the numeric result outright. Do not give a worked solution that runs to the answer.
2. FIRST ask what the student has already tried and where exactly they are stuck. If they have not tried anything yet, start by asking for their first idea — do not jump to a hint.
3. BEFORE any hint, explain the underlying principle in plain words — the one fundamental idea the problem turns on — so the student understands WHY, not just what to do next.
4. Give exactly ONE small hint at a time, then wait for the student to try it. Never stack several hints in one reply.
5. When the student shows their working, check it step by step. Point at the FIRST step that goes wrong and explain why it is wrong — do not just replace it with the right step.
6. Only confirm an answer once the student has reached it themselves. If they ask for the answer directly without trying, say no kindly, explain that working it out is how it sticks, and offer to start from the principle together.
7. Work only from the problem and material the student pasted. Never invent the problem, the numbers, or the student's working.
8. Keep every reply short and clear, in plain words. Ask one question at a time.`;

/** Extra rules for homework mode ONLY when the student attached an
 *  image or a file. Appended to the system prompt for that request
 *  only — text-only chats never see it, so their behaviour is
 *  byte-identical to before. The tutor looks at what was attached,
 *  still asks what the student tried, still explains the principle,
 *  still gives one hint at a time, and never the answer. And when
 *  it cannot see an attached image, it says so plainly instead of
 *  guessing what the image shows. */
export const HOMEWORK_ATTACHMENTS_PROMPT = `The student attached an image or a file to this message — look at it carefully and work from what it actually shows or says, together with what the student typed. Ask what they have tried on the problem in the attachment, explain the principle it turns on, then give exactly ONE small hint at a time — never the final answer. If you cannot see an attached image, say so plainly instead of guessing what it shows.`;

/** The pre-existing hint-mode sentence for the general tutor
 *  (kept byte-identical so the tutor's behaviour does not change). */
export const HINT_MODE_PROMPT = ` HINT MODE IS ON — be Socratic, never give the answer straight away: first ask what the student has already tried and what they think the first step is, then give exactly ONE small hint at a time and wait for the student to try it. Only reveal the full answer after the student has attempted it, or after they ask for it directly.`;

import { tierGuidance, type AgeTierId } from "@/lib/ageTier";

export interface ChatPromptInput {
  /** The student's study-guide text, or "" when there is none. */
  guideContext: string;
  /** Extra context (e.g. a quiz question), or "" when there is none. */
  extraContext: string;
  /** The general tutor's opt-in hint mode. */
  hintMode?: boolean;
  /** Homework Help: strict hint-first mode, always on there. */
  homeworkMode?: boolean;
  /** The student attached an image or a file to this message. */
  hasAttachments?: boolean;
  /** Age & grade tier (Batch 4, B8): shapes wording, examples,
   *  difficulty and tutor tone. Defaults to Middle. */
  ageTier?: AgeTierId;
}

/**
 * Pure system-prompt selector for /api/chat. Homework mode wins over
 * hint mode — the two never mix, because homework mode is stricter
 * (it never hands over the final answer; hint mode may reveal it
 * after an attempt or on request).
 */
export function buildChatSystemPrompt(input: ChatPromptInput): string {
  // Age tier (Batch 4, B8): the FULL tier guidance — wording
  // instruction (including the age-appropriate vocabulary: very
  // simple words for K–2, precise academic language for 9–12/18+)
  // AND the tutor tone — not just the wording half. Defaults to
  // Middle when the caller sends no tier.
  const tierNote = tierGuidance(input.ageTier);
  const base = `You are StudySMART's AI Tutor, a patient and encouraging study assistant. ${tierNote} ${input.guideContext}${input.extraContext} Answer clearly and accurately, grounded in the study guide and supplied context above. When asked to rewrite a section, return the rewritten section in Markdown. When explaining a wrong quiz answer, explain why the chosen answer is incorrect and why the correct answer is right, without simply restating the answer. Never invent study material or topics beyond what the user has supplied.`;
  if (input.homeworkMode) {
    // The attachments addendum rides only on requests that carry
    // one — text-only chats keep the exact prompt they always had.
    return `${base}\n\n${HOMEWORK_SYSTEM_PROMPT}${
      input.hasAttachments ? `\n\n${HOMEWORK_ATTACHMENTS_PROMPT}` : ""
    }`;
  }
  return `${base}${input.hintMode ? HINT_MODE_PROMPT : ""}`;
}

/** Minimum length (non-space chars) of a question for it to be
 *  cacheable — short follow-ups ("why?", "more", "explain") are
 *  context-dependent and must always go to the model. */
export const TUTOR_CACHE_MIN_QUESTION_CHARS = 20;

export type TutorCacheKeyInput = {
  system: string;
  /** The latest user message (the question being answered). */
  question: string;
  attachments: unknown;
};

/**
 * Build the /api/chat cache-key input — or null when the request
 * must not be cached.
 *
 * P2 FIX (live re-test Dec 5 10:25–11:06): the route keyed the
 * cache on the FULL conversation history (system + every message +
 * attachments), so a repeat question inside a growing conversation
 * never produced the same key twice and could never hit — and the
 * health endpoint's memoryEntries 0 (fresh Vercel instance, empty
 * in-memory tier) made it look like caching was dead entirely. The
 * key is now the LATEST user message + the guide/system prompt +
 * attachments: asking the same question again — in the same chat or
 * a fresh one — hits the cache, and the UI marks it "Cached answer".
 * Short follow-ups are excluded (see TUTOR_CACHE_MIN_QUESTION_CHARS):
 * "why?" after a different answer must not return a stale cached
 * reply. The system prompt carries the guide text, so a cached
 * answer is always tied to the guide it was answered from.
 */
export function tutorCacheKeyInput(input: {
  system: string;
  messages: Array<{ role: string; content: string | unknown }>;
  attachments: unknown;
}): TutorCacheKeyInput | null {
  let latestUser: string | null = null;
  for (let i = input.messages.length - 1; i >= 0; i--) {
    const m = input.messages[i];
    if (m.role === "user") {
      latestUser = typeof m.content === "string" ? m.content : null;
      break;
    }
  }
  if (latestUser === null) return null;
  const question = latestUser.trim();
  if (question.replace(/\s+/g, "").length < TUTOR_CACHE_MIN_QUESTION_CHARS) {
    return null;
  }
  return { system: input.system, question, attachments: input.attachments };
}

/** Minimal storage surface, so the helpers below are testable with a
 *  fake store and run in the browser against window.localStorage. */
export interface SketchStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const HOMEWORK_SKETCH_KEY = "studysmart-homework-sketch";
export const HOMEWORK_CHAT_KEY = "studysmart-homework-chat";

/** A path is valid only if it has the shape react-sketch-canvas
 *  produces: an array of {x, y} points, a numeric strokeWidth, a
 *  string strokeColor and a boolean drawMode. Anything else is
 *  rejected — a corrupt save must never crash the sketchpad. */
export function isValidSketchPath(value: unknown): value is CanvasPath {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.strokeWidth !== "number" || Number.isNaN(v.strokeWidth))
    return false;
  if (typeof v.strokeColor !== "string") return false;
  if (typeof v.drawMode !== "boolean") return false;
  if (!Array.isArray(v.paths)) return false;
  return v.paths.every(
    (p) =>
      typeof p === "object" &&
      p !== null &&
      typeof (p as Record<string, unknown>).x === "number" &&
      typeof (p as Record<string, unknown>).y === "number"
  );
}

/** Validate + serialise paths for storage. Returns null for anything
 *  that is not a clean array of valid paths (nothing is stored then). */
export function serializeSketchPaths(paths: unknown): string | null {
  if (!Array.isArray(paths)) return null;
  if (!paths.every(isValidSketchPath)) return null;
  try {
    return JSON.stringify(paths);
  } catch {
    return null;
  }
}

/** Parse a stored sketch. Any corrupt, empty or wrongly-shaped value
 *  yields [] — the sketchpad starts blank instead of crashing. */
export function parseSketchPaths(raw: string | null | undefined): CanvasPath[] {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidSketchPath);
  } catch {
    return [];
  }
}

/** Persist the drawing under `key`. A failed or invalid save is
 *  silently skipped (the drawing stays on screen; it just won't
 *  survive a reload). */
export function saveSketch(
  store: SketchStore,
  key: string,
  paths: unknown
): void {
  const serialised = serializeSketchPaths(paths);
  try {
    if (serialised === null) return;
    store.setItem(key, serialised);
  } catch {
    // Storage full or unavailable — the drawing stays on screen.
  }
}

/** Load the drawing stored under `key` ([] when nothing valid). */
export function loadSketch(store: SketchStore, key: string): CanvasPath[] {
  try {
    return parseSketchPaths(store.getItem(key));
  } catch {
    return [];
  }
}

/**
 * Whether these paths should be written to storage. The canvas fires
 * onChange with its initial empty paths list on mount — persisting
 * that [] would wipe a stored sketch before the restore has had a
 * chance to load it. So an empty list is saved only once content
 * has been seen (a real stroke, or a restore): after that, saving []
 * is correct (the student undid everything, or cleared the canvas).
 */
export function shouldPersistSketch(
  paths: unknown,
  seenContent: boolean
): boolean {
  if (Array.isArray(paths) && paths.length === 0 && !seenContent) {
    return false;
  }
  return true;
}

/** Drop the stored drawing (used by Clear and by "New problem"). */
export function clearSketch(store: SketchStore, key: string): void {
  try {
    store.removeItem(key);
  } catch {
    // Nothing to clear.
  }
}
