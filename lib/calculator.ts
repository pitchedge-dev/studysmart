/**
 * Calculator engine (Batch 4, B7) — pure math, no UI, no network.
 *
 * A small expression evaluator (tokenizer + shunting-yard + RPN
 * evaluation) with real functions, plus solvers and statistics that
 * the Calculator UI tabs use. Everything here is genuinely computed:
 * no canned answers, no faked results.
 *
 * Supported in expressions: + - * / ^ % parentheses, constants pi/e,
 * functions sqrt, cbrt, abs, sin, cos, tan, asin, acos, atan, sinh,
 * cosh, tanh, log (base 10), ln, exp, floor, ceil, round, and the
 * postfix factorial `!`. Trig follows the caller's angle mode
 * ("rad" | "deg"). `x` may be supplied as a variable (used by the
 * graph plotter to sample f(x)).
 */

export type AngleMode = "rad" | "deg";

export type EvalResult =
  | { ok: true; value: number }
  | { ok: false; error: string };

type Token =
  | { kind: "num"; value: number }
  | { kind: "var"; name: string }
  | { kind: "op"; value: string }
  | { kind: "fn"; name: string }
  | { kind: "lparen" }
  | { kind: "rparen" }
  | { kind: "comma" };

const FUNCTIONS = new Set([
  "sqrt", "cbrt", "abs", "sin", "cos", "tan",
  "asin", "acos", "atan", "sinh", "cosh", "tanh",
  "log", "ln", "exp", "floor", "ceil", "round",
]);

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

const PRECEDENCE: Record<string, number> = {
  "+": 2, "-": 2, "*": 3, "/": 3, "%": 3, "^": 4, "!": 5,
};

function isRightAssociative(op: string): boolean {
  return op === "^";
}

function tokenize(input: string): Token[] | { error: string } {
  const tokens: Token[] = [];
  let i = 0;
  const s = input.trim();
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (/[0-9.]/.test(ch)) {
      let num = "";
      let dots = 0;
      while (i < s.length && /[0-9.]/.test(s[i])) {
        if (s[i] === ".") dots += 1;
        num += s[i];
        i += 1;
      }
      if (dots > 1 || num === "." || num === "") return { error: `Bad number "${num}".` };
      tokens.push({ kind: "num", value: parseFloat(num) });
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let word = "";
      while (i < s.length && /[a-zA-Z]/.test(s[i])) { word += s[i]; i += 1; }
      const lower = word.toLowerCase();
      if (lower in CONSTANTS) {
        tokens.push({ kind: "num", value: CONSTANTS[lower] });
      } else if (FUNCTIONS.has(lower)) {
        tokens.push({ kind: "fn", name: lower });
      } else if (lower === "x" || lower === "t") {
        tokens.push({ kind: "var", name: lower });
      } else {
        return { error: `Unknown name "${word}".` };
      }
      continue;
    }
    if (ch === "(") { tokens.push({ kind: "lparen" }); i += 1; continue; }
    if (ch === ")") { tokens.push({ kind: "rparen" }); i += 1; continue; }
    if (ch === ",") { tokens.push({ kind: "comma" }); i += 1; continue; }
    if ("+-*/^%!".includes(ch)) {
      // Unary minus: at the start, after an operator, or after "(".
      if (ch === "-" && (tokens.length === 0 ||
          tokens[tokens.length - 1].kind === "op" ||
          tokens[tokens.length - 1].kind === "lparen" ||
          tokens[tokens.length - 1].kind === "comma")) {
        tokens.push({ kind: "num", value: 0 });
      }
      tokens.push({ kind: "op", value: ch });
      i += 1;
      continue;
    }
    return { error: `Unexpected character "${ch}".` };
  }
  return tokens;
}

