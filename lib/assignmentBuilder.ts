/**
 * Assignment Builder — pure data model (Dec 5). No React, no network,
 * no Supabase here so the logic tests can import it directly.
 *
 * Storage note: school_tasks has no JSON column, so an AssignmentDoc
 * travels inside the task's `description` text field behind a versioned
 * marker (see encode/decode below). The teacher task list never renders
 * descriptions, and the student panel decodes the marker instead of
 * showing raw JSON — so the payload never leaks as visible text.
 */

import type { AssignmentSubject } from "./symbolPalettes";

export type QuestionBlockType =
  | "multiple-choice"
  | "free-response"
  | "fill-blank"
  | "multi-part"
  | "matching"
  | "diagram";

export const QUESTION_BLOCK_TYPES: Array<{
  type: QuestionBlockType;
  label: string;
  hint: string;
}> = [
  { type: "multiple-choice", label: "Multiple Choice", hint: "4 options, one correct answer" },
  { type: "free-response", label: "Free-Response / Show Your Work", hint: "Written answer with work space" },
  { type: "fill-blank", label: "Fill-in-the-Blank", hint: "One blank, one expected answer" },
  { type: "multi-part", label: "Multi-Part (a, b, c)", hint: "One question, up to 3 sub-parts" },
  { type: "matching", label: "Matching", hint: "Pairs of terms to match up" },
  { type: "diagram", label: "Diagram / Image Upload", hint: "Image + a question about it" },
];

export type MatchingPair = { left: string; right: string };

export type AssignmentQuestion = {
  id: string;
  type: QuestionBlockType;
  /** The question text itself. */
  prompt: string;
  /** Multiple Choice: exactly 4 option slots (may be empty while drafting). */
  options: string[];
  /** Multiple Choice: index into options, or null while undecided. */
  correctOption: number | null;
  /** Expected answer / answer key for free-response, fill-in-the-blank,
   *  and diagram questions. */
  answerKey: string;
  /** Multi-Part: sub-prompts for a, b, c (empty slots allowed). */
  parts: string[];
  /** Matching: left/right pairs. */
  pairs: MatchingPair[];
  /** Diagram: image as a data URL, or null. */
  imageDataUrl: string | null;
  imageName: string | null;
};

export type AssignmentDoc = {
  title: string;
  subject: AssignmentSubject | "";
  questions: AssignmentQuestion[];
  hintOnly: boolean;
  studyMode: boolean;
};

export const MAX_ASSIGNMENT_QUESTIONS = 100;
export const MAX_DIAGRAM_BYTES = 50 * 1024 * 1024;
/** Encoded assignment payloads bigger than this are refused at assign
 *  time — a multi-megabyte data URL in a text column is not a save
 *  anyone can rely on. The teacher is told to shrink the image. */
export const MAX_ENCODED_ASSIGNMENT_CHARS = 1_000_000;

