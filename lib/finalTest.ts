/**
 * Graded Final Test — scoring (Dec 1–3 mega-spec, item 7).
 *
 * The final test lives on its own page (/final-test/[id]): timed,
 * multiple-choice + show-your-work questions, auto-graded. This module
 * is the pure scoring half: letter grades, the breakdown, and the
 * sampling that picks the test's questions from a guide. The page
 * itself (timing, rendering, show-work capture) lives in
 * app/final-test/[id]/page.tsx.
 *
 * Pure logic; the one import is the shared worksheet answer-key
 * repair (lib/worksheet.ts checkWorksheetArithmetic), itself
 * pure — the final test must use the same corrected key as the
 * worksheet (Wave 32 Job C, see pickFinalTestQuestions).
 * Unit tested in lib/batch1.test.ts, lib/w32-job-c.test.ts,
 * lib/w34-job-d.test.ts, lib/w35-job-a.test.ts and
 * lib/w36-job-a.test.ts.
 */

import { checkWorksheetArithmetic } from "./worksheet";
import { countGuideQuestions, MIN_GUIDE_QUESTIONS } from "./questionCount";

// ---------------------------------------------------------------------------
// Test-length scaling (Wave 34 Job D, Dec 10 2026; formula
// CORRECTED by the user Dec 11 2026, Wave 36 Job A).
//
// The user reported a test must actually be a test: a generated
// test was coming back with 5 questions. The Graded Final Test
// sampled from its guide with a FIXED cap of 20 and no regard for
// how many topics the guide covers — and when the guide held few
// auto-gradeable questions it served the short test anyway, with
// only a warning under 10 questions.
//
// Wave 34 sized tests clamp(topics * 8, 20, 60) — 7 topics -> 56.
// The user corrected the CUMULATIVE (multi-topic) pattern on
// Dec 11: 2 topics -> 15 questions, 3 -> 25, 4 -> 35, continuing
// to ten. That is:
//   questions = 10 * topics - 5
//   2 -> 15, 3 -> 25, 4 -> 35, 5 -> 45, 6 -> 55,
//   7 -> 65, 8 -> 75, 9 -> 85, 10 -> 95
// Cumulative tests are capped at 10 topics / 95 questions: the
// Mega-Merge UI and /api/mega-merge state the 10-guide limit
// plainly, and the builders below take at most the first 10
// guides rather than silently sizing a different test.
//
// A topic is a GUIDE. A single guide is a single topic and its
// Graded Final Test is exactly 20 questions — never the 5 the
// raw formula would give for 1 topic, and never more because
// the guide happens to have several modules (Wave 37 Job A:
// a 3-module Volcanoes guide was promised as a "25-question"
// test while 20 were served; modules are subtopics that spread
// coverage, they do not resize a single-topic test). Only a
// cumulative test over several guides grows by the formula.
// Pinned in lib/w36-job-a.test.ts and lib/w37-job-a.test.ts.
// ---------------------------------------------------------------------------

/** A single-guide test is never shorter than this — the same
 *  floor as the guide itself. (A 2-topic cumulative test is 15
 *  by the user's formula; see cumulativeTestQuestionCount.) */
export const MIN_FINAL_TEST_QUESTIONS = 20;
/** No test grows past this: 10 topics * 10 - 5. */
export const MAX_FINAL_TEST_QUESTIONS = 95;
/** A cumulative test covers at most this many topics/guides. */
export const MAX_CUMULATIVE_TOPICS = 10;
/** The formula's per-topic step: questions = 10 * topics - 5. */
export const TEST_QUESTIONS_PER_TOPIC = 10;
/** The formula's offset: questions = 10 * topics - 5. */
export const TEST_QUESTION_OFFSET = 5;

/**
 * How many questions a CUMULATIVE test on `topicCount` topics
 * should have: 10 * topics - 5, capped at 10 topics / 95
 * questions (2 -> 15, 3 -> 25, 7 -> 65, 10 -> 95, 11+ -> 95).
 * Fewer than 2 topics is not a cumulative test — it gets the
 * single-topic 20, never the raw formula's 5. A fractional or
 * negative count is floored to a whole number first.
 */
export function cumulativeTestQuestionCount(topicCount: number): number {
  const topics = Math.max(0, Math.floor(topicCount) || 0);
  if (topics < 2) return MIN_FINAL_TEST_QUESTIONS;
  return (
    Math.min(topics, MAX_CUMULATIVE_TOPICS) * TEST_QUESTIONS_PER_TOPIC -
    TEST_QUESTION_OFFSET
  );
}