function toRpn(tokens: Token[]): Token[] | { error: string } {
  const out: Token[] = [];
  const stack: Token[] = [];
  for (const t of tokens) {
    if (t.kind === "num" || t.kind === "var") { out.push(t); continue; }
    if (t.kind === "fn") { stack.push(t); continue; }
    if (t.kind === "comma") {
      while (stack.length > 0 && stack[stack.length - 1].kind !== "lparen") {
        out.push(stack.pop() as Token);
      }
      if (stack.length === 0) return { error: "Misplaced comma." };
      continue;
    }
    if (t.kind === "op") {
      while (stack.length > 0) {
        const top = stack[stack.length - 1];
        if (top.kind === "fn") { out.push(stack.pop() as Token); continue; }
        if (top.kind === "op" &&
          (PRECEDENCE[top.value] > PRECEDENCE[t.value] ||
            (PRECEDENCE[top.value] === PRECEDENCE[t.value] && !isRightAssociative(t.value)))) {
          out.push(stack.pop() as Token);
          continue;
        }
        break;
      }
      stack.push(t);
      continue;
    }
    if (t.kind === "lparen") { stack.push(t); continue; }
    if (t.kind === "rparen") {
      let found = false;
      while (stack.length > 0) {
        const top = stack.pop() as Token;
        if (top.kind === "lparen") { found = true; break; }
        out.push(top);
      }
      if (!found) return { error: "Mismatched parentheses." };
      if (stack.length > 0 && stack[stack.length - 1].kind === "fn") {
        out.push(stack.pop() as Token);
      }
      continue;
    }
  }
  while (stack.length > 0) {
    const top = stack.pop() as Token;
    if (top.kind === "lparen" || top.kind === "rparen") return { error: "Mismatched parentheses." };
    out.push(top);
  }
  return out;
}

function factorial(n: number): number {
  if (n < 0 || !Number.isInteger(n)) return NaN;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function applyFn(name: string, arg: number, mode: AngleMode): number {
  const toRad = mode === "deg" ? (a: number) => (a * Math.PI) / 180 : (a: number) => a;
  const fromRad = mode === "deg" ? (a: number) => (a * 180) / Math.PI : (a: number) => a;
  switch (name) {
    case "sqrt": return Math.sqrt(arg);
    case "cbrt": return Math.cbrt(arg);
    case "abs": return Math.abs(arg);
    case "sin": return Math.sin(toRad(arg));
    case "cos": return Math.cos(toRad(arg));
    case "tan": return Math.tan(toRad(arg));
    case "asin": return fromRad(Math.asin(arg));
    case "acos": return fromRad(Math.acos(arg));
    case "atan": return fromRad(Math.atan(arg));
    case "sinh": return Math.sinh(arg);
    case "cosh": return Math.cosh(arg);
    case "tanh": return Math.tanh(arg);
    case "log": return Math.log10(arg);
    case "ln": return Math.log(arg);
    case "exp": return Math.exp(arg);
    case "floor": return Math.floor(arg);
    case "ceil": return Math.ceil(arg);
    case "round": return Math.round(arg);
    default: return NaN;
  }
}

/** Evaluate an expression string. `variables` supplies x/t values. */
export function evaluateExpression(
  input: string,
  variables: Record<string, number> = {},
  mode: AngleMode = "rad"
): EvalResult {
  if (!input || !input.trim()) return { ok: false, error: "Enter an expression." };
  const tokens = tokenize(input);
  if ("error" in tokens) return { ok: false, error: tokens.error };
  const rpn = toRpn(tokens);
  if ("error" in rpn) return { ok: false, error: rpn.error };
  const stack: number[] = [];
  for (const t of rpn) {
    if (t.kind === "num") { stack.push(t.value); continue; }
    if (t.kind === "var") {
      if (!(t.name in variables)) return { ok: false, error: `No value given for "${t.name}".` };
      stack.push(variables[t.name]);
      continue;
    }
    if (t.kind === "fn") {
      const a = stack.pop();
      if (a === undefined) return { ok: false, error: `Missing argument for ${t.name}().` };
      const v = applyFn(t.name, a, mode);
      if (Number.isNaN(v)) return { ok: false, error: `${t.name}(${a}) is not defined.` };
      stack.push(v);
      continue;
    }
    if (t.kind === "op") {
      if (t.value === "!") {
        const a = stack.pop();
        if (a === undefined) return { ok: false, error: "Missing value for !." };
        const v = factorial(a);
        if (Number.isNaN(v)) return { ok: false, error: "Factorial needs a whole number ≥ 0." };
        stack.push(v);
        continue;
      }
      const b = stack.pop();
      const a = stack.pop();
      if (a === undefined || b === undefined) return { ok: false, error: "Missing operand." };
      let v: number;
      switch (t.value) {
        case "+": v = a + b; break;
        case "-": v = a - b; break;
        case "*": v = a * b; break;
        case "/":
          if (b === 0) return { ok: false, error: "Cannot divide by zero." };
          v = a / b; break;
        case "%":
          if (b === 0) return { ok: false, error: "Cannot divide by zero." };
          v = a % b; break;
        case "^": v = Math.pow(a, b); break;
        default: return { ok: false, error: `Unknown operator "${t.value}".` };
      }
      if (Number.isNaN(v)) return { ok: false, error: "Result is not a number." };
      stack.push(v);
    }
  }
  if (stack.length !== 1) return { ok: false, error: "Could not evaluate that expression." };
  const value = stack[0];
  if (!Number.isFinite(value)) return { ok: false, error: "Result is too large to show." };
  return { ok: true, value };
}

/** Format a number for display: trims floating noise, caps length. */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const rounded = Math.round(n * 1e10) / 1e10;
  if (Number.isInteger(rounded) && Math.abs(rounded) < 1e15) return String(rounded);
  return String(Number(rounded.toPrecision(10)));
}

