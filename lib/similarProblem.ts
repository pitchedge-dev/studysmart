/**
 * Generate Similar Problem validation (Wave 43 Job E) — pure.
 *
 * The rule (user, Dec 12): a generated variant keeps the EXACT same
 * difficulty and symbol formatting as the original — fractions stay
 * fractions, exponents stay exponents, subscripts stay subscripts,
 * units and significant figures in the answer stay the same — with
 * new numbers/scenario. Before this, /api/more-practice returned the
 * first model output unchecked: duplicates, format breaks, harder/
 * easier variants, impossible values (negative lengths, division by
 * zero) and keys contradicting their own working all reached the
 * student.
 *
 * validateSimilarProblem(original, variant) returns every reason a
 * variant is rejected; the route retries the next model with the
 * reasons named, and only an honest failure reaches the student.
 *
 * What is checked:
 * - not a repeat (identical text, or same skeleton AND same answer);
 * - options shape preserved; the key is exactly one of the options;
 * - symbol-format signature preserved both ways: a feature the
 *   original has (fraction, exponent, subscript, root, scientific
 *   notation, log/trig, percent, currency, ratio, chemical arrow)
 *   must appear in the variant, and a strong feature the original
 *   lacks must not be introduced (that is a difficulty change);
 * - answer format preserved: fraction/decimal/integer/percent/
 *   currency/ratio, the exact unit, and significant figures when
 *   the original answer is a measured (decimal/scientific) value;
 * - difficulty proxies: count of numbers in the stem within ±1,
 *   largest number within one order of magnitude, decimals only if
 *   the original used them, no new negative numbers;
 * - impossible values: division by zero, zero-denominator
 *   fractions, square roots of negatives, negative length/area/
 *   volume/mass/time/distance, probability outside 0–1 (or 0–100%),
 *   NaN/Infinity/undefined answers;
 * - the answer recomputed where feasible: the explanation's own
 *   working must agree with the key (lib/worksheet.ts
 *   checkWorksheetArithmetic), and direct templates — arithmetic
 *   expressions, "p% of n", one-step/two-step linear equations —
 *   are evaluated and compared with the key.
 *
 * Honest limit: a word problem whose template is not recognised
 * cannot be recomputed here; it still passes every format,
 * difficulty-proxy and impossibility check, and its explanation
 * working is checked whenever it shows equalities.
 */

import { checkWorksheetArithmetic } from "./worksheet";

export type SimilarProblemLike = {
  question: string;
  correctAnswer?: string;
  options?: string[];
  explanation?: string;
};

export type SimilarProblemVerdict = {
  ok: boolean;
  reasons: string[];
};

const SUPERSCRIPTS = "⁰¹²³⁴⁵⁶⁷⁸⁹⁻";
const SUBSCRIPTS = "₀₁₂₃₄₅₆₇₈₉";
const VULGAR_FRACTIONS = "½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞";

export type FormatFeatures = {
  fraction: boolean;
  exponent: boolean;
  subscript: boolean;
  sqrt: boolean;
  scientific: boolean;
  logTrig: boolean;
  percent: boolean;
  currency: boolean;
  ratio: boolean;
  chemicalArrow: boolean;
  equation: boolean;
};

