/**
 * Wave 87 — AI auto-categorization of everything saved.
 *
 * Accuracy design ("NO MISTAKES" = never misfile silently):
 *  1. Deterministic signals first: user course label, source
 *     section/kind, file type. These are facts, not guesses.
 *  2. Keyword scoring WITH a margin: the winner must beat the
 *     runner-up subject clearly, otherwise it is ambiguous.
 *  3. AI classification (constrained taxonomy, /api/categorize)
 *     only for what deterministic signals cannot settle, and the
 *     AI must return its own confidence + runner-up.
 *  4. Confidence gate: >= AUTO_FILE_THRESHOLD files itself.
 *     Below it the item goes to the "Needs sorting" inbox with a
 *     suggested category for one-tap confirm — it is NEVER filed
 *     under a guessed subject (the old classifier silently
 *     defaulted low-confidence items to Science; that is the bug
 *     this module exists to kill).
 *  5. User corrections are overrides: stored, respected forever,
 *     and applied to similar items (same significant title
 *     tokens) so the same mistake cannot repeat.
 */
import { SUBJECT_TAGS, type SubjectTag } from "./subjectClassifier";

export { SUBJECT_TAGS, type SubjectTag };

export const SAVED_ITEM_TYPES = [
  "guide", "flashcards", "test", "arena", "music", "notes", "media", "worksheet", "homework", "graph", "other",
] as const;
export type SavedItemType = (typeof SAVED_ITEM_TYPES)[number];

export type CategoryStatus = "filed" | "needs-sorting";
export type CategorySource = "override" | "course" | "kind" | "rules" | "ai" | "user";

export type CategoryDecision = {
  subject: SubjectTag | null;      // null only when needs-sorting with no suggestion
  subtopic: string;
  type: SavedItemType;
  confidence: number;              // 0..1
  status: CategoryStatus;
  source: CategorySource;
  /** Runner-up subject when the call was close — shown in the inbox. */
  alternative: SubjectTag | null;
  reason: string;
};

export const AUTO_FILE_THRESHOLD = 0.8;

/** Kind/section facts that determine subject outright. */
const KIND_SUBJECT: Partial<Record<SavedItemType, { subject: SubjectTag; subtopic: string }>> = {
  music: { subject: "Music & Arts", subtopic: "Music Studio" },
  graph: { subject: "Math", subtopic: "Graphing" },
};

/** Course labels students actually type -> subject. Exact-ish match only. */
const COURSE_HINTS: { subject: SubjectTag; subtopic: string; words: string[] }[] = [
  { subject: "Math", subtopic: "Math class", words: ["math", "algebra", "geometry", "calculus", "precalc", "statistics", "trig"] },
  { subject: "Science", subtopic: "Biology", words: ["biology", "bio"] },
  { subject: "Science", subtopic: "Chemistry", words: ["chemistry", "chem"] },
  { subject: "Science", subtopic: "Physics & Space", words: ["physics"] },
  { subject: "Science", subtopic: "Earth Science", words: ["earth science", "geology", "environmental"] },
  { subject: "Science", subtopic: "Science class", words: ["science"] },
  { subject: "History & Social Studies", subtopic: "History class", words: ["history", "social studies", "civics", "geography"] },
  { subject: "English & Literature", subtopic: "English class", words: ["english", "literature", "ela", "writing"] },
  { subject: "Foreign Languages", subtopic: "Language class", words: ["spanish", "french", "latin", "german", "mandarin", "chinese"] },
  { subject: "Computer Science", subtopic: "Programming", words: ["computer science", "coding", "programming", "cs"] },
  { subject: "Music & Arts", subtopic: "Music class", words: ["music", "band", "orchestra", "choir", "art"] },
  { subject: "Test Prep / SSAT", subtopic: "Test Prep", words: ["ssat", "sat", "act", "test prep"] },
];

