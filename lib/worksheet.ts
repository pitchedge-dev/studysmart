/**
 * Printable worksheet builder (Dec 1–3 mega-spec, item 1).
 *
 * Every generated guide gets an auto-built printable worksheet: the
 * guide's own practice problems, quiz questions and curveball
 * questions, each with lined answer space, plus an optional answer
 * key. Nothing is invented — a worksheet only ever contains questions
 * the guide itself already has. Export is via the browser print flow
 * (Print / Save as PDF, and "Open in Notability" via the printed PDF),
 * which needs no server and no new dependency.
 */

import type { CountableGuide } from "./questionCount";

export type WorksheetLength = "short" | "medium" | "long";

/** How many questions each worksheet length aims for. */
export const WORKSHEET_LENGTHS: Record<WorksheetLength, { label: string; target: number }> = {
  short: { label: "Short (10 questions)", target: 10 },
  medium: { label: "Medium (20 questions)", target: 20 },
  long: { label: "Long (30 questions)", target: 30 },
};

export type WorksheetQuestion = {
  number: number;
  /** The question text, taken from the guide. */
  prompt: string;
  /** Where in the guide this question came from (module / quiz / curveball). */
  source: string;
  /** The correct answer — shown only when the answer key is on. */
  answer: string;
  /** Explanation from the guide, when the guide has one. */
  explanation?: string;
  /** Lined answer-space rows rendered under the question. */
  answerLines: number;
  /**
   * Wave 26 Job D — what the numeric-consistency check (below)
   * found for this item's key against its working: "repaired"
   * means the key was replaced by the working's own recomputed
   * final value; "mismatch" means the working and the key
   * disagree but the check could not repair confidently, so the
   * key is shown as-is and the UI says to double-check it.
   * Absent when the item has no computable working to check.
   */
  keyNote?: "repaired" | "mismatch";
};

// ---------------------------------------------------------------------------
// Worksheet answer-key arithmetic check (Wave 26 Job D).
//
// ROOT CAUSE (Dec 9 re-test): the worksheet key is NOT computed by
// code — buildWorksheet copies the guide's model-generated
// correctAnswer verbatim, and the model can write a key that
// contradicts its own working ("900 m³" as the key while the
// explanation computes 60,000 m² × 0.060 = 3,600 m³ and 50% runoff
// = 1,800 m³). The guide's grading keys have the same exposure,
// but this check deliberately stays worksheet-scoped: silently
// rewriting a key the grader also uses would change marks, while
// the worksheet is where the contradiction was seen and where a
// corrected key is safe to show.
//
// WHAT IT CAN CHECK: only a working that states its arithmetic as
// equalities the code can evaluate locally — `A × B = C`,
// `A / B = C`, `A + B = C`, `A − B = C`, `P% of A = C`, and a
// bare `P% … = C` step that means "P% of the previous step's
// result" ("50% runoff = 1,800 m³" after "… = 3,600 m³").
// Anything else (a wordy answer, a working with no equalities, a
// step the parser cannot evaluate) is "unknown" and the key is
// left exactly as the guide wrote it — model arithmetic cannot be
// validated locally beyond these shapes, and the check never
// invents a number it cannot recompute.
//
// REPAIR RULE (conservative — a wrong repair is worse than a
// flagged key): repair only when EVERY computable equality in the
// working evaluates to the value it states (a self-consistent
// working), the LAST computable equality is the working's final
// step — a number after it blocks only when it is a genuinely new
// result the working never mentioned, or the key's own value
// derived with a reason ("because there are two groups"); a
// restatement of a working value, an input, or the key itself
// ("Final answer = 900 m³", "not 900 m³") does not block —
// the recomputed final value disagrees with the key, and the key
// is a bare number + optional unit in the same unit as the
// working's final step. Otherwise a disagreement is only flagged.
// Wave 27 Job D: the "no different number may follow" version of
// the tail rule refused the live Q15 repair, because the model's
// own "Wait, correction" explanation restates the wrong key after
// the last equality ("... = 1,800 m³. Final answer = 900 m³" /
// "not 900 m³") — the tail contained 900 and the headline stayed
// wrong. The served worksheet is built at render time from the
// guide object (components/WorksheetSection.tsx calls
// buildWorksheet on every view, fresh or saved), so this fix
// reaches cached guides too — no stored worksheet is ever served.
// ---------------------------------------------------------------------------

/** A number as the model writes it: commas, decimals, optional unit. */
const NUMBER_RE = /(\d[\d,]*\.?\d*)/;

/** Relative tolerance for "the working's arithmetic agrees". */
const ARITHMETIC_TOLERANCE = 0.005;

