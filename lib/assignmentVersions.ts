/**
 * Assignment Builder — Version A / Version B (Wave 43, Job O).
 *
 * One click turns a teacher's assignment into two equivalent versions:
 * question order and multiple-choice option order are scrambled
 * (seeded, deterministic), and — for math/science questions whose
 * answer can be recomputed exactly — Version B also swaps the numeric
 * values for same-difficulty ones with the answer (and distractors)
 * recomputed. Anything that cannot be recomputed and validated is
 * scramble-only: the wording is never changed, so meaning never
 * changes. Each version carries its own answer key.
 *
 * Persistence needs no new tables: a version is an ordinary
 * AssignmentDoc, so it saves through the existing school_tasks row +
 * encodeAssignmentDescription path (one task per class period,
 * alternating A/B). No migration.
 *
 * Pure logic only — no React, no network — so tests import it directly.
 * The numeric-swap validator is an interface (NumericSwapValidator)
 * implemented here; a stricter validator can be injected via
 * buildAssignmentVersions(doc, { validator }) without touching the
 * scrambling code.
 */

import type { AssignmentDoc, AssignmentQuestion } from "./assignmentBuilder";

export type VersionLabel = "A" | "B";

export type QuestionTransform = {
  sourceQuestionId: string;
  /** True when Version B's numbers were swapped and validated. */
  numericSwapped: boolean;
  /** Plain-language note for the teacher preview. */
  note: string;
};

export type AnswerKeyEntry = {
  /** 1-based position inside this version. */
  position: number;
  sourceQuestionId: string;
  type: AssignmentQuestion["type"];
  /** e.g. "C — 42" for MC, "mitochondria = powerhouse…" for matching. */
  answer: string;
  correctLetter: string | null;
};

export type AssignmentVersionsResult = {
  seed: string;
  versionA: AssignmentDoc;
  versionB: AssignmentDoc;
  keyA: AnswerKeyEntry[];
  keyB: AnswerKeyEntry[];
  transforms: QuestionTransform[];
  equivalence: { ok: boolean; problems: string[] };
};

// ---------------------------------------------------------------------------
// Seeded deterministic RNG (FNV-1a hash + mulberry32)
// ---------------------------------------------------------------------------

function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function seededRng(seed: string): () => number {
  let a = hashString(seed) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleSeeded<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Default seed derived from the assignment content, so one click is
 *  reproducible and re-scrambling is just a different seed. Diagram
 *  image bytes are excluded (huge, and irrelevant to ordering). */
export function defaultVersionSeed(doc: AssignmentDoc): string {
  const material = [
    doc.title,
    doc.subject,
    ...doc.questions.map(
      (q) => `${q.id}|${q.type}|${q.prompt}|${q.options.join("~")}|${q.answerKey}`
    ),
  ].join("\n");
  return `av-${hashString(material).toString(36)}`;
}

// ---------------------------------------------------------------------------
// Numeric literals and numeric answer text
// ---------------------------------------------------------------------------

export type NumericLiteral = {
  value: number;
  raw: string;
  start: number;
  end: number;
  decimals: number;
};

const LITERAL_RE = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+/g;

export function findNumericLiterals(text: string): NumericLiteral[] {
  const out: NumericLiteral[] = [];
  LITERAL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LITERAL_RE.exec(text)) !== null) {
    const raw = m[0];
    const dot = raw.indexOf(".");
    out.push({
      value: Number(raw.replace(/,/g, "")),
      raw,
      start: m.index,
      end: m.index + raw.length,
      decimals: dot >= 0 ? raw.length - dot - 1 : 0,
    });
  }
  return out;
}

/** Text with every numeric literal replaced by "#" — two texts with the
 *  same skeleton differ only in numbers, never in wording or symbols. */
export function numericSkeleton(text: string): string {
  return text.replace(LITERAL_RE, "#");
}

export type ParsedNumeric = {
  /** Value in display units (20 for "20%", 0.875 for "7/8"). */
  value: number;
  kind: "integer" | "decimal" | "fraction" | "percent";
  decimals: number;
  prefix: string;
  suffix: string;
  hadCommas: boolean;
};

/**
 * Parse a whole answer/option text as a single number with an optional
 * label prefix ("x = 4", "$12") and unit suffix ("42 cm", "9.8 m/s²",
 * "20%"). Returns null for anything else — explanations, ranges, and
 * multi-number text are never guessed at.
 */
export function parseNumericText(text: string): ParsedNumeric | null {
  const t = text.trim();
  if (!t) return null;
  const frac = t.match(
    /^([A-Za-z]\s*=\s*)?(-?\d+)\s*\/\s*(\d+)(\s*[A-Za-z°][A-Za-z°/²³^0-9]*)?$/
  );
  if (frac) {
    const den = Number(frac[3]);
    if (den === 0) return null;
    return {
      value: Number(frac[2]) / den,
      kind: "fraction",
      decimals: 0,
      prefix: frac[1] ?? "",
      suffix: frac[4] ?? "",
      hadCommas: false,
    };
  }
  const m = t.match(
    /^([A-Za-z]\s*=\s*|[$£€]\s*)?(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|-?\.\d+)(\s*%|\s*[A-Za-z°][A-Za-z°/²³^0-9]*)?$/
  );
  if (!m) return null;
  const rawNum = m[2];
  const dot = rawNum.indexOf(".");
  const decimals = dot >= 0 ? rawNum.length - dot - 1 : 0;
  const suffix = m[3] ?? "";
  return {
    value: Number(rawNum.replace(/,/g, "")),
    kind: suffix.trim() === "%" ? "percent" : decimals > 0 ? "decimal" : "integer",
    decimals,
    prefix: m[1] ?? "",
    suffix,
    hadCommas: rawNum.includes(","),
  };
}

function toFraction(value: number, maxDenominator = 32): { num: number; den: number } | null {
  if (!Number.isFinite(value)) return null;
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  for (let den = 1; den <= maxDenominator; den++) {
    const num = Math.round(abs * den);
    if (Math.abs(num / den - abs) < 1e-9) return { num: sign * num, den };
  }
  return null;
}