/**
 * How many questions a test over `topicCount` topics (guides)
 * should have. This is the cumulative formula itself: a single
 * topic is exactly 20, 2 topics are exactly 15, then
 * 10 * topics - 5 up to the 10-topic / 95 cap. (Wave 37 Job A:
 * this used to floor the 2-topic case at 20 and call a guide's
 * MODULES its topics, so a 3-module single-topic guide was
 * promised 25 questions; modules never resize a test.)
 */
export function testQuestionCountForTopics(topicCount: number): number {
  return cumulativeTestQuestionCount(topicCount);
}

/** How many modules a guide has. Modules spread a single-topic
 *  test's coverage; they are NOT topics and never size a test. */
export function countGuideModules(
  guide: { modules?: unknown[] } | null | undefined
): number {
  return Array.isArray(guide?.modules) ? guide.modules.length : 0;
}

/** @deprecated Modules are not topics (Wave 37 Job A) — this
 *  counts modules; use countGuideModules, and never size a test
 *  from it. Kept only so older imports keep compiling. */
export function countGuideTopics(
  guide: { modules?: unknown[] } | null | undefined
): number {
  return countGuideModules(guide);
}

/**
 * The target question count for a test drawn from this ONE
 * guide: exactly 20, whatever its module count. Every surface
 * that promises a single-topic count (FinalTestCard, the
 * /final-test page, the top-up route's default) reads this, so
 * they all promise the same 20 the page serves.
 */
export function finalTestTargetCount(
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  guide?: { modules?: unknown[] } | null | undefined
): number {
  return MIN_FINAL_TEST_QUESTIONS;
}

export type FinalTestShortfall = {
  /** Questions the test should have (20 for one guide). */
  target: number;
  /** Auto-gradeable questions the guide can actually supply. */
  available: number;
  /** target - available (0 when the guide covers the target). */
  shortfall: number;
  /** available >= 20 — below this the page refuses to start a test. */
  meetsMinimum: boolean;
  /** available >= target. */
  meetsTarget: boolean;
};

/**
 * Measure a guide against its test target (exactly 20 for one
 * guide): sample the pool the test would draw from (up to
 * `target`) and report the gap. The page uses this to decide:
 * below the 20-question minimum it shows an honest error and
 * never starts a test. Never a silent 5-question "test", and
 * never a silently shorter one either.
 */
export function assessFinalTestShortfall(
  guide: Parameters<typeof pickFinalTestQuestions>[0],
  target: number = finalTestTargetCount(guide)
): FinalTestShortfall {
  const available = pickFinalTestQuestions(guide, target).length;
  return {
    target,
    available,
    shortfall: Math.max(0, target - available),
    meetsMinimum: available >= MIN_FINAL_TEST_QUESTIONS,
    meetsTarget: available >= target,
  };
}

/** Letter grade from a percentage. Standard 10-point scale. */
export function letterGrade(pct: number): string {
  if (pct >= 90) return "A";
  if (pct >= 80) return "B";
  if (pct >= 70) return "C";
  if (pct >= 60) return "D";
  return "F";
}

export type FinalTestScore = {
  /** Multiple-choice questions answered. */
  mcqTotal: number;
  mcqCorrect: number;
  /** Show-your-work questions submitted (counted as attempted, not auto-scored). */
  showWorkTotal: number;
  showWorkSubmitted: number;
  /** Overall percentage across the auto-graded (MCQ) questions. */
  scorePct: number;
  letter: string;
  /** Pass is 70% — the same bar as a C. */
  passed: boolean;
  /** Plain-language summary for the results screen. */
  summary: string;
};

/**
 * Grade a finished test. Show-your-work answers are NOT auto-scored
 * (an auto-grader cannot honestly judge working) — they count as
 * submitted work shown in the breakdown, and the letter grade comes
 * from the auto-graded questions only. The summary says this plainly
 * so a student never mistakes a submitted answer for a correct one.
 */
