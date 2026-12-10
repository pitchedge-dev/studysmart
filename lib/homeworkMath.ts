/**
 * Homework Helper — formatted maths, not raw LaTeX (Wave 33 Job E).
 *
 * The Dec 10 re-test saw the helper reply in raw LaTeX — "working
 * out \9 \times 6)?", "$5 \times 5$" — because assistant messages
 * render as plain text ({m.content} in HomeworkHelp.tsx) and the
 * app has NO maths renderer anywhere: guides render through
 * react-markdown (which does not do maths either) and nothing
 * depends on KaTeX or MathJax. Installing a renderer would be a
 * new dependency for one chat surface, so this is a small
 * dependency-free converter instead: it turns the LaTeX the models
 * actually emit into readable formatted maths — "5 × 5", "9 × 6",
 * "1/2", "x²" — rendered as ordinary text with a semibold maths
 * span (see components/MathText.tsx).
 *
 * Two modes, because the same backslash means different things in
 * different places:
 *   - "math": inside $...$ / $$...$$ / \(...\) / \[...\] — every
 *     command is maths, so an unknown \command drops its
 *     backslash and keeps its word (never show a raw backslash).
 *   - "text": ordinary prose — only KNOWN maths commands are
 *     converted (\times, \frac, \sqrt, \pi, ...) and a stray
 *     "\9" becomes "9" (the re-test's mangled fragment). Anything
 *     else keeps its backslash, so a file path or a Windows
 *     "C:\Users" is never mangled.
 *
 * A lone "$5 and $6" is NOT treated as maths: a $...$ span only
 * counts when its inside looks like maths (a backslash, ^, _, or
 * braces) — otherwise it stays literal text, so prices never turn
 * into equations. \[...\] / \(...\) / $$...$$ always count.
 *
 * Honest limits: this is a converter for the LaTeX homework
 * replies actually contain, not a TeX engine. Nested \frac
 * arguments work one level deep (balanced braces); exotic
 * commands (\binom, \sum with limits, matrices) are out of scope
 * and degrade to their words, never to a crash. Fractions render
 * inline as "a/b" — unambiguous at phone sizes, where a stacked
 * fraction would shrink to unreadable.
 */

export type MathSegment =
  | { kind: "text"; text: string }
  | { kind: "math"; text: string };

/** A $...$ span only counts as maths when its inside looks like
 *  maths — a backslash, a ^ or _ power, or braces. "$5 and $6"
 *  (a price) stays literal text. */
function looksLikeMath(inner: string): boolean {
  return /[\\^_{}]/.test(inner);
}

const MATH_DELIMITER =
  /\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$([^$\n]+?)\$/g;

/**
 * Split text into prose and maths segments. Maths segments carry
 * their RAW inner content (delimiters stripped) — call
 * latexToReadable on them before display.
 */
export function splitMathSegments(text: string): MathSegment[] {
  const segments: MathSegment[] = [];
  let last = 0;
  MATH_DELIMITER.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MATH_DELIMITER.exec(text)) !== null) {
    const inner =
      m[1] !== undefined
        ? m[1]
        : m[2] !== undefined
          ? m[2]
          : m[3] !== undefined
            ? m[3]
            : m[4];
    const isExplicit = m[1] !== undefined || m[2] !== undefined || m[3] !== undefined;
    // A $...$ span with no maths markers is prose (a price) —
    // leave it in the text, delimiters and all.
    if (!isExplicit && !looksLikeMath(inner ?? "")) continue;
    if (m.index > last) {
      segments.push({ kind: "text", text: text.slice(last, m.index) });
    }
    segments.push({ kind: "math", text: inner ?? "" });
    last = m.index + m[0].length;
  }
  if (last < text.length) {
    segments.push({ kind: "text", text: text.slice(last) });
  }
  if (segments.length === 0) return [{ kind: "text", text }];
  return segments;
}

const SUPERSCRIPT: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵",
  "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻", "+": "⁺",
  "=": "⁼", "(": "⁽", ")": "⁾",
  n: "ⁿ", a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", f: "ᶠ", g: "ᵍ",
  h: "ʰ", i: "ⁱ", j: "ʲ", k: "ᵏ", l: "ˡ", m: "ᵐ", o: "ᵒ", p: "ᵖ",
  r: "ʳ", s: "ˢ", t: "ᵗ", u: "ᵘ", v: "ᵛ", w: "ʷ", x: "ˣ", y: "ʸ",
  z: "ᶻ",
};