function parseLocalNumber(text: string): number | null {
  const m = text.match(NUMBER_RE);
  if (!m) return null;
  const value = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

/** Close enough to count as the same value (rounding, not a different answer). */
function closeEnough(a: number, b: number): boolean {
  if (a === b) return true;
  const scale = Math.max(Math.abs(a), Math.abs(b), 1);
  return Math.abs(a - b) / scale <= ARITHMETIC_TOLERANCE;
}

/** Format a recomputed value the way a key writes it: 1,800 — not 1800.0. */
function formatComputedValue(value: number): string {
  if (Number.isInteger(value)) return value.toLocaleString("en-US");
  const rounded = Math.round(value * 1000) / 1000;
  return rounded.toLocaleString("en-US", { maximumFractionDigits: 3 });
}

/** Units compare ignoring case, spaces and ^ (m³, m^3 and m3 are one unit). */
function sameUnit(a: string, b: string): boolean {
  const norm = (u: string) => u.toLowerCase().replace(/[\s^]/g, "");
  return norm(a) === norm(b);
}

/**
 * A bare numeric key — "900 m³", "1,800", "2.5 kg" — split into
 * value + unit. Anything wordier ("About 900 cubic metres", "B")
 * returns null: the check never repairs a sentence it cannot
 * parse, it can only flag it.
 */
export function parseBareNumericAnswer(answer: string): {
  value: number;
  unit: string;
} | null {
  const trimmed = answer.trim();
  const m = trimmed.match(/^(\d[\d,]*\.?\d*)\s*(.*)$/);
  if (!m) return null;
  const value = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  const unit = m[2].trim();
  // A "unit" that is a sentence is not a unit — the key is wordy.
  if (unit && /[a-z]{4,}\s+[a-z]/i.test(unit)) return null;
  if (unit && unit.length > 12) return null;
  return { value, unit };
}

type ComputableEquality = {
  /** The value the left-hand side evaluates to. */
  expected: number;
  /** The value the working states after the "=". */
  stated: number;
  /** Unit on the stated value, if any. */
  unit: string;
  /** The numbers the left-hand side's arithmetic was built from. */
  operands: number[];
  /** Index just past the stated value in the explanation. */
  endIndex: number;
};

/**
 * Evaluate one side of an equality. `previous` is the last
 * computed/stated result before this step, for bare-percent
 * steps ("50% runoff = 1,800" means 50% of the previous result).
 * The arithmetic sits at the END of the clause ("so 60,000 m² ×
 * 0.060"), so each shape is searched for and the LAST match in
 * the side wins. Returns null when the side is not one of the
 * supported shapes. The operands are returned alongside the
 * value: a tail restatement of an input ("50% of it runs off")
 * is not a new result, so the tail check below allows them.
 */
function evaluateEqualitySide(
  side: string,
  previous: number | null
): { value: number; operands: number[] } | null {
  const num = String.raw`(\d[\d,]*\.?\d*)`;
  const toNum = (s: string) => Number(s.replace(/,/g, ""));
  // "P% of A" — "50% of 3,600 m³".
  const percentOfRe = new RegExp(`${num}\\s*%\\s+of\\s+${num}`, "gi");
  let lastPercentOf: RegExpExecArray | null = null;
  let pm: RegExpExecArray | null;
  while ((pm = percentOfRe.exec(side)) !== null) lastPercentOf = pm;
  if (lastPercentOf) {
    const p = toNum(lastPercentOf[1]);
    const a = toNum(lastPercentOf[2]);
    return { value: (p / 100) * a, operands: [p, a] };
  }
  // Binary op — "60,000 m² × 0.060", "3,600 × 50%", "18 / 2".
  // Operands may carry units; a % operand means "that percent of
  // the other operand".
  const binaryRe = new RegExp(
    `${num}\\s*(?:[a-z²³µ°]*)\\s*(%?)\\s*([×x*\\/÷+\\-−])\\s*${num}\\s*(%?)`,
    "gi"
  );
  let lastBinary: RegExpExecArray | null = null;
  let bm: RegExpExecArray | null;
  while ((bm = binaryRe.exec(side)) !== null) lastBinary = bm;
  if (lastBinary) {
    const a = toNum(lastBinary[1]);
    const b = toNum(lastBinary[4]);
    const aIsPercent = lastBinary[2] === "%";
    const bIsPercent = lastBinary[5] === "%";
    const op = lastBinary[3];
    let value: number | null = null;
    if (aIsPercent && !bIsPercent) value = (a / 100) * b;
    else if (bIsPercent && !aIsPercent) value = a * (b / 100);
    else {
      switch (op) {
        case "×":
        case "x":
        case "*":
          value = a * b;
          break;
        case "/":
        case "÷":
          value = b === 0 ? null : a / b;
          break;
        case "+":
          value = a + b;
          break;
        case "-":
        case "−":
          value = a - b;
          break;
        default:
          value = null;
      }
    }
    if (value === null || !Number.isFinite(value)) return null;
    return { value, operands: [a, b] };
  }
  // Bare percent of the previous result — "50% runoff", "half of that".
  if (previous !== null) {
    const barePercentRe = new RegExp(`${num}\\s*%`, "g");
    let lastBare: RegExpExecArray | null = null;
    let bp: RegExpExecArray | null;
    while ((bp = barePercentRe.exec(side)) !== null) lastBare = bp;
    if (
      lastBare &&
      !/\d/.test(side.slice(lastBare.index + lastBare[0].length))
    ) {
      return {
        value: (toNum(lastBare[1]) / 100) * previous,
        operands: [toNum(lastBare[1])],
      };
    }
    if (/\bhalf\b/i.test(side)) return { value: previous / 2, operands: [] };
  }
  return null;
}

/** Every `LHS = RHS` in the explanation that the code can evaluate, in order. */
function computableEqualities(text: string): ComputableEquality[] {
  const out: ComputableEquality[] = [];
  let previous: number | null = null;
  const eqRe = /=/g;
  let m: RegExpExecArray | null;
  while ((m = eqRe.exec(text)) !== null) {
    const eqIndex = m.index;
    // Left-hand side: back to the previous clause boundary — a
    // sentence end, ";", "=", or newline. A "." inside a decimal
    // ("0.060") is NOT a boundary: only a "." or ";" followed by
    // whitespace (or the end) ends a clause, or the working's
    // first step would be truncated to "060 " and silently
    // skipped.
    const before = text.slice(0, eqIndex);
    let boundary = -1;
    for (let i = before.length - 1; i >= 0; i--) {
      const c = before[i];
      if (c === "=" || c === "\n") {
        boundary = i;
        break;
      }
      if (
        (c === "." || c === ";") &&
        (i === before.length - 1 || /\s/.test(before[i + 1]))
      ) {
        boundary = i;
        break;
      }
    }
    const side = before.slice(boundary + 1);
    // Right-hand side: the first number after "=", plus its unit.
    const after = text.slice(eqIndex + 1);
    const numMatch = after.match(/^\s*(\d[\d,]*\.?\d*)\s*([a-z²³µ°^]*)/i);
    if (!numMatch) continue;
    const stated = Number(numMatch[1].replace(/,/g, ""));
    if (!Number.isFinite(stated)) continue;
    const expected = evaluateEqualitySide(side, previous);
    if (expected === null || !Number.isFinite(expected.value)) {
      // Not a computable step — but its stated value is still the
      // running result a later bare-percent step may mean.
      previous = stated;
      continue;
    }
    out.push({
      expected: expected.value,
      stated,
      unit: (numMatch[2] ?? "").trim(),
      operands: expected.operands,
      endIndex: eqIndex + 1 + numMatch[0].length,
    });
    previous = expected.value;
  }
  return out;
}

/**
 * Correction words: the clause around a restated key value is
 * flagging the key as wrong ("not 900 m³", "the key says 900 m³",
 * "900 m³ is wrong") rather than deriving it. "correct" /
 * "correction" are deliberately NOT here — "the correct answer is
 * 900" affirms the key, it does not flag it.
 */
const KEY_CORRECTION_RE =
  /\b(not|n't|never|wrong|incorrect|mistake|error|instead|rather|previously|originally|actually|key)\b|should be|as written/i;
/** Reason connectives: the clause derives the key value by
 * non-arithmetic reasoning ("The answer is 20 because there are
 * two groups") — the arithmetic chain is an aside, not the
 * answer's working, so the repair must not fire. */
const KEY_REASON_RE =
  /\b(because|since|therefore|there are|there is|which means|that means|comes from)\b/i;

/**
 * A tail number equal to the key's own value: does its clause
 * derive it (block the repair) or merely restate / flag it
 * (allow the repair)? The clause runs between sentence boundaries
 * — commas are NOT boundaries, numbers carry them ("1,800").
 * A correction flag wins over a reason connective: "not 900,
 * because the runoff is half of 3,600" is flagging the key.
 */
function tailKeyValueIsDerived(tail: string, numberIndex: number): boolean {
  let start = 0;
  for (let i = numberIndex - 1; i >= 0; i--) {
    if (tail[i] === "." || tail[i] === ";" || tail[i] === "\n") {
      start = i + 1;
      break;
    }
  }
  let end = tail.length;
  for (let i = numberIndex; i < tail.length; i++) {
    if (tail[i] === "." || tail[i] === ";" || tail[i] === "\n") {
      end = i;
      break;
    }
  }
  const clause = tail.slice(start, end);
  if (KEY_CORRECTION_RE.test(clause)) return false;
  return KEY_REASON_RE.test(clause);
}

export type WorksheetArithmeticStatus =
  | "match"
  | "repaired"
  | "mismatch"
  | "unknown";

export type WorksheetArithmeticCheck = {
  status: WorksheetArithmeticStatus;
  /** The recomputed final value of the working, when one was found. */
  computedValue?: number;
  /** The key to show instead, when status is "repaired". */
  repairedAnswer?: string;
};

/**
 * Check one worksheet item's key against its working. Pure — no
 * network, no guide rewrite: the caller decides what to show.
 */
export function checkWorksheetArithmetic(
  answer: string,
  explanation?: string
): WorksheetArithmeticCheck {
  const key = parseBareNumericAnswer(answer);
  const text = (explanation ?? "").trim();
  if (!key || !text || !text.includes("=")) return { status: "unknown" };
  const steps = computableEqualities(text);
  if (steps.length === 0) return { status: "unknown" };
  // A working that contradicts its own arithmetic cannot be
  // trusted to repair a key — flag nothing, repair nothing.
  if (!steps.every((s) => closeEnough(s.expected, s.stated))) {
    return { status: "unknown" };
  }
  const last = steps[steps.length - 1];
  // The last computable step must be the working's FINAL step. A
  // number after it blocks the repair ONLY when it is a genuinely
  // new result — one the working never mentioned. Numbers the
  // working already stated are restatements, not new results: the
  // final value itself ("So the runoff is 1,800 m³"), an
  // intermediate total ("out of 3,600 m³"), or an input ("50% of
  // it runs off"). The key's own value is also not a new result —
  // the explanation is restating or flagging the key ("Final
  // answer = 900 m³", "not 900 m³", "the key says 900 m³") —
  // UNLESS its clause derives the key with a reason ("The answer
  // is 20 because there are two groups"), in which case the
  // arithmetic chain is an aside, not the answer's working, and
  // the repair must not fire. Wave 26's blunt version of this
  // rule ("no different number may follow") refused the live
  // Q15 repair: the model's own "Wait, correction" explanation
  // restates the wrong key after the last equality, so the tail
  // contained 900 and the headline stayed wrong.
  const knownNumbers = new Set<number>();
  for (const s of steps) {
    knownNumbers.add(s.expected);
    knownNumbers.add(s.stated);
    for (const o of s.operands) knownNumbers.add(o);
  }
  const isKnown = (v: number) => {
    for (const k of knownNumbers) if (closeEnough(v, k)) return true;
    return false;
  };
  const tail = text.slice(last.endIndex);
  for (const numMatch of tail.matchAll(/(\d[\d,]*\.?\d*)/g)) {
    const tailValue = Number(numMatch[1].replace(/,/g, ""));
    if (!Number.isFinite(tailValue)) continue;
    if (isKnown(tailValue)) continue;
    if (!closeEnough(tailValue, key.value)) {
      return { status: "unknown" };
    }
    if (tailKeyValueIsDerived(tail, numMatch.index ?? 0)) {
      return { status: "unknown" };
    }
  }
  if (closeEnough(key.value, last.expected)) {
    return { status: "match", computedValue: last.expected };
  }
  // Disagreement, and the key is too far off to be rounding.
  const farOff =
    Math.abs(key.value - last.expected) /
      Math.max(Math.abs(last.expected), 1) >
    0.01;
  if (!farOff) return { status: "unknown", computedValue: last.expected };
  if (key.unit && last.unit && !sameUnit(key.unit, last.unit)) {
    return { status: "mismatch", computedValue: last.expected };
  }
  const unit = key.unit || last.unit;
  return {
    status: "repaired",
    computedValue: last.expected,
    repairedAnswer: `${formatComputedValue(last.expected)}${unit ? ` ${unit}` : ""}`,
  };
}


export type Worksheet = {
  title: string;
  length: WorksheetLength;
  questions: WorksheetQuestion[];
  /** Total questions the guide had available (before the length cap). */
  available: number;
  /** True when the guide had fewer questions than the length asked for. */
  truncated: boolean;
};

type RawQuestion = {
  prompt: string;
  source: string;
  answer: string;
  explanation?: string;
};

/** Collect every question the guide has, in guide order, de-duplicated by prompt text. */
export function collectWorksheetQuestions(guide: CountableGuide & {
  modules?: Array<{
    title?: string;
    practice?: Array<{ problems?: Array<{ question?: string; correctAnswer?: string; answer?: string; explanation?: string }> }>;
    quiz?: { questions?: Array<{ question?: string; correctAnswer?: string; explanation?: string }> };
    checkpoint?: { questions?: Array<{ question?: string; correctAnswer?: string; explanation?: string }> };
  }>;
  quiz?: Array<{ question?: string; correctAnswer?: string; explanation?: string }>;
  finalReview?: { questions?: Array<{ question?: string; correctAnswer?: string; explanation?: string }> };
  curveballQuestions?: Array<{ question?: string; answer?: string; explanation?: string }>;
}): RawQuestion[] {
  const out: RawQuestion[] = [];
  const seen = new Set<string>();
  const push = (prompt: string | undefined, source: string, answer: string | undefined, explanation?: string) => {
    const p = (prompt ?? "").trim();
    if (!p) return;
    const key = p.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ prompt: p, source, answer: (answer ?? "").trim(), explanation: explanation?.trim() || undefined });
  };
  for (const mod of guide.modules ?? []) {
    const moduleLabel = mod.title ? `Module: ${mod.title}` : "Module practice";
    for (const group of mod.practice ?? []) {
      for (const problem of group.problems ?? []) {
        // Practice problems carry `correctAnswer` (see
        // lib/guideSchema.ts PracticeProblemSchema); `answer` is the
        // curveball field — accept either so older saved guides work.
        push(problem.question, moduleLabel, problem.correctAnswer ?? problem.answer, problem.explanation);
      }
    }
    for (const q of mod.quiz?.questions ?? []) {
      push(q.question, moduleLabel, q.correctAnswer, q.explanation);
    }
    // Section checkpoints are the module mastery quizzes — the
    // field is `checkpoint`, not `quiz` (same Dec 5 shape bug as
    // lib/questionCount.ts: the old code only read legacy
    // `mod.quiz`, so a guide's checkpoint questions never reached
    // the worksheet and its "available" count undercounted the
    // guide). Legacy `quiz` still counts too; the dedupe above
    // keeps a question that somehow lives in both from counting
    // twice.
    for (const q of mod.checkpoint?.questions ?? []) {
      push(q.question, moduleLabel, q.correctAnswer, q.explanation);
    }
  }
  for (const q of guide.quiz ?? []) push(q.question, "Practice quiz", q.correctAnswer, q.explanation);
  for (const q of guide.finalReview?.questions ?? []) push(q.question, "Final review", q.correctAnswer, q.explanation);
  for (const q of guide.curveballQuestions ?? []) push(q.question, "Curveball", q.answer, q.explanation);
  return out;
}