export function gradeFinalTest(args: {
  mcqTotal: number;
  mcqCorrect: number;
  showWorkTotal: number;
  showWorkSubmitted: number;
}): FinalTestScore {
  const { mcqTotal, mcqCorrect, showWorkTotal, showWorkSubmitted } = args;
  const scorePct = mcqTotal > 0 ? Math.round((mcqCorrect / mcqTotal) * 100) : 0;
  const letter = letterGrade(scorePct);
  const passed = scorePct >= 70;
  const showWorkNote =
    showWorkTotal > 0
      ? ` You submitted ${showWorkSubmitted} of ${showWorkTotal} show-your-work answer${showWorkTotal === 1 ? "" : "s"} — those aren't auto-graded; check them against the worked solutions.`
      : "";
  return {
    mcqTotal,
    mcqCorrect,
    showWorkTotal,
    showWorkSubmitted,
    scorePct,
    letter,
    passed,
    summary:
      `You scored ${mcqCorrect} out of ${mcqTotal} on the auto-graded questions (${scorePct}%, grade ${letter}).` +
      showWorkNote,
  };
}

export type FinalTestQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation?: string;
  source: string;
  /**
   * Wave 33 Job F — the worksheet repair's verdict on this
   * question's key, same vocabulary as WorksheetQuestion.keyNote
   * (lib/worksheet.ts): "repaired" when the key was corrected to
   * match its own working, "mismatch" when the working and the key
   * still disagree. The results screen renders the "(corrected to
   * match the working)" note next to the corrected value when this
   * is "repaired" — the Dec 10 re-test saw the corrected 1,800 m³
   * with no note, because pickFinalTestQuestions used the repaired
   * key but discarded the repair status. Never set during the
   * test itself: the note next to an option would leak the answer.
   */
  keyNote?: "repaired" | "mismatch";
};

type TestQuestionSource = {
  question?: string;
  options?: string[];
  correctAnswer?: string;
  answer?: string;
  explanation?: string;
};

/**
 * Pick the final test's questions from a guide: spread evenly across
 * the modules (so the test covers the whole guide, not just module 1),
 * preferring multiple-choice questions with options, and topping up
 * with the quiz / final review / curveball questions.
 *
 * When `count` is omitted it is the single-topic target from
 * finalTestTargetCount: exactly 20 for one guide, however many
 * modules it has (Wave 37 Job A), and never 5. Returns fewer when the guide
 * has fewer — never invents a question to fill the test. The
 * caller (app/final-test/[id]/page.tsx) tops the guide up via
 * /api/final-test-topup when the pool is short, and refuses to
 * start a test below the 20-question minimum — see
 * assessFinalTestShortfall.
 *
 * Wave 32 Job C — the sampled key is the guide's model-written
 * correctAnswer run through the SAME repair the worksheet uses
 * (lib/worksheet.ts checkWorksheetArithmetic): a key can
 * contradict its own working (Dec 10 re-test, Water Cycle Q6:
 * key "900 m³" while the working computes 60,000 m² × 0.060 =
 * 3,600 m³ and 50% runoff = 1,800 m³ — the worksheet served
 * "1,800 m³ (corrected to match the working)" while the final
 * test graded against the stale 900). A repaired key is used
 * only when it is one of the options; when the effective key
 * matches no option the question cannot be auto-graded honestly
 * and is skipped, never guessed at.
 */