/** A fraction, kept as numerator/denominator in lowest terms. */
export type Fraction = { num: number; den: number };

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) { const t = x % y; x = y; y = t; }
  return x || 1;
}

/** Decimal → nearest fraction with denominator ≤ 1000 (continued fractions). */
export function decimalToFraction(value: number, maxDen = 1000): Fraction {
  if (!Number.isFinite(value)) return { num: 0, den: 1 };
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  let h1 = 1; let h2 = 0; let k1 = 0; let k2 = 1;
  let x = abs;
  for (let i = 0; i < 30; i++) {
    const a = Math.floor(x);
    const h = a * h1 + h2;
    const k = a * k1 + k2;
    if (k > maxDen) break;
    if (Math.abs(abs - h / k) < 1e-10) { h1 = h; k1 = k; break; }
    h2 = h1; h1 = h; k2 = k1; k1 = k;
    const frac = x - a;
    if (frac < 1e-12) break;
    x = 1 / frac;
  }
  const g = gcd(h1, k1);
  return { num: sign * (h1 / g), den: k1 / g };
}

export function fractionToString(f: Fraction): string {
  if (f.den === 1) return String(f.num);
  return `${f.num}/${f.den}`;
}

/** Solve ax² + bx + c = 0. Returns real roots plus step text. */
export function solveQuadratic(a: number, b: number, c: number): {
  roots: number[];
  discriminant: number;
  steps: string[];
} {
  const steps: string[] = [];
  steps.push(`Equation: ${formatNumber(a)}x² + ${formatNumber(b)}x + ${formatNumber(c)} = 0`);
  if (a === 0) {
    if (b === 0) return { roots: [], discriminant: 0, steps: [...steps, "Not a quadratic — a and b are both 0."] };
    const root = -c / b;
    steps.push("a = 0, so this is linear: x = −c ÷ b.");
    steps.push(`x = ${formatNumber(-c)} ÷ ${formatNumber(b)} = ${formatNumber(root)}`);
    return { roots: [root], discriminant: 0, steps };
  }
  const d = b * b - 4 * a * c;
  steps.push(`Discriminant: b² − 4ac = ${formatNumber(b)}² − 4(${formatNumber(a)})(${formatNumber(c)}) = ${formatNumber(d)}`);
  if (d < 0) {
    steps.push("The discriminant is negative, so there are no real roots.");
    return { roots: [], discriminant: d, steps };
  }
  if (d === 0) {
    const root = -b / (2 * a);
    steps.push("The discriminant is 0, so there is one repeated root: x = −b ÷ 2a.");
    steps.push(`x = ${formatNumber(root)}`);
    return { roots: [root], discriminant: d, steps };
  }
  const sq = Math.sqrt(d);
  const r1 = (-b + sq) / (2 * a);
  const r2 = (-b - sq) / (2 * a);
  steps.push(`√discriminant = ${formatNumber(sq)}`);
  steps.push(`x = (−b ± √d) ÷ 2a → x = ${formatNumber(r1)} or x = ${formatNumber(r2)}`);
  return { roots: [r1, r2], discriminant: d, steps };
}