/** Format a recomputed value exactly like the original answer text
 *  (same kind, decimal places, commas, prefix, unit). Null when the
 *  value cannot be written in that format (e.g. a non-integer where
 *  the original answer was an integer). */
export function formatNumericLike(original: ParsedNumeric, value: number): string | null {
  if (!Number.isFinite(value)) return null;
  let body: string;
  if (original.kind === "fraction") {
    const f = toFraction(value);
    if (!f) return null;
    body = f.den === 1 ? String(f.num) : `${f.num}/${f.den}`;
  } else if (original.kind === "integer" || (original.kind === "percent" && original.decimals === 0)) {
    if (Math.abs(value - Math.round(value)) > 1e-9) return null;
    body = String(Math.round(value));
    if (original.hadCommas) {
      body = Math.round(value).toLocaleString("en-US");
    }
  } else {
    body = value.toFixed(original.decimals);
    if (Math.abs(Number(body) - value) > 1e-9) return null;
  }
  return `${original.prefix}${body}${original.suffix}`;
}

// ---------------------------------------------------------------------------
// Safe arithmetic expression evaluator (no eval)
// ---------------------------------------------------------------------------

/**
 * Evaluate a pure arithmetic string: numbers, + - * / × ÷ · ^,
 * parentheses, postfix %, unary minus, implicit multiplication before
 * "(". Returns null on anything else (variables, units, lists).
 */
export function evaluateExpression(expr: string): number | null {
  const s = expr
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/·/g, "*")
    // Wave 43.3: "2 x 5" / "2x5" — x/X between numeric operands is
    // multiplication (school notation). Only digit-or-")"-to-
    // digit-or-"(" so a variable x ("2x + 6") never evaluates.
    .replace(/(\d|\))\s*[xX]\s*(?=[\d(])/g, "$1*");
  let i = 0;
  const peek = () => s[i];
  const skipWs = () => {
    while (i < s.length && /\s/.test(s[i])) i++;
  };

  function parseExpr(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    for (;;) {
      skipWs();
      const op = peek();
      if (op !== "+" && op !== "-") return left;
      i++;
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
  }
  function parseTerm(): number | null {
    let left = parseFactor();
    if (left === null) return null;
    for (;;) {
      skipWs();
      const op = peek();
      if (op === "*" || op === "/") {
        i++;
        const right = parseFactor();
        if (right === null || (op === "/" && right === 0)) return null;
        left = op === "*" ? left * right : left / right;
      } else if (op === "(") {
        const right = parseFactor();
        if (right === null) return null;
        left = left * right;
      } else {
        return left;
      }
    }
  }
  function parseFactor(): number | null {
    const base = parseUnary();
    if (base === null) return null;
    skipWs();
    if (peek() === "^") {
      i++;
      const exp = parseFactor();
      if (exp === null) return null;
      return Math.pow(base, exp);
    }
    return base;
  }
  function parseUnary(): number | null {
    skipWs();
    if (peek() === "-") {
      i++;
      const v = parseUnary();
      return v === null ? null : -v;
    }
    if (peek() === "+") {
      i++;
      return parseUnary();
    }
    return parseAtom();
  }
  function parseAtom(): number | null {
    skipWs();
    if (peek() === "(") {
      i++;
      const v = parseExpr();
      if (v === null) return null;
      skipWs();
      if (peek() !== ")") return null;
      i++;
      return postfixPercent(v);
    }
    const m = s.slice(i).match(/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|^\.\d+/);
    if (!m) return null;
    i += m[0].length;
    return postfixPercent(Number(m[0].replace(/,/g, "")));
  }
  function postfixPercent(v: number): number {
    skipWs();
    if (peek() === "%") {
      i++;
      return v / 100;
    }
    return v;
  }

  const result = parseExpr();
  skipWs();
  if (result === null || i !== s.length || !Number.isFinite(result)) return null;
  return result;
}

const closeTo = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

// ---------------------------------------------------------------------------
// Numeric swap validation (interface + default implementation)
// ---------------------------------------------------------------------------

export type NumericSwapContext = {
  /** Recomputed answer for the candidate, in display units. */
  expectedAnswer: number;
  /** Original answer, in display units. */
  originalAnswer: number;
  /** Indexes into findNumericLiterals(original.prompt) that must not
   *  change (labels, exponents, non-operand numbers). */
  fixedPromptLiteralIndexes: number[];
};

export type NumericSwapValidation = { ok: boolean; reasons: string[] };

export interface NumericSwapValidator {
  validate(
    original: AssignmentQuestion,
    candidate: AssignmentQuestion,
    ctx: NumericSwapContext
  ): NumericSwapValidation;
}

function answerTextOf(q: AssignmentQuestion): string | null {
  if (q.type === "multiple-choice") {
    return q.correctOption !== null ? (q.options[q.correctOption] ?? null) : null;
  }
  return q.answerKey;
}

function integerDigits(v: number): number {
  return String(Math.floor(Math.abs(v))).length;
}

/**
 * Same-difficulty / same-symbols / recomputed-answer checks:
 * - prompt, options, and answer key differ from the original ONLY in
 *   numeric literals (identical skeletons = identical wording, units,
 *   operators, and symbols);
 * - non-operand prompt numbers are untouched; swapped operands keep
 *   decimal places, digit length, and roundness (60 → 70, never 63);
 * - the candidate's answer equals the recomputed answer, keeps the
 *   original format (integer stays integer, fraction stays a clean
 *   fraction), actually changed, and stays the same order of magnitude;
 * - numeric distractors stay distinct from the correct answer and
 *   from each other; non-numeric distractors are byte-identical.
 */
