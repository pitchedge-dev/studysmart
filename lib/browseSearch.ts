/**
 * Browse search + filters (Wave 43 Job C) — pure logic.
 *
 * Metadata audit (what a public Browse item actually carries):
 * - study_guides row: topic, education_level (coarse: "Elementary
 *   School" | "Middle School" | "High School" | "College /
 *   University" | "Adult learning"), course (a label the owner typed,
 *   may be null), kind ("guide" | "game" — the ONLY two kinds that
 *   can be published; flashcard decks are derived from guides and
 *   Music Studio pieces are not study_guides rows, so neither can
 *   appear in Browse), is_public, published_at, author_name,
 *   created_at, guide JSON, game JSON, quiz JSON.
 * - guide JSON: guideTitle, topicType (the AI's stored classification
 *   of the supplied material, e.g. "quantitative" / "language" /
 *   "science" / "history"), studyHours (the session length the guide
 *   was built for, e.g. "30 minutes" / "2 hours" / "No set time"),
 *   keyTerms, keyConcepts, modules (practice problems + checkpoint
 *   questions), quiz, finalReview, curveballQuestions, coverImage.
 * - There is NO subject column, NO exact grade, NO per-guide rating,
 *   and NO play/clone counter anywhere. Favorites exist but their
 *   RLS lets a user read only their own rows, so a popularity count
 *   can only come from the server route (app/api/browse/meta),
 *   which counts real favorite rows for public guides.
 *
 * Honesty rules applied here:
 * - Subject comes from the stored subject_tag first (backfilled on
 *   every row Dec 26), then the owner-typed course label, then the
 *   stored classification (guide.topicType). No match =
 *   no subject (null): the item shows no subject badge and is
 *   excluded by a subject filter rather than guessed into one.
 * - Level comes from the stored education_level. "AP / Honors" has
 *   no stored flag, so it is recognised only when the course, topic,
 *   or title literally says AP / Advanced Placement / Honors.
 * - Duration is the guide's real studyHours session length when one
 *   was chosen; otherwise an honest reading-time estimate from the
 *   guide's actual word count (200 wpm, the same rate GuideView
 *   uses), labelled as a read estimate. Games use their real
 *   per-question timer × question count when set.
 * - Question count is the real count (lib/questionCount for guides,
 *   game.questions length for games).
 * - Verified / teacher flags are server-derived (approved
 *   school_memberships) and passed in; this module never invents
 *   them. Unknown (null) fails the verified-only filter closed.
 */

import { countGuideQuestions } from "./questionCount";
import { studyHoursLabel, studyHoursMinutes } from "./studyTime";

/** The row shape this module needs — a structural subset of
 *  StudyGuideRow (lib/supabase) so tests need no DB types. */
export type BrowseRowLike = {
  id: string;
  user_id: string;
  topic: string;
  education_level?: string | null;
  course?: string | null;
  guide: Record<string, unknown> | null;
  quiz?: unknown;
  kind: "guide" | "game";
  game?: Record<string, unknown> | null;
  published_at?: string | null;
  author_name: string;
  created_at: string;
  subject_tag?: string | null;
};

export type BrowseSubjectId =
  | "math"
  | "science"
  | "history"
  | "english"
  | "foreign-languages"
  | "computer-science"
  | "music-arts"
  | "test-prep";

export const BROWSE_SUBJECTS: Array<{ id: BrowseSubjectId; label: string }> = [
  { id: "math", label: "Math" },
  { id: "science", label: "Science" },
  { id: "history", label: "History/Social Studies" },
  { id: "english", label: "English/Literature" },
  { id: "foreign-languages", label: "Foreign Languages" },
  { id: "computer-science", label: "Computer Science" },
  { id: "music-arts", label: "Music & Arts" },
  { id: "test-prep", label: "Test Prep / SSAT" },
];

export type BrowseLevelId =
  | "elementary"
  | "middle"
  | "high"
  | "ap-honors"
  | "college";

export const BROWSE_LEVELS: Array<{ id: BrowseLevelId; label: string }> = [
  { id: "elementary", label: "Elementary (K–5)" },
  { id: "middle", label: "Middle School (6–8)" },
  { id: "high", label: "High School" },
  { id: "ap-honors", label: "AP / Honors" },
  { id: "college", label: "College" },
];

export type BrowseContentType = "guide" | "game";

export type BrowseDurationId = "quick" | "medium" | "deep";