export function pickFinalTestQuestions(
  guide: {
    modules?: Array<{
      title?: string;
      practice?: Array<{ problems?: TestQuestionSource[] }>;
      checkpoint?: { questions?: TestQuestionSource[] };
      quiz?: { questions?: TestQuestionSource[] };
    }>;
    quiz?: TestQuestionSource[];
    finalReview?: { questions?: TestQuestionSource[] };
    curveballQuestions?: TestQuestionSource[];
  },
  count?: number
): FinalTestQuestion[] {
  // No count passed means the single-topic target (exactly 20;
  // see finalTestTargetCount above). Cumulative callers pass
  // their formula count explicitly via the cumulative picker.
  const wanted = count ?? finalTestTargetCount(guide);
  const pool: FinalTestQuestion[] = [];
  const seen = new Set<string>();
  const push = (q: TestQuestionSource | undefined, source: string) => {
    if (!q) return;
    const text = (q.question ?? "").trim();
    if (!text || seen.has(text.toLowerCase())) return;
    const options = Array.isArray(q.options) ? q.options.filter((o) => typeof o === "string" && o.trim()) : [];
    const rawAnswer = (q.correctAnswer ?? q.answer ?? "").trim();
    if (!rawAnswer) return;
    // Wave 32 Job C — same corrected key as the worksheet (see
    // above): repair the guide's key against its own working,
    // and grade against the repaired key when it is an option.
    // Wave 33 Job F — carry the repair's verdict on the question
    // (keyNote) so the results screen can show the "(corrected to
    // match the working)" note next to the corrected value.
    const repair = checkWorksheetArithmetic(rawAnswer, q.explanation?.trim() || undefined);
    const answer = repair.status === "repaired" && repair.repairedAnswer ? repair.repairedAnswer : rawAnswer;
    // Only multiple-choice questions with a matching answer can be
    // auto-graded — anything else is skipped, never guessed at.
    if (options.length < 2 || !options.includes(answer)) return;
    seen.add(text.toLowerCase());
    pool.push({
      question: text,
      options,
      correctAnswer: answer,
      explanation: q.explanation?.trim() || undefined,
      source,
      keyNote:
        repair.status === "repaired"
          ? "repaired"
          : repair.status === "mismatch"
            ? "mismatch"
            : undefined,
    });
  };
  // Spread across modules first: one pass over every module in order.
  const modules = guide.modules ?? [];
  // Wave 35 Job A — checkpoint questions are part of the pool.
  // They are the module mastery MCQs (CheckpointSchema, 5-10 per
  // module) and countGuideQuestions has always counted them, but
  // this sampler read only the legacy `quiz` field, so a guide
  // could hold 20+ counted questions yet offer the final test
  // only 11-19 auto-gradeable ones (Dec 10-11 re-test: three
  // guides refused). Interleave one checkpoint/legacy-quiz
  // question per module per round, like practice, so coverage
  // stays spread across modules instead of front-loading module 1.
  const modulePools = modules.map((mod) => ({
    label: mod.title ? `Module: ${mod.title}` : "Module practice",
    problems: (mod.practice ?? []).flatMap((g) => g.problems ?? []),
    checks: [...(mod.checkpoint?.questions ?? []), ...(mod.quiz?.questions ?? [])],
  }));
  const maxRounds = Math.max(
    1,
    ...modulePools.map((m) => Math.max(m.problems.length, m.checks.length))
  );
  for (let round = 0; round < maxRounds; round++) {
    for (const mod of modulePools) {
      push(mod.problems[round], mod.label);
      push(mod.checks[round], mod.label);
    }
  }
  for (const q of guide.quiz ?? []) push(q, "Practice quiz");
  for (const q of guide.finalReview?.questions ?? []) push(q, "Final review");
  for (const q of guide.curveballQuestions ?? []) push(q, "Curveball");
  return pool.slice(0, wanted);
}


// ---------------------------------------------------------------------------
// Auto-gradeable pool accounting (Wave 35 Job A, Dec 11 2026).
//
// ROOT CAUSE of "no guide could produce a 20-question test": every
// top-up path measured the guide's TOTAL question count
// (countGuideQuestions — short-answer practice, curveballs and
// final-review all count) and stopped at 20 total, while the final
// test can only use auto-gradeable MCQs (options + matching key).
// A 22-question guide with 11 MCQs therefore "met the floor", the
// final-test top-up route returned it unchanged with
// reachedTarget: true, and the "Try generating more questions"
// button looked like a no-op. The helpers below measure the pool
// the test actually draws from, so generation, the client top-up,
// /api/more-practice and /api/final-test-topup all enforce the
// SAME floor: at least 20 auto-gradeable questions (and at least
// 20 total), topping up with fresh MCQs until both hold.
// ---------------------------------------------------------------------------

export type GuideForFinalTest = Parameters<typeof pickFinalTestQuestions>[0];

/** Every auto-gradeable question the guide can supply (uncapped). */
export function countAutoGradeableQuestions(
  guide: GuideForFinalTest | null | undefined
): number {
  if (!guide) return 0;
  return pickFinalTestQuestions(guide, Number.MAX_SAFE_INTEGER).length;
}

/** How many fresh MCQs the guide needs to reach `target`
 *  auto-gradeable questions (default: the 20-question test floor). */
export function missingAutoGradeableQuestions(
  guide: GuideForFinalTest | null | undefined,
  target: number = MIN_FINAL_TEST_QUESTIONS
): number {
  return Math.max(0, Math.floor(target) - countAutoGradeableQuestions(guide));
}

/**
 * How many fresh MCQ top-up questions a guide needs before it is
 * complete: enough to reach BOTH the 20-question guide floor
 * (total) and the 20 auto-gradeable questions a single-topic
 * final test needs. Top-up questions are always MCQs, so each one
 * raises both counts — the shortfall is the larger of the two
 * gaps, never their sum. 0 means the guide can already produce a
 * full 20-question test.
 */