export const defaultNumericSwapValidator: NumericSwapValidator = {
  validate(original, candidate, ctx) {
    const reasons: string[] = [];
    if (candidate.id !== original.id || candidate.type !== original.type) {
      reasons.push("question identity changed");
    }
    if (numericSkeleton(candidate.prompt) !== numericSkeleton(original.prompt)) {
      reasons.push("prompt wording or symbols changed");
    }
    if (numericSkeleton(candidate.answerKey) !== numericSkeleton(original.answerKey)) {
      reasons.push("answer key wording or symbols changed");
    }
    if (JSON.stringify(candidate.parts) !== JSON.stringify(original.parts)) {
      reasons.push("sub-parts changed");
    }
    if (JSON.stringify(candidate.pairs) !== JSON.stringify(original.pairs)) {
      reasons.push("matching pairs changed");
    }
    if (candidate.imageDataUrl !== original.imageDataUrl) {
      reasons.push("diagram image changed");
    }
    if (candidate.correctOption !== original.correctOption) {
      reasons.push("correct option index changed before scrambling");
    }
    if (candidate.options.length !== original.options.length) {
      reasons.push("option count changed");
    } else {
      original.options.forEach((opt, i) => {
        if (numericSkeleton(candidate.options[i]) !== numericSkeleton(opt)) {
          reasons.push(`option ${i + 1} wording or symbols changed`);
        }
      });
    }

    const origLits = findNumericLiterals(original.prompt);
    const candLits = findNumericLiterals(candidate.prompt);
    if (origLits.length !== candLits.length) {
      reasons.push("prompt number count changed");
    } else {
      let changed = 0;
      origLits.forEach((lit, i) => {
        const cand = candLits[i];
        if (ctx.fixedPromptLiteralIndexes.includes(i)) {
          if (cand.raw !== lit.raw) reasons.push(`fixed number ${lit.raw} changed`);
          return;
        }
        if (cand.value !== lit.value) changed++;
        if (cand.decimals !== lit.decimals) {
          reasons.push(`number ${lit.raw} changed decimal places`);
        }
        if (lit.value === 0 && cand.value !== 0) reasons.push("zero operand changed");
        if (lit.value === 1 && cand.value !== 1) reasons.push("one operand changed");
        if (lit.value > 0 && cand.value <= 0) reasons.push(`number ${lit.raw} lost positivity`);
        if (lit.decimals === 0 && cand.decimals === 0) {
          if (integerDigits(lit.value) !== integerDigits(cand.value)) {
            reasons.push(`number ${lit.raw} changed digit length`);
          }
          if (lit.value >= 10 && lit.value % 10 === 0 && cand.value % 10 !== 0) {
            reasons.push(`round number ${lit.raw} became unround`);
          } else if (lit.value >= 10 && lit.value % 5 === 0 && cand.value % 5 !== 0) {
            reasons.push(`multiple of 5 (${lit.raw}) stopped being one`);
          }
        }
      });
      if (changed === 0) reasons.push("no prompt number actually changed");
    }

    const origAnswerText = answerTextOf(original);
    const candAnswerText = answerTextOf(candidate);
    const origParsed = origAnswerText ? parseNumericText(origAnswerText) : null;
    const candParsed = candAnswerText ? parseNumericText(candAnswerText) : null;
    if (!origParsed || !candParsed) {
      reasons.push("answer is not a single number");
    } else {
      if (!closeTo(candParsed.value, ctx.expectedAnswer)) {
        reasons.push("candidate answer does not equal the recomputed answer");
      }
      if (closeTo(candParsed.value, ctx.originalAnswer)) {
        reasons.push("answer did not change");
      }
      if (candParsed.kind !== origParsed.kind) reasons.push("answer format kind changed");
      if (candParsed.decimals !== origParsed.decimals) {
        reasons.push("answer decimal places changed");
      }
      if (origParsed.kind === "integer" && !Number.isInteger(candParsed.value)) {
        reasons.push("integer answer became non-integer");
      }
      if (ctx.originalAnswer !== 0) {
        const ratio = candParsed.value / ctx.originalAnswer;
        if (!(ratio >= 0.2 && ratio <= 5)) {
          reasons.push("answer changed order of magnitude");
        }
      }
    }

    if (original.type === "multiple-choice" && candParsed) {
      const seen = new Set<string>();
      candidate.options.forEach((opt, i) => {
        if (i === candidate.correctOption) return;
        const parsed = parseNumericText(opt);
        const origOptParsed = parseNumericText(original.options[i] ?? "");
        if (!origOptParsed) {
          if (opt !== original.options[i]) reasons.push(`distractor ${i + 1} text changed`);
          return;
        }
        if (!parsed) {
          reasons.push(`distractor ${i + 1} stopped being numeric`);
          return;
        }
        if (closeTo(parsed.value, candParsed.value)) {
          reasons.push(`distractor ${i + 1} now equals the correct answer`);
        }
        const key = String(parsed.value);
        if (seen.has(key)) reasons.push("two distractors now have the same value");
        seen.add(key);
      });
    }

    return { ok: reasons.length === 0, reasons };
  },
};

// ---------------------------------------------------------------------------
// Numeric swap engine — only when the answer can be recomputed exactly
// ---------------------------------------------------------------------------

export const MATH_SCIENCE_SUBJECTS = [
  "Algebra",
  "Geometry",
  "Calculus",
  "Physics",
  "Chemistry",
  "Biology",
] as const;

type SwapPlan = {
  kind: "expression" | "binary" | "linear" | "percent-of";
  /** Indexes into the prompt's numeric literals that are operands. */
  operandIndexes: number[];
  /** Answer in display units for the given operand values. */
  recompute: (values: number[]) => number | null;
};

function replaceLiterals(
  text: string,
  literals: NumericLiteral[],
  replacements: Map<number, string>
): string {
  let out = "";
  let cursor = 0;
  literals.forEach((lit, i) => {
    out += text.slice(cursor, lit.start);
    out += replacements.get(i) ?? lit.raw;
    cursor = lit.end;
  });
  out += text.slice(cursor);
  return out;
}

function formatLiteralLike(lit: NumericLiteral, value: number): string | null {
  if (lit.decimals === 0) {
    if (!Number.isInteger(value)) return null;
    return lit.raw.includes(",") ? value.toLocaleString("en-US") : String(value);
  }
  const body = value.toFixed(lit.decimals);
  return Math.abs(Number(body) - value) <= 1e-9 ? body : null;
}