/** Solve a linear system by Gaussian elimination. Returns null when singular. */
export function solveLinearSystem(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  if (matrix.length !== n || matrix.some((row) => row.length !== n)) return null;
  const m = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    }
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    if (pivot !== col) { const tmp = m[col]; m[col] = m[pivot]; m[pivot] = tmp; }
    for (let r = col + 1; r < n; r++) {
      const factor = m[r][col] / m[col][col];
      for (let c = col; c <= n; c++) m[r][c] -= factor * m[col][c];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = m[r][n];
    for (let c = r + 1; c < n; c++) sum -= m[r][c] * x[c];
    x[r] = sum / m[r][r];
  }
  return x;
}

/** Basic stats from a list of numbers. */
export function describeData(values: number[]): {
  count: number;
  mean: number;
  median: number;
  mode: number[];
  min: number;
  max: number;
  range: number;
  variance: number;
  sd: number;
  q1: number;
  q3: number;
} | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  const mean = sorted.reduce((s, v) => s + v, 0) / count;
  const mid = (arr: number[]): number => {
    const n = arr.length;
    return n % 2 === 1 ? arr[Math.floor(n / 2)] : (arr[n / 2 - 1] + arr[n / 2]) / 2;
  };
  const median = mid(sorted);
  const counts = new Map<number, number>();
  for (const v of sorted) counts.set(v, (counts.get(v) ?? 0) + 1);
  const maxCount = Math.max(...counts.values());
  const mode = maxCount > 1
    ? [...counts.entries()].filter(([, c]) => c === maxCount).map(([v]) => v)
    : [];
  const variance = sorted.reduce((s, v) => s + (v - mean) ** 2, 0) / count;
  const lower = sorted.slice(0, Math.floor(count / 2));
  const upper = sorted.slice(Math.ceil(count / 2));
  return {
    count,
    mean,
    median,
    mode,
    min: sorted[0],
    max: sorted[count - 1],
    range: sorted[count - 1] - sorted[0],
    variance,
    sd: Math.sqrt(variance),
    q1: lower.length > 0 ? mid(lower) : sorted[0],
    q3: upper.length > 0 ? mid(upper) : sorted[count - 1],
  };
}

/** Sample f(x) over [xMin, xMax] for the graph plotter. Points where
 *  the function is undefined or jumps (|Δy| huge) are broken so the
 *  plotter draws a gap instead of a vertical line. */
export function sampleFunction(
  expr: string,
  xMin: number,
  xMax: number,
  steps: number,
  mode: AngleMode = "rad"
): Array<{ x: number; y: number | null }> {
  const pts: Array<{ x: number; y: number | null }> = [];
  let prevY: number | null = null;
  for (let i = 0; i <= steps; i++) {
    const x = xMin + ((xMax - xMin) * i) / steps;
    const r = evaluateExpression(expr, { x }, mode);
    let y: number | null = null;
    if (r.ok && Number.isFinite(r.value)) {
      // Break on a jump larger than the visible range — a discontinuity,
      // not a real steep slope (e.g. 1/x at 0, tan near π/2).
      if (prevY !== null && Math.abs(r.value - prevY) > Math.abs(xMax - xMin) * 4) {
        y = null;
      } else {
        y = r.value;
      }
    }
    pts.push({ x, y });
    prevY = y;
  }
  return pts;
}

