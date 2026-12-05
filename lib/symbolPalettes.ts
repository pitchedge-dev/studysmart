/**
 * Subject-adaptive Special Symbol & Character Palette (Assignment Builder,
 * Dec 5). The exact symbol sets a teacher (and, on the student side, a
 * student answering an assigned task) gets depend on the assignment's
 * subject. Sets are data only — no hardcoded questions or content.
 *
 * A SymbolItem's `insert` is the literal text placed at the cursor.
 * Items whose insert contains "▢" are templates with a placeholder
 * slot (fraction, exponent, root): after inserting, the first ▢ is
 * selected so the teacher types straight over it. Nothing here
 * requires typing raw LaTeX.
 */

export type AssignmentSubject =
  | "Algebra"
  | "Geometry"
  | "Calculus"
  | "Physics"
  | "Chemistry"
  | "Biology"
  | "Spanish"
  | "French"
  | "German"
  | "Mandarin"
  | "Latin"
  | "Music Theory"
  | "English"
  | "History";

export const ASSIGNMENT_SUBJECTS: AssignmentSubject[] = [
  "Algebra",
  "Geometry",
  "Calculus",
  "Physics",
  "Chemistry",
  "Biology",
  "Spanish",
  "French",
  "German",
  "Mandarin",
  "Latin",
  "Music Theory",
  "English",
  "History",
];

export type SymbolItem = {
  /** What the button shows. */
  label: string;
  /** Literal text inserted at the cursor (may contain a "▢" slot). */
  insert: string;
  /** Short plain-language hint, shown as the button title. */
  title?: string;
};

export type SymbolPaletteGroup =
  | "math"
  | "science"
  | "spanish"
  | "french"
  | "german"
  | "mandarin"
  | "latin"
  | "music"
  | "english";

const MATH: SymbolItem[] = [
  { label: "a/b", insert: "▢/▢", title: "Fraction — type over each box" },
  { label: "x²", insert: "x²", title: "Squared" },
  { label: "xⁿ", insert: "x^▢", title: "Exponent — type the power over the box" },
  { label: "x₁", insert: "x₁", title: "Subscript" },
  { label: "√", insert: "√", title: "Square root" },
  { label: "ⁿ√", insert: "ⁿ√▢", title: "Nth root — type the number over the box" },
  { label: "≤", insert: "≤", title: "Less than or equal to" },
  { label: "≥", insert: "≥", title: "Greater than or equal to" },
  { label: "≠", insert: "≠", title: "Not equal to" },
  { label: "≈", insert: "≈", title: "Approximately equal to" },
  { label: "π", insert: "π", title: "Pi" },
  { label: "∞", insert: "∞", title: "Infinity" },
  { label: "θ", insert: "θ", title: "Theta" },
  { label: "α", insert: "α", title: "Alpha" },
  { label: "β", insert: "β", title: "Beta" },
  { label: "Δ", insert: "Δ", title: "Delta" },
  { label: "∠", insert: "∠", title: "Angle" },
  { label: "△", insert: "△", title: "Triangle" },
  { label: "⊥", insert: "⊥", title: "Perpendicular" },
  { label: "∥", insert: "∥", title: "Parallel" },
  { label: "°", insert: "°", title: "Degrees" },
  { label: "∈", insert: "∈", title: "Is an element of" },
  { label: "∪", insert: "∪", title: "Union" },
  { label: "∩", insert: "∩", title: "Intersection" },
  { label: "∅", insert: "∅", title: "Empty set" },
  { label: "∫", insert: "∫", title: "Integral" },
  { label: "∑", insert: "∑", title: "Sum" },
  { label: "lim", insert: "lim", title: "Limit" },
  { label: "→", insert: "→", title: "Approaches / maps to" },
];

const SCIENCE: SymbolItem[] = [
  { label: "→", insert: "→", title: "Reaction arrow" },
  { label: "⇌", insert: "⇌", title: "Equilibrium arrow" },
  { label: "↑", insert: "↑", title: "Gas evolved / up" },
  { label: "↓", insert: "↓", title: "Precipitate / down" },
  { label: "H₂O", insert: "H₂O", title: "Water" },
  { label: "SO₄²⁻", insert: "SO₄²⁻", title: "Sulfate ion" },
  { label: "₂", insert: "₂", title: "Subscript 2" },
  { label: "₃", insert: "₃", title: "Subscript 3" },
  { label: "₄", insert: "₄", title: "Subscript 4" },
  { label: "⁺", insert: "⁺", title: "Positive charge" },
  { label: "⁻", insert: "⁻", title: "Negative charge" },
  { label: "Δ", insert: "Δ", title: "Change in / heat" },
  { label: "°C", insert: "°C", title: "Degrees Celsius" },
  { label: "Ω", insert: "Ω", title: "Ohm" },
  { label: "μ", insert: "μ", title: "Micro / mu" },
  { label: "λ", insert: "λ", title: "Wavelength / lambda" },
  { label: "ℏ", insert: "ℏ", title: "Reduced Planck constant" },
  { label: "→v", insert: "→v", title: "Vector v" },
];

const SPANISH: SymbolItem[] = [
  { label: "á", insert: "á" },
  { label: "é", insert: "é" },
  { label: "í", insert: "í" },
  { label: "ó", insert: "ó" },
  { label: "ú", insert: "ú" },
  { label: "ü", insert: "ü" },
  { label: "ñ", insert: "ñ" },
  { label: "¿", insert: "¿", title: "Opening question mark" },
  { label: "¡", insert: "¡", title: "Opening exclamation mark" },
];

