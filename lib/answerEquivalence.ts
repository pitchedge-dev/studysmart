/**
 * Symbol-keyboard answer equivalence (Wave 43 Job H).
 *
 * The symbol palette (components/SymbolPalette.tsx) inserts real
 * Unicode — x², H₂O, SO₄²⁻, á, √, ≤ — while a teacher's answer key
 * may be typed plain (x^2, H2O, cafe) and a student may answer in
 * either form, or as a decimal for a fraction. Formatting must
 * never make a right answer wrong:
 *
 *   1/2 = 0.5 = ½ = 50% is NOT assumed (percent is its own unit:
 *   50% = 50 percent, but a bare 0.5 against a 50% key is a
 *   different claim about form, so percent only equals percent).
 *   x^2 = x², x₁ = x_1, H2O = H₂O, SO4^2- = SO₄²⁻,
 *   5 meters = 5 m = 500 cm, 3.1 ≈ 3.14 (sig-fig rounding),
 *   café = cafe (unless the assignment is a language subject,
 *   where accents are the point — see accentInsensitive).
 *
 * And genuinely different answers must never pass:
 *   x^2 ≠ x^3, 1/2 ≠ 1/3, H2O ≠ H2O2, 5 cm ≠ 5 m, sí ≠ si when
 *   accents are required.
 *
 * answersEquivalent is tri-state:
 *   true  — provably the same answer in different formatting;
 *   false — both sides are structured (number, quantity, chemical
 *           formula, same-skeleton expression, accent-only text
 *           difference) and provably different: a hard fail that
 *           must never be sent to an AI grader for rescue;
 *   null  — cannot decide locally (prose, algebra rearrangement
 *           like (x+1)^2 vs x^2+2x+1): the caller's normal
 *           grading (coverage / semantic AI) decides.
 *
 * Pure logic, no imports — unit tested in
 * lib/answerEquivalence.test.ts. Run: npx tsx that file.
 */

export type AnswerEquivalenceOptions = {
  /** Default true. Language assignments pass false: there the
   *  accent is part of the answer (sí ≠ si, café ≠ cafe). */
  accentInsensitive?: boolean;
};

const SUPERSCRIPTS: Record<string, string> = {
  "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4",
  "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9",
  "⁺": "+", "⁻": "-", "ⁿ": "n", "ˣ": "x",
};
const SUBSCRIPTS: Record<string, string> = {
  "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4",
  "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9",
  "₊": "+", "₋": "-",
};
const VULGAR_FRACTIONS: Record<string, string> = {
  "½": "1/2", "⅓": "1/3", "⅔": "2/3", "¼": "1/4", "¾": "3/4",
  "⅕": "1/5", "⅖": "2/5", "⅗": "3/5", "⅘": "4/5", "⅙": "1/6",
  "⅚": "5/6", "⅛": "1/8", "⅜": "3/8", "⅝": "5/8", "⅞": "7/8",
};
const GREEK: Record<string, string> = {
  "π": "pi", "θ": "theta", "α": "alpha", "β": "beta",
  "γ": "gamma", "δ": "delta", "Δ": "delta", "λ": "lambda",
  "μ": "mu", "Ω": "ohm", "ω": "omega", "φ": "phi", "∞": "infinity",
};

function mapRuns(
  value: string,
  table: Record<string, string>,
  marker: string,
): string {
  const chars = Object.keys(table).join("");
  const re = new RegExp(`[${chars}]+`, "g");
  return value.replace(re, (run) => {
    const mapped = [...run].map((c) => table[c]).join("");
    return `${marker}${mapped.length > 1 ? `(${mapped})` : mapped}`;
  });
}

export function stripAccents(value: string): string {
  return value
    .replace(/ß/g, "ss")
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .normalize("NFC");
}

/** Unit aliases → [dimension, factor to the dimension's base unit,
 *  canonical symbol]. Only same-dimension quantities convert. */