export function formatFeatures(text: string): FormatFeatures {
  const t = text ?? "";
  return {
    fraction:
      /\d\s*\/\s*\d/.test(t) ||
      /\\d?frac/.test(t) ||
      [...VULGAR_FRACTIONS].some((c) => t.includes(c)),
    exponent:
      /\^\s*-?\d/.test(t) ||
      [...SUPERSCRIPTS].some((c) => t.includes(c)) ||
      /[a-zA-Z0-9]\s*\*\*\s*\d/.test(t),
    subscript:
      [...SUBSCRIPTS].some((c) => t.includes(c)) ||
      /[a-zA-Z]_\d/.test(t) ||
      // Plain-text chemical formula: element symbol + digit (H2O,
      // CO2, H2SO4). The two-capital form covers CO2, where the
      // digit follows the second element symbol.
      /\b[A-Z][a-z]?\d/.test(t) || /\b[A-Z]{2}\d/.test(t),
    sqrt: /√|\\sqrt|\bsqrt\s*\(/i.test(t),
    scientific: /\d(?:\.\d+)?\s*(?:×|x|\*)\s*10\s*(?:\^|[⁰¹²³⁴⁵⁶⁷⁸⁹⁻])/.test(t) ||
      /\d(?:\.\d+)?e[+-]?\d+/i.test(t),
    logTrig: /\b(?:log|ln|sin|cos|tan)\s*\(/i.test(t),
    percent: /%|\bpercent\b/i.test(t),
    currency: /[$£€]/.test(t),
    ratio: /\d\s*:\s*\d/.test(t),
    chemicalArrow: /→|->|⟶/.test(t),
    equation: /=/.test(t),
  };
}

const FEATURE_LABELS: Record<keyof FormatFeatures, string> = {
  fraction: "fractions",
  exponent: "exponents",
  subscript: "subscripts",
  sqrt: "square roots",
  scientific: "scientific notation",
  logTrig: "log/trig functions",
  percent: "percents",
  currency: "currency",
  ratio: "ratios",
  chemicalArrow: "chemical equation arrows",
  equation: "equations",
};

/** Features whose appearance/disappearance changes difficulty. */
const STRONG_FEATURES: Array<keyof FormatFeatures> = [
  "fraction",
  "exponent",
  "subscript",
  "sqrt",
  "scientific",
  "logTrig",
  "chemicalArrow",
];

function normalizeText(text: string): string {
  return (text ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** Question skeleton: numbers blanked, so a true variant (same
 *  template, new numbers) shares the original's skeleton. */
export function questionSkeleton(text: string): string {
  return normalizeText(text).replace(/\d+(?:\.\d+)?/g, "#");
}

export function numbersIn(text: string): number[] {
  return [...(text ?? "").matchAll(/-?\d+(?:\.\d+)?/g)]
    .map((m) => Number(m[0]))
    .filter((n) => Number.isFinite(n));
}

/** Parse a bare numeric answer: integer, decimal, fraction, percent,
 *  currency, scientific. Returns null for text answers. */
export function parseNumericAnswer(
  answer: string
): { value: number; unit: string; kind: string } | null {
  const raw = (answer ?? "").trim();
  if (!raw) return null;
  const fraction = raw.match(/^(-?\d+)\s*\/\s*(-?\d+)\s*(.*)$/);
  if (fraction) {
    const denom = Number(fraction[2]);
    if (denom === 0) return { value: NaN, unit: fraction[3].trim(), kind: "fraction" };
    return {
      value: Number(fraction[1]) / denom,
      unit: fraction[3].trim(),
      kind: "fraction",
    };
  }
  const m = raw.match(
    /^([$£€]?)\s*(-?\d[\d,]*(?:\.\d+)?(?:\s*(?:×|x|\*)\s*10\s*(?:\^\s*-?\d+|[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+)|e[+-]?\d+)?)\s*(%?)\s*([a-zA-Zµ°][a-zA-Z0-9µ°²³/^·-]*\.?)?$/
  );
  if (!m) return null;
  let numText = m[2].replace(/,/g, "");
  const sci = numText.match(
    /^(-?\d+(?:\.\d+)?)\s*(?:×|x|\*)\s*10\s*(?:\^\s*(-?\d+)|([⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+))$/
  );
  let value: number;
  let kind = "integer";
  if (sci) {
    const exp = sci[2]
      ? Number(sci[2])
      : Number(
          [...sci[3]]
            .map((c) => (c === "⁻" ? "-" : String(SUPERSCRIPTS.indexOf(c))))
            .join("")
        );
    value = Number(sci[1]) * 10 ** exp;
    kind = "scientific";
  } else {
    value = Number(numText);
    if (/e[+-]?\d+$/i.test(numText)) kind = "scientific";
    else if (numText.includes(".")) kind = "decimal";
  }
  if (!Number.isFinite(value)) return null;
  if (m[3] === "%") kind = "percent";
  if (m[1]) kind = "currency";
  return { value, unit: (m[4] ?? "").trim(), kind };
}

/** Significant figures of a measured value's text ("12.0" -> 3,
 *  "0.045" -> 2, "1.20×10^3" -> 3). Null when not numeric. */
export function significantFigures(answer: string): number | null {
  const m = (answer ?? "")
    .trim()
    .match(/-?(\d[\d,]*(?:\.\d+)?)(?:\s*(?:×|x|\*)\s*10|e[+-]?\d+)?/i);
  if (!m) return null;
  const digits = m[1].replace(/,/g, "");
  if (digits.includes(".")) {
    const stripped = digits.replace(".", "").replace(/^0+/, "");
    return Math.max(1, stripped.length);
  }
  const stripped = digits.replace(/^0+/, "").replace(/0+$/, "");
  return Math.max(1, stripped.length);
}

const PHYSICAL_QUANTITY =
  /\b(length|width|height|distance|area|volume|mass|weight|time|speed|radius|diameter|perimeter|depth|thickness)\b/i;

function impossibleValueReasons(problem: SimilarProblemLike): string[] {
  const reasons: string[] = [];
  const q = problem.question ?? "";
  const a = problem.correctAnswer ?? "";
  const both = `${q} ${a}`;
  if (/(?:÷|\/|\bdivided by\b)\s*0(?![\d.])/.test(both)) {
    reasons.push("division by zero");
  }
  if (/\b(?:NaN|Infinity|undefined)\b/.test(a)) {
    reasons.push("the answer is not a real value");
  }
  if (/√\s*\(?\s*-\d|sqrt\s*\(\s*-\d/i.test(both)) {
    reasons.push("square root of a negative number");
  }
  // Negative physical quantities, in the stem or the key.
  const negativeMeasure =
    /-\d+(?:\.\d+)?\s*(?:cm|mm|km|m²|m³|m|kg|g|mg|L|ml|s|min|h|mph|km\/h|m\/s)\b/.test(both) ||
    (PHYSICAL_QUANTITY.test(q) && /-\d/.test(a));
  if (negativeMeasure) {
    reasons.push("a negative length/area/volume/mass/time value");
  }
  if (/\bprobability\b/i.test(q)) {
    const parsed = parseNumericAnswer(a);
    if (parsed) {
      const limit = parsed.kind === "percent" ? 100 : 1;
      if (parsed.value < 0 || parsed.value > limit) {
        reasons.push("a probability outside the possible range");
      }
    }
  }
  return reasons;
}

// --- Answer recomputation for recognised templates -------------------------

function evaluateExpression(expr: string): number | null {
  const matched = expr
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/−/g, "-")
    .match(/\d+(?:\.\d+)?|[+\-*/^()]/g);
  if (!matched) return null;
  const tokens: string[] = matched;
  if (tokens.join("") !== expr.replace(/[\s×÷−]/g, (c) => (c === "×" ? "*" : c === "÷" ? "/" : c === "−" ? "-" : ""))) {
    // The tokeniser dropped something (letters etc.) — not a bare
    // arithmetic expression, so do not pretend to evaluate it.
    return null;
  }
  let pos = 0;
  const peek = () => tokens[pos];
  function parseExpr(): number {
    let value = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = tokens[pos++];
      const rhs = parseTerm();
      value = op === "+" ? value + rhs : value - rhs;
    }
    return value;
  }
  function parseTerm(): number {
    let value = parseFactor();
    while (peek() === "*" || peek() === "/") {
      const op = tokens[pos++];
      const rhs = parseFactor();
      value = op === "*" ? value * rhs : value / rhs;
    }
    return value;
  }
  function parseFactor(): number {
    let value = parseAtom();
    if (peek() === "^") {
      pos++;
      value = value ** parseFactor();
    }
    return value;
  }
  function parseAtom(): number {
    const token = tokens[pos++];
    if (token === "(") {
      const value = parseExpr();
      if (tokens[pos++] !== ")") throw new Error("paren");
      return value;
    }
    if (token === "-") return -parseAtom();
    if (token === "+") return parseAtom();
    const n = Number(token);
    if (!Number.isFinite(n)) throw new Error("number");
    return n;
  }
  try {
    const value = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(value)) return null;
    return value;
  } catch {
    return null;
  }
}

/**
 * Recompute the answer for recognised templates. Returns the
 * expected value, or null when the template is not recognised
 * (never a guess).
 */
export function recomputeAnswer(question: string): number | null {
  const q = (question ?? "").trim();
  // "What is 20% of 150?" / "Find 15% of 80"
  const percentOf = q.match(/(-?\d+(?:\.\d+)?)\s*%\s*of\s*(-?\d+(?:\.\d+)?)/i);
  if (percentOf) return (Number(percentOf[1]) / 100) * Number(percentOf[2]);
  // Linear equation: solve ax + b = c (a, b optional).
  const linear = q.match(
    /(-?\d+(?:\.\d+)?)?\s*x\s*(?:([+-])\s*(\d+(?:\.\d+)?))?\s*=\s*(-?\d+(?:\.\d+)?)/i
  );
  if (linear && /\bsolve\b|\bfind x\b|\bvalue of x\b/i.test(q)) {
    const a = linear[1] === undefined ? 1 : Number(linear[1]);
    const b = linear[3] === undefined ? 0 : (linear[2] === "-" ? -1 : 1) * Number(linear[3]);
    const c = Number(linear[4]);
    if (a !== 0) return (c - b) / a;
    return null;
  }
  // Bare arithmetic: "What is 3/4 + 1/2?" / "Calculate 12 × 8" / "7 + 5 = ?"
  const arith = q.match(
    /(?:what is|calculate|evaluate|compute|find the value of|work out)\s+([^?.]+)/i
  );
  const exprText = arith ? arith[1] : q.replace(/=\s*\??.*$/, "");
  if (/^[\d\s+\-*/×÷^().]+$/.test(exprText.trim()) && /[+\-*/×÷^]/.test(exprText)) {
    return evaluateExpression(exprText.trim());
  }
  return null;
}

function closeEnough(expected: number, actual: number): boolean {
  const diff = Math.abs(expected - actual);
  return diff <= Math.max(0.01, Math.abs(expected) * 0.01);
}

// --- The validator -----------------------------------------------------------

export function validateSimilarProblem(
  original: SimilarProblemLike,
  variant: SimilarProblemLike,
  existingQuestions: string[] = []
): SimilarProblemVerdict {
  const reasons: string[] = [];
  const oq = (original.question ?? "").trim();
  const vq = (variant.question ?? "").trim();
  const oa = (original.correctAnswer ?? "").trim();
  const va = (variant.correctAnswer ?? "").trim();

  if (!vq) reasons.push("the new problem is empty");
  if (!va) reasons.push("the new problem has no answer");
  if (!variant.explanation?.trim()) reasons.push("the new problem has no explanation");
  if (reasons.length > 0) return { ok: false, reasons };

  // Repeat checks.
  if (normalizeText(vq) === normalizeText(oq)) {
    reasons.push("it repeats the original question word for word");
  } else if (
    questionSkeleton(vq) === questionSkeleton(oq) &&
    oa &&
    normalizeText(va) === normalizeText(oa)
  ) {
    reasons.push("it is the original with the same numbers and answer");
  }
  for (const seen of existingQuestions) {
    if (normalizeText(seen) === normalizeText(vq)) {
      reasons.push("it repeats a question already shown");
      break;
    }
  }

  // Options shape.
  const oOpts = (original.options ?? []).filter((o) => o?.trim());
  const vOpts = (variant.options ?? []).filter((o) => o?.trim());
  if (oOpts.length >= 2 && vOpts.length < 3) {
    reasons.push("the original is multiple choice but the variant has no options");
  }
  if (vOpts.length > 0) {
    if (new Set(vOpts.map(normalizeText)).size !== vOpts.length) {
      reasons.push("the options contain duplicates");
    }
    if (!vOpts.some((o) => o.trim() === va)) {
      reasons.push("the correct answer is not one of the options");
    }
  }

  // Symbol-format signature (stem + answer).
  const oFeatures = formatFeatures(`${oq} ${oa}`);
  const vFeatures = formatFeatures(`${vq} ${va}`);
  for (const feature of Object.keys(FEATURE_LABELS) as Array<keyof FormatFeatures>) {
    if (oFeatures[feature] && !vFeatures[feature]) {
      reasons.push(
        `the original uses ${FEATURE_LABELS[feature]} but the variant drops them`
      );
    } else if (!oFeatures[feature] && vFeatures[feature] && STRONG_FEATURES.includes(feature)) {
      reasons.push(
        `the variant introduces ${FEATURE_LABELS[feature]} the original does not use — a difficulty change`
      );
    }
  }

  // Answer format: kind, unit, significant figures.
  const oAnswer = oa ? parseNumericAnswer(oa) : null;
  const vAnswer = parseNumericAnswer(va);
  if (oAnswer && !vAnswer) {
    reasons.push("the original answer is numeric but the variant's is not");
  }
  if (oAnswer && vAnswer) {
    if (oAnswer.kind !== vAnswer.kind) {
      // Integer -> decimal with .0 is a format break; decimal ->
      // integer drops the measured precision. Fraction/percent/
      // currency/scientific must stay exactly.
      reasons.push(
        `the answer format changed (${oAnswer.kind} -> ${vAnswer.kind})`
      );
    }
    const oUnit = oAnswer.unit.toLowerCase();
    const vUnit = vAnswer.unit.toLowerCase();
    if (oUnit !== vUnit) {
      reasons.push(
        oUnit
          ? `the answer unit changed (${oAnswer.unit} -> ${vAnswer.unit || "none"})`
          : `the variant adds a unit (${vAnswer.unit}) the original answer does not have`
      );
    }
    if (oAnswer.kind === "decimal" || oAnswer.kind === "scientific") {
      const oSf = significantFigures(oa);
      const vSf = significantFigures(va);
      if (oSf !== null && vSf !== null && oSf !== vSf) {
        reasons.push(
          `the answer's significant figures changed (${oSf} -> ${vSf})`
        );
      }
    }
  }

  // Difficulty proxies over the stem numbers.
  const oNumbers = numbersIn(oq);
  const vNumbers = numbersIn(vq);
  if (oNumbers.length > 0) {
    if (Math.abs(vNumbers.length - oNumbers.length) > 1) {
      reasons.push(
        `the number of values to work with changed (${oNumbers.length} -> ${vNumbers.length})`
      );
    }
    const oMax = Math.max(...oNumbers.map(Math.abs), 0);
    const vMax = Math.max(...vNumbers.map(Math.abs), 0);
    if (oMax > 0 && vMax > 0) {
      const ratio = Math.max(oMax, vMax) / Math.min(oMax, vMax);
      if (ratio > 20) {
        reasons.push("the numbers jumped by more than an order of magnitude");
      }
    }
    // Decimal FORMATTING counts, not just value: 12.0 is a measured
    // decimal even though its value is an integer.
    const oDecimals = /\d+\.\d+/.test(oq);
    const vDecimals = /\d+\.\d+/.test(vq);
    if (!oDecimals && vDecimals) {
      reasons.push("the variant introduces decimal numbers the original does not use");
    }
    if (oNumbers.every((n) => n >= 0) && vNumbers.some((n) => n < 0)) {
      reasons.push("the variant introduces negative numbers the original does not use");
    }
  }

  // Impossible values.
  reasons.push(...impossibleValueReasons(variant));

  // Answer recomputation.
  const arithmetic = checkWorksheetArithmetic(va, variant.explanation);
  if (arithmetic.status === "mismatch" || arithmetic.status === "repaired") {
    reasons.push("the explanation's working does not produce the stated answer");
  }
  const expected = recomputeAnswer(vq);
  if (expected !== null && vAnswer && !closeEnough(expected, vAnswer.value)) {
    reasons.push(
      `the stated answer is wrong (recomputed ${expected}, stated ${vAnswer.value})`
    );
  }

  return { ok: reasons.length === 0, reasons };
}