const SUBSCRIPT: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅",
  "6": "₆", "7": "₇", "8": "₈", "9": "₉", "-": "₋", "+": "₊",
  "=": "₌", "(": "₍", ")": "₎",
  a: "ₐ", e: "ₑ", o: "ₒ", x: "ₓ", i: "ᵢ", j: "ⱼ", h: "ₕ", k: "ₖ",
  l: "ₗ", m: "ₘ", n: "ₙ", p: "ₚ", s: "ₛ", t: "ₜ", u: "ᵤ", v: "ᵥ",
};

/** One-word LaTeX commands and their readable symbols. */
const COMMAND_SYMBOLS: Record<string, string> = {
  times: "×",
  div: "÷",
  cdot: "·",
  cdots: "…",
  ldots: "…",
  pm: "±",
  mp: "∓",
  pi: "π",
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  Delta: "Δ",
  theta: "θ",
  lambda: "λ",
  mu: "μ",
  sigma: "σ",
  omega: "ω",
  infty: "∞",
  leq: "≤",
  le: "≤",
  geq: "≥",
  ge: "≥",
  neq: "≠",
  ne: "≠",
  approx: "≈",
  equiv: "≡",
  sim: "~",
  propto: "∝",
  in: "∈",
  subset: "⊂",
  cup: "∪",
  cap: "∩",
  circ: "∘",
  deg: "°",
  // Function names stay as words.
  log: "log",
  ln: "ln",
  sin: "sin",
  cos: "cos",
  tan: "tan",
  lim: "lim",
};

/** Commands whose braced argument is kept as plain text (the
 *  wrapper is dropped, the content stays). */
const TEXT_WRAPPERS = new Set([
  "text",
  "mathrm",
  "mathbf",
  "mathit",
  "mathbb",
  "operatorname",
]);

/** Read a balanced {...} group starting at s[i] === "{". Returns
 *  the inner content and the index just past the closing brace —
 *  or the rest of the string when the brace never closes (a
 *  malformed fragment degrades, never throws). */
function readBraced(s: string, i: number): { content: string; next: number } {
  let depth = 0;
  let j = i;
  while (j < s.length) {
    const ch = s[j];
    if (ch === "\\") {
      j += 2;
      continue;
    }
    if (ch === "{") depth += 1;
    if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return { content: s.slice(i + 1, j), next: j + 1 };
      }
    }
    j += 1;
  }
  return { content: s.slice(i + 1), next: s.length };
}

/** Convert one run of characters to super/subscript glyphs where
 *  one exists; a character with no glyph keeps its plain form
 *  (the ^ / _ marker is dropped either way — never show it). */
function convertScriptRun(
  run: string,
  map: Record<string, string>
): string {
  return [...run].map((ch) => map[ch] ?? ch).join("");
}

/**
 * Convert one LaTeX fragment (or a prose string carrying bare
 * commands) into readable text.
 *
 * mode "math": inside delimiters — every command is maths.
 * mode "text": prose — only known maths commands convert; an
 * unknown \command keeps its backslash, so ordinary text is
 * never mangled. A stray backslash + digit ("\9") becomes the
 * digit in both modes (the Dec 10 re-test's mangled fragment).
 */