const RULES: { subject: SubjectTag; sub: string; words: string[] }[] = [
  { subject: "Test Prep / SSAT", sub: "SSAT Prep", words: ["ssat", "sat prep", "act prep", "isee", "test prep"] },
  { subject: "Computer Science", sub: "Programming", words: ["python", "javascript", "coding", "algorithm", "programming", "html", "binary", "computer science"] },
  { subject: "Music & Arts", sub: "Music Theory", words: ["piano", "violin", "guitar", "chord", "melody", "rhythm", "orchestra", "painting", "drawing", "music theory"] },
  { subject: "Foreign Languages", sub: "Language Practice", words: ["spanish", "french", "latin", "german", "mandarin", "conjugation", "vocabulario", "bonjour"] },
  { subject: "Math", sub: "Algebra", words: ["algebra", "quadratic", "equation", "polynomial", "factoring", "slope"] },
  { subject: "Math", sub: "Geometry", words: ["geometry", "triangle", "pythagorean", "polygon", "trigonometry"] },
  { subject: "Math", sub: "Calculus & Graphs", words: ["calculus", "derivative", "integral", "parabola", "desmos"] },
  { subject: "Math", sub: "Arithmetic & Fractions", words: ["fraction", "percent", "ratio", "probability", "statistics"] },
  { subject: "Science", sub: "Biology", words: ["biology", "cell", "mitosis", "meiosis", "dna", "photosynthesis", "ecosystem", "genetics", "evolution"] },
  { subject: "Science", sub: "Chemistry", words: ["chemistry", "atom", "molecule", "periodic table", "chemical reaction", "electron"] },
  { subject: "Science", sub: "Physics & Space", words: ["physics", "velocity", "gravity", "solar system", "astronomy", "orbit", "newton"] },
  { subject: "Science", sub: "Earth Science", words: ["geology", "volcano", "earthquake", "climate", "rock cycle", "plate tectonics"] },
  { subject: "History & Social Studies", sub: "World History", words: ["ancient", "roman empire", "medieval", "renaissance", "civilization", "world history"] },
  { subject: "History & Social Studies", sub: "Civics & US History", words: ["constitution", "civil war", "government", "civics", "democracy", "world war"] },
  { subject: "English & Literature", sub: "Literature", words: ["shakespeare", "novel", "poetry", "literature", "thesis statement", "grammar", "metaphor"] },
];

export type CategorizeInput = {
  title?: string;
  text?: string;
  type?: SavedItemType;
  /** User's own course label — a fact, beats keywords. */
  course?: string | null;
  /** File name for uploads/media (extension is a type signal). */
  fileName?: string;
};

export function typeFromFileName(name: string): SavedItemType {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (["mp3", "wav", "m4a", "ogg"].includes(ext)) return "media";
  if (["png", "jpg", "jpeg", "gif", "webp", "heic"].includes(ext)) return "media";
  if (["mp4", "mov", "webm"].includes(ext)) return "media";
  if (["pdf", "doc", "docx", "txt", "md"].includes(ext)) return "notes";
  return "other";
}

/**
 * Deterministic decision. Returns a filed decision only when the
 * evidence is strong AND unambiguous; otherwise needs-sorting
 * with the best suggestion attached (never a silent guess).
 */
export function categorizeDeterministic(input: CategorizeInput): CategoryDecision {
  const type: SavedItemType =
    input.type ?? (input.fileName ? typeFromFileName(input.fileName) : "other");

  // 1. User's course label is a fact.
  const course = (input.course ?? "").trim().toLowerCase();
  if (course) {
    for (const hint of COURSE_HINTS) {
      if (hint.words.some((w) => course === w || course.startsWith(`${w} `) || course.endsWith(` ${w}`))) {
        return { subject: hint.subject, subtopic: hint.subtopic, type, confidence: 0.97, status: "filed", source: "course", alternative: null, reason: `Your course “${input.course}”` };
      }
    }
  }

  // 2. Source kind facts (music studio item, graph).
  const kindFact = KIND_SUBJECT[type];
  if (kindFact) {
    return { subject: kindFact.subject, subtopic: kindFact.subtopic, type, confidence: 0.95, status: "filed", source: "kind", alternative: null, reason: "Saved from that section" };
  }

  // 3. Keyword scoring with margin. Title hits weigh double:
  //    the title is what the student called it.
  const title = ` ${(input.title ?? "").toLowerCase()} `;
  const body = ` ${(input.text ?? "").slice(0, 4000).toLowerCase()} `;
  const perSubject = new Map<SubjectTag, { score: number; sub: string; subScore: number }>();
  for (const rule of RULES) {
    let score = 0;
    for (const w of rule.words) {
      if (title.includes(w)) score += w.length > 6 ? 4 : 2;
      else if (body.includes(w)) score += w.length > 6 ? 2 : 1;
    }
    if (score === 0) continue;
    const cur = perSubject.get(rule.subject);
    if (!cur) perSubject.set(rule.subject, { score, sub: rule.sub, subScore: score });
    else {
      cur.score += score;
      if (score > cur.subScore) { cur.sub = rule.sub; cur.subScore = score; }
    }
  }
  const ranked = [...perSubject.entries()].sort((a, b) => b[1].score - a[1].score);
  if (ranked.length === 0) {
    return { subject: null, subtopic: "General", type, confidence: 0, status: "needs-sorting", source: "rules", alternative: null, reason: "No clear subject signals" };
  }
  const [bestSubject, best] = ranked[0];
  const runner = ranked[1];
  const margin = runner ? best.score - runner[1].score : best.score;
  // Confidence: absolute evidence + separation from runner-up.
  const confidence = Math.min(0.97, 0.45 + best.score * 0.06 + margin * 0.05);
  const clear = best.score >= 4 && margin >= 2 && confidence >= AUTO_FILE_THRESHOLD;
  return {
    subject: bestSubject,
    subtopic: best.sub,
    type,
    confidence: Math.round(confidence * 100) / 100,
    status: clear ? "filed" : "needs-sorting",
    source: "rules",
    alternative: runner ? runner[0] : null,
    reason: clear ? "Clear subject signals" : "Subject signals are close — your call",
  };
}

