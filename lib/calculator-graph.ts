/**
 * Graphing maths for the scientific calculator (Wave 11, Job 2) —
 * pure functions, no DOM, no network, unit-testable without a browser.
 *
 * This is the code behind the Graphing tab's canvas plotter. It owns:
 *  - normalising what the user types ("y = x^2", "2x+1", "3sin(x)")
 *    into an expression the evaluator in lib/calculator.ts understands,
 *  - validating an expression honestly (syntax errors are rejected
 *    with the real message; a real function that is only undefined
 *    at some x values is accepted, never silently dropped),
 *  - sampling points of y = f(x),
 *  - scaling maths ↔ canvas pixels, and axis tick computation.
 *
 * The React component (components/Calculator.tsx, GraphTab) only draws
 * with these helpers — it holds no plotting maths of its own.
 */

import {
  detectParameters,
  evaluateExpression,
  sampleFunction,
  type AngleMode,
} from "./calculator";

export type { AngleMode };

/** One sampled point; y is null where f(x) is undefined / jumps. */
export type GraphPoint = { x: number; y: number | null };

/** The visible maths window of the graph. */
export type GraphView = {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
};

export type NormalizeResult =
  | { ok: true; expr: string; params: string[] }
  | { ok: false; error: string };

const FN_NAMES = [
  "sqrt", "cbrt", "abs", "sin", "cos", "tan",
  "asin", "acos", "atan", "sinh", "cosh", "tanh",
  "log", "ln", "exp", "floor", "ceil", "round",
];

/** The last `n` non-space characters emitted so far. */
function lastSig(out: string, n: number): string {
  return out.replace(/\s+$/, "").slice(-n);
}

/**
 * Insert the `*` a user leaves out when they write maths the way
 * it looks on paper: 2x → 2*x, 3sin(x) → 3*sin(x), x(x+1) → x*(x+1),
 * (x+1)(x−1) → (x+1)*(x−1), 2pi → 2*pi, ax → a*x. Anything already
 * written with an explicit operator is left exactly as it is.
 *
 * This is a small scanner, not a pile of regexes, because a regex
 * cannot tell "tan(" (a function — leave it) from "a sin(x)" (a
 * parameter times sin — needs the *). Function names are recognised
 * whole and never split; "pi" is never split into p*i.
 */
