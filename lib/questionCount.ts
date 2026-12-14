/**
 * Question-count floor for generated study guides (Dec 1–3 mega-spec).
 *
 * Every generated study guide must contain at least 20 questions in
 * total — practice problems + quiz questions + final-review questions +
 * curveball questions all count. The prompt in /api/generate states the
 * floor, the validation pass checks it with the helpers here, and a
 * guide that comes back short gets one repair attempt; if it is still
 * short, the UI says so honestly instead of pretending it is complete.
 *
 * This module is pure logic (no imports) so the counts can be unit
 * tested without a Next.js runtime.
 */

/** The floor: at least this many questions in every generated guide. */
export const MIN_GUIDE_QUESTIONS = 20;

/** The smallest shapes we need to count — a subset of GenerateResult. */
export type CountableQuestion = { question?: string };
export type CountablePracticeGroup = {
  problems?: CountableQuestion[];
};
export type CountableModule = {
  practice?: CountablePracticeGroup[];
  /**
   * The per-module mastery quiz lives in `checkpoint` (see
   * ModuleSchema — CheckpointSchema). `quiz` is kept for guides
   * whose top-up checkpoints were written there by the first
   * top-up pass (Dec 5, f0cd857) before this was fixed: those
   * questions are real and must still count, even though the UI
   * renders `checkpoint`. A module never has both in practice.
   */
  checkpoint?: { questions?: CountableQuestion[] };
  quiz?: { questions?: CountableQuestion[] };
};
export type CountableGuide = {
  modules?: CountableModule[];
  quiz?: CountableQuestion[];
  finalReview?: { questions?: CountableQuestion[] };
  curveballQuestions?: CountableQuestion[];
};

export type QuestionBreakdown = {
  /** Practice problems inside the modules. */
  practice: number;
  /** The per-module checkpoint quizzes (when present). */
  moduleQuiz: number;
  /** The standalone practice quiz (when requested). */
  quiz: number;
  /** The final review quiz (added by the enrichment pass). */
  finalReview: number;
  /** The two application / curveball questions. */
  curveball: number;
  total: number;
};

function countList(list: CountableQuestion[] | undefined): number {
  if (!Array.isArray(list)) return 0;
  return list.filter((q) => q && typeof q.question === "string" && q.question.trim().length > 0).length;
}

/** Count every question in a guide, broken down by where it lives. */
export function countGuideQuestions(guide: CountableGuide | null | undefined): QuestionBreakdown {
  const breakdown: QuestionBreakdown = {
    practice: 0,
    moduleQuiz: 0,
    quiz: 0,
    finalReview: 0,
    curveball: 0,
    total: 0,
  };
  if (!guide) return breakdown;
  for (const mod of guide.modules ?? []) {
    for (const group of mod.practice ?? []) {
      breakdown.practice += countList(group.problems);
    }
    // Section checkpoints are the module mastery quizzes — the
    // field is `checkpoint`, not `quiz` (Dec 5 live bug: this
    // counted `mod.quiz`, which the schema never has, so a guide
    // with 6 checkpoint questions showed 6 fewer than it really
    // had — the header said 13 while the guide held 16+, and the
    // server-side note said 7). Legacy `quiz` still counts too.
    breakdown.moduleQuiz += countList(mod.checkpoint?.questions);
    breakdown.moduleQuiz += countList(mod.quiz?.questions);
  }
  breakdown.quiz += countList(guide.quiz);
  breakdown.finalReview += countList(guide.finalReview?.questions);
  breakdown.curveball += countList(guide.curveballQuestions);
  breakdown.total =
    breakdown.practice +
    breakdown.moduleQuiz +
    breakdown.quiz +
    breakdown.finalReview +
    breakdown.curveball;
  return breakdown;
}

/** True when the guide meets the 20-question floor. */
export function meetsQuestionFloor(guide: CountableGuide | null | undefined): boolean {
  return countGuideQuestions(guide).total >= MIN_GUIDE_QUESTIONS;
}

/**
 * Curveball questions in a guide. Curveballs are open-ended,
 * try-it-yourself application problems: the student reveals the
 * answer instead of picking one, so they are never scored as
 * right or wrong — but they ARE real questions in the guide total,
 * and revealing the answer counts as attempting one.
 */
export function curveballQuestionTotal(
  guide: CountableGuide | null | undefined,
): number {
  return countGuideQuestions(guide).curveball;
}

/**
 * Questions with a checkable answer — everything in the canonical
 * total EXCEPT the curveballs. "X of N scored questions correct"
 * reads this, so a student who answers every scored question
 * right and tries both curveballs sees a full score, never a
 * permanent "2 wrong" that no amount of studying can fix. The
 * answered fraction still reads guideQuestionTotal() — curveball
 * attempts count there.
 */