/** Validate an AI classification before trusting it. Anything
 *  outside the taxonomy or below threshold -> needs-sorting. */
export function decisionFromAi(
  input: CategorizeInput,
  ai: { subject_tag?: unknown; subtopic?: unknown; confidence?: unknown; alternative?: unknown } | null,
): CategoryDecision {
  const type: SavedItemType = input.type ?? "other";
  const subject = SUBJECT_TAGS.includes(ai?.subject_tag as SubjectTag)
    ? (ai!.subject_tag as SubjectTag) : null;
  const confRaw = typeof ai?.confidence === "number" ? ai.confidence : 0;
  const confidence = Math.max(0, Math.min(0.97, confRaw));
  const alternative = SUBJECT_TAGS.includes(ai?.alternative as SubjectTag) && ai!.alternative !== subject
    ? (ai!.alternative as SubjectTag) : null;
  if (!subject) {
    return { subject: null, subtopic: "General", type, confidence: 0, status: "needs-sorting", source: "ai", alternative: null, reason: "AI could not classify this" };
  }
  return {
    subject,
    subtopic: String(ai?.subtopic || "General").slice(0, 60),
    type,
    confidence: Math.round(confidence * 100) / 100,
    status: confidence >= AUTO_FILE_THRESHOLD ? "filed" : "needs-sorting",
    source: "ai",
    alternative,
    reason: confidence >= AUTO_FILE_THRESHOLD ? "AI classified with high confidence" : "AI suggestion — please confirm",
  };
}

// --- Overrides: corrections that teach ---------------------------

const STOP = new Set(["the", "a", "an", "and", "of", "to", "in", "on", "for", "guide", "study", "test", "quiz", "part", "chapter", "unit", "notes"]);

/** Significant title tokens — the similarity key for overrides. */
export function titleTokens(title: string): string[] {
  return [...new Set(
    title.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/)
      .filter((w) => w.length >= 3 && !STOP.has(w)),
  )].sort();
}

export type CategoryOverride = {
  /** Sorted significant tokens of the corrected title. */
  tokens: string[];
  subject: SubjectTag;
  subtopic: string;
};

/** An override applies when every override token appears in the
 *  item title (subset match) — specific enough not to misfire. */
export function overrideFor(title: string, overrides: CategoryOverride[]): CategoryOverride | null {
  const tokens = new Set(titleTokens(title));
  let best: CategoryOverride | null = null;
  for (const o of overrides) {
    if (o.tokens.length === 0) continue;
    if (o.tokens.every((t) => tokens.has(t))) {
      if (!best || o.tokens.length > best.tokens.length) best = o;
    }
  }
  return best;
}

export function decisionWithOverride(
  input: CategorizeInput,
  overrides: CategoryOverride[],
): CategoryDecision | null {
  const o = overrideFor(input.title ?? "", overrides);
  if (!o) return null;
  return {
    subject: o.subject, subtopic: o.subtopic,
    type: input.type ?? "other", confidence: 1,
    status: "filed", source: "override", alternative: null,
    reason: "You filed something like this before",
  };
}

/** Full deterministic pipeline: override > course/kind/rules. */
export function categorize(input: CategorizeInput, overrides: CategoryOverride[] = []): CategoryDecision {
  return decisionWithOverride(input, overrides) ?? categorizeDeterministic(input);
}