export type BrowseSortId = "popular" | "recent" | "questions" | "title" | "liked" | "viewed";

export type BrowseCriteria = {
  query: string;
  subject: BrowseSubjectId | "all";
  level: BrowseLevelId | "all";
  contentType: BrowseContentType | "all";
  duration: BrowseDurationId | "all";
  minQuestions: 0 | 20 | 30;
  verifiedOnly: boolean;
  sort: BrowseSortId;
};

export const DEFAULT_BROWSE_CRITERIA: BrowseCriteria = {
  query: "",
  subject: "all",
  level: "all",
  contentType: "all",
  duration: "all",
  minQuestions: 0,
  verifiedOnly: false,
  sort: "recent",
};

/**
 * Apply one filter/search change, preserving every other field
 * exactly (Wave 43 Job I1): picking Middle School + Math + 20+
 * Questions + Teacher-Verified in any order, or typing in the
 * search box, must never reset the search text or another filter.
 * The ONLY deliberate reset is Clear All Filters, which restores
 * DEFAULT_BROWSE_CRITERIA wholesale.
 */
export function updateBrowseCriteria(
  c: BrowseCriteria,
  patch: Partial<BrowseCriteria>
): BrowseCriteria {
  return { ...c, ...patch };
}

/** True when any search/filter (or a non-default sort) is active —
 *  drives the "Clear All Filters" button. */
export function browseCriteriaActive(c: BrowseCriteria): boolean {
  return (
    c.query.trim() !== "" ||
    c.subject !== "all" ||
    c.level !== "all" ||
    c.contentType !== "all" ||
    c.duration !== "all" ||
    c.minQuestions !== 0 ||
    c.verifiedOnly ||
    c.sort !== DEFAULT_BROWSE_CRITERIA.sort
  );
}

/** Server-derived creator facts (app/api/browse/meta). Null/absent
 *  means "not verified as far as we could check" — never guessed. */
export type BrowseCreatorMeta = {
  /** Approved school_memberships row exists (any role). */
  schoolVerified: boolean;
  /** Approved membership with a staff role (teacher/school_admin). */
  teacher: boolean;
};

export type BrowseItemMeta = {
  id: string;
  title: string;
  subject: BrowseSubjectId | null;
  subjectLabel: string | null;
  level: BrowseLevelId | null;
  levelLabel: string | null;
  contentType: BrowseContentType;
  questionCount: number;
  /** Flashcard-style cards inside a game (0 for guides). */
  cardCount: number;
  durationMinutes: number | null;
  /** Card label for the duration, e.g. "2-hour session" / "≈12 min
   *  read". Null when no honest duration exists. */
  durationLabel: string | null;
  /** Real favorite count from the server, or null when unavailable. */
  favoriteCount: number | null;
  /** Wave 78: real like count (browse_likes), null pre-migration. */
  likeCount: number | null;
  /** Wave 78: real deduped view count (browse_views), null pre-migration. */
  viewCount: number | null;
  creator: BrowseCreatorMeta | null;
  /** Prebuilt lowercase search text (built once per item). */
  searchText: string;
  publishedMs: number;
};

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function asString(v: unknown): string {
  return typeof v === "string" ? v : "";
}

export function browseTitleOf(row: BrowseRowLike): string {
  const guide = asRecord(row.guide);
  const title = asString(guide?.guideTitle) || asString(guide?.title);
  return (
    title ||
    row.topic ||
    (row.kind === "game" ? "Battle Arena game" : "Study guide")
  );
}

/**
 * Subject keyword sets, matched as whole words/phrases against the
 * owner-typed course label first (most specific), then the stored
 * topicType classification. Deliberately NOT matched against the
 * topic/title text: a guide titled "The Science of Cooking" is not
 * thereby a Science-class guide, and guessing subjects from titles
 * would invent metadata the item does not carry.
 */