const UNITS: Record<string, [string, number, string, string]> = {};
function defUnit(
  dimension: string,
  factor: number,
  canonical: string,
  display: string,
  aliases: string[],
) {
  for (const alias of aliases) UNITS[alias] = [dimension, factor, canonical, display];
}
defUnit("length", 1, "m", "m", ["m", "meter", "meters", "metre", "metres"]);
defUnit("length", 0.01, "m", "cm", ["cm", "centimeter", "centimeters", "centimetre", "centimetres"]);
defUnit("length", 0.001, "m", "mm", ["mm", "millimeter", "millimeters", "millimetre", "millimetres"]);
defUnit("length", 1000, "m", "km", ["km", "kilometer", "kilometers", "kilometre", "kilometres"]);
defUnit("length", 0.0254, "m", "in", ["in", "inch", "inches"]);
defUnit("length", 0.3048, "m", "ft", ["ft", "foot", "feet"]);
defUnit("mass", 1, "kg", "kg", ["kg", "kilogram", "kilograms"]);
defUnit("mass", 0.001, "kg", "g", ["g", "gram", "grams"]);
defUnit("mass", 0.000001, "kg", "mg", ["mg", "milligram", "milligrams"]);
defUnit("time", 1, "s", "s", ["s", "sec", "secs", "second", "seconds"]);
defUnit("time", 60, "s", "min", ["min", "mins", "minute", "minutes"]);
defUnit("time", 3600, "s", "h", ["h", "hr", "hrs", "hour", "hours"]);
defUnit("volume", 1, "l", "l", ["l", "liter", "liters", "litre", "litres"]);
defUnit("volume", 0.001, "l", "ml", ["ml", "milliliter", "milliliters", "millilitre", "millilitres"]);
defUnit("angle", 1, "deg", "deg", ["deg", "degree", "degrees", "°"]);
defUnit("percent", 1, "%", "%", ["%", "percent", "per cent"]);
defUnit("temperature-c", 1, "°c", "°c", ["°c", "celsius", "degrees celsius", "degrees centigrade"]);
defUnit("velocity", 1, "m/s", "m/s", ["m/s", "meters per second", "metres per second"]);
defUnit("velocity", 1000 / 3600, "m/s", "km/h", ["km/h", "kilometers per hour", "kilometres per hour"]);
defUnit("velocity", 1609.344 / 3600, "m/s", "mph", ["mph", "miles per hour"]);
defUnit("area", 1, "m^2", "m^2", ["m^2", "m²", "square meters", "square metres"]);
defUnit("area", 0.0001, "m^2", "cm^2", ["cm^2", "cm²", "square centimeters", "square centimetres"]);

/**
 * Normalise symbol formatting for comparison (prose-safe): super/
 * subscripts become ^n / _n, vulgar fractions become a/b, operator
 * glyphs unify, Greek letters spell out, accents strip unless the
 * assignment requires them, unit words become their symbol, and a
 * number stuck to a unit (5m, 500cm) splits. Case is lowered —
 * chemical formulas, where case carries meaning (Co ≠ CO), are
 * handled separately before this ever sees them.
 */
export function normalizeSymbolText(
  value: string,
  options: AnswerEquivalenceOptions = {},
): string {
  let out = value ?? "";
  // Vulgar fractions first (NFKC would turn ½ into "1⁄2").
  out = out.replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/g, (c) => ` ${VULGAR_FRACTIONS[c]} `);
  out = mapRuns(out, SUPERSCRIPTS, "^");
  out = mapRuns(out, SUBSCRIPTS, "_");
  out = out
    .replace(/[−–—]/g, "-")
    .replace(/[×·⋅]/g, "*")
    .replace(/÷/g, "/")
    .replace(/≤/g, "<=")
    .replace(/≥/g, ">=")
    .replace(/≠/g, "!=")
    .replace(/≈/g, "~=")
    .replace(/→/g, "->")
    .replace(/√\s*\(/g, "sqrt(")
    .replace(/√\s*([a-zA-Z0-9]+)/g, "sqrt($1)")
    .replace(/√/g, "sqrt")
    .replace(/⁄/g, "/");
  for (const [glyph, name] of Object.entries(GREEK)) {
    out = out.split(glyph).join(` ${name} `);
  }
  out = out.toLowerCase();
  if (options.accentInsensitive !== false) out = stripAccents(out);
  out = out.replace(/\bper\s+cent\b/g, "percent");
  // Unit words → canonical symbol (longest alias first so
  // "degrees celsius" wins over "degrees").
  const aliases = Object.keys(UNITS)
    .filter((a) => /^[a-z ]+$/.test(a) && a.length > 1 && a !== "in")
    .sort((a, b) => b.length - a.length);
  for (const alias of aliases) {
    out = out.replace(
      new RegExp(`(?<![a-z/])${alias.replace(/ /g, "\\s+")}(?![a-z/^])`, "g"),
      ` ${UNITS[alias][3]} `,
    );
  }
  out = out
    .replace(/(\d)\s*°\s*c\b/g, "$1 °c")
    .replace(/(\d)\s*°/g, "$1 deg")
    .replace(/(\d)\s*%/g, "$1 %")
    // Split a number stuck to a short unit: 5m, 500cm, 2kg, 30s.
    // Chem-safe: the unit must end the token, and H2O's "o" and
    // x2's end-of-string never match a unit alias.
    .replace(
      /(\d)(cm|mm|km|kg|mg|ml|mph|m|s|g|l)(?=$|[\s.,;:!?)\]])/g,
      "$1 $2",
    )
    .replace(/\s+/g, " ")
    .trim();
  return out;
}