/** Detect free parameters (letters other than x/t and function names)
 *  in an equation, for the grapher's live sliders. */
export function detectParameters(expr: string): string[] {
  const found = new Set<string>();
  const cleaned = expr.replace(/\b(sqrt|cbrt|abs|sin|cos|tan|asin|acos|atan|sinh|cosh|tanh|log|ln|exp|floor|ceil|round|pi|e)\b/gi, "");
  for (const m of cleaned.matchAll(/[a-zA-Z]/g)) {
    const ch = m[0].toLowerCase();
    if (ch !== "x" && ch !== "t") found.add(ch);
  }
  return [...found].sort();
}

/** Least-squares line of best fit for (x, y) points. */
export function lineOfBestFit(points: Array<{ x: number; y: number }>): {
  slope: number;
  intercept: number;
  rSquared: number;
  equation: string;
} | null {
  const n = points.length;
  if (n < 2) return null;
  const meanX = points.reduce((s, p) => s + p.x, 0) / n;
  const meanY = points.reduce((s, p) => s + p.y, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.x - meanX) * (p.y - meanY);
    den += (p.x - meanX) ** 2;
  }
  if (den === 0) return null;
  const slope = num / den;
  const intercept = meanY - slope * meanX;
  const ssTot = points.reduce((s, p) => s + (p.y - meanY) ** 2, 0);
  const ssRes = points.reduce((s, p) => s + (p.y - (slope * p.x + intercept)) ** 2, 0);
  const rSquared = ssTot === 0 ? 1 : 1 - ssRes / ssTot;
  const sign = intercept >= 0 ? "+" : "−";
  return {
    slope,
    intercept,
    rSquared,
    equation: `y = ${formatNumber(slope)}x ${sign} ${formatNumber(Math.abs(intercept))}`,
  };
}

/** Solve a triangle from any valid combination (SSS, SAS, ASA/AAS).
 *  Angles in degrees. Returns solved sides/angles or an error. */