const SUBJECT_KEYWORDS: Array<[BrowseSubjectId, string[]]> = [
  [
    "computer-science",
    [
      "computer science",
      "coding",
      "programming",
      "python",
      "javascript",
      "java",
      "c++",
      "web development",
      "robotics",
    ],
  ],
  [
    "foreign-languages",
    [
      "spanish",
      "french",
      "german",
      "latin",
      "mandarin",
      "chinese",
      "japanese",
      "italian",
      "portuguese",
      "korean",
      "arabic",
      "foreign language",
      "foreign languages",
      "languages",
      "language",
    ],
  ],
  [
    "english",
    ["english", "literature", "writing", "grammar", "ela", "reading"],
  ],
  [
    "math",
    [
      "math",
      "mathematics",
      "quantitative",
      "algebra",
      "geometry",
      "calculus",
      "precalculus",
      "trigonometry",
      "statistics",
      "arithmetic",
    ],
  ],
  [
    "science",
    [
      "science",
      "biology",
      "chemistry",
      "physics",
      "anatomy",
      "physiology",
      "ecology",
      "geology",
      "astronomy",
      "environmental",
      "botany",
      "zoology",
    ],
  ],
  [
    "history",
    [
      "history",
      "social studies",
      "civics",
      "geography",
      "government",
      "economics",
      "world cultures",
    ],
  ],
  [
    "music-arts",
    [
      "music",
      "art",
      "arts",
      "drama",
      "theatre",
      "theater",
      "dance",
      "orchestra",
      "choir",
      "band",
    ],
  ],
  [
    "test-prep",
    ["test prep", "ssat", "sat prep", "act prep", "isee"],
  ],
];

function containsPhrase(haystack: string, phrase: string): boolean {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(haystack);
}

export function browseSubjectOf(
  ...sources: Array<string | null | undefined>
): BrowseSubjectId | null {
  for (const source of sources) {
    const text = (source ?? "").toLowerCase().trim();
    if (!text) continue;
    for (const [subject, keywords] of SUBJECT_KEYWORDS) {
      if (keywords.some((k) => containsPhrase(text, k))) return subject;
    }
  }
  return null;
}

const AP_HONORS_PATTERN = /\bap\b|advanced placement|\bhonors\b/i;

/**
 * Level from the stored education_level. AP/Honors is recognised
 * only from literal AP / Advanced Placement / Honors text in the
 * course, topic, or title, and only for high-school (or unstated)
 * items — an elementary guide mentioning "ap" in passing is not an
 * AP guide. "Adult learning" maps to no filter bucket (it is not
 * College) but still shows its real label on the card.
 */
export function browseLevelOf(row: {
  education_level?: string | null;
  course?: string | null;
  topic: string;
  title: string;
}): { level: BrowseLevelId | null; label: string | null } {
  const raw = (row.education_level ?? "").trim();
  const lower = raw.toLowerCase();
  let level: BrowseLevelId | null = null;
  if (lower.startsWith("elementary")) level = "elementary";
  else if (lower.startsWith("middle")) level = "middle";
  else if (lower.startsWith("high")) level = "high";
  else if (lower.startsWith("college")) level = "college";

  if (
    (level === "high" || level === null) &&
    AP_HONORS_PATTERN.test(`${row.course ?? ""} ${row.topic} ${row.title}`)
  ) {
    level = "ap-honors";
  }

  const label =
    BROWSE_LEVELS.find((l) => l.id === level)?.label ?? (raw || null);
  return { level, label };
}

/** Real question count: guides via lib/questionCount (plus a
 *  row-level quiz only when the guide JSON has none, so the same
 *  quiz stored in both places is never double-counted); games via
 *  their real questions array. */