// ---------------------------------------------------------------------------
// Numbers: value + written precision, so sig-fig rounding can be
// told apart from a genuinely different number.
// ---------------------------------------------------------------------------

export type WrittenNumber = {
  value: number;
  /** Decimal places as written; null for a fraction (exact). */
  decimals: number | null;
};

/** Parse one written number: integer, decimal, fraction, mixed
 *  number, or scientific notation. Null when it is not a number. */
export function parseWrittenNumber(raw: string): WrittenNumber | null {
  const text = raw.trim().replace(/,/g, "");
  const mixed = text.match(/^(-?\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) {
    const den = Number(mixed[3]);
    if (den === 0) return null;
    const sign = mixed[1].startsWith("-") ? -1 : 1;
    return {
      value: Number(mixed[1]) + sign * (Number(mixed[2]) / den),
      decimals: null,
    };
  }
  const fraction = text.match(/^(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)$/);
  if (fraction) {
    const den = Number(fraction[2]);
    if (den === 0) return null;
    return { value: Number(fraction[1]) / den, decimals: null };
  }
  if (/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text)) {
    const mantissa = text.split(/[eE]/)[0];
    const decimals = mantissa.includes(".")
      ? mantissa.split(".")[1].length
      : 0;
    return { value: Number(text), decimals };
  }
  if (/^-?\.\d+$/.test(text)) {
    return { value: Number(text), decimals: text.split(".")[1].length };
  }
  return null;
}

/**
 * Same number, allowing sig-fig rounding: 3.1 = 3.14 and
 * 0.33 = 1/3 pass because the coarser written form is the finer
 * one rounded to its precision. Two integers must match exactly
 * (8 ≠ 8.4, 8 ≠ 9): an integer count is exact, not rounded.
 */
export function writtenNumbersEqual(
  a: WrittenNumber,
  b: WrittenNumber,
): boolean {
  const diff = Math.abs(a.value - b.value);
  if (diff <= 1e-9 * Math.max(1, Math.abs(a.value), Math.abs(b.value))) {
    return true;
  }
  const decA = a.decimals ?? Number.POSITIVE_INFINITY;
  const decB = b.decimals ?? Number.POSITIVE_INFINITY;
  const coarser = Math.min(decA, decB);
  if (!Number.isFinite(coarser) || coarser === 0) return false;
  return diff <= 0.5 * 10 ** -coarser + 1e-12;
}

// ---------------------------------------------------------------------------
// Pure numeric expressions: 2^3 = 8, √9 = 3, (1+2)/6 = 0.5.
// A tiny recursive-descent evaluator — never eval().
// ---------------------------------------------------------------------------