export function missingGuideQuestionsForTest(
  guide: (GuideForFinalTest & Parameters<typeof countGuideQuestions>[0]) | null | undefined
): number {
  if (!guide) return MIN_GUIDE_QUESTIONS;
  const totalGap = Math.max(0, MIN_GUIDE_QUESTIONS - countGuideQuestions(guide).total);
  return Math.max(totalGap, missingAutoGradeableQuestions(guide));
}

// ---------------------------------------------------------------------------
// Cumulative (Mega-Merge) final test (Wave 35 Job A; sizing
// corrected Wave 36 Job A).
//
// The old Mega-Merge pooled question STRINGS guide-by-guide and
// stopped at 50, so a 7-guide merge served Q1-18 from guide 1,
// Q19-36 from guide 2, Q37-50 from guide 3 and nothing from the
// other four — as an unanswerable inline list. A cumulative test
// now draws auto-gradeable questions ROUND-ROBIN across every
// selected guide (one per guide per round, de-duplicated, so
// counts per guide differ by at most one while pools last:
// 15 across 2 guides is 8 + 7, 25 across 3 is 9 + 8 + 8), sized
// by the user's formula 10 * topics - 5 (topics = guides:
// 2 -> 15, 3 -> 25, 7 -> 65, 10 -> 95), capped at 10 topics,
// and opens on the dedicated /final-test page like any other
// test. More than 10 guides: only the first 10 are used — the
// UI and API state that limit plainly before this point, so a
// different count is never built silently.
// ---------------------------------------------------------------------------

export type CumulativeGuideInput = {
  title: string;
  guide: GuideForFinalTest;
};

/**
 * Pick a cumulative test's questions round-robin across guides:
 * round 1 takes each guide's first unused question in pick order,
 * round 2 the second, and so on, so every guide is represented
 * before any guide contributes twice (guides with thin pools drop
 * out of later rounds; the others keep filling). Each question's
 * source is its guide's title. Returns fewer than the target only
 * when the guides genuinely hold fewer auto-gradeable questions —
 * never invents one.
 */
export function pickCumulativeFinalTestQuestions(
  guides: CumulativeGuideInput[],
  count?: number
): FinalTestQuestion[] {
  const capped = guides.slice(0, MAX_CUMULATIVE_TOPICS);
  const wanted = count ?? cumulativeTestQuestionCount(capped.length);
  const pools = capped.map((g) =>
    pickFinalTestQuestions(g.guide, Number.MAX_SAFE_INTEGER).map((q) => ({
      ...q,
      source: g.title,
    }))
  );
  const out: FinalTestQuestion[] = [];
  const seen = new Set<string>();
  const maxRounds = Math.max(0, ...pools.map((pool) => pool.length));
  for (let round = 0; round < maxRounds && out.length < wanted; round++) {
    for (const pool of pools) {
      if (out.length >= wanted) break;
      const q = pool[round];
      if (!q) continue;
      const key = q.question.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(q);
    }
  }
  return out;
}

export type CumulativeTestPayload = {
  title: string;
  /** The merged guides' titles, in pick order. */
  topics: string[];
  /** Formula target for this many topics (10 * topics - 5,
   *  2 -> 15 … 10 -> 95). */
  target: number;
  questions: FinalTestQuestion[];
};

/** Build the payload the /final-test page loads for a Mega-Merge.
 *  At most the first MAX_CUMULATIVE_TOPICS (10) guides are used. */
export function buildCumulativeTest(guides: CumulativeGuideInput[]): CumulativeTestPayload {
  const capped = guides.slice(0, MAX_CUMULATIVE_TOPICS);
  const topics = capped.map((g) => g.title);
  const target = cumulativeTestQuestionCount(capped.length);
  return {
    title: `Cumulative final — ${topics.join(" · ")}`,
    topics,
    target,
    questions: exactCumulativeQuestions(
      pickCumulativeFinalTestQuestions(capped),
      target
    ),
  };
}

/**
 * The exact questions a cumulative test may serve: de-duplicated
 * by normalised text and cut to the formula target. Wave 37
 * Job A root cause of "2 guides produced 20, not 15": a payload
 * stashed under the old sizing (2 topics -> 20) had its TARGET
 * recomputed to 15 on read, but its 20 questions were served
 * untouched. Every stash/read/serve path now runs through here,
 * so the served count can never exceed the promised count.
 */