export function newQuestionId(): string {
  return `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function blankQuestion(type: QuestionBlockType): AssignmentQuestion {
  return {
    id: newQuestionId(),
    type,
    prompt: "",
    options: type === "multiple-choice" ? ["", "", "", ""] : [],
    correctOption: null,
    answerKey: "",
    parts: type === "multi-part" ? ["", "", ""] : [],
    pairs:
      type === "matching"
        ? [
            { left: "", right: "" },
            { left: "", right: "" },
            { left: "", right: "" },
          ]
        : [],
    imageDataUrl: null,
    imageName: null,
  };
}

/**
 * Build exactly `count` question cards. Kept cards keep every byte the
 * teacher already typed; raising appends blank Multiple Choice cards;
 * lowering drops cards from the end only. Counts are clamped to
 * 1..MAX_ASSIGNMENT_QUESTIONS.
 */
export function adjustQuestionCount(
  questions: AssignmentQuestion[],
  count: number
): AssignmentQuestion[] {
  const n = Math.max(1, Math.min(MAX_ASSIGNMENT_QUESTIONS, Math.floor(count) || 1));
  if (n === questions.length) return questions;
  if (n < questions.length) return questions.slice(0, n);
  const out = [...questions];
  while (out.length < n) out.push(blankQuestion("multiple-choice"));
  return out;
}

export function blankAssignment(): AssignmentDoc {
  return { title: "", subject: "", questions: [], hintOnly: false, studyMode: false };
}

/** Problems that must be fixed before an assignment can be published.
 *  Empty = ready. Never invents content to fill the gaps. */
export function validateAssignmentDoc(doc: AssignmentDoc): string[] {
  const problems: string[] = [];
  if (!doc.title.trim()) problems.push("Give the assignment a title first.");
  if (doc.questions.length === 0) problems.push("Add at least one question.");
  doc.questions.forEach((q, i) => {
    const n = i + 1;
    if (!q.prompt.trim()) {
      problems.push(`Question ${n} has no question text yet.`);
      return;
    }
    if (q.type === "multiple-choice") {
      const filled = q.options.filter((o) => o.trim()).length;
      if (filled < 2) problems.push(`Question ${n} needs at least 2 answer options.`);
      if (q.correctOption === null || !q.options[q.correctOption]?.trim()) {
        problems.push(`Question ${n} needs a correct answer picked.`);
      }
    }
    if (q.type === "multi-part" && q.parts.filter((p) => p.trim()).length === 0) {
      problems.push(`Question ${n} needs at least one sub-part (a, b, or c).`);
    }
    if (q.type === "matching" && q.pairs.filter((p) => p.left.trim() && p.right.trim()).length < 2) {
      problems.push(`Question ${n} needs at least 2 matching pairs.`);
    }
    if (q.type === "diagram" && !q.imageDataUrl) {
      problems.push(`Question ${n} needs a diagram image uploaded.`);
    }
  });
  return problems;
}

// ---------------------------------------------------------------------------
// Storage in school_tasks.description
// ---------------------------------------------------------------------------

export const ASSIGNMENT_DESCRIPTION_PREFIX = "__ASSIGNMENT_BUILDER_V1__\n";

export function encodeAssignmentDescription(doc: AssignmentDoc): string {
  return ASSIGNMENT_DESCRIPTION_PREFIX + JSON.stringify(doc);
}

export function isAssignmentDescription(description: string | null | undefined): boolean {
  return !!description && description.startsWith(ASSIGNMENT_DESCRIPTION_PREFIX);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Parse an assignment payload out of a task description, or null when
 *  the description is plain text / a corrupt payload. Never throws. */
export function decodeAssignmentDescription(
  description: string | null | undefined
): AssignmentDoc | null {
  if (!isAssignmentDescription(description)) return null;
  try {
    const raw = JSON.parse(description!.slice(ASSIGNMENT_DESCRIPTION_PREFIX.length)) as unknown;
    if (!isRecord(raw) || typeof raw.title !== "string" || !Array.isArray(raw.questions)) {
      return null;
    }
    const questions: AssignmentQuestion[] = (raw.questions as unknown[])
      .filter(isRecord)
      .map((q) => ({
        id: typeof q.id === "string" ? q.id : newQuestionId(),
        type: QUESTION_BLOCK_TYPES.some((b) => b.type === q.type)
          ? (q.type as QuestionBlockType)
          : "free-response",
        prompt: typeof q.prompt === "string" ? q.prompt : "",
        options: Array.isArray(q.options)
          ? (q.options as unknown[]).filter((o): o is string => typeof o === "string").slice(0, 4)
          : [],
        correctOption:
          typeof q.correctOption === "number" && q.correctOption >= 0 && q.correctOption < 4
            ? q.correctOption
            : null,
        answerKey: typeof q.answerKey === "string" ? q.answerKey : "",
        parts: Array.isArray(q.parts)
          ? (q.parts as unknown[]).filter((p): p is string => typeof p === "string").slice(0, 3)
          : [],
        pairs: Array.isArray(q.pairs)
          ? (q.pairs as unknown[])
              .filter(isRecord)
              .map((p) => ({
                left: typeof p.left === "string" ? p.left : "",
                right: typeof p.right === "string" ? p.right : "",
              }))
          : [],
        imageDataUrl: typeof q.imageDataUrl === "string" ? q.imageDataUrl : null,
        imageName: typeof q.imageName === "string" ? q.imageName : null,
      }));
    return {
      title: raw.title,
      subject: (raw.subject as AssignmentSubject) ?? "",
      questions,
      hintOnly: raw.hintOnly === true,
      studyMode: raw.studyMode === true,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Battle Arena conversion — same shape as BattleArena's GameData
// (defined here structurally so lib never imports a component file).
// ---------------------------------------------------------------------------

export type ArenaGameQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  points: number;
};

export type ArenaGameData = {
  title: string;
  gameType?: string;
  gameDescription?: string;
  questions: ArenaGameQuestion[];
};

/**
 * Convert the assignment's own Multiple Choice questions into arena
 * questions. Only questions the teacher actually wrote, with 4
 * non-empty options and a picked correct answer, become game
 * questions — anything incomplete is left out, never guessed at.
 * Free-response / fill-in / multi-part / matching / diagram questions
 * cannot be played as multiple-choice rounds, so they are not
 * converted (the launcher tops the game up from the API instead).
 */
export function assignmentToGameData(doc: AssignmentDoc): {
  game: ArenaGameData;
  converted: number;
  skipped: number;
} {
  const questions: ArenaGameQuestion[] = [];
  let skipped = 0;
  for (const q of doc.questions) {
    if (q.type !== "multiple-choice") {
      skipped += 1;
      continue;
    }
    const options = q.options.map((o) => o.trim());
    const correct =
      q.correctOption !== null ? options[q.correctOption] : undefined;
    if (!q.prompt.trim() || options.some((o) => !o) || !correct) {
      skipped += 1;
      continue;
    }
    questions.push({
      question: q.prompt.trim(),
      options,
      correctAnswer: correct,
      explanation: q.answerKey.trim(),
      points: 10,
    });
  }
  return {
    game: {
      title: doc.title.trim() || "Assignment Game",
      gameType: "Assignment Game",
      gameDescription: doc.subject
        ? `Battle Arena game from the ${doc.subject} assignment “${doc.title.trim()}”.`
        : `Battle Arena game from the assignment “${doc.title.trim()}”.`,
      questions,
    },
    converted: questions.length,
    skipped,
  };
}