export function browseQuestionCountOf(row: BrowseRowLike): {
  questions: number;
  cards: number;
} {
  if (row.kind === "game") {
    const game = asRecord(row.game);
    return {
      questions: asArray(game?.questions).length,
      cards: asArray(game?.cards).length,
    };
  }
  const guide = asRecord(row.guide) ?? {};
  let total = countGuideQuestions(guide).total;
  if (!Array.isArray(guide.quiz) && Array.isArray(row.quiz)) {
    total += (row.quiz as unknown[]).filter((q) => {
      const rec = asRecord(q);
      return typeof rec?.question === "string" && rec.question.trim() !== "";
    }).length;
  }
  return { questions: total, cards: 0 };
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/**
 * Honest duration. Guides: the real studyHours session the guide
 * was built for when chosen; else a reading-time estimate from the
 * actual guide text at 200 wpm (GuideView's rate), labelled as a
 * read estimate. Games: studyHours when present, else the real
 * per-question timer × question count when a timer is set.
 */
export function browseDurationOf(row: BrowseRowLike): {
  minutes: number | null;
  label: string | null;
} {
  const guide = asRecord(row.guide);
  const studyHours = asString(guide?.studyHours) || undefined;
  const sessionMinutes = studyHoursMinutes(studyHours);
  if (sessionMinutes !== null) {
    return { minutes: sessionMinutes, label: studyHoursLabel(studyHours) };
  }
  if (row.kind === "game") {
    const game = asRecord(row.game);
    const perQuestion = game?.timedSecondsPerQuestion;
    const questions = asArray(game?.questions).length;
    if (
      typeof perQuestion === "number" &&
      perQuestion > 0 &&
      questions > 0
    ) {
      const minutes = Math.max(1, Math.round((perQuestion * questions) / 60));
      return { minutes, label: `≈${minutes} min to play` };
    }
    return { minutes: null, label: null };
  }
  const words =
    wordCount(asString(guide?.studyGuide)) +
    wordCount(asString(guide?.summary));
  if (words === 0) return { minutes: null, label: null };
  const minutes = Math.max(1, Math.ceil(words / 200));
  return { minutes, label: `≈${minutes} min read` };
}

/** Duration bucket boundaries: Quick Sprint <30, Medium 30–60
 *  inclusive, Deep Dive >60. (The spec's "1+ hours" and "30–60"
 *  overlap at exactly 60; 60 lands in Medium.) */
export function browseDurationBucket(
  minutes: number | null
): BrowseDurationId | null {
  if (minutes === null) return null;
  if (minutes < 30) return "quick";
  if (minutes <= 60) return "medium";
  return "deep";
}

function questionTextsFromGuide(guide: Record<string, unknown>): string[] {
  const texts: string[] = [];
  const pushQuestion = (q: unknown) => {
    const rec = asRecord(q);
    if (!rec) return;
    if (typeof rec.question === "string") texts.push(rec.question);
    for (const opt of asArray(rec.options)) {
      if (typeof opt === "string") texts.push(opt);
    }
  };
  for (const mod of asArray(guide.modules)) {
    const m = asRecord(mod);
    if (!m) continue;
    for (const group of asArray(m.practice)) {
      for (const p of asArray(asRecord(group)?.problems)) pushQuestion(p);
    }
    for (const q of asArray(asRecord(m.checkpoint)?.questions)) {
      pushQuestion(q);
    }
    for (const q of asArray(asRecord(m.quiz)?.questions)) pushQuestion(q);
  }
  for (const q of asArray(guide.quiz)) pushQuestion(q);
  for (const q of asArray(asRecord(guide.finalReview)?.questions)) {
    pushQuestion(q);
  }
  for (const q of asArray(guide.curveballQuestions)) pushQuestion(q);
  return texts;
}

/**
 * Prebuilt lowercase search text for one item: title, topic,
 * course, subject label, education level, creator name, key terms
 * + definitions, key concepts, and real question content (question
 * text + answer options). Built once when items load — typing then
 * matches against these strings, never re-walks the raw guide JSON
 * per keystroke. The full guide JSON is already loaded client-side
 * by listPublicGuides (select *), so question content needs no
 * extra fetch; only public items are ever in this list.
 */
export function browseSearchTextOf(
  row: BrowseRowLike,
  title: string,
  subjectLabel: string | null
): string {
  const guide = asRecord(row.guide) ?? {};
  const parts: string[] = [
    title,
    row.topic,
    row.course ?? "",
    row.author_name,
    row.education_level ?? "",
    subjectLabel ?? "",
    asString(guide.topicType),
  ];
  for (const term of asArray(guide.keyTerms)) {
    const rec = asRecord(term);
    if (rec) parts.push(asString(rec.term), asString(rec.definition));
  }
  for (const concept of asArray(guide.keyConcepts)) {
    if (typeof concept === "string") parts.push(concept);
  }
  if (row.kind === "game") {
    const game = asRecord(row.game);
    parts.push(asString(game?.title), asString(game?.gameDescription));
    for (const q of asArray(game?.questions)) {
      const rec = asRecord(q);
      if (!rec) continue;
      parts.push(asString(rec.question));
      for (const opt of asArray(rec.options)) {
        if (typeof opt === "string") parts.push(opt);
      }
    }
    for (const card of asArray(game?.cards)) {
      const rec = asRecord(card);
      if (rec) parts.push(asString(rec.front), asString(rec.back));
    }
  } else {
    parts.push(...questionTextsFromGuide(guide));
    if (!Array.isArray(guide.quiz) && Array.isArray(row.quiz)) {
      for (const q of row.quiz as unknown[]) {
        const rec = asRecord(q);
        if (rec) parts.push(asString(rec.question));
      }
    }
  }
  return parts.join("\n").toLowerCase();
}

/** Every whitespace-separated token must appear (substring,
 *  case-insensitive) in the item's search text. Empty query
 *  matches everything. */
export function browseMatchesQuery(searchText: string, query: string): boolean {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  return tokens.every((t) => searchText.includes(t));
}

export function browseMetaOf(
  row: BrowseRowLike,
  extras?: {
    creator?: BrowseCreatorMeta | null;
    favoriteCount?: number | null;
    likeCount?: number | null;
    viewCount?: number | null;
  }
): BrowseItemMeta {
  const guide = asRecord(row.guide);
  const title = browseTitleOf(row);
  const subject = browseSubjectOf(
    row.subject_tag,
    row.course,
    asString(guide?.topicType) || null
  );
  const subjectLabel =
    BROWSE_SUBJECTS.find((s) => s.id === subject)?.label ?? null;
  const { level, label: levelLabel } = browseLevelOf({
    education_level: row.education_level,
    course: row.course,
    topic: row.topic,
    title,
  });
  const { questions, cards } = browseQuestionCountOf(row);
  const duration = browseDurationOf(row);
  const publishedMs = Date.parse(row.published_at ?? row.created_at) || 0;
  return {
    id: row.id,
    title,
    subject,
    subjectLabel,
    level,
    levelLabel,
    contentType: row.kind,
    questionCount: questions,
    cardCount: cards,
    durationMinutes: duration.minutes,
    durationLabel: duration.label,
    favoriteCount: extras?.favoriteCount ?? null,
    likeCount: extras?.likeCount ?? null,
    viewCount: extras?.viewCount ?? null,
    creator: extras?.creator ?? null,
    searchText: browseSearchTextOf(row, title, subjectLabel),
    publishedMs,
  };
}

/** Level filter: "High School" also includes AP/Honors items (they
 *  are high-school guides); "AP / Honors" matches only those. */
function levelMatches(
  itemLevel: BrowseLevelId | null,
  wanted: BrowseLevelId
): boolean {
  if (wanted === "high") return itemLevel === "high" || itemLevel === "ap-honors";
  return itemLevel === wanted;
}

export function browseItemMatches(
  meta: BrowseItemMeta,
  c: BrowseCriteria
): boolean {
  if (!browseMatchesQuery(meta.searchText, c.query)) return false;
  if (c.subject !== "all" && meta.subject !== c.subject) return false;
  if (c.level !== "all" && !levelMatches(meta.level, c.level)) return false;
  if (c.contentType !== "all" && meta.contentType !== c.contentType) {
    return false;
  }
  if (
    c.duration !== "all" &&
    browseDurationBucket(meta.durationMinutes) !== c.duration
  ) {
    return false;
  }
  if (meta.questionCount < c.minQuestions) return false;
  if (c.verifiedOnly && meta.creator?.schoolVerified !== true) return false;
  return true;
}

/**
 * Filter + sort. Sorts: Most Recent (published date), Most
 * Questions (real count), Most Popular (real server-counted
 * favorites; items with no count sort last, ties break by recency).
 * There is deliberately no "Highest Rated": no per-guide rating
 * exists in the data, and inventing one is not an option.
 */
export function applyBrowseCriteria<T extends { meta: BrowseItemMeta }>(
  items: T[],
  c: BrowseCriteria
): T[] {
  const filtered = items.filter((i) => browseItemMatches(i.meta, c));
  const byRecent = (a: T, b: T) => b.meta.publishedMs - a.meta.publishedMs;
  switch (c.sort) {
    case "questions":
      filtered.sort(
        (a, b) => b.meta.questionCount - a.meta.questionCount || byRecent(a, b)
      );
      break;
    case "title":
      filtered.sort((a, b) => a.meta.title.localeCompare(b.meta.title) || byRecent(a, b));
      break;
    case "liked":
      filtered.sort(
        (a, b) => (b.meta.likeCount ?? -1) - (a.meta.likeCount ?? -1) || byRecent(a, b)
      );
      break;
    case "viewed":
      filtered.sort(
        (a, b) => (b.meta.viewCount ?? -1) - (a.meta.viewCount ?? -1) || byRecent(a, b)
      );
      break;
    case "popular":
      filtered.sort(
        (a, b) =>
          (b.meta.favoriteCount ?? -1) - (a.meta.favoriteCount ?? -1) ||
          byRecent(a, b)
      );
      break;
    default:
      filtered.sort(byRecent);
  }
  return filtered;
}