/** A literal glued to a letter (H2O, x2, CO2) is a label/subscript,
 *  never an operand. */
function gluedToLetter(prompt: string, lit: NumericLiteral): boolean {
  const before = prompt[lit.start - 1] ?? "";
  const after = prompt[lit.end] ?? "";
  // Wave 43.3: an x/X with a digit on its other side is the
  // multiplication operator ("2x5"), not a label glued to the
  // number. "x2" / "2x + 6" (variable) stays glued.
  const beforeIsOperator =
    /[xX]/.test(before) && /\d/.test(prompt[lit.start - 2] ?? "");
  const afterIsOperator =
    /[xX]/.test(after) && /\d/.test(prompt[lit.end + 1] ?? "");
  return (
    (/[A-Za-z]/.test(before) && !beforeIsOperator) ||
    (/[A-Za-z]/.test(after) && !afterIsOperator)
  );
}

function findSwapPlan(
  q: AssignmentQuestion,
  answer: ParsedNumeric
): SwapPlan | null {
  const prompt = q.prompt;
  const literals = findNumericLiterals(prompt);
  if (literals.length === 0) return null;
  // Chemical formulas / subscript labels: never touch the numbers.
  if (/[A-Z][a-z]?\d/.test(prompt)) return null;

  const displayScale = answer.kind === "percent" ? 100 : 1;
  const matchesAnswer = (v: number | null): v is number =>
    v !== null &&
    (closeTo(v, answer.value) ||
      (answer.kind === "percent" && closeTo(v * 100, answer.value)));

  // 1) Explicit arithmetic expression inside the prompt.
  const runRe = /[0-9][0-9\s.,+\-*/×÷·^()%xX]*[0-9)%]/g;
  let run: RegExpExecArray | null;
  while ((run = runRe.exec(prompt)) !== null) {
    const exprText = run[0];
    if (!/[+\-*/×÷·^xX]/.test(exprText.slice(1))) continue;
    const value = evaluateExpression(exprText);
    if (!matchesAnswer(value)) continue;
    const exprStart = run.index;
    const exprEnd = exprStart + exprText.length;
    const operandIndexes: number[] = [];
    literals.forEach((lit, i) => {
      if (lit.start < exprStart || lit.end > exprEnd) return;
      const before = prompt.slice(exprStart, lit.start).replace(/\s+$/, "");
      if (before.endsWith("^")) return; // exponent stays fixed
      if (gluedToLetter(prompt, lit)) return;
      operandIndexes.push(i);
    });
    if (operandIndexes.length === 0) continue;
    const scale = closeTo(value, answer.value) ? 1 : displayScale;
    return {
      kind: "expression",
      operandIndexes,
      recompute: (values) => {
        const replacements = new Map<number, string>();
        let ok = true;
        operandIndexes.forEach((litIdx, k) => {
          const formatted = formatLiteralLike(literals[litIdx], values[k]);
          if (formatted === null) ok = false;
          else replacements.set(litIdx, formatted);
        });
        if (!ok) return null;
        const newExpr = replaceLiterals(prompt, literals, replacements).slice(
          exprStart,
          exprEnd + [...replacements.values()].reduce((n, s) => n + s.length, 0) -
            operandIndexes.reduce((n, idx) => n + literals[idx].raw.length, 0)
        );
        const v = evaluateExpression(newExpr);
        return v === null ? null : v * scale;
      },
    };
  }

  // 2) "a% of b" template.
  const pct = prompt.match(/(\d+(?:\.\d+)?)\s*%\s+of\s+(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)/i);
  if (pct && answer.kind !== "percent") {
    const a = Number(pct[1]);
    const b = Number(pct[2].replace(/,/g, ""));
    if (closeTo((a * b) / 100, answer.value)) {
      const idx = literals
        .map((lit, i) => ({ lit, i }))
        .filter(({ lit }) => lit.start >= (pct.index ?? 0) && lit.end <= (pct.index ?? 0) + pct[0].length)
        .map(({ i }) => i);
      if (idx.length === 2) {
        return {
          kind: "percent-of",
          operandIndexes: idx,
          recompute: ([x, y]) => (x * y) / 100,
        };
      }
    }
  }

  // 3) Simple linear equation in x (answer is the solution).
  const linearPatterns: Array<{
    re: RegExp;
    solve: (a: number, b: number) => number | null;
  }> = [
    { re: /\bx\s*\+\s*(\d+(?:\.\d+)?)\s*=\s*(-?\d+(?:\.\d+)?)/, solve: (a, b) => b - a },
    { re: /(\d+(?:\.\d+)?)\s*\+\s*x\s*=\s*(-?\d+(?:\.\d+)?)/, solve: (a, b) => b - a },
    { re: /\bx\s*-\s*(\d+(?:\.\d+)?)\s*=\s*(-?\d+(?:\.\d+)?)/, solve: (a, b) => b + a },
    { re: /(\d+(?:\.\d+)?)\s*-\s*x\s*=\s*(-?\d+(?:\.\d+)?)/, solve: (a, b) => a - b },
    {
      re: /(\d+(?:\.\d+)?)\s*[·*×]?\s*x\s*=\s*(-?\d+(?:\.\d+)?)/,
      solve: (a, b) => (a === 0 ? null : b / a),
    },
    {
      re: /\bx\s*\/\s*(\d+(?:\.\d+)?)\s*=\s*(-?\d+(?:\.\d+)?)/,
      solve: (a, b) => a * b,
    },
  ];
  for (const { re, solve } of linearPatterns) {
    const m = prompt.match(re);
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2]);
    const solution = solve(a, b);
    if (solution === null || !closeTo(solution, answer.value)) continue;
    const start = m.index ?? 0;
    const idx = literals
      .map((lit, i) => ({ lit, i }))
      .filter(({ lit }) => lit.start >= start && lit.end <= start + m[0].length)
      .map(({ i }) => i);
    if (idx.length !== 2) continue;
    return { kind: "linear", operandIndexes: idx, recompute: ([x, y]) => solve(x, y) };
  }

  // 4) Word problem: a UNIQUE binary combination of two prompt numbers
  //    equals the answer (60 km in 2 hours → 60/2 = 30). Ambiguous
  //    combinations are never guessed.
  const usable = literals
    .map((lit, i) => ({ lit, i }))
    .filter(({ lit }) => !gluedToLetter(prompt, lit))
    .filter(({ lit }) => !(lit.decimals === 0 && lit.value >= 1000 && lit.value <= 2099 && !lit.raw.includes(",")));
  const ops: Array<{ name: string; fn: (a: number, b: number) => number | null }> = [
    { name: "+", fn: (a, b) => a + b },
    { name: "-", fn: (a, b) => a - b },
    { name: "*", fn: (a, b) => a * b },
    { name: "/", fn: (a, b) => (b === 0 ? null : a / b) },
  ];
  const found: SwapPlan[] = [];
  for (const first of usable) {
    for (const second of usable) {
      if (first.i === second.i) continue;
      for (const op of ops) {
        const v = op.fn(first.lit.value, second.lit.value);
        if (v !== null && closeTo(v, answer.value)) {
          found.push({
            kind: "binary",
            operandIndexes: [first.i, second.i],
            recompute: ([x, y]) => op.fn(x, y),
          });
        }
      }
    }
  }
  // Same unordered pair via a commutative op counts once.
  const unique = new Map<string, SwapPlan>();
  for (const plan of found) {
    const key = [...plan.operandIndexes].sort((x, y) => x - y).join(",");
    if (!unique.has(key)) unique.set(key, plan);
    else if (unique.get(key)!.kind !== plan.kind) return null;
  }
  if (found.length > 0 && unique.size === 1) {
    // Require every hit to be the same operation on the same ordered
    // pair (a+b and b+a are the same plan; a-b and a/b are not).
    const first = found[0];
    const samePlan = found.every(
      (p) =>
        [...p.operandIndexes].sort((x, y) => x - y).join(",") ===
          [...first.operandIndexes].sort((x, y) => x - y).join(",") &&
        closeTo(p.recompute([3, 7]) ?? NaN, first.recompute([3, 7]) ?? NaN) &&
        closeTo(p.recompute([7, 3]) ?? NaN, first.recompute([7, 3]) ?? NaN)
    );
    if (samePlan) return first;
  }
  return null;
}