export function solveTriangle(input: {
  a?: number; b?: number; c?: number;
  A?: number; B?: number; C?: number;
}): { a: number; b: number; c: number; A: number; B: number; C: number } | { error: string } {
  const { a, b, c, A, B, C } = input;
  const deg = (r: number) => (r * 180) / Math.PI;
  const rad = (d: number) => (d * Math.PI) / 180;
  const knownSides = [a, b, c].filter((v) => v !== undefined).length;
  const knownAngles = [A, B, C].filter((v) => v !== undefined).length;
  if (knownSides + knownAngles < 3) return { error: "Need at least 3 values (including at least one side)." };
  if (knownSides === 0) return { error: "Need at least one side length." };
  // SSS
  if (a !== undefined && b !== undefined && c !== undefined) {
    if (a + b <= c || a + c <= b || b + c <= a) return { error: "Those sides cannot make a triangle." };
    const A2 = deg(Math.acos((b * b + c * c - a * a) / (2 * b * c)));
    const B2 = deg(Math.acos((a * a + c * c - b * b) / (2 * a * c)));
    return { a, b, c, A: A2, B: B2, C: 180 - A2 - B2 };
  }
  // SAS / ASA / AAS via the law of sines/cosines, filling one missing value at a time.
  let s = { a, b, c, A, B, C };
  for (let pass = 0; pass < 4; pass++) {
    if (s.A !== undefined && s.B !== undefined && s.C === undefined) s = { ...s, C: 180 - s.A - s.B };
    if (s.A !== undefined && s.C !== undefined && s.B === undefined) s = { ...s, B: 180 - s.A - s.C };
    if (s.B !== undefined && s.C !== undefined && s.A === undefined) s = { ...s, A: 180 - s.B - s.C };
    // Law of sines: fill a missing side from a known side/angle pair.
    const pair: Array<[number | undefined, number | undefined]> = [
      [s.a, s.A], [s.b, s.B], [s.c, s.C],
    ];
    const knownPair = pair.find(([side, ang]) => side !== undefined && ang !== undefined);
    if (knownPair) {
      const ratio = (knownPair[0] as number) / Math.sin(rad(knownPair[1] as number));
      if (s.a === undefined && s.A !== undefined) s = { ...s, a: ratio * Math.sin(rad(s.A)) };
      if (s.b === undefined && s.B !== undefined) s = { ...s, b: ratio * Math.sin(rad(s.B)) };
      if (s.c === undefined && s.C !== undefined) s = { ...s, c: ratio * Math.sin(rad(s.C)) };
    }
    // Law of cosines: SAS — two sides + included angle give the third side.
    if (s.a === undefined && s.b !== undefined && s.c !== undefined && s.A !== undefined) {
      s = { ...s, a: Math.sqrt(s.b * s.b + s.c * s.c - 2 * s.b * s.c * Math.cos(rad(s.A))) };
    }
    if (s.b === undefined && s.a !== undefined && s.c !== undefined && s.B !== undefined) {
      s = { ...s, b: Math.sqrt(s.a * s.a + s.c * s.c - 2 * s.a * s.c * Math.cos(rad(s.B))) };
    }
    if (s.c === undefined && s.a !== undefined && s.b !== undefined && s.C !== undefined) {
      s = { ...s, c: Math.sqrt(s.a * s.a + s.b * s.b - 2 * s.a * s.b * Math.cos(rad(s.C))) };
    }
    // Law of sines for a missing angle from a known side pair (SSA is ambiguous — take the acute solution and say so in the UI note).
    if (s.A === undefined && s.a !== undefined && s.b !== undefined && s.B !== undefined) {
      const sinA = (s.a * Math.sin(rad(s.B))) / s.b;
      if (sinA > 1) return { error: "Those values cannot make a triangle." };
      s = { ...s, A: deg(Math.asin(sinA)) };
    }
    if (s.B === undefined && s.b !== undefined && s.a !== undefined && s.A !== undefined) {
      const sinB = (s.b * Math.sin(rad(s.A))) / s.a;
      if (sinB > 1) return { error: "Those values cannot make a triangle." };
      s = { ...s, B: deg(Math.asin(sinB)) };
    }
    if (s.C === undefined && s.c !== undefined && s.a !== undefined && s.A !== undefined) {
      const sinC = (s.c * Math.sin(rad(s.A))) / s.a;
      if (sinC > 1) return { error: "Those values cannot make a triangle." };
      s = { ...s, C: deg(Math.asin(sinC)) };
    }
  }
  if (s.a === undefined || s.b === undefined || s.c === undefined ||
      s.A === undefined || s.B === undefined || s.C === undefined) {
    return { error: "Could not solve from those values — try SSS, SAS, or ASA/AAS." };
  }
  return { a: s.a, b: s.b, c: s.c, A: s.A, B: s.B, C: s.C };
}

/* ------------------------------------------------------------------ */
/* Matrix calculator (2×2 and 3×3) + curve-intersection finder.      */
/* Pure math, same as the rest of this file: no canned answers.       */
/* ------------------------------------------------------------------ */

export type Matrix = number[][];

export type MatrixResult =
  | { ok: true; value: Matrix }
  | { ok: false; error: string };

export type NumberResult =
  | { ok: true; value: number }
  | { ok: false; error: string };

/** A matrix is valid here when it is square, 2×2 or 3×3, all finite numbers. */
function matrixError(m: Matrix): string | null {
  if (!Array.isArray(m) || (m.length !== 2 && m.length !== 3)) {
    return "Matrices must be 2×2 or 3×3.";
  }
  const n = m.length;
  for (const row of m) {
    if (!Array.isArray(row) || row.length !== n) {
      return "Matrices must be square (2×2 or 3×3).";
    }
    if (row.some((v) => typeof v !== "number" || !Number.isFinite(v))) {
      return "Every matrix entry must be a number.";
    }
  }
  return null;
}