export function latexToReadable(
  fragment: string,
  mode: "math" | "text" = "math"
): string {
  const out: string[] = [];
  let i = 0;
  while (i < fragment.length) {
    const ch = fragment[i];
    // --- ^ / _ powers ------------------------------------------------
    if (ch === "^" || ch === "_") {
      const map = ch === "^" ? SUPERSCRIPT : SUBSCRIPT;
      const next = fragment[i + 1];
      if (next === "{") {
        const { content, next: after } = readBraced(fragment, i + 1);
        out.push(convertScriptRun(latexToReadable(content, mode), map));
        i = after;
      } else if (next !== undefined && next !== " ") {
        out.push(map[next] ?? next);
        i += 2;
      } else {
        // A bare ^ / _ with nothing after it: drop the marker.
        i += 1;
      }
      continue;
    }
    // --- grouping braces (content already converted) -----------------
    if (ch === "{") {
      const { content, next } = readBraced(fragment, i);
      out.push(latexToReadable(content, mode));
      i = next;
      continue;
    }
    if (ch === "}") {
      i += 1;
      continue;
    }
    // --- commands ----------------------------------------------------
    if (ch === "\\") {
      const next = fragment[i + 1];
      if (next === undefined) {
        i += 1;
        continue;
      }
      // A stray backslash + digit ("\9") is a mangled number.
      if (/[0-9]/.test(next)) {
        out.push(next);
        i += 2;
        continue;
      }
      // Escaped punctuation: \% \$ \_ \{ \} \& \\ \, \; \: \space.
      if (!/[a-zA-Z]/.test(next)) {
        if (next === "\\") {
          out.push(" ");
        } else if (next === "," || next === ";" || next === ":" || next === " ") {
          out.push(" ");
        } else {
          out.push(next);
        }
        i += 2;
        continue;
      }
      // A letter command: read the word.
      let j = i + 1;
      while (j < fragment.length && /[a-zA-Z]/.test(fragment[j])) j += 1;
      const name = fragment.slice(i + 1, j);
      // \left / \right are just brackets.
      if (name === "left" || name === "right") {
        const bracket = fragment[j];
        if (bracket === "(" || bracket === "[" || bracket === "{") {
          out.push(bracket === "{" ? "{" : bracket);
          i = j + 1;
        } else if (bracket === "\\") {
          // \left\{ — the \{ is an escaped brace.
          const after = fragment[j + 1];
          out.push(after === "{" ? "{" : after === "}" ? "}" : "");
          i = j + 2;
        } else {
          i = j;
        }
        continue;
      }
      // \frac / \dfrac / \tfrac → "a/b" (both args converted).
      if (name === "frac" || name === "dfrac" || name === "tfrac") {
        let k = j;
        while (k < fragment.length && fragment[k] === " ") k += 1;
        if (fragment[k] === "{") {
          const num = readBraced(fragment, k);
          let l = num.next;
          while (l < fragment.length && fragment[l] === " ") l += 1;
          if (fragment[l] === "{") {
            const den = readBraced(fragment, l);
            out.push(
              `${latexToReadable(num.content, mode)}/${latexToReadable(den.content, mode)}`
            );
            i = den.next;
            continue;
          }
        }
        // Malformed \frac (no braces): drop the command.
        i = j;
        continue;
      }
      // \sqrt / \sqrt[n] → "√(x)" (parens unless one char).
      if (name === "sqrt") {
        let k = j;
        while (k < fragment.length && fragment[k] === " ") k += 1;
        let root = "";
        if (fragment[k] === "[") {
          const close = fragment.indexOf("]", k);
          if (close !== -1) {
            root = fragment.slice(k + 1, close);
            k = close + 1;
          }
        }
        while (k < fragment.length && fragment[k] === " ") k += 1;
        if (fragment[k] === "{") {
          const { content, next } = readBraced(fragment, k);
          const inner = latexToReadable(content, mode);
          const symbol = root === "3" ? "∛" : root === "4" ? "∜" : "√";
          // Parens only when the radicand needs grouping (an
          // operator or a space) — "√16" reads better than
          // "√(16)", but "√(x + 1)" needs the brackets.
          const needsParens = /[^a-zA-Z0-9]/.test(inner);
          out.push(needsParens ? `${symbol}(${inner})` : `${symbol}${inner}`);
          i = next;
          continue;
        }
        i = j;
        continue;
      }
      // \text{...} and friends: keep the content, drop the wrapper.
      if (TEXT_WRAPPERS.has(name)) {
        let k = j;
        while (k < fragment.length && fragment[k] === " ") k += 1;
        if (fragment[k] === "{") {
          const { content, next } = readBraced(fragment, k);
          out.push(latexToReadable(content, mode));
          i = next;
          continue;
        }
        i = j;
        continue;
      }
      // A known one-word command → its symbol.
      if (name in COMMAND_SYMBOLS) {
        out.push(COMMAND_SYMBOLS[name]);
        i = j;
        continue;
      }
      // Unknown command: in maths, keep the word without the
      // backslash (never show raw LaTeX); in prose, leave it
      // exactly as written (it is probably not maths at all).
      if (mode === "math") {
        out.push(name);
        i = j;
      } else {
        out.push(fragment.slice(i, j));
        i = j;
      }
      continue;
    }
    // --- a stray $ inside a maths fragment (a leaked delimiter):
    //      never show it. In prose mode $ is a price — keep it.
    if (ch === "$" && mode === "math") {
      i += 1;
      continue;
    }
    // --- everything else passes through ------------------------------
    out.push(ch);
    i += 1;
  }
  const joined = out.join("");
  // In maths, whitespace is insignificant — collapse it. In prose,
  // keep the student's spacing exactly as written.
  return mode === "math" ? joined.replace(/\s+/g, " ").trim() : joined;
}

/**
 * Split a message into segments and convert each one: maths
 * segments are fully converted, prose segments get their bare
 * commands converted. The component renders maths segments
 * semibold so the maths reads as maths.
 */
export function formatMathText(text: string): MathSegment[] {
  return splitMathSegments(text).map((seg) =>
    seg.kind === "math"
      ? { kind: "math", text: latexToReadable(seg.text, "math") }
      : { kind: "text", text: latexToReadable(seg.text, "text") }
  );
}

/** The fully converted message as one plain string — for tests
 *  and for any plain-text surface that needs the same cleanup. */
export function mathTextToPlain(text: string): string {
  return formatMathText(text)
    .map((seg) => seg.text)
    .join("");
}