function evaluateNumericExpression(text: string): WrittenNumber | null {
  const matched = text.match(/\d+(?:\.\d+)?|\.\d+|pi|sqrt|[+\-*/^()]/g);
  if (!matched || matched.join("") !== text.replace(/\s+/g, "")) return null;
  const tokens: string[] = matched;
  let pos = 0;
  let decimals: number | null = 0;
  const peek = () => tokens[pos];
  function parseExpr(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (peek() === "+" || peek() === "-") {
      const op = tokens[pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }
  function parseTerm(): number | null {
    let left = parseFactor();
    if (left === null) return null;
    while (peek() === "*" || peek() === "/") {
      const op = tokens[pos++];
      const right = parseFactor();
      if (right === null || (op === "/" && right === 0)) return null;
      if (op === "/") decimals = null;
      left = op === "*" ? left * right : left / right;
    }
    return left;
  }
  function parseFactor(): number | null {
    const base = parseAtom();
    if (base === null) return null;
    if (peek() === "^") {
      pos++;
      const exp = parseFactor();
      if (exp === null) return null;
      return base ** exp;
    }
    return base;
  }
  function parseAtom(): number | null {
    const tok = tokens[pos];
    if (tok === undefined) return null;
    if (tok === "-") {
      pos++;
      const inner = parseAtom();
      return inner === null ? null : -inner;
    }
    if (tok === "+") {
      pos++;
      return parseAtom();
    }
    if (tok === "(") {
      pos++;
      const inner = parseExpr();
      if (inner === null || tokens[pos] !== ")") return null;
      pos++;
      return inner;
    }
    if (tok === "sqrt") {
      pos++;
      const inner = parseAtom();
      if (inner === null || inner < 0) return null;
      decimals = null;
      return Math.sqrt(inner);
    }
    if (tok === "pi") {
      pos++;
      decimals = null;
      return Math.PI;
    }
    if (/^\d/.test(tok) || tok.startsWith(".")) {
      pos++;
      const written = parseWrittenNumber(tok);
      if (written && decimals !== null) {
        decimals = Math.max(decimals, written.decimals ?? 0);
      }
      return Number(tok);
    }
    return null;
  }
  const value = parseExpr();
  if (value === null || pos !== tokens.length || !Number.isFinite(value)) {
    return null;
  }
  return { value, decimals };
}

// ---------------------------------------------------------------------------
// Quantities: number + unit, converted within their dimension.
// ---------------------------------------------------------------------------

export type Quantity = {
  dimension: string;
  /** Value in the dimension's base unit. */
  baseValue: number;
  written: WrittenNumber;
  /** Conversion factor applied, for precision scaling. */
  factor: number;
};

const NUMBER_SRC = String.raw`-?\d+\s+\d+\/\d+|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?(?:\/-?\d+(?:\.\d+)?)?|-?\.\d+`;

export function parseQuantity(normalized: string): Quantity | null {
  const match = normalized.match(
    new RegExp(`^(${NUMBER_SRC})\\s*(.+)$`),
  );
  if (!match) return null;
  const unitText = match[2].trim().replace(/\s+/g, " ");
  const unit = UNITS[unitText];
  if (!unit) return null;
  const written = parseWrittenNumber(match[1]);
  if (!written) return null;
  return {
    dimension: unit[0],
    baseValue: written.value * unit[1],
    written,
    factor: unit[1],
  };
}

function quantitiesEqual(a: Quantity, b: Quantity): boolean {
  if (a.dimension !== b.dimension) return false;
  // Compare in base units, scaling each side's written precision
  // by its conversion factor (500 cm written to the cm is 5.00 m).
  const scaled = (q: Quantity): WrittenNumber => ({
    value: q.baseValue,
    decimals:
      q.written.decimals === null
        ? null
        : q.written.decimals - Math.log10(q.factor),
  });
  return writtenNumbersEqual(scaled(a), scaled(b));
}

/** Every quantity mentioned in normalised prose, for spotting a
 *  unit contradiction inside a sentence ("5 cm" vs a "5 m" key). */
export function extractQuantities(normalized: string): Quantity[] {
  const out: Quantity[] = [];
  const unitPattern = Object.keys(UNITS)
    .filter((u) => u !== "in")
    .sort((a, b) => b.length - a.length)
    .map((u) => u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"))
    .join("|");
  const re = new RegExp(`(${NUMBER_SRC})\\s*(${unitPattern})\\b`, "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(normalized)) !== null) {
    const q = parseQuantity(`${match[1]} ${match[2]}`);
    if (q) out.push(q);
  }
  return out;
}

/**
 * Replace each quantity mention in normalised prose with its
 * dimension's base-unit symbol ("500 cm" → " m ", "99.86 %" →
 * " % "). The grader then compares the unit as a content token
 * and never double-counts the quantity's number as a bare number
 * (500 against a 5 m key is the same length, not a wrong number).
 * Value comparison itself is quantityContradicts, on the
 * un-replaced text.
 */
export function normalizeQuantityMentions(normalized: string): string {
  const unitPattern = Object.keys(UNITS)
    .filter((u) => u !== "in")
    .sort((a, b) => b.length - a.length)
    .map((u) => u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+"))
    .join("|");
  return normalized.replace(
    new RegExp(`(${NUMBER_SRC})\\s*(${unitPattern})\\b`, "g"),
    (_match, _num: string, unit: string) =>
      ` ${UNITS[unit.replace(/\s+/g, " ")]?.[2] ?? unit} `,
  );
}

export function quantityContradicts(
  student: Quantity[],
  key: Quantity[],
): boolean {
  return student.some(
    (s) =>
      key.some((k) => k.dimension === s.dimension) &&
      !key.some((k) => quantitiesEqual(s, k)),
  );
}

// ---------------------------------------------------------------------------
// Chemical formulas: case-sensitive, subscript-tolerant.
// H2O = H₂O, SO4^2- = SO₄²⁻, Ca(OH)2, CuSO4·5H2O. Co ≠ CO.
// ---------------------------------------------------------------------------

const ELEMENTS = new Set(
  "H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu".split(
    " ",
  ),
);

/** Canonical formula, or null when the text is not a formula.
 *  Requires a digit / charge / parenthesis somewhere: a bare
 *  "He" or "CO" is as likely a word as a formula, so those go
 *  through the text path instead of hard-failing on case. */
export function canonicalFormula(raw: string, allowBare = false): string | null {
  let text = (raw ?? "").trim();
  if (!text || /\s/.test(text)) return null;
  text = mapRuns(text, SUBSCRIPTS, "_");
  text = mapRuns(text, SUPERSCRIPTS, "^");
  text = text.replace(/·/g, ".");
  if (!allowBare && !/[\d_^().]/.test(text) && !/[+-]$/.test(text)) return null;
  // Optional trailing charge: ^2-, ^3+, -, +, ^- …
  let charge = "";
  const chargeMatch = text.match(/\^\(?(\d*)([+-])\)?$/);
  if (chargeMatch) {
    charge = `^${chargeMatch[1] || "1"}${chargeMatch[2]}`;
    text = text.slice(0, chargeMatch.index);
  } else if (/[+-]$/.test(text) && !text.endsWith("^-") && !text.endsWith("^+")) {
    charge = `^1${text.slice(-1)}`;
    text = text.slice(0, -1);
  }
  // Tokenise elements / groups / hydrate parts.
  let i = 0;
  let out = "";
  let sawElement = false;
  const readCount = (): string => {
    let count = "";
    if (text[i] === "_") {
      i++;
      if (text[i] === "(") {
        const close = text.indexOf(")", i);
        if (close < 0) return "";
        count = text.slice(i + 1, close);
        i = close + 1;
      } else {
        while (i < text.length && /\d/.test(text[i])) count += text[i++];
      }
    } else {
      while (i < text.length && /\d/.test(text[i])) count += text[i++];
    }
    return count === "" || count === "1" ? "" : `_${count}`;
  };
  while (i < text.length) {
    const ch = text[i];
    if (ch === "(") {
      // Find the matching close and canonicalise inside recursively
      // by scanning element tokens until ")".
      let depth = 0;
      let j = i;
      for (; j < text.length; j++) {
        if (text[j] === "(") depth++;
        if (text[j] === ")") depth--;
        if (depth === 0) break;
      }
      if (depth !== 0) return null;
      const inner = canonicalFormulaInner(text.slice(i + 1, j));
      if (inner === null) return null;
      i = j + 1;
      out += `(${inner})${readCount()}`;
      sawElement = true;
    } else if (ch === ".") {
      // Hydrate dot, optionally with a leading count: ·5H2O
      i++;
      let count = "";
      while (i < text.length && /\d/.test(text[i])) count += text[i++];
      out += `.${count === "1" ? "" : count}`;
    } else if (/[A-Z]/.test(ch)) {
      const two = text.slice(i, i + 2);
      const symbol = ELEMENTS.has(two) ? two : ch;
      if (!ELEMENTS.has(symbol)) return null;
      i += symbol.length;
      out += `${symbol}${readCount()}`;
      sawElement = true;
    } else {
      return null;
    }
  }
  if (!sawElement) return null;
  return out + charge;
}

function canonicalFormulaInner(text: string): string | null {
  // Inside parentheses there is no charge; reuse the main parser
  // by giving it a digit if it has none (the digit is stripped
  // back off — an implicit count of 1 canonicalises away).
  const direct = canonicalFormula(text);
  if (direct !== null) return direct;
  const padded = canonicalFormula(`${text}1`);
  return padded;
}

// ---------------------------------------------------------------------------
// Expressions: canonical formatting, factor/term order, equations.
// ---------------------------------------------------------------------------

function canonicalExpression(normalized: string): string | null {
  const text = normalized.replace(/\s+/g, "");
  if (!text || !/^[a-z0-9_^+\-*/().=<>!~]+$/.test(text)) return null;
  if (!/[a-z]/.test(text)) return null; // pure numbers handled earlier
  // Split a top-level relation (=, <, >, <=, >=, !=, ~=).
  const rel = splitRelation(text);
  if (rel) {
    const left = canonicalExpressionSide(rel.left);
    const right = canonicalExpressionSide(rel.right);
    if (left === null || right === null) return null;
    // Equality is symmetric: x=5 is 5=x. Inequalities are not.
    const sides =
      rel.op === "=" ? [left, right].sort() : [left, right];
    return `${sides[0]}${rel.op}${sides[1]}`;
  }
  return canonicalExpressionSide(text);
}

function splitRelation(
  text: string,
): { left: string; op: string; right: string } | null {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    if (text[i] === ")") depth--;
    if (depth !== 0) continue;
    const two = text.slice(i, i + 2);
    if (["<=", ">=", "!=", "~="].includes(two)) {
      return { left: text.slice(0, i), op: two, right: text.slice(i + 2) };
    }
    if (text[i] === "=" || text[i] === "<" || text[i] === ">") {
      return { left: text.slice(0, i), op: text[i], right: text.slice(i + 1) };
    }
  }
  return null;
}

function splitTopLevel(text: string, separators: string[]): string[] | null {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth < 0) return null;
    if (
      depth === 0 &&
      separators.includes(ch) &&
      current !== "" &&
      !/[\^*/(+\-]$/.test(current)
    ) {
      parts.push(current);
      current = ch === "-" ? "-" : "";
      continue;
    }
    current += ch;
  }
  if (depth !== 0) return null;
  if (current !== "") parts.push(current);
  return parts;
}

function canonicalExpressionSide(text: string): string | null {
  if (!text) return null;
  // Strip one pair of wrapping parentheses.
  if (text.startsWith("(") && text.endsWith(")")) {
    let depth = 0;
    let wraps = true;
    for (let i = 0; i < text.length - 1; i++) {
      if (text[i] === "(") depth++;
      if (text[i] === ")") depth--;
      if (depth === 0) {
        wraps = false;
        break;
      }
    }
    if (wraps) return canonicalExpressionSide(text.slice(1, -1));
  }
  const terms = splitTopLevel(text, ["+", "-"]);
  if (terms === null) return null;
  if (terms.length > 1) {
    const canon = terms.map((t) => {
      const sign = t.startsWith("-") ? "-" : "+";
      const body = canonicalExpressionSide(t.replace(/^[+-]/, ""));
      return body === null ? null : `${sign}${body}`;
    });
    if (canon.some((c) => c === null)) return null;
    return (canon as string[]).sort().join("");
  }
  const factors = splitTopLevel(text.replace(/^-/, ""), ["*", "/"]);
  if (factors === null) return null;
  if (factors.length > 1) {
    // Rebuild with explicit operators, sorting pure product
    // factors (2x = x*2); a division keeps its order (x/2 ≠ 2/x).
    const ops: string[] = [];
    let depth = 0;
    for (const ch of text.replace(/^-/, "")) {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      if (depth === 0 && (ch === "*" || ch === "/")) ops.push(ch);
    }
    const canon = factors.map((f) => canonicalExpressionSide(f));
    if (canon.some((c) => c === null)) return null;
    const sign = text.startsWith("-") ? "-" : "";
    if (ops.every((o) => o === "*")) {
      return sign + (canon as string[]).sort().join("*");
    }
    let out = sign + (canon[0] as string);
    ops.forEach((op, idx) => {
      out += op + (canon[idx + 1] as string);
    });
    return out;
  }
  // Implicit multiplication: 2x, 2(x+1), xy stays xy, x(y+1).
  const implicit = text.match(/^(\d+(?:\.\d+)?)([a-z(].*)$/);
  if (implicit) {
    const rest = canonicalExpressionSide(implicit[2]);
    if (rest === null) return null;
    const coefficient = canonicalNumberLiteral(implicit[1]);
    return [coefficient, rest].sort().join("*");
  }
  // A power: base^exp, with a numeric exponent normalised.
  const power = splitTopLevel(text, ["^"]);
  if (power && power.length === 2) {
    const base = canonicalExpressionSide(power[0]);
    const exp = canonicalExpressionSide(power[1].replace(/^\((.*)\)$/, "$1"));
    if (base === null || exp === null) return null;
    return `${base}^${exp}`;
  }
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return canonicalNumberLiteral(text);
  if (/^-?[a-z][a-z0-9_]*$/.test(text)) return text;
  if (/^sqrt\(.+\)$/.test(text)) {
    const inner = canonicalExpressionSide(text.slice(5, -1));
    return inner === null ? null : `sqrt(${inner})`;
  }
  if (/^\d+\/\d+$/.test(text)) {
    const written = parseWrittenNumber(text);
    return written ? canonicalNumberLiteral(String(written.value)) : null;
  }
  return null;
}

function canonicalNumberLiteral(text: string): string {
  const value = Number(text);
  if (!Number.isFinite(value)) return text;
  return String(Math.round(value * 1e10) / 1e10);
}

/** Expression skeleton: numbers blanked. Same skeleton, different
 *  numbers (x^2 vs x^3) is provably a different answer; different
 *  skeletons ((x+1)^2 vs x^2+2x+1) might be algebra, so the
 *  caller decides those, never a hard fail here. */
function expressionSkeleton(canonical: string): string {
  return canonical.replace(/\d+(?:\.\d+)?/g, "#");
}

// ---------------------------------------------------------------------------
// The tri-state verdict.
// ---------------------------------------------------------------------------

type Structured = { raw: string } & (
  | { kind: "number"; written: WrittenNumber }
  | { kind: "quantity"; quantity: Quantity }
  | { kind: "formula"; canonical: string }
  | { kind: "expression"; canonical: string }
  | { kind: "text"; canonical: string }
);

function structureAnswer(
  raw: string,
  options: AnswerEquivalenceOptions,
): Structured | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  // Formula first, on the raw text: case carries meaning there
  // and normalisation would destroy it.
  const formula = canonicalFormula(trimmed);
  if (formula !== null) return { raw: trimmed, kind: "formula", canonical: formula };

  const normalized = normalizeSymbolText(trimmed, options);
  if (!normalized) return null;

  const quantity = parseQuantity(normalized);
  if (quantity) return { raw: trimmed, kind: "quantity", quantity };

  const written =
    parseWrittenNumber(normalized) ??
    evaluateNumericExpression(normalized.replace(/\s+/g, ""));
  if (written) return { raw: trimmed, kind: "number", written };

  const expression = /[0-9^_+\-*/()=<>]/.test(normalized)
    ? canonicalExpression(normalized)
    : null;
  if (expression !== null) return { raw: trimmed, kind: "expression", canonical: expression };

  // Short text only: a sentence is prose for the coverage grader.
  const words = normalized
    .replace(/[.,;:!?'"()]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .filter((w, idx) => !(idx === 0 && ["the", "a", "an"].includes(w)));
  if (words.length >= 1 && words.length <= 4) {
    return { raw: trimmed, kind: "text", canonical: words.join(" ") };
  }
  return null;
}

/**
 * Are these the same answer in different formatting? See the
 * module header for the tri-state contract.
 */
export function answersEquivalent(
  student: string,
  key: string,
  options: AnswerEquivalenceOptions = {},
): boolean | null {
  const a = structureAnswer(student, options);
  const b = structureAnswer(key, options);
  if (!a || !b) return null;

  // A bare number against a quantity: the unit was omitted, which
  // is formatting, not a different answer (5 against a 5 m key).
  // The value must still match in the key's base unit.
  if (
    (a.kind === "number" && b.kind === "quantity") ||
    (a.kind === "quantity" && b.kind === "number")
  ) {
    const num = a.kind === "number" ? a.written : (b as { written: WrittenNumber }).written;
    const qty = a.kind === "quantity" ? a.quantity : (b as { quantity: Quantity }).quantity;
    return writtenNumbersEqual(num, {
      value: qty.baseValue,
      decimals: qty.written.decimals,
    });
  }
  if (a.kind !== b.kind) {
    // A formula against a bare formula with no digit to mark it
    // (NaCl2 against NaCl): compare as formulas, hard difference.
    const formulaSide =
      a.kind === "formula" ? a : b.kind === "formula" ? b : null;
    const otherSide = formulaSide === a ? b : a;
    if (formulaSide && otherSide.kind === "text") {
      const bare = canonicalFormula(otherSide.raw, true);
      if (bare !== null) return bare === formulaSide.canonical;
    }
    // A formula typed all-lowercase (h2o, h₂o) carries no case
    // information to contradict the key: case is formatting
    // there. Mixed case still matters (Co ≠ CO, both structured
    // formulas above), because the student chose those cases.
    if (
      formulaSide &&
      !/[A-Z]/.test(otherSide.raw) &&
      normalizeSymbolText(otherSide.raw, options).replace(/\s+/g, "") ===
        formulaSide.canonical.toLowerCase()
    ) {
      return true;
    }
    // An equation against its bare value: x=5 against 5.
    const eq = a.kind === "expression" ? a : b.kind === "expression" ? b : null;
    const num = a.kind === "number" ? a : b.kind === "number" ? b : null;
    if (eq && num) {
      const rel = splitRelation(eq.canonical);
      if (rel && rel.op === "=") {
        const sides = [rel.left, rel.right];
        const valueSide = sides.find((s) => /^-?\d+(?:\.\d+)?$/.test(s));
        const varSide = sides.find((s) => s !== valueSide);
        if (valueSide && varSide && /^[a-z]$/.test(varSide)) {
          return writtenNumbersEqual(num.written, {
            value: Number(valueSide),
            decimals: valueSide.includes(".")
              ? valueSide.split(".")[1].length
              : 0,
          });
        }
      }
    }
    return null;
  }

  switch (a.kind) {
    case "number":
      return writtenNumbersEqual(
        a.written,
        (b as { written: WrittenNumber }).written,
      );
    case "quantity":
      return quantitiesEqual(
        a.quantity,
        (b as { quantity: Quantity }).quantity,
      );
    case "formula": {
      const other = (b as { canonical: string }).canonical;
      // Both sides are chemical formulas: different formula,
      // different substance (H2O vs H2O2, NaCl vs KCl).
      return a.canonical === other;
    }
    case "expression": {
      const other = (b as { canonical: string }).canonical;
      if (a.canonical === other) return true;
      const numbers = (c: string) =>
        (c.match(/\d+(?:\.\d+)?/g) ?? []).sort().join(",");
      return expressionSkeleton(a.canonical) ===
        expressionSkeleton(other) && numbers(a.canonical) !== numbers(other)
        ? false
        : null;
    }
    case "text": {
      const other = (b as { canonical: string }).canonical;
      if (a.canonical === other) return true;
      // Accent-only difference when accents are required is a
      // real difference (sí vs si); any other text difference is
      // for the semantic grader (NYC vs New York City).
      if (
        options.accentInsensitive === false &&
        stripAccents(a.canonical) === stripAccents(other)
      ) {
        return false;
      }
      return null;
    }
  }
}