export function exactCumulativeQuestions(
  questions: FinalTestQuestion[],
  target: number
): FinalTestQuestion[] {
  const seen = new Set<string>();
  const out: FinalTestQuestion[] = [];
  for (const q of questions) {
    if (out.length >= target) break;
    const key = q.question.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(q);
  }
  return out;
}

/** Most fresh questions one guide is asked to generate in one
 *  cumulative top-up pass. Small asks land reliably (the route
 *  batches at 6); the caller re-plans between passes. */
export const CUMULATIVE_TOPUP_PER_GUIDE_PER_PASS = 3;
/** Bounded cumulative top-up passes before an honest refusal. */
export const CUMULATIVE_TOPUP_MAX_PASSES = 5;

/**
 * Plan one cumulative top-up pass (Wave 37 Job A).
 *
 * `poolCounts[i]` is guide i's auto-gradeable pool,
 * `uniqueAvailable` is how many UNIQUE questions the merged
 * draw can actually supply right now, and `target` is the
 * formula count. Returns, per guide, how many FRESH questions
 * to generate for it this pass.
 *
 * The old Mega-Merge only topped up guides below the 20 floor,
 * once, to 20: a 7-guide merge whose pools were each >= 20 but
 * overlapped (56 unique of the 65 needed) generated nothing at
 * all and refused, and a guide whose one call added only some
 * questions was never retried. This planner instead sizes the
 * ask from the real unique shortfall — thin guides first, at
 * most CUMULATIVE_TOPUP_PER_GUIDE_PER_PASS each, guides in
 * `excluded` (their last call added nothing) skipped so a
 * failing guide cannot block the pass — and the caller loops
 * bounded passes, re-planning from the new shortfall each
 * time, until the draw is exact or generation genuinely fails.
 * The planned total never exceeds the shortfall, so top-up
 * cannot overshoot the target either.
 */
export function planCumulativeTopUp(
  poolCounts: number[],
  uniqueAvailable: number,
  target: number,
  excluded: ReadonlySet<number> = new Set()
): number[] {
  const increments = poolCounts.map(() => 0);
  let missing = Math.max(0, Math.floor(target) - Math.floor(uniqueAvailable));
  if (missing === 0 || poolCounts.length === 0) return increments;
  const order = poolCounts
    .map((pool, i) => ({ pool: Math.max(0, Math.floor(pool) || 0), i }))
    .filter(({ i }) => !excluded.has(i))
    .sort((a, b) => a.pool - b.pool || a.i - b.i);
  // If every guide is excluded, plan for all of them again —
  // a bounded caller still terminates, and one more honest try
  // beats refusing while guides remain untried this round.
  const usable = order.length > 0 ? order : poolCounts.map((_, i) => ({ pool: 0, i }));
  for (const { i } of usable) {
    if (missing === 0) break;
    const ask = Math.min(CUMULATIVE_TOPUP_PER_GUIDE_PER_PASS, missing);
    increments[i] = ask;
    missing -= ask;
  }
  return increments;
}

export const FINAL_TEST_CUMULATIVE_PREFIX = "cumulative-";

function cumulativeTestKey(id: string): string {
  return `studysmart-final-test:${id}`;
}

/** Stash a cumulative test for the /final-test page (same-tab
 *  sessionStorage, like the unsaved-guide handoff below). Returns
 *  the id to navigate to, or null when storage is unavailable. */
export function saveCumulativeTestForFinalTest(
  payload: CumulativeTestPayload
): string | null {
  try {
    // Normalise before stashing (Wave 37 Job A): the target is
    // the formula count for the topics on file and the
    // questions are de-duplicated and cut to it, so what is
    // stashed can never serve more than was promised.
    const topics = payload.topics.slice(0, MAX_CUMULATIVE_TOPICS);
    const target =
      topics.length >= 2
        ? cumulativeTestQuestionCount(topics.length)
        : payload.target;
    const normalized: CumulativeTestPayload = {
      ...payload,
      topics,
      target,
      questions: exactCumulativeQuestions(payload.questions, target),
    };
    const input = `${normalized.title}\n${normalized.questions.map((q) => q.question).join("\n").slice(0, 4000)}`;
    let hash = 5381;
    for (let i = 0; i < input.length; i++) {
      hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
    }
    const id = `${FINAL_TEST_CUMULATIVE_PREFIX}${hash.toString(36)}`;
    window.sessionStorage.setItem(cumulativeTestKey(id), JSON.stringify(normalized));
    return id;
  } catch {
    return null;
  }
}