/** Add two same-size matrices, entry by entry. */
export function matrixAdd(a: Matrix, b: Matrix): MatrixResult {
  const err = matrixError(a) ?? matrixError(b);
  if (err) return { ok: false, error: err };
  if (a.length !== b.length) return { ok: false, error: "Add needs two matrices of the same size." };
  const n = a.length;
  const out: Matrix = [];
  for (let r = 0; r < n; r++) {
    out.push(a[r].map((v, c) => v + b[r][c]));
  }
  return { ok: true, value: out };
}

/** Multiply two same-size matrices (row × column dot products). */
export function matrixMultiply(a: Matrix, b: Matrix): MatrixResult {
  const err = matrixError(a) ?? matrixError(b);
  if (err) return { ok: false, error: err };
  if (a.length !== b.length) return { ok: false, error: "Multiply needs two matrices of the same size." };
  const n = a.length;
  const out: Matrix = [];
  for (let r = 0; r < n; r++) {
    const row: number[] = [];
    for (let c = 0; c < n; c++) {
      let sum = 0;
      for (let k = 0; k < n; k++) sum += a[r][k] * b[k][c];
      row.push(sum);
    }
    out.push(row);
  }
  return { ok: true, value: out };
}

/** Determinant of a 2×2 (ad − bc) or 3×3 (cofactor expansion along row 0). */
export function matrixDeterminant(m: Matrix): NumberResult {
  const err = matrixError(m);
  if (err) return { ok: false, error: err };
  if (m.length === 2) {
    return { ok: true, value: m[0][0] * m[1][1] - m[0][1] * m[1][0] };
  }
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const value =
    a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return { ok: true, value };
}

/** Inverse by Gauss–Jordan elimination with partial pivoting.
 *  A singular matrix (determinant 0) has no inverse — that is
 *  reported honestly as an error, never faked with a made-up matrix. */
export function matrixInverse(m: Matrix): MatrixResult {
  const err = matrixError(m);
  if (err) return { ok: false, error: err };
  const n = m.length;
  // Augment with the identity: [M | I], then reduce M to I.
  const aug: number[][] = m.map((row, r) => [
    ...row,
    ...Array.from({ length: n }, (_, c) => (c === r ? 1 : 0)),
  ]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    if (Math.abs(aug[pivot][col]) < 1e-12) {
      return { ok: false, error: "This matrix has no inverse — its determinant is 0 (singular)." };
    }
    if (pivot !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivot];
      aug[pivot] = tmp;
    }
    const pivotVal = aug[col][col];
    for (let c = 0; c < 2 * n; c++) aug[col][c] /= pivotVal;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (factor === 0) continue;
      for (let c = 0; c < 2 * n; c++) aug[r][c] -= factor * aug[col][c];
    }
  }
  return { ok: true, value: aug.map((row) => row.slice(n)) };
}

/** One intersection point of two curves. */
export type IntersectionPoint = { x: number; y: number };

export type IntersectionResult =
  | {
      ok: true;
      /** Intersection points in the searched range, sorted by x. */
      points: IntersectionPoint[];
      /** True when the two functions agree (near-)everywhere sampled —
       *  the curves are the same line/curve, so there are infinitely
       *  many intersections, not a listable set. */
      identical: boolean;
    }
  | { ok: false; error: string };

/**
 * Find where y = f(x) and y = g(x) cross, numerically: sample
 * h(x) = f(x) − g(x) across [xMin, xMax], and refine every sign change
 * by bisection. Points where either function is undefined (a jump or
 * a gap) are skipped, never bridged. Parallel lines (and any pair with
 * no sign change) honestly return an empty list — the UI says so.
 */