function perturbValue(lit: NumericLiteral, rng: () => number): number {
  const v = lit.value;
  if (v === 0 || v === 1) return v;
  const sign = rng() < 0.5 ? -1 : 1;
  const steps = 1 + Math.floor(rng() * 3);
  if (lit.decimals > 0) {
    const unit = Math.pow(10, -lit.decimals);
    const delta = unit * steps * (v >= 10 ? 10 : 1) * sign;
    const next = Math.round((v + delta) / unit) * unit;
    return Number(next.toFixed(lit.decimals));
  }
  // Single digits move by 1 (5 → 6, same difficulty); larger round
  // numbers stay round (60 → 70, 45 → 50).
  const step = v < 10 ? 1 : v % 10 === 0 ? 10 : v % 5 === 0 ? 5 : 1;
  return v + step * steps * sign;
}

const SWAP_ATTEMPTS = 40;

function attemptNumericSwap(
  q: AssignmentQuestion,
  subject: AssignmentDoc["subject"],
  rng: () => number,
  validator: NumericSwapValidator
): { question: AssignmentQuestion; note: string } {
  const scrambleOnly = (note: string) => ({ question: cloneQuestion(q), note });
  if (q.type === "multi-part" || q.type === "matching" || q.type === "diagram") {
    return scrambleOnly("Scramble only — this question type keeps its exact wording and numbers.");
  }
  const isMathScience = (MATH_SCIENCE_SUBJECTS as readonly string[]).includes(subject);
  if (subject && !isMathScience) {
    return scrambleOnly("Scramble only — numbers are never swapped outside math/science.");
  }
  const answerText = answerTextOf(q);
  const answer = answerText ? parseNumericText(answerText) : null;
  if (!answer) {
    return scrambleOnly("Scramble only — the answer is not a single number that can be recomputed.");
  }
  const plan = findSwapPlan(q, answer);
  if (!plan) {
    return scrambleOnly(
      "Scramble only — no safely recomputable pattern (expression, equation, or unique two-number relation) was found."
    );
  }
  if (!isMathScience && plan.kind === "binary") {
    // Without a math/science subject, only an explicit written
    // expression/equation is trusted — not an inferred relation.
    return scrambleOnly("Scramble only — pick a math/science subject to enable number swaps.");
  }

  const literals = findNumericLiterals(q.prompt);
  const fixedIndexes = literals.map((_, i) => i).filter((i) => !plan.operandIndexes.includes(i));

  for (let attempt = 0; attempt < SWAP_ATTEMPTS; attempt++) {
    const newValues = plan.operandIndexes.map((idx) => perturbValue(literals[idx], rng));
    const expected = plan.recompute(newValues);
    if (expected === null || !Number.isFinite(expected)) continue;
    if (closeTo(expected, answer.value)) continue;

    const replacements = new Map<number, string>();
    let formattable = true;
    plan.operandIndexes.forEach((idx, k) => {
      const formatted = formatLiteralLike(literals[idx], newValues[k]);
      if (formatted === null) formattable = false;
      else replacements.set(idx, formatted);
    });
    if (!formattable) continue;

    const candidate = cloneQuestion(q);
    candidate.prompt = replaceLiterals(q.prompt, literals, replacements);

    // Answer + distractors.
    const delta = expected - answer.value;
    if (q.type === "multiple-choice" && q.correctOption !== null) {
      const newOptions: string[] = [];
      let ok = true;
      q.options.forEach((opt, i) => {
        const parsed = parseNumericText(opt);
        if (i === q.correctOption) {
          const formatted = formatNumericLike(answer, expected);
          if (formatted === null) ok = false;
          else newOptions.push(formatted);
        } else if (parsed) {
          const formatted = formatNumericLike(parsed, parsed.value + delta);
          if (formatted === null) ok = false;
          else newOptions.push(formatted);
        } else {
          newOptions.push(opt);
        }
      });
      if (!ok) continue;
      candidate.options = newOptions;
      // Explanation key: rewrite its numbers through the old→new map,
      // or abandon the swap if it mentions any other number.
      if (q.answerKey.trim()) {
        const valueMap = new Map<number, number>();
        let mapOk = true;
        plan.operandIndexes.forEach((idx, k) => {
          const oldV = literals[idx].value;
          if (valueMap.has(oldV) && valueMap.get(oldV) !== newValues[k]) mapOk = false;
          valueMap.set(oldV, newValues[k]);
        });
        if (valueMap.has(answer.value) && valueMap.get(answer.value) !== expected) mapOk = false;
        valueMap.set(answer.value, expected);
        const keyLits = findNumericLiterals(q.answerKey);
        const keyReplacements = new Map<number, string>();
        keyLits.forEach((lit, i) => {
          const mapped = valueMap.get(lit.value);
          const formatted = mapped === undefined ? null : formatLiteralLike(lit, mapped);
          if (formatted === null) mapOk = false;
          else keyReplacements.set(i, formatted);
        });
        if (!mapOk) continue;
        candidate.answerKey = replaceLiterals(q.answerKey, keyLits, keyReplacements);
      }
    } else {
      const formatted = formatNumericLike(answer, expected);
      if (formatted === null) continue;
      candidate.answerKey = formatted;
    }

    const validation = validator.validate(q, candidate, {
      expectedAnswer: expected,
      originalAnswer: answer.value,
      fixedPromptLiteralIndexes: fixedIndexes,
    });
    if (validation.ok) {
      return {
        question: candidate,
        note: `Numbers swapped (${plan.kind}) and answer recomputed: ${answerText?.trim()} → ${answerTextOf(candidate)?.trim()}.`,
      };
    }
  }
  return scrambleOnly(
    "Scramble only — swapped numbers could not pass same-difficulty validation, so the original numbers were kept."
  );
}

