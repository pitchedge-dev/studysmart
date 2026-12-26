import { SUBJECT_TAGS, type SubjectTag } from "./subjectClassifier";
import type { AgeTierId } from "./ageTier";

/** Wave 66 — onboarding personalization quiz (idea #9, approved
 *  Dec 26): three questions right after signup — grade band,
 *  subjects (multi-select), goal — saved to the account
 *  (profiles.personalization, migration 0093) with a localStorage
 *  fallback. The homepage, Browse and Your Path then reorder
 *  around the student's own subjects and goal.
 *
 *  Standing rule respected: generation fields are NOT pre-selected,
 *  so the quiz never prefills the generator's education-level (or
 *  any) field — personalization changes ordering, shortcuts and
 *  copy only. The grade band does sync profiles.age_tier, the
 *  existing account-level tier the prompts already read. */

export type PersonalizationGoal =
  | "better-grades" | "test-prep" | "homework-help" | "just-for-fun";

export interface Personalization {
  gradeBand: AgeTierId;
  subjects: SubjectTag[];
  goal: PersonalizationGoal;
  updatedAt: string;
}

export const GRADE_BANDS: {
  id: AgeTierId; label: string; blurb: string;
}[] = [
  { id: "early-elementary", label: "Grades K–2", blurb: "Early elementary" },
  { id: "upper-elementary", label: "Grades 3–5", blurb: "Upper elementary" },
  { id: "middle", label: "Grades 6–8", blurb: "Middle school" },
  { id: "high", label: "Grades 9–12", blurb: "High school" },
  { id: "college-adult", label: "College / adult", blurb: "Beyond school" },
];

export const PERSONALIZATION_GOALS: {
  id: PersonalizationGoal; label: string; blurb: string;
}[] = [
  { id: "better-grades", label: "Better grades",
    blurb: "Understand my classes and raise my marks." },
  { id: "test-prep", label: "Test prep",
    blurb: "A test, quiz or exam is coming up." },
  { id: "homework-help", label: "Homework help",
    blurb: "Get unstuck on tonight's homework, hint by hint." },
  { id: "just-for-fun", label: "Just for fun",
    blurb: "Learn things I'm curious about, no pressure." },
];

export const PERSONALIZATION_STORAGE_KEY = "studysmart-personalization-v1";
export const PERSONALIZATION_DISMISS_KEY = "studysmart-personalization-dismissals-v1";
export const PERSONALIZATION_OPEN_EVENT = "personalization-open";
export const PERSONALIZATION_CHANGED_EVENT = "personalization-changed";
/** Auto-offer stops forever after this many dismissals. */
export const PERSONALIZATION_MAX_DISMISSALS = 2;

export function isGradeBand(v: unknown): v is AgeTierId {
  return GRADE_BANDS.some((g) => g.id === v);
}
export function isPersonalizationGoal(v: unknown): v is PersonalizationGoal {
  return PERSONALIZATION_GOALS.some((g) => g.id === v);
}
export function isSubjectTag(v: unknown): v is SubjectTag {
  return (SUBJECT_TAGS as readonly string[]).includes(v as string);
}

/** Validate untrusted JSON (localStorage / Supabase jsonb). */
export function parsePersonalization(v: unknown): Personalization | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!isGradeBand(o.gradeBand)) return null;
  if (!isPersonalizationGoal(o.goal)) return null;
  const subjects = Array.isArray(o.subjects)
    ? [...new Set(o.subjects.filter(isSubjectTag))]
    : [];
  if (subjects.length === 0) return null;
  return {
    gradeBand: o.gradeBand,
    subjects,
    goal: o.goal,
    updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : "",
  };
}

export function subjectShortLabel(s: SubjectTag): string {
  return s
    .replace("History & Social Studies", "History")
    .replace("English & Literature", "English")
    .replace("Foreign Languages", "Languages")
    .replace("Computer Science", "Coding")
    .replace("Music & Arts", "Music")
    .replace("Test Prep / SSAT", "Test Prep");
}

/** Stable reorder: items in the student's subjects first (in the
 *  order they picked them), everything else keeps its order. */
export function orderByPersonalSubjects<T>(
  items: readonly T[],
  subjectOf: (item: T) => SubjectTag | null | undefined,
  subjects: readonly SubjectTag[]
): T[] {
  if (subjects.length === 0) return [...items];
  const rank = new Map(subjects.map((s, i) => [s, i]));
  return items
    .map((item, i) => ({ item, i, r: rank.get(subjectOf(item) as SubjectTag) }))
    .sort((a, b) => {
      if (a.r !== undefined && b.r !== undefined) return a.r - b.r || a.i - b.i;
      if (a.r !== undefined) return -1;
      if (b.r !== undefined) return 1;
      return a.i - b.i;
    })
    .map((x) => x.item);
}

/** Homepage feature tiles reordered by goal, with a subject boost:
 *  Music students see Music Studio early, test-prep students see
 *  Battle Arena first, homework students see Homework Help first. */