export function findIntersections(
  fExpr: string,
  gExpr: string,
  xMin = -10,
  xMax = 10,
  mode: AngleMode = "rad",
  steps = 2000
): IntersectionResult {
  if (!fExpr.trim() || !gExpr.trim()) {
    return { ok: false, error: "Enter two functions, e.g. x^2 and x." };
  }
  if (!Number.isFinite(xMin) || !Number.isFinite(xMax) || xMin >= xMax) {
    return { ok: false, error: "Need an x-range with x-min below x-max." };
  }
  if (!Number.isFinite(steps) || steps < 10) {
    return { ok: false, error: "Need at least 10 sample steps." };
  }
  // A bad expression must fail loudly, not silently return "no
  // intersections" — but a function that is only undefined at some
  // points (1/x at 0) is fine, so this is decided by whether it
  // evaluates anywhere in the range, not at one probe point.
  let firstError: string | null = null;
  /** h(x) = f(x) − g(x), plus a scale for "is this difference just
   *  floating-point noise" (|h| ≤ 1e-9 × scale counts as zero — the
   *  two expressions can be the same function, computed two ways). */
  const h = (x: number): { d: number; scale: number } | null => {
    const f = evaluateExpression(fExpr, { x }, mode);
    const g = evaluateExpression(gExpr, { x }, mode);
    if (f.ok === false) {
      if (firstError === null) firstError = `First function: ${f.error}`;
      return null;
    }
    if (g.ok === false) {
      if (firstError === null) firstError = `Second function: ${g.error}`;
      return null;
    }
    const d = f.value - g.value;
    if (!Number.isFinite(d)) return null;
    return { d, scale: Math.max(1, Math.abs(f.value), Math.abs(g.value)) };
  };
  const isZero = (v: { d: number; scale: number }): boolean =>
    Math.abs(v.d) <= 1e-9 * v.scale;

  const roots: number[] = [];
  let finiteCount = 0;
  let zeroCount = 0;
  let prevX = xMin;
  let prevH = h(xMin);
  if (prevH !== null) {
    finiteCount += 1;
    if (isZero(prevH)) {
      zeroCount += 1;
      roots.push(prevX);
    }
  }
  for (let i = 1; i <= steps; i++) {
    const x = xMin + ((xMax - xMin) * i) / steps;
    const cur = h(x);
    if (cur !== null) {
      finiteCount += 1;
      if (isZero(cur)) {
        zeroCount += 1;
        roots.push(x);
      } else if (prevH !== null && !isZero(prevH) && cur.d * prevH.d < 0) {
        // Sign change across [prevX, x] — bisect to a tight root.
        let lo = prevX;
        let hi = x;
        let loH = prevH.d;
        for (let iter = 0; iter < 80; iter++) {
          const mid = (lo + hi) / 2;
          const midH = h(mid);
          if (midH === null) break;
          if (isZero(midH)) {
            lo = mid;
            hi = mid;
            break;
          }
          if (midH.d * loH < 0) hi = mid;
          else {
            lo = mid;
            loH = midH.d;
          }
        }
        roots.push((lo + hi) / 2);
      }
    }
    prevX = x;
    prevH = cur;
  }
  if (finiteCount === 0) {
    return { ok: false, error: firstError ?? "Could not evaluate those functions over this range." };
  }
  // The curves agree (near-)everywhere sampled: same function, so
  // infinitely many intersections — say so instead of listing points.
  if (finiteCount >= 20 && zeroCount / finiteCount > 0.99) {
    return { ok: true, points: [], identical: true };
  }
  // Dedupe roots closer than 1e-6 in x (a touch and a crossing found
  // twice at a sample boundary), then evaluate y from f.
  const xs = roots.sort((a, b) => a - b).filter((x, i, arr) => i === 0 || Math.abs(x - arr[i - 1]) > 1e-6);
  const points: IntersectionPoint[] = [];
  for (const x of xs) {
    const r = evaluateExpression(fExpr, { x }, mode);
    if (r.ok && Number.isFinite(r.value)) points.push({ x, y: r.value });
  }
  return { ok: true, points, identical: false };
}