const FRENCH: SymbolItem[] = [
  { label: "à", insert: "à" },
  { label: "â", insert: "â" },
  { label: "ç", insert: "ç" },
  { label: "é", insert: "é" },
  { label: "è", insert: "è" },
  { label: "ê", insert: "ê" },
  { label: "ë", insert: "ë" },
  { label: "î", insert: "î" },
  { label: "ï", insert: "ï" },
  { label: "ô", insert: "ô" },
  { label: "û", insert: "û" },
  { label: "ù", insert: "ù" },
  { label: "œ", insert: "œ" },
];

const GERMAN: SymbolItem[] = [
  { label: "ä", insert: "ä" },
  { label: "ö", insert: "ö" },
  { label: "ü", insert: "ü" },
  { label: "ß", insert: "ß" },
];

const MANDARIN: SymbolItem[] = [
  { label: "ā", insert: "ā" },
  { label: "á", insert: "á" },
  { label: "ǎ", insert: "ǎ" },
  { label: "à", insert: "à" },
  { label: "ē", insert: "ē" },
  { label: "é", insert: "é" },
  { label: "ě", insert: "ě" },
  { label: "è", insert: "è" },
  { label: "ī", insert: "ī" },
  { label: "í", insert: "í" },
  { label: "ǐ", insert: "ǐ" },
  { label: "ì", insert: "ì" },
  { label: "ō", insert: "ō" },
  { label: "ó", insert: "ó" },
  { label: "ǒ", insert: "ǒ" },
  { label: "ò", insert: "ò" },
  { label: "ū", insert: "ū" },
  { label: "ú", insert: "ú" },
  { label: "ǔ", insert: "ǔ" },
  { label: "ù", insert: "ù" },
  { label: "ǖ", insert: "ǖ" },
  { label: "ǘ", insert: "ǘ" },
  { label: "ǚ", insert: "ǚ" },
  { label: "ǜ", insert: "ǜ" },
];

const LATIN: SymbolItem[] = [
  { label: "ā", insert: "ā", title: "Long a" },
  { label: "ē", insert: "ē", title: "Long e" },
  { label: "ī", insert: "ī", title: "Long i" },
  { label: "ō", insert: "ō", title: "Long o" },
  { label: "ū", insert: "ū", title: "Long u" },
];

const MUSIC: SymbolItem[] = [
  { label: "♯", insert: "♯", title: "Sharp" },
  { label: "♭", insert: "♭", title: "Flat" },
  { label: "♮", insert: "♮", title: "Natural" },
  { label: "𝄞", insert: "𝄞", title: "Treble clef" },
  { label: "𝄢", insert: "𝄢", title: "Bass clef" },
  { label: "pp", insert: "pp", title: "Pianissimo" },
  { label: "mp", insert: "mp", title: "Mezzo-piano" },
  { label: "mf", insert: "mf", title: "Mezzo-forte" },
  { label: "ff", insert: "ff", title: "Fortissimo" },
  { label: "♩", insert: "♩", title: "Quarter note" },
  { label: "♪", insert: "♪", title: "Eighth note" },
  { label: "♫", insert: "♫", title: "Beamed eighth notes" },
  { label: "𝄽", insert: "𝄽", title: "Eighth rest" },
];

const ENGLISH: SymbolItem[] = [
  { label: "—", insert: "—", title: "Em dash" },
  { label: "–", insert: "–", title: "En dash" },
  { label: "“", insert: "“", title: "Opening quote" },
  { label: "”", insert: "”", title: "Closing quote" },
  { label: "§", insert: "§", title: "Section sign" },
  { label: "°", insert: "°", title: "Degree" },
  { label: "×", insert: "×", title: "Times" },
  { label: "÷", insert: "÷", title: "Divided by" },
  { label: "±", insert: "±", title: "Plus or minus" },
  { label: "→", insert: "→", title: "Arrow" },
];

const PALETTES: Record<SymbolPaletteGroup, SymbolItem[]> = {
  math: MATH,
  science: SCIENCE,
  spanish: SPANISH,
  french: FRENCH,
  german: GERMAN,
  mandarin: MANDARIN,
  latin: LATIN,
  music: MUSIC,
  english: ENGLISH,
};

export function paletteGroupForSubject(subject: AssignmentSubject | ""): SymbolPaletteGroup | null {
  switch (subject) {
    case "Algebra":
    case "Geometry":
    case "Calculus":
      return "math";
    case "Physics":
    case "Chemistry":
    case "Biology":
      return "science";
    case "Spanish":
      return "spanish";
    case "French":
      return "french";
    case "German":
      return "german";
    case "Mandarin":
      return "mandarin";
    case "Latin":
      return "latin";
    case "Music Theory":
      return "music";
    case "English":
    case "History":
      return "english";
    default:
      return null;
  }
}

/** The palette for a subject, or [] when no subject is chosen yet. */
export function paletteForSubject(subject: AssignmentSubject | ""): SymbolItem[] {
  const group = paletteGroupForSubject(subject);
  return group ? PALETTES[group] : [];
}

/**
 * Insert text at the cursor of a text input / textarea, firing a real
 * input event so React's onChange sees it, then restore focus and put
 * the caret after the insert — or select the first "▢" slot when the
 * insert is a template (fraction / exponent / root) so the teacher
 * types straight over it. Returns false when there is no element.
 */
export function insertTextAtCursor(
  el: HTMLInputElement | HTMLTextAreaElement | null,
  text: string
): boolean {
  if (!el) return false;
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  const next = el.value.slice(0, start) + text + el.value.slice(end);
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) {
    setter.call(el, next);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  } else {
    el.value = next;
  }
  el.focus();
  const slot = text.indexOf("▢");
  if (slot >= 0) {
    el.setSelectionRange(start + slot, start + slot + 1);
  } else {
    const caret = start + text.length;
    el.setSelectionRange(caret, caret);
  }
  return true;
}