const GOAL_TILE_PRIORITY: Record<PersonalizationGoal, string[]> = {
  "better-grades": ["Study Guides", "Homework Help", "Battle Arena", "Music Studio"],
  "test-prep": ["Battle Arena", "Study Guides", "Homework Help", "Music Studio"],
  "homework-help": ["Homework Help", "Study Guides", "Battle Arena", "Music Studio"],
  "just-for-fun": ["Battle Arena", "Music Studio", "My Pet", "Study Guides"],
};
const SUBJECT_TILE_BOOST: Partial<Record<SubjectTag, string>> = {
  "Music & Arts": "Music Studio",
  "Test Prep / SSAT": "Battle Arena",
  "Computer Science": "Study Guides",
};

export function orderHeroTiles<T extends { label: string }>(
  tiles: readonly T[],
  p: Personalization | null
): T[] {
  if (!p) return [...tiles];
  const priority = [...GOAL_TILE_PRIORITY[p.goal]];
  for (const s of p.subjects) {
    const boost = SUBJECT_TILE_BOOST[s];
    if (boost && !priority.includes(boost)) priority.unshift(boost);
    else if (boost) {
      priority.splice(priority.indexOf(boost), 1);
      priority.unshift(boost);
    }
  }
  const rank = new Map(priority.map((label, i) => [label, i]));
  return tiles
    .map((t, i) => ({ t, i, r: rank.get(t.label) }))
    .sort((a, b) => {
      if (a.r !== undefined && b.r !== undefined) return a.r - b.r;
      if (a.r !== undefined) return -1;
      if (b.r !== undefined) return 1;
      return a.i - b.i;
    })
    .map((x) => x.t);
}

/** SubjectTag → Browse chip id (lib/browseSearch BROWSE_SUBJECTS). */
export const BROWSE_ID_BY_SUBJECT: Partial<Record<SubjectTag, string>> = {
  Math: "math",
  Science: "science",
  "History & Social Studies": "history",
  "English & Literature": "english",
  "Foreign Languages": "foreign-languages",
  "Computer Science": "computer-science",
  "Music & Arts": "music-arts",
  // "Test Prep / SSAT" has no Browse shelf — omitted on purpose.
};

export function orderBrowseSubjectIds<T extends { id: string }>(
  subjects: readonly T[],
  p: Personalization | null
): T[] {
  if (!p) return [...subjects];
  const wanted = p.subjects
    .map((s) => BROWSE_ID_BY_SUBJECT[s])
    .filter((id): id is string => Boolean(id));
  const rank = new Map(wanted.map((id, i) => [id, i]));
  return subjects
    .map((s, i) => ({ s, i, r: rank.get(s.id) }))
    .sort((a, b) => {
      if (a.r !== undefined && b.r !== undefined) return a.r - b.r;
      if (a.r !== undefined) return -1;
      if (b.r !== undefined) return 1;
      return a.i - b.i;
    })
    .map((x) => x.s);
}

/** Your Path empty-state copy that speaks to the student's goal. */
export function yourPathEmptyCopy(p: Personalization | null): {
  title: string; body: string; cta: string;
} {
  if (!p) {
    return {
      title: "Your map starts with your first answers.",
      body: "Make a study guide and answer its questions — mastered, weak, and next-up concepts will appear here as subject lanes, built only from your real answers.",
      cta: "Make my first guide",
    };
  }
  const first = subjectShortLabel(p.subjects[0]);
  const byGoal: Record<PersonalizationGoal, { title: string; body: string }> = {
    "better-grades": {
      title: `Your path to better ${first} grades starts here.`,
      body: `Make a ${first} guide and answer its questions — this map will show exactly which concepts are mastered, which are costing you marks, and what to fix next.`,
    },
    "test-prep": {
      title: `Test prep, mapped: start with ${first}.`,
      body: `Answer questions in a ${first} guide or Battle Arena game — weak concepts surface here first, so you revise what the test will actually catch.`,
    },
    "homework-help": {
      title: `Homework gets easier from your first ${first} answers.`,
      body: `Work through a ${first} guide's questions — the concepts you miss land here, so tonight's homework starts from what you already know.`,
    },
    "just-for-fun": {
      title: `Curious about ${first}? Your map starts here.`,
      body: `Make a ${first} guide on anything that interests you and answer its questions — your mastered concepts grow into subject lanes here.`,
    },
  };
  return { ...byGoal[p.goal], cta: `Make a ${first} guide` };
}

/** Auto-offer gate: signed-in (new signup or current account),
 *  no answers yet, fewer than 2 dismissals, nothing else open
 *  (welcome walkthrough / newsletter / auth / a test in progress
 *  all set `blocked` — one popup at a time, never during tests). */
export function shouldOfferPersonalization(input: {
  signedIn: boolean;
  hasAnswers: boolean;
  dismissals: number;
  blocked: boolean;
}): boolean {
  return (
    input.signedIn &&
    !input.hasAnswers &&
    input.dismissals < PERSONALIZATION_MAX_DISMISSALS &&
    !input.blocked
  );
}