export function insertImplicitMultiplication(expr: string): string {
  let out = "";
  let i = 0;
  const n = expr.length;

  /** A known function name starting at i, or null (whole word only:
   *  "sin" in "sinh" does not count). */
  const fnAt = (at: number): string | null => {
    const rest = expr.slice(at);
    for (const fn of FN_NAMES) {
      if (
        rest.length >= fn.length &&
        rest.slice(0, fn.length).toLowerCase() === fn
      ) {
        const after = rest[fn.length];
        if (after === undefined || !/[a-zA-Z]/.test(after)) return fn;
      }
    }
    return null;
  };

  /** Should a `*` go between the emitted text and what comes next?
   *  `next` describes the upcoming piece: a function name, a single
   *  letter, "(", a digit, or anything else. `nextWord` is the full
   *  letter-run starting at the upcoming letter, when there is one
   *  (so "pi" is recognised as the constant, not p times i). */
  const needsStar = (
    next: "fn" | "letter" | "lparen" | "digit" | "other",
    nextWord?: string
  ): boolean => {
    const prev = lastSig(out, 1);
    if (!prev) return false;
    if (next === "other") return false;
    if (/\d/.test(prev)) {
      // 2x, 2sin(x), 2( — but 1e5 is scientific notation, not 1*e*5:
      // an 'e' followed by a digit is left alone so it fails with a
      // clear error instead of silently meaning something else.
      if (next === "letter" && nextWord !== undefined) {
        const afterWord = expr[i + nextWord.length] ?? "";
        if (nextWord.toLowerCase() === "e" && /\d/.test(afterWord)) return false;
      }
      return next === "fn" || next === "letter" || next === "lparen";
    }
    // ")" always multiplies what follows: )(, )2, )x.
    if (prev === ")") return true;
    if (/[a-zA-Z]/.test(prev)) {
      // A single letter is a variable (x/t), a parameter (a/b) or
      // the constant e — it multiplies what follows: ax, a(, a2,
      // x sin. A longer run is a name (log, sqrt, tan) — the 't' at
      // the end of "sqrt" is not the variable t, so it never gets a
      // star before "(".
      const wordRun = lastSig(out, 10).match(/[a-zA-Z]+$/)?.[0] ?? "";
      if (wordRun.length !== 1) return false;
      if (next === "letter" && nextWord !== undefined) {
        const joined = (prev + nextWord).toLowerCase();
        if (joined === "pi" || FN_NAMES.includes(joined)) return false;
      }
      return true;
    }
    return false;
  };

  while (i < n) {
    const fn = fnAt(i);
    if (fn) {
      if (needsStar("fn")) out += "*";
      out += expr.slice(i, i + fn.length);
      i += fn.length;
      continue;
    }
    const ch = expr[i];
    if (/[a-zA-Z]/.test(ch)) {
      const word = expr.slice(i).match(/^[a-zA-Z]+/)?.[0] ?? ch;
      // Two letters stuck together with no gap: only ever split a
      // two-letter word (ax → a*x, ex → e*x). A longer word (foo) is
      // one unknown name, not three parameters — splitting it would
      // hide the typo behind a meaningless product of sliders.
      if (i > 0 && /[a-zA-Z]/.test(expr[i - 1])) {
        const wordStart = i - (expr.slice(0, i).match(/[a-zA-Z]*$/)?.[0].length ?? 0);
        const fullWord = expr.slice(wordStart).match(/^[a-zA-Z]+/)?.[0] ?? "";
        if (fullWord.length === 2) {
          const joined = fullWord.toLowerCase();
          if (joined !== "pi" && !FN_NAMES.includes(joined)) out += "*";
        }
        out += ch;
        i += 1;
        continue;
      }
      if (needsStar("letter", word)) out += "*";
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "(") {
      if (needsStar("lparen")) out += "*";
      out += ch;
      i += 1;
      continue;
    }
    if (/\d/.test(ch)) {
      // 1e5 guard: a digit after e, where e follows a digit.
      const prev = lastSig(out, 1);
      const prev2 = lastSig(out, 2);
      const sciE = (prev === "e" || prev === "E") && /\d/.test(prev2[0] ?? "");
      if (!sciE && needsStar("digit")) out += "*";
      out += ch;
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Normalise raw user input into a bare right-hand-side expression:
 * strips an optional leading "y =" or "f(x) =" (so the placeholder's
 * own example "y = x^2" works), inserts implicit multiplication, and
 * rejects anything that is not a function of x. Never silently
 * drops input: a bad expression comes back as an honest error.
 */
export function normalizeEquation(raw: string): NormalizeResult {
  let expr = raw.trim();
  if (!expr) return { ok: false, error: "Enter a function of x, e.g. x^2." };
  // Optional "y =" / "f(x) =" prefix, case-insensitive, spaces allowed.
  expr = expr.replace(/^\s*(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, "");
  if (!expr) return { ok: false, error: "Enter a function of x, e.g. x^2." };
  if (expr.includes("=")) {
    return {
      ok: false,
      error:
        "Graphing plots y as a function of x — type the right-hand side, e.g. x^2, not an equation with two sides.",
    };
  }
  expr = insertImplicitMultiplication(expr);
  const params = detectParameters(expr);
  return { ok: true, expr, params };
}

/** Errors that depend on the x value (domain), not on the syntax. */
const DOMAIN_ERRORS = [
  "is not defined",
  "Cannot divide by zero",
  "Result is not a number",
  "Result is too large to show",
  "Factorial needs",
];

function isDomainError(error: string): boolean {
  return DOMAIN_ERRORS.some((d) => error.includes(d));
}

/**
 * A letter-run in the expression that is not a known function, a
 * constant (pi/e), the variable (x/t) or a single-letter parameter —
 * i.e. a typo like "foo" in "foo(x)". Single letters are always
 * parameters, so only multi-letter runs can be unknown names.
 */
export function findUnknownName(expr: string): string | null {
  let s = expr;
  const known = [...FN_NAMES, "pi", "e"].sort((a, b) => b.length - a.length);
  for (const w of known) {
    s = s.replace(new RegExp(`\\b${w}\\b`, "gi"), " ");
  }
  s = s.replace(/\b[a-zA-Z]\b/g, " ");
  const m = s.match(/[a-zA-Z]+/);
  return m ? m[0] : null;
}

/**
 * Validate a normalised expression in the given angle mode. Free
 * parameters (letters other than x, e.g. a in "a*x") are substituted
 * with 1 for the check, matching the grapher's live sliders.
 *
 * A syntax error (unknown name, bad brackets, missing operand) is
 * rejected with the evaluator's own message. A domain-only failure
 * (e.g. sqrt of a negative at the probe points) is NOT a rejection:
 * it is a real function that may still plot elsewhere in the view —
 * the component warns if nothing lands inside the visible window.
 */
export function validateGraphExpression(
  expr: string,
  mode: AngleMode = "rad"
): { ok: true } | { ok: false; error: string } {
  // Accept raw input too ("y = x^2") — normalising is idempotent.
  const normalised = normalizeEquation(expr);
  if (!normalised.ok) return normalised;
  const clean = normalised.expr;
  const unknown = findUnknownName(clean);
  if (unknown) return { ok: false, error: `Unknown name "${unknown}".` };
  const substituted = substituteParameters(
    clean,
    Object.fromEntries(detectParameters(clean).map((p) => [p, 1]))
  );
  // Probe across a spread of x, including far out, so a function
  // that is only defined away from 0 (e.g. sqrt(x − 100)) still
  // validates — its syntax is fine, its domain is not the checker's
  // business.
  const probes = [0.37, 1, 2.3, -1.7, 25, -40, 150];
  let firstError: string | null = null;
  let sawDomainOnlyFailure = false;
  for (const x of probes) {
    const r = evaluateExpression(substituted, { x }, mode);
    if (r.ok) return { ok: true };
    if (firstError === null) firstError = r.error;
    if (isDomainError(r.error)) sawDomainOnlyFailure = true;
    else return { ok: false, error: r.error };
  }
  // Every probe failed only because f(x) is undefined there — the
  // expression itself parses. Accept it; the plotter shows a gap.
  if (sawDomainOnlyFailure) return { ok: true };
  return { ok: false, error: firstError ?? "Could not evaluate that expression." };
}

/**
 * Substitute live-slider parameter values into an expression
 * (a → (2), b → (0.5)), so it can be sampled as a function of x.
 */
export function substituteParameters(
  expr: string,
  params: Record<string, number>
): string {
  return Object.entries(params).reduce(
    (acc, [k, v]) => acc.replace(new RegExp(`\\b${k}\\b`, "g"), `(${v})`),
    expr
  );
}

/**
 * Sample y = f(x) over [xMin, xMax]. Points where f is undefined or
 * jumps are null, so the plotter draws a gap instead of a vertical
 * line (see sampleFunction in lib/calculator.ts).
 */
export function samplePoints(
  expr: string,
  xMin: number,
  xMax: number,
  steps = 400,
  mode: AngleMode = "rad"
): GraphPoint[] {
  return sampleFunction(expr, xMin, xMax, steps, mode);
}

/** How many sampled points actually have a plottable y value. */
export function countPlotted(points: GraphPoint[]): number {
  let n = 0;
  for (const p of points) if (p.y !== null && Number.isFinite(p.y)) n += 1;
  return n;
}

/**
 * Nicely rounded axis ticks for [min, max]: steps of 1, 2, 5 or 10
 * times a power of ten, always including 0 when the range spans it.
 * e.g. computeTicks(-10, 10) → [-10, -8, …, 8, 10] (step 2).
 */
export function computeTicks(
  min: number,
  max: number,
  targetCount = 10
): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) return [];
  const span = max - min;
  const rawStep = span / Math.max(1, targetCount);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const step =
    norm <= 1 ? mag : norm <= 2 ? 2 * mag : norm <= 5 ? 5 * mag : 10 * mag;
  const ticks: number[] = [];
  // Round the tick values to kill floating noise (0.30000000000000004).
  const round = (v: number) => Math.round(v / step) * step;
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) {
    const t = round(v);
    if (t >= min - step * 1e-9 && t <= max + step * 1e-9) ticks.push(t);
  }
  return ticks;
}

/**
 * Maths ↔ canvas-pixel mapping for a view drawn into a width × height
 * box (CSS pixels). toX/toY map a maths point to a pixel; the
 * inverse helpers are handy for hit-testing later.
 */
export function createScaler(
  view: GraphView,
  width: number,
  height: number
): {
  toX: (x: number) => number;
  toY: (y: number) => number;
  fromX: (px: number) => number;
  fromY: (py: number) => number;
} {
  const { xMin, xMax, yMin, yMax } = view;
  return {
    toX: (x) => ((x - xMin) / (xMax - xMin)) * width,
    toY: (y) => height - ((y - yMin) / (yMax - yMin)) * height,
    fromX: (px) => xMin + (px / width) * (xMax - xMin),
    fromY: (py) => yMax - (py / height) * (yMax - yMin),
  };
}