function cloneQuestion(q: AssignmentQuestion): AssignmentQuestion {
  return {
    ...q,
    options: [...q.options],
    parts: [...q.parts],
    pairs: q.pairs.map((p) => ({ ...p })),
  };
}

// ---------------------------------------------------------------------------
// Building the two versions
// ---------------------------------------------------------------------------

function scrambleQuestion(
  q: AssignmentQuestion,
  seed: string,
  label: VersionLabel
): AssignmentQuestion {
  const out = cloneQuestion(q);
  if (q.type === "multiple-choice" && q.options.length > 1) {
    const order = shuffleSeeded(
      q.options.map((_, i) => i),
      seededRng(`${seed}:${label}:options:${q.id}`)
    );
    out.options = order.map((i) => q.options[i]);
    out.correctOption =
      q.correctOption === null ? null : order.indexOf(q.correctOption);
  }
  if (q.type === "matching" && q.pairs.length > 1) {
    out.pairs = shuffleSeeded(q.pairs, seededRng(`${seed}:${label}:pairs:${q.id}`));
  }
  return out;
}

function rotateLeft<T>(items: T[]): T[] {
  return items.length > 1 ? [...items.slice(1), items[0]] : items;
}

export function buildAssignmentVersions(
  doc: AssignmentDoc,
  options?: { seed?: string; validator?: NumericSwapValidator }
): AssignmentVersionsResult {
  const seed = options?.seed ?? defaultVersionSeed(doc);
  const validator = options?.validator ?? defaultNumericSwapValidator;

  // Version A: scramble only — exact wording, exact numbers.
  const orderA = shuffleSeeded(doc.questions, seededRng(`${seed}:A:order`));
  const questionsA = orderA.map((q) => scrambleQuestion(q, seed, "A"));

  // Version B: validated numeric swap where possible, then scramble
  // with a different stream. Order is forced to differ from A (when
  // there is more than one question) and each MC correct letter is
  // forced to differ from A's letter for the same question.
  const transforms: QuestionTransform[] = [];
  const swappedById = new Map<string, AssignmentQuestion>();
  for (const q of doc.questions) {
    const { question, note } = attemptNumericSwap(
      q,
      doc.subject,
      seededRng(`${seed}:B:swap:${q.id}`),
      validator
    );
    swappedById.set(q.id, question);
    transforms.push({
      sourceQuestionId: q.id,
      numericSwapped: question.prompt !== q.prompt,
      note,
    });
  }
  let orderB = shuffleSeeded(doc.questions, seededRng(`${seed}:B:order`));
  if (orderB.length > 1 && orderB.every((q, i) => q.id === orderA[i].id)) {
    orderB = rotateLeft(orderB);
  }
  const aById = new Map(questionsA.map((q) => [q.id, q]));
  const questionsB = orderB.map((source) => {
    const scrambled = scrambleQuestion(swappedById.get(source.id)!, seed, "B");
    const a = aById.get(source.id);
    if (
      scrambled.type === "multiple-choice" &&
      scrambled.correctOption !== null &&
      a?.correctOption !== null &&
      a?.correctOption !== undefined &&
      scrambled.correctOption === a.correctOption &&
      scrambled.options.length > 1
    ) {
      const swapWith = (scrambled.correctOption + 1) % scrambled.options.length;
      [scrambled.options[scrambled.correctOption], scrambled.options[swapWith]] = [
        scrambled.options[swapWith],
        scrambled.options[scrambled.correctOption],
      ];
      scrambled.correctOption = swapWith;
    }
    if (
      scrambled.type === "matching" &&
      scrambled.pairs.length > 1 &&
      a &&
      scrambled.pairs.every((p, i) => p.left === a.pairs[i]?.left)
    ) {
      scrambled.pairs = rotateLeft(scrambled.pairs);
    }
    return scrambled;
  });

  const baseTitle = doc.title.trim() || "Assignment";
  const versionA: AssignmentDoc = {
    ...doc,
    title: `${baseTitle} (Version A)`,
    questions: questionsA,
  };
  const versionB: AssignmentDoc = {
    ...doc,
    title: `${baseTitle} (Version B)`,
    questions: questionsB,
  };
  return {
    seed,
    versionA,
    versionB,
    keyA: buildAnswerKey(versionA),
    keyB: buildAnswerKey(versionB),
    transforms,
    equivalence: validateVersionEquivalence(doc, versionA, versionB),
  };
}