/**
 * Build a worksheet from a guide. Short-answer questions get more
 * answer lines than multiple-choice ones (a multiple-choice question
 * needs a line for the letter + a line to explain why; a short-answer
 * one needs room to write the answer out).
 */
export function buildWorksheet(
  guideTitle: string,
  guide: Parameters<typeof collectWorksheetQuestions>[0],
  length: WorksheetLength = "medium"
): Worksheet {
  const target = WORKSHEET_LENGTHS[length].target;
  const all = collectWorksheetQuestions(guide);
  const picked = all.slice(0, target);
  const questions: WorksheetQuestion[] = picked.map((q, i) => {
    // Wave 26 Job D — the key is the guide's model-written answer,
    // and the model can contradict its own working (Dec 9 re-test:
    // Q15 key "900 m³" vs a working that computes 1,800 m³). When
    // the working states a computable chain, check the key against
    // it: repair only on a self-consistent working with a bare
    // numeric key, otherwise flag the disagreement for the
    // student/teacher instead of silently serving a wrong key.
    const check = checkWorksheetArithmetic(q.answer, q.explanation);
    return {
      number: i + 1,
      prompt: q.prompt,
      source: q.source,
      answer:
        check.status === "repaired" && check.repairedAnswer
          ? check.repairedAnswer
          : q.answer,
      explanation: q.explanation,
      keyNote:
        check.status === "repaired"
          ? "repaired"
          : check.status === "mismatch"
            ? "mismatch"
            : undefined,
      // Short prompts are usually short-answer; long prompts with options
      // in the text are usually multiple-choice. Either way the student
      // gets room to write — this is a layout choice, not a claim about
      // the question type.
      answerLines: q.prompt.length > 140 ? 3 : 5,
    };
  });
  return {
    title: `${guideTitle} — Worksheet`,
    length,
    questions,
    available: all.length,
    truncated: all.length < target,
  };
}