/** Read back a stashed cumulative test, validating every question
 *  is still auto-gradeable (options + key among them). Null when
 *  there is none (new tab, cleared storage, bad id). */
export function readCumulativeTestForFinalTest(
  id: string
): CumulativeTestPayload | null {
  try {
    const raw = window.sessionStorage.getItem(cumulativeTestKey(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CumulativeTestPayload>;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.questions)) {
      return null;
    }
    const questions = parsed.questions.filter(
      (q): q is FinalTestQuestion =>
        !!q &&
        typeof q.question === "string" &&
        q.question.trim().length > 0 &&
        Array.isArray(q.options) &&
        q.options.length >= 2 &&
        typeof q.correctAnswer === "string" &&
        q.options.includes(q.correctAnswer)
    );
    const topics = (
      Array.isArray(parsed.topics)
        ? parsed.topics.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
        : []
    ).slice(0, MAX_CUMULATIVE_TOPICS);
    // Wave 36 Job A — the target is recomputed from the topic
    // count by the current formula, never trusted from the
    // stash: a payload stashed under the old 8-per-topic rule
    // (7 topics -> 56) must not promise 56 when the formula
    // says 65, and a 2-topic target of 15 must not be clamped
    // up to the single-guide 20 floor. With no topics on file
    // the stored target is clamped to the valid band instead.
    const target =
      topics.length >= 2
        ? cumulativeTestQuestionCount(topics.length)
        : typeof parsed.target === "number" && parsed.target > 0
          ? Math.min(MAX_FINAL_TEST_QUESTIONS, Math.max(MIN_FINAL_TEST_QUESTIONS, Math.floor(parsed.target)))
          : MIN_FINAL_TEST_QUESTIONS;
    return {
      title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title : "Cumulative final",
      topics,
      target,
      // Wave 37 Job A — the questions are cut to the recomputed
      // target (and de-duplicated), not just the target number:
      // a stale 2-topic stash holding 20 questions served all
      // 20 against a 15 promise. Exact means exact.
      questions: exactCumulativeQuestions(questions, target),
    };
  } catch {
    return null;
  }
}

/**
 * Unsaved-guide handoff (Dec 5 fix): the final-test page needs a
 * saved guide id, but a guide generated while signed out is never
 * saved to Supabase — so its "Graded Final Test" button had nowhere
 * to link. For an unsaved in-session guide the button instead
 * stashes the guide JSON in this tab's sessionStorage under a
 * content-hash id (`local-<hash>`, same djb2 hash as
 * localGuideKey in lib/errorTracking.ts) and the test page reads it
 * back from there. Same-tab only: a refresh keeps it (sessionStorage
 * survives reloads in the tab), a new tab does not — the page then
 * says so honestly instead of showing a broken test. Browser-only
 * helpers (sessionStorage); the pure scoring functions above stay
 * untouched and node-testable.
 */
export const FINAL_TEST_LOCAL_PREFIX = "local-";

export function finalTestLocalId(title: string, studyGuide: string): string {
  const input = `${title}\n${studyGuide.slice(0, 2000)}`;
  let hash = 5381;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
  }
  return `${FINAL_TEST_LOCAL_PREFIX}${hash.toString(36)}`;
}

function finalTestLocalKey(id: string): string {
  return `studysmart-final-test:${id}`;
}

/** Stash an unsaved guide for the final-test page. Returns the
 *  local id to navigate to, or null when storage is unavailable. */
export function saveLocalGuideForFinalTest(guide: {
  guideTitle?: string;
  studyGuide: string;
}): string | null {
  try {
    const id = finalTestLocalId(guide.guideTitle ?? "Study guide", guide.studyGuide);
    window.sessionStorage.setItem(finalTestLocalKey(id), JSON.stringify(guide));
    return id;
  } catch {
    return null;
  }
}

/** Read back a stashed unsaved guide, or null when there is none
 *  (new tab, cleared storage, or a bad id). */
export function readLocalGuideForFinalTest(id: string): Record<string, unknown> | null {
  try {
    const raw = window.sessionStorage.getItem(finalTestLocalKey(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.studyGuide !== "string") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