// ---------------------------------------------------------------------------
// Answer keys + equivalence check
// ---------------------------------------------------------------------------

export function buildAnswerKey(doc: AssignmentDoc): AnswerKeyEntry[] {
  return doc.questions.map((q, i) => {
    let answer = "";
    let correctLetter: string | null = null;
    if (q.type === "multiple-choice" && q.correctOption !== null) {
      correctLetter = "ABCD"[q.correctOption] ?? null;
      answer = `${correctLetter} — ${q.options[q.correctOption] ?? ""}`;
      if (q.answerKey.trim()) answer += ` (${q.answerKey.trim()})`;
    } else if (q.type === "matching") {
      answer = q.pairs
        .filter((p) => p.left.trim() || p.right.trim())
        .map((p) => `${p.left} = ${p.right}`)
        .join("; ");
    } else if (q.type === "multi-part") {
      answer = q.parts
        .map((p, pi) => (p.trim() ? `${"abc"[pi]}) ${p.trim()}` : ""))
        .filter(Boolean)
        .join("; ");
      if (q.answerKey.trim()) {
        answer += answer ? ` — ${q.answerKey.trim()}` : q.answerKey.trim();
      }
    } else {
      answer = q.answerKey.trim();
    }
    return {
      position: i + 1,
      sourceQuestionId: q.id,
      type: q.type,
      answer: answer || "— (no answer key written)",
      correctLetter,
    };
  });
}

/**
 * Concept-set equivalence: both versions contain exactly the source
 * questions (same ids, same types), Version A is byte-identical
 * wording, and Version B differs only in numeric literals (identical
 * skeletons), with matching pairs / sub-parts / diagram untouched.
 */
export function validateVersionEquivalence(
  source: AssignmentDoc,
  versionA: AssignmentDoc,
  versionB: AssignmentDoc
): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const sourceIds = source.questions.map((q) => q.id).sort();
  for (const [label, version] of [
    ["A", versionA],
    ["B", versionB],
  ] as const) {
    const ids = version.questions.map((q) => q.id).sort();
    if (JSON.stringify(ids) !== JSON.stringify(sourceIds)) {
      problems.push(`Version ${label} does not contain exactly the source questions`);
    }
  }
  const byId = (doc: AssignmentDoc) => new Map(doc.questions.map((q) => [q.id, q]));
  const aById = byId(versionA);
  const bById = byId(versionB);
  for (const src of source.questions) {
    const a = aById.get(src.id);
    const b = bById.get(src.id);
    if (!a || !b) continue;
    if (a.type !== src.type || b.type !== src.type) {
      problems.push(`Question ${src.id} changed type`);
    }
    if (a.prompt !== src.prompt) problems.push(`Version A reworded question ${src.id}`);
    if (numericSkeleton(b.prompt) !== numericSkeleton(src.prompt)) {
      problems.push(`Version B reworded question ${src.id} beyond numbers`);
    }
    const optionSkeletons = (q: AssignmentQuestion) =>
      q.options.map(numericSkeleton).sort().join("|");
    if (
      optionSkeletons(a) !== optionSkeletons(src) ||
      optionSkeletons(b) !== optionSkeletons(src)
    ) {
      problems.push(`Question ${src.id} options changed beyond order/numbers`);
    }
    if (src.type === "multiple-choice" && src.correctOption !== null) {
      const srcCorrect = src.options[src.correctOption];
      const aCorrect = a.correctOption !== null ? a.options[a.correctOption] : null;
      const bCorrect = b.correctOption !== null ? b.options[b.correctOption] : null;
      if (aCorrect !== srcCorrect) problems.push(`Version A key wrong for ${src.id}`);
      if (bCorrect === null || numericSkeleton(bCorrect) !== numericSkeleton(srcCorrect)) {
        problems.push(`Version B key changed beyond numbers for ${src.id}`);
      }
    }
    const pairSet = (q: AssignmentQuestion) =>
      q.pairs.map((p) => `${p.left}::${p.right}`).sort().join("|");
    if (pairSet(a) !== pairSet(src) || pairSet(b) !== pairSet(src)) {
      problems.push(`Question ${src.id} matching pairs changed`);
    }
    if (
      JSON.stringify(a.parts) !== JSON.stringify(src.parts) ||
      JSON.stringify(b.parts) !== JSON.stringify(src.parts)
    ) {
      problems.push(`Question ${src.id} sub-parts changed`);
    }
    if (a.imageDataUrl !== src.imageDataUrl || b.imageDataUrl !== src.imageDataUrl) {
      problems.push(`Question ${src.id} diagram changed`);
    }
  }
  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------------------
// Class-period assignment plan — alternating A/B
// ---------------------------------------------------------------------------

export function planPeriodVersions<T extends { id: string }>(
  periods: readonly T[]
): Array<{ period: T; label: VersionLabel }> {
  return periods.map((period, i) => ({
    period,
    label: i % 2 === 0 ? "A" : "B",
  }));
}

// ---------------------------------------------------------------------------
// Printable HTML (scoped av- CSS, page-break-safe question blocks)
// ---------------------------------------------------------------------------

const escHtml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const SAFE_IMAGE_RE = /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/;