export function scoredQuestionTotal(
  guide: CountableGuide | null | undefined,
): number {
  const breakdown = countGuideQuestions(guide);
  return breakdown.total - breakdown.curveball;
}

/**
 * THE total — the one number every "how many questions does this
 * guide have" display uses (Wave 19 Job A). The Dec 8 re-test
 * caught three different totals on one page (header 21, "Topics
 * to master" 26, "Practice questions 0/35"): the inline view,
 * GuideExtras and GuideView each summed a different subset —
 * practice + checkpoint + quiz here, plus final review there,
 * never the curveballs, raw `.length` instead of the filtered
 * count — and enrichment landing after first render grew the
 * live total silently on top. Every display now reads this
 * function, so the number can only change when the guide really
 * gains questions, and then the growth is named (see
 * describeQuestionGrowth), never silent.
 */
export function guideQuestionTotal(
  guide: CountableGuide | null | undefined,
): number {
  return countGuideQuestions(guide).total;
}

/**
 * Name what grew between two breakdowns of the same guide, for
 * the honest growth note shown when the count rises after first
 * render (Wave 19 Job A): e.g. "+5 final-review questions" when
 * the finishing sections land, "+3 practice questions" when a
 * top-up lands. Null when nothing grew. Only growth is named —
 * a count never shrinks on screen, so a shrink is not papered
 * over here either (it cannot happen through enrichment or
 * top-up, which only add).
 */
export function describeQuestionGrowth(
  before: QuestionBreakdown,
  after: QuestionBreakdown,
): string | null {
  const parts: string[] = [];
  const add = (n: number, label: string) => {
    if (n > 0) parts.push(`+${n} ${label}`);
  };
  add(after.practice - before.practice, "practice questions");
  add(after.moduleQuiz - before.moduleQuiz, "checkpoint questions");
  add(after.quiz - before.quiz, "quiz questions");
  add(after.finalReview - before.finalReview, "final-review questions");
  add(after.curveball - before.curveball, "curveball questions");
  return parts.length > 0 ? parts.join(", ") : null;
}

/** How many more questions the guide needs to reach the floor (0 when it meets it). */
export function missingQuestionCount(guide: CountableGuide | null | undefined): number {
  return Math.max(0, MIN_GUIDE_QUESTIONS - countGuideQuestions(guide).total);
}

/**
 * Honest label for a guide that is below the floor — states the real
 * count and the floor, so the student is never told a thin guide is
 * complete. Returns null when the guide meets the floor.
 */
export function questionFloorNote(
  guide: CountableGuide | null | undefined,
  autoGradeable?: number
): string | null {
  const { total } = countGuideQuestions(guide);
  if (total >= MIN_GUIDE_QUESTIONS) {
    // Wave 35 Job A — 20 total with fewer than 20 auto-gradeable
    // MCQs is still incomplete: its final test cannot start.
    if (typeof autoGradeable === "number" && autoGradeable < MIN_GUIDE_QUESTIONS) {
      return (
        `This guide has ${total} questions but only ${autoGradeable} rubric-gradeable open-ended ` +
        `free-response questions — a full final test needs ${MIN_GUIDE_QUESTIONS}. ` +
        `Use "Generate more questions" to add more.`
      );
    }
    return null;
  }
  return (
    `This guide has ${total} question${total === 1 ? "" : "s"} — below the ` +
    `${MIN_GUIDE_QUESTIONS}-question floor for a complete study guide. ` +
    `Use "Generate more practice" on any concept to add questions.`
  );
}

/**
 * Prompt text for /api/generate: states the floor in the same words the
 * validator checks, so the model and the checker agree on what counts.
 */
export function questionFloorPrompt(): string {
  return (
    `QUESTION FLOOR — this guide must contain at least ${MIN_GUIDE_QUESTIONS} questions in total, ` +
    `counting every practice problem in the modules, every quiz question, and the 2 curveball ` +
    `application questions — and at least ${MIN_GUIDE_QUESTIONS} of them must be rubric-gradeable ` +
    `open-ended multi-step free-response questions (model answer + step rubric, NO options, never True/False, at least 70% scenario/data), ` +
    `because the Graded Final Test is built from those. ` +
    `A guide with fewer than ${MIN_GUIDE_QUESTIONS} questions is incomplete: ` +
    `if the material is thin, add more practice problems per concept (two per concept is the ` +
    `minimum) rather than stopping short. Never pad with repeated or near-duplicate questions — ` +
    `each question must test something different.`
  );
}