function printQuestionHtml(
  q: AssignmentQuestion,
  position: number,
  seed: string,
  label: VersionLabel
): string {
  const lines = (n: number) =>
    `<div class="av-work">${Array.from({ length: n }, () => '<div class="av-line">&nbsp;</div>').join("")}</div>`;
  let extra = "";
  if (q.type === "multiple-choice") {
    extra = `<ol class="av-opts">${q.options
      .map((o) => `<li>${escHtml(o)}</li>`)
      .join("")}</ol>`;
  } else if (q.type === "multi-part") {
    extra = q.parts
      .filter((p) => p.trim())
      .map(
        (p, pi) =>
          `<div class="av-part"><p><strong>${"abc"[pi]})</strong> ${escHtml(p)}</p>${lines(2)}</div>`
      )
      .join("");
  } else if (q.type === "matching") {
    const pairs = q.pairs.filter((p) => p.left.trim() && p.right.trim());
    const rights = shuffleSeeded(pairs, seededRng(`${seed}:${label}:matchprint:${q.id}`));
    const leftHtml = pairs
      .map(
        (p, pi) =>
          `<div class="av-match-row">${pi + 1}. ${escHtml(p.left)} <span class="av-blank">____</span></div>`
      )
      .join("");
    const rightHtml = rights
      .map((p, pi) => `<div class="av-match-row">${"abcdefghij"[pi]}. ${escHtml(p.right)}</div>`)
      .join("");
    extra = `<div class="av-match"><div>${leftHtml}</div><div>${rightHtml}</div></div><p class="av-note">Write the matching letter on each blank.</p>`;
  } else if (q.type === "diagram") {
    const img =
      q.imageDataUrl && SAFE_IMAGE_RE.test(q.imageDataUrl)
        ? `<img class="av-diagram" src="${q.imageDataUrl}" alt="Diagram for question ${position}" />`
        : `<p class="av-note">[Diagram image — see the online version of this assignment.]</p>`;
    extra = `${img}${lines(4)}`;
  } else if (q.type === "fill-blank") {
    extra = lines(1);
  } else {
    extra = lines(4);
  }
  return `<div class="av-q"><p class="av-prompt"><strong>${position}.</strong> ${escHtml(q.prompt)}</p>${extra}</div>`;
}

function printVersionHtml(doc: AssignmentDoc, label: VersionLabel, seed: string): string {
  const body = doc.questions
    .map((q, i) => printQuestionHtml(q, i + 1, seed, label))
    .join("");
  return `<section class="av-version"><div class="av-head"><h1>${escHtml(doc.title)}</h1><span class="av-badge">Version ${label}</span></div><p class="av-meta">${escHtml(doc.subject || "Assignment")} · Name: ______________________ &nbsp; Period: __________ &nbsp; Date: ______________</p>${body}</section>`;
}

function printKeyHtml(doc: AssignmentDoc, label: VersionLabel, seed: string): string {
  const entries = buildAnswerKey(doc)
    .map((e) => {
      // Matching keys name the printed letter (same seeded shuffle as
      // the worksheet's right column) as well as the match text.
      const q = doc.questions[e.position - 1];
      let answer = e.answer;
      if (q?.type === "matching") {
        const pairs = q.pairs.filter((p) => p.left.trim() && p.right.trim());
        const rights = shuffleSeeded(pairs, seededRng(`${seed}:${label}:matchprint:${q.id}`));
        answer = pairs
          .map((p, pi) => {
            const letter = "abcdefghij"[rights.findIndex((r) => r.right === p.right && r.left === p.left)];
            return `${pi + 1}. ${p.left} = ${letter}. ${p.right}`;
          })
          .join("; ");
      }
      return `<div class="av-key-entry"><strong>${e.position}.</strong> ${escHtml(answer)}</div>`;
    })
    .join("");
  return `<section class="av-key"><h2>Answer Key — ${escHtml(doc.title)}</h2><p class="av-meta">Version ${label} · For the teacher — do not hand out with the worksheet.</p>${entries}</section>`;
}

export type VersionPrintOptions = {
  versions: VersionLabel[];
  includeKeys: boolean;
};

/**
 * Standalone printable document for one or both versions (print →
 * Save as PDF). Every question block is page-break-inside:avoid so a
 * question never splits from its options / show-your-work lines; each
 * version and each answer key starts on its own page. All classes are
 * av- prefixed (scoped) so nothing leaks into app styles.
 */
export function buildVersionPrintHtml(
  result: AssignmentVersionsResult,
  options: VersionPrintOptions
): string {
  const sections: string[] = [];
  for (const label of options.versions) {
    sections.push(
      printVersionHtml(label === "A" ? result.versionA : result.versionB, label, result.seed)
    );
  }
  if (options.includeKeys) {
    for (const label of options.versions) {
      sections.push(
        printKeyHtml(label === "A" ? result.versionA : result.versionB, label, result.seed)
      );
    }
  }
  const title = escHtml(
    options.versions.length === 2
      ? `${result.versionA.title.replace(/ \(Version A\)$/, "")} — Versions A & B`
      : (options.versions[0] === "A" ? result.versionA : result.versionB).title
  );
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>
body{font-family:system-ui,sans-serif;max-width:700px;margin:32px auto;padding:0 24px;color:#111}
.av-version + .av-version,.av-key{page-break-before:always;break-before:page}
.av-head{display:flex;align-items:center;gap:12px}
.av-head h1{font-size:20px;margin:0}
.av-badge{border:2px solid #111;border-radius:8px;padding:2px 10px;font-weight:800}
.av-meta{color:#555;font-size:14px}
.av-q{margin:20px 0;page-break-inside:avoid;break-inside:avoid}
.av-prompt{margin:0 0 6px}
.av-opts{list-style-type:lower-alpha;margin:4px 0;padding-left:28px}
.av-opts li{margin:3px 0}
.av-work{margin-top:4px}
.av-line{border-bottom:1px solid #bbb;height:26px}
.av-part{page-break-inside:avoid;break-inside:avoid;margin:10px 0}
.av-match{display:flex;gap:48px}
.av-match-row{margin:6px 0}
.av-blank{color:#555}
.av-note{color:#555;font-size:13px}
.av-diagram{max-width:100%;max-height:300px}
.av-key-entry{margin:8px 0;page-break-inside:avoid;break-inside:avoid}
@media print{body{margin:0}}
</style></head><body>${sections.join("")}</body></html>`;
}
