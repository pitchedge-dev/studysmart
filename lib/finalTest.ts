/**
 * Graded Final Test — scoring (Dec 1–3 mega-spec, item 7).
 *
 * The final test lives on its own page (/final-test/[id]): timed,
 * open-ended multi-step free-response questions, rubric-graded. This module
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
import {
  selectWeightedQuestions,
  type BlindSpotAllocation,
} from "./blindSpotWeighting";
import type { BlindSpot } from "./studySignals";

export type { BlindSpotAllocation };

// ---------------------------------------------------------------------------
// Test-length scaling (Wave 34 Job D, Dec 10 2026; formula
// CORRECTED by the user Dec 11 2026, Wave 36 Job A).
//
// The user reported a test must actually be a test: a generated
// test was coming back with 5 questions. The Graded Final Test
// sampled from its guide with a FIXED cap of 20 and no regard for
// how many topics the guide covers — and when the guide held few
// rubric-gradeable questions it served the short test anyway, with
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
  total: number; pointsEarned: number; graded: number; pending: number;
  /** Legacy aliases (points, rounded) for older callers/tests. */
  mcqTotal: number; mcqCorrect: number;
  showWorkTotal: number; showWorkSubmitted: number;
  scorePct: number; letter: string; passed: boolean; summary: string;
};

/** Grade from rubric points (0..1 per question, partial credit).
 *  Pending (AI busy) questions are NEVER scored: caller must not
 *  present a final grade while pending>0 — summary says so. */
export function gradeFinalTest(args:
  | { total: number; pointsEarned: number; graded?: number; pending?: number }
  | { mcqTotal: number; mcqCorrect: number; showWorkTotal?: number; showWorkSubmitted?: number }
): FinalTestScore {
  const total = "total" in args ? args.total : args.mcqTotal;
  const points = "total" in args ? args.pointsEarned : args.mcqCorrect;
  const graded = "total" in args ? (args.graded ?? total) : total;
  const pending = "total" in args ? (args.pending ?? 0) : 0;
  const scorePct = total > 0 ? Math.round((points / total) * 100) : 0;
  const letter = letterGrade(scorePct);
  return {
    total, pointsEarned: points, graded, pending,
    mcqTotal: total, mcqCorrect: Math.round(points),
    showWorkTotal: total, showWorkSubmitted: graded,
    scorePct, letter, passed: pending === 0 && scorePct >= 70,
    summary: pending > 0
      ? `${pending} answer${pending === 1 ? "" : "s"} still waiting for rubric grading — no final score yet. Your answers are saved; retry grading.`
      : `You earned ${points.toFixed(points % 1 ? 1 : 0)} of ${total} points on the open-ended rubric-graded questions (${scorePct}%, grade ${letter}).`,
  };
}

/** Scenario/data heuristic: lab/data/table/real-world/what-if or
 *  a stem carrying concrete numbers to work with. */
export function isScenarioQuestion(text: string): boolean {
  const t = text.toLowerCase();
  if (/\b(scenario|experiment|lab|data|table|graph|chart|measured|observation|trial|sample|survey|real[- ]world|what happens if|what if|suppose|imagine|a student|a scientist|a farmer|a city|a company|a tank|a circuit|fails?|changes? from|increases? from|decreases? from)\b/.test(t)) return true;
  const numbers = t.match(/\d+(\.\d+)?/g) ?? [];
  return numbers.length >= 2 && /\b(calculate|compute|determine|predict|explain why|how much|how many|derive|balance)\b/.test(t);
}
export function isTrueFalseQuestion(text: string, options?: string[], answer?: string): boolean {
  if (/^\s*(true or false|true\/false)\b/i.test(text)) return true;
  const opts = (options ?? []).map((o) => o.trim().toLowerCase());
  if (opts.length >= 2 && opts.every((o) => o === "true" || o === "false")) return true;
  return /^(true|false)$/i.test((answer ?? "").trim());
}

export type FinalTestQuestion = {
  question: string;
  /** Always [] — final test is open-ended, options are stripped. */
  options: string[];
  format?: "open-ended";
  scenario?: boolean;
  /** Model answer the rubric grader marks against. */
  correctAnswer: string;
  rubric?: string;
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
  /** Wave 43 Job E — practice-group concept this question tests,
   *  when known; blind-spot weighting matches against it. */
  conceptTitle?: string;
  /** Wave 43 Job E — guide section the question came from; the
   *  difficulty heuristic in lib/blindSpotWeighting.ts ranks by it. */
  origin?: "practice" | "checkpoint" | "quiz" | "final-review" | "curveball";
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
 * matches no option the question cannot be rubric-graded honestly
 * and is skipped, never guessed at.
 */

/** Reuse EVERY existing question-like item in the guide, transformed
 * open-ended (options stripped by push): nested lists, worksheet,
 * worked examples, reasoning examples, FAQ. No invented facts —
 * stems/answers are the guide's own. */
export function collectReusableGuideQuestions(guide: unknown): TestQuestionSource[] {
  const out: TestQuestionSource[] = []; const seen=new Set<string>();
  const add=(question:unknown,answer:unknown,explanation?:unknown)=>{
    if(typeof question!=="string"||typeof answer!=="string")return;
    const q=question.trim(),a=answer.trim(); if(!q||!a||seen.has(q.toLowerCase()))return;
    seen.add(q.toLowerCase()); out.push({question:q,correctAnswer:a,explanation:typeof explanation==="string"?explanation:undefined});
  };
  const walk=(v:unknown,depth=0)=>{
    if(depth>8||!v||typeof v!=="object")return;
    if(Array.isArray(v)){v.forEach(x=>walk(x,depth+1));return;}
    const o=v as Record<string,unknown>;
    if(typeof o.question==="string") add(o.question,o.correctAnswer??o.answer,o.explanation);
    if(o.workedExample&&typeof o.workedExample==="object"){const w=o.workedExample as Record<string,unknown>;
      add(w.problem,w.answer,Array.isArray(w.steps)?w.steps.join(" "):undefined);}
    if(o.reasoningExample&&typeof o.reasoningExample==="object"){const r=o.reasoningExample as Record<string,unknown>;
      add(r.question,r.solution??r.answer,r.explanation);}
    if(typeof o.term==="string"&&typeof o.definition==="string")
      add(`Explain ${o.term} in your own words, give a scenario example, and state an edge case where it breaks down.`,o.definition);
    if(typeof o.title==="string"&&typeof o.formulaOrDefinition==="string"&&o.formulaOrDefinition.trim().length>=20)
      add(`Explain ${o.title}: state the mechanism step by step, work a scenario example, and name a common mistake.`,o.formulaOrDefinition,typeof o.explanation==="string"?o.explanation:undefined);
    Object.values(o).forEach(x=>walk(x,depth+1));
  };
  walk(guide); return out;
}

export function pickFinalTestQuestions(
  guide: {
    modules?: Array<{
      title?: string;
      practice?: Array<{ conceptTitle?: string; problems?: TestQuestionSource[] }>;
      checkpoint?: { questions?: TestQuestionSource[] };
      quiz?: { questions?: TestQuestionSource[] };
    }>;
    quiz?: TestQuestionSource[];
    finalReview?: { questions?: TestQuestionSource[] };
    curveballQuestions?: TestQuestionSource[];
  },
  count?: number,
  blindSpots?: BlindSpot[]
): FinalTestQuestion[] {
  return pickFinalTestQuestionsWeighted(guide, count, blindSpots).questions;
}

/**
 * pickFinalTestQuestions plus the blind-spot allocation (Wave 43
 * Job E), so the test page's intro can honestly say how many of the
 * toughest questions target the student's yellow Brain Dump blind
 * spots — only when real spots matched real questions. Counts are
 * untouched: weighting chooses WHICH pool questions fill the exact
 * target, capped at 40% so the test still covers the guide
 * (lib/blindSpotWeighting.ts). No blind spots = today's pick.
 */
export function pickFinalTestQuestionsWeighted(
  guide: Parameters<typeof pickFinalTestQuestions>[0],
  count?: number,
  blindSpots?: BlindSpot[]
): { questions: FinalTestQuestion[]; allocation: BlindSpotAllocation } {
  // No count passed means the single-topic target (exactly 20;
  // see finalTestTargetCount above). Cumulative callers pass
  // their formula count explicitly via the cumulative picker.
  const wanted = count ?? finalTestTargetCount(guide);
  const pool: FinalTestQuestion[] = [];
  const seen = new Set<string>();
  const push = (
    q: TestQuestionSource | undefined,
    source: string,
    extra?: { conceptTitle?: string; origin?: FinalTestQuestion["origin"] }
  ) => {
    if (!q) return;
    const text = (q.question ?? "").trim();
    if (!text || seen.has(text.toLowerCase())) return;
    const options = Array.isArray(q.options) ? q.options.filter((o) => typeof o === "string" && o.trim()) : [];
    const rawAnswer = (q.correctAnswer ?? q.answer ?? "").trim();
    if (!rawAnswer) return;
    if (isTrueFalseQuestion(text, options, rawAnswer)) return;
    // Wave 32 Job C — same corrected key as the worksheet (see
    // above): repair the guide's key against its own working,
    // and grade against the repaired key when it is an option.
    // Wave 33 Job F — carry the repair's verdict on the question
    // (keyNote) so the results screen can show the "(corrected to
    // match the working)" note next to the corrected value.
    const repair = checkWorksheetArithmetic(rawAnswer, q.explanation?.trim() || undefined);
    const answer = repair.status === "repaired" && repair.repairedAnswer ? repair.repairedAnswer : rawAnswer;
    // Open-ended rubric grading: any question with a model answer
    // is gradeable. Legacy MC stems are converted — options are
    // stripped and never shown; the key becomes the model answer.
    seen.add(text.toLowerCase());
    pool.push({
      question: text,
      options: [],
      format: "open-ended",
      scenario: isScenarioQuestion(text),
      correctAnswer: answer,
      rubric: q.explanation?.trim() || undefined,
      explanation: q.explanation?.trim() || undefined,
      source,
      keyNote:
        repair.status === "repaired"
          ? "repaired"
          : repair.status === "mismatch"
            ? "mismatch"
            : undefined,
      conceptTitle: extra?.conceptTitle,
      origin: extra?.origin,
    });
  };
  // Spread across modules first: one pass over every module in order.
  const modules = guide.modules ?? [];
  // Wave 35 Job A — checkpoint questions are part of the pool.
  // They are the module mastery MCQs (CheckpointSchema, 5-10 per
  // module) and countGuideQuestions has always counted them, but
  // this sampler read only the legacy `quiz` field, so a guide
  // could hold 20+ counted questions yet offer the final test
  // only 11-19 rubric-gradeable ones (Dec 10-11 re-test: three
  // guides refused). Interleave one checkpoint/legacy-quiz
  // question per module per round, like practice, so coverage
  // stays spread across modules instead of front-loading module 1.
  const modulePools = modules.map((mod) => ({
    label: mod.title ? `Module: ${mod.title}` : "Module practice",
    problems: (mod.practice ?? []).flatMap((g) =>
      (g.problems ?? []).map((q) => ({ q, conceptTitle: g.conceptTitle }))
    ),
    checks: [
      ...(mod.checkpoint?.questions ?? []).map((q) => ({
        q,
        origin: "checkpoint" as const,
      })),
      ...(mod.quiz?.questions ?? []).map((q) => ({
        q,
        origin: "quiz" as const,
      })),
    ],
  }));
  const maxRounds = Math.max(
    1,
    ...modulePools.map((m) => Math.max(m.problems.length, m.checks.length))
  );
  for (let round = 0; round < maxRounds; round++) {
    for (const mod of modulePools) {
      const problem = mod.problems[round];
      if (problem) {
        push(problem.q, mod.label, {
          conceptTitle: problem.conceptTitle,
          origin: "practice",
        });
      }
      const check = mod.checks[round];
      if (check) push(check.q, mod.label, { origin: check.origin });
    }
  }
  for (const q of guide.quiz ?? []) push(q, "Practice quiz", { origin: "quiz" });
  for (const q of guide.finalReview?.questions ?? [])
    push(q, "Final review", { origin: "final-review" });
  for (const q of guide.curveballQuestions ?? [])
    push(q, "Curveball", { origin: "curveball" });
  // Exhaust reuse before any AI top-up / honest shortfall.
  for (const q of collectReusableGuideQuestions(guide)) push(q, "Guide question", { origin: "quiz" });
  // Wave 43 Job E — blind-spot weighting over the FULL pool (the
  // toughest matching questions may sit past the plain slice).
  // selectWeightedQuestions returns pool.slice(0, wanted) untouched
  // when there are no blind spots or none match.
  // >=70% scenario: stable scenario-first partition maximises the
  // scenario share of any slice (all scenario questions first, in
  // module-spread order), then blind-spot weighting picks within.
  const ordered = [...pool.filter((q) => q.scenario), ...pool.filter((q) => !q.scenario)];
  const picked = selectWeightedQuestions(ordered, wanted, blindSpots ?? []);
  // Weighting may displace scenario questions; swap non-scenario
  // tail back out until 70% (or scenario pool exhausted).
  const need = Math.min(Math.ceil(wanted * 0.7), ordered.filter((q) => q.scenario).length, picked.questions.length);
  let have = picked.questions.filter((q) => q.scenario).length;
  if (have < need) {
    const chosen = new Set(picked.questions.map((q) => q.question.toLowerCase()));
    const spare = ordered.filter((q) => q.scenario && !chosen.has(q.question.toLowerCase()));
    const qs = [...picked.questions];
    for (let i = qs.length - 1; i >= 0 && have < need && spare.length; i--) {
      if (!qs[i].scenario) { qs[i] = spare.shift()!; have++; }
    }
    return { questions: qs, allocation: picked.allocation };
  }
  return picked;
}


// ---------------------------------------------------------------------------
// Auto-gradeable pool accounting (Wave 35 Job A, Dec 11 2026).
//
// ROOT CAUSE of "no guide could produce a 20-question test": every
// top-up path measured the guide's TOTAL question count
// (countGuideQuestions — short-answer practice, curveballs and
// final-review all count) and stopped at 20 total, while the final
// test can only use rubric-gradeable MCQs (options + matching key).
// A 22-question guide with 11 MCQs therefore "met the floor", the
// final-test top-up route returned it unchanged with
// reachedTarget: true, and the "Try generating more questions"
// button looked like a no-op. The helpers below measure the pool
// the test actually draws from, so generation, the client top-up,
// /api/more-practice and /api/final-test-topup all enforce the
// SAME floor: at least 20 rubric-gradeable questions (and at least
// 20 total), topping up with fresh MCQs until both hold.
// ---------------------------------------------------------------------------

export type GuideForFinalTest = Parameters<typeof pickFinalTestQuestions>[0];

/** Every rubric-gradeable question the guide can supply (uncapped). */
export function countAutoGradeableQuestions(
  guide: GuideForFinalTest | null | undefined
): number {
  if (!guide) return 0;
  return pickFinalTestQuestions(guide, Number.MAX_SAFE_INTEGER).length;
}

/** How many fresh MCQs the guide needs to reach `target`
 *  rubric-gradeable questions (default: the 20-question test floor). */
export function missingAutoGradeableQuestions(
  guide: GuideForFinalTest | null | undefined,
  target: number = MIN_FINAL_TEST_QUESTIONS
): number {
  return Math.max(0, Math.floor(target) - countAutoGradeableQuestions(guide));
}

/**
 * How many fresh MCQ top-up questions a guide needs before it is
 * complete: enough to reach BOTH the 20-question guide floor
 * (total) and the 20 rubric-gradeable questions a single-topic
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
// now draws rubric-gradeable questions ROUND-ROBIN across every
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
  /** Wave 43 Job E — this guide's yellow Brain Dump blind spots;
   *  its share of the cumulative draw weights toughest questions
   *  toward them. Optional: absent = today's round-robin pool. */
  blindSpots?: BlindSpot[];
  /** The real topic, when known separately from the display
   *  title (a saved game row's topic is "the solar system"
   *  while its title is "Solar System Race"). Top-up generation
   *  for a thin/zero-question guide writes from this. */
  topic?: string;
  guide: GuideForFinalTest & {
    guideTitle?: string;
    summary?: string;
    studyGuide?: string;
  };
};

/**
 * Normalise one saved study_guides row into a cumulative-test
 * input (Wave 38 Job A).
 *
 * ROOT CAUSE of "seven thin game guides refused at 0" and of
 * zero-question topics going unrepresented: a saved GAME row
 * stores guide = { guideTitle, gameTitle } — no modules, no
 * summary, no concepts — with its questions in the separate
 * `quiz` column and the `game` JSON (components/BattleArena.tsx
 * saveGameToAccount). Mega-Merge read only row.guide, so a
 * 20-question game counted as a ZERO-question topic, and the
 * top-up route then rejected it outright (400: modules is not
 * an array) — generation for that topic never even ran. A
 * normal guide row can likewise carry quiz-column questions
 * the guide JSON does not repeat.
 *
 * This merges every question list the row actually holds into
 * guide.quiz (the picker de-duplicates), guarantees modules is
 * an array, and carries the row's real topic through so top-up
 * generation has a subject even when the guide has no source
 * material of its own.
 */
export function cumulativeInputFromSavedGuide(row: {
  topic?: string | null;
  guide?: Record<string, unknown> | null;
  quiz?: unknown;
  game?: Record<string, unknown> | null;
}): CumulativeGuideInput {
  const guide = { ...((row.guide ?? {}) as Record<string, unknown>) };
  const game = (row.game ?? {}) as Record<string, unknown>;
  const asQuestions = (value: unknown): TestQuestionSource[] =>
    Array.isArray(value)
      ? value.filter(
          (q): q is TestQuestionSource =>
            !!q && typeof q === "object" && typeof (q as { question?: unknown }).question === "string"
        )
      : [];
  const quiz = [
    ...asQuestions(guide.quiz),
    ...asQuestions(row.quiz),
    ...asQuestions(game.questions),
  ];
  if (!Array.isArray(guide.modules)) guide.modules = [];
  guide.quiz = quiz;
  const title =
    (typeof guide.guideTitle === "string" && guide.guideTitle.trim()) ||
    (typeof game.title === "string" && game.title.trim()) ||
    (typeof row.topic === "string" && row.topic.trim()) ||
    "Guide";
  if (typeof guide.guideTitle !== "string" || !guide.guideTitle.trim()) {
    guide.guideTitle = title;
  }
  const topic =
    (typeof row.topic === "string" && row.topic.trim()) || title;
  return {
    title,
    topic,
    guide: guide as CumulativeGuideInput["guide"],
  };
}

/**
 * Pick a cumulative test's questions round-robin across guides:
 * round 1 takes each guide's first unused question in pick order,
 * round 2 the second, and so on, so every guide is represented
 * before any guide contributes twice (guides with thin pools drop
 * out of later rounds; the others keep filling). Each question's
 * source is its guide's title. Returns fewer than the target only
 * when the guides genuinely hold fewer rubric-gradeable questions —
 * never invents one.
 */
export function pickCumulativeFinalTestQuestions(
  guides: CumulativeGuideInput[],
  count?: number
): FinalTestQuestion[] {
  const capped = guides.slice(0, MAX_CUMULATIVE_TOPICS);
  const wanted = count ?? cumulativeTestQuestionCount(capped.length);
  const pools = capped.map((g) => {
    // Wave 43 Job E — weight this guide's own pool toward its blind
    // spots before the round-robin draw. The guide's eventual share
    // is roughly wanted/guides; weighting the pool head to that
    // share (capped inside selectWeightedQuestions) puts its
    // toughest blind-spot questions where the draw reaches first.
    // Exact cumulative count is unchanged — the draw still stops
    // at `wanted`.
    const full = pickFinalTestQuestions(g.guide, Number.MAX_SAFE_INTEGER);
    const share = Math.max(1, Math.ceil(wanted / Math.max(1, capped.length)));
    const weighted = g.blindSpots?.length
      ? selectWeightedQuestions(full, share, g.blindSpots).questions
      : [];
    const head = new Set(weighted.map((q) => q.question.trim().toLowerCase()));
    const ordered = [
      ...weighted,
      ...full.filter((q) => !head.has(q.question.trim().toLowerCase())),
    ];
    const scenFirst = [...ordered.filter((q) => q.scenario), ...ordered.filter((q) => !q.scenario)];
    return scenFirst.map((q) => ({ ...q, source: g.title }));
  });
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

/** Base fresh questions one guide is asked to generate in one
 *  cumulative top-up pass. Small asks land reliably (the route
 *  batches at 6); the caller re-plans between passes. A large
 *  shortfall raises the per-guide cap toward the route's batch
 *  size (see planCumulativeTopUp) so 34 missing does not need
 *  a dozen sequential passes. */
export const CUMULATIVE_TOPUP_PER_GUIDE_PER_PASS = 3;
/** Hard per-guide, per-pass cap: one route batch. */
export const CUMULATIVE_TOPUP_MAX_PER_GUIDE_PER_PASS = 6;
/** Bounded cumulative top-up passes before an honest refusal. */
export const CUMULATIVE_TOPUP_MAX_PASSES = 10;
/** Failed attempts per guide (since the last real progress)
 *  before generation is declared genuinely not answering. */
export const CUMULATIVE_TOPUP_MAX_FAILURES_PER_GUIDE = 2;

export type CumulativeReadiness = {
  target: number;
  /** Unique questions the merged draw supplies right now. */
  unique: number;
  shortfall: number;
  /** Questions each guide contributes to the draw, by index. */
  contributions: number[];
  /** Indices of selected topics contributing nothing. */
  unrepresented: number[];
  /** Exact target reached AND every topic represented. */
  ready: boolean;
};

/**
 * Assess a cumulative draw (Wave 38 Job A): exact count is not
 * enough — every selected topic must be represented. The
 * Wave 37 re-test served 65 from a sufficient total pool with
 * two zero-question game topics contributing nothing, because
 * top-up only ran while the TOTAL was short. Contributions are
 * counted from the draw itself (source = guide title), so a
 * guide whose pool is entirely duplicates of earlier guides
 * also reads as unrepresented.
 */
export function assessCumulativeReadiness(
  guides: CumulativeGuideInput[]
): CumulativeReadiness {
  const capped = guides.slice(0, MAX_CUMULATIVE_TOPICS);
  const payload = buildCumulativeTest(capped);
  // Count contributions with index-tagged titles so two guides
  // sharing a display title cannot mask each other's absence.
  const tagged = buildCumulativeTest(
    capped.map((g, i) => ({ ...g, title: `${i} ${g.title}` }))
  );
  const contributions = capped.map(
    (_, i) =>
      tagged.questions.filter((q) => q.source.startsWith(`${i} `)).length
  );
  const unrepresented = contributions
    .map((n, i) => (n === 0 ? i : -1))
    .filter((i) => i >= 0);
  return {
    target: payload.target,
    unique: payload.questions.length,
    shortfall: Math.max(0, payload.target - payload.questions.length),
    contributions,
    unrepresented,
    ready: payload.questions.length >= payload.target && unrepresented.length === 0,
  };
}

/**
 * Plan one cumulative top-up pass (Wave 37 Job A; Wave 38 Job A
 * rework after the re-test still refused shortfalls of 34, 21
 * and even 5, and left zero-question topics unrepresented).
 *
 * `poolCounts[i]` is guide i's rubric-gradeable pool,
 * `uniqueAvailable` is how many UNIQUE questions the merged
 * draw can actually supply right now, `target` is the formula
 * count, and `contributions[i]` (when given) is how many
 * questions guide i currently contributes to the draw.
 * Returns, per guide, how many FRESH questions to generate.
 *
 * Wave 38 changes, each aimed at a measured failure:
 *  - Representation: a topic contributing 0 is planned for
 *    even when the total already reaches the target — exact
 *    but missing a selected topic is not ready.
 *  - Over-ask: generation yield is never 100% (duplicates and
 *    unusable questions are filtered), so asking for exactly
 *    the shortfall lands short almost every pass and burns the
 *    bounded pass budget. The plan asks shortfall + a third
 *    again (at least +2). The POOL may overshoot; the served
 *    test never does — the picker cuts to the exact target.
 *  - Spread + scale: unrepresented/thinnest-contribution
 *    guides first; per-guide cap is 3 for small shortfalls
 *    (several guides tried per pass, so one failing guide
 *    cannot stall a needing-5 top-up) rising to the route's
 *    6-question batch when the shortfall is large.
 *  - `excluded` guides (recent failures) are skipped; if every
 *    guide is excluded the plan is empty and the caller
 *    decides whether a genuine retry round remains — the old
 *    "plan for all anyway" hid the ping-pong between two
 *    failing pairs that exhausted the pass budget.
 */
export function planCumulativeTopUp(
  poolCounts: number[],
  uniqueAvailable: number,
  target: number,
  excluded: ReadonlySet<number> = new Set(),
  contributions?: number[]
): number[] {
  const increments = poolCounts.map(() => 0);
  if (poolCounts.length === 0) return increments;
  const shortfall = Math.max(0, Math.floor(target) - Math.floor(uniqueAvailable));
  const contrib = poolCounts.map((pool, i) =>
    contributions ? Math.max(0, Math.floor(contributions[i]) || 0) : Math.max(0, Math.floor(pool) || 0)
  );
  const unrepresented = contrib.filter((n) => n === 0).length;
  if (shortfall === 0 && unrepresented === 0) return increments;
  // Ask enough that ordinary filtering loss still lands the
  // shortfall, and enough per unrepresented topic that at
  // least one question survives dedupe/filtering.
  const askTotal = Math.max(
    shortfall + Math.max(2, Math.ceil(shortfall / 3)),
    unrepresented * CUMULATIVE_TOPUP_PER_GUIDE_PER_PASS,
    shortfall
  );
  const perGuideCap = Math.min(
    CUMULATIVE_TOPUP_MAX_PER_GUIDE_PER_PASS,
    Math.max(
      CUMULATIVE_TOPUP_PER_GUIDE_PER_PASS,
      Math.ceil(askTotal / poolCounts.length)
    )
  );
  const order = poolCounts
    .map((pool, i) => ({
      pool: Math.max(0, Math.floor(pool) || 0),
      contrib: contrib[i],
      i,
    }))
    .filter(({ i }) => !excluded.has(i))
    .sort((a, b) => a.contrib - b.contrib || a.pool - b.pool || a.i - b.i);
  let left = askTotal;
  for (const { i, contrib: c } of order) {
    if (left === 0) break;
    // When the total is already exact, only unrepresented
    // topics generate — richer guides are not padded.
    if (shortfall === 0 && c > 0) continue;
    const ask = Math.min(perGuideCap, left);
    increments[i] = ask;
    left -= ask;
  }
  return increments;
}

/** One guide's top-up generation, injected so the orchestration
 *  is testable with a simulated generator (production wires
 *  this to /api/final-test-topup). Returns the guide with fresh
 *  questions appended, or null when generation failed. */
export type CumulativeTopUpGenerator = (args: {
  index: number;
  input: CumulativeGuideInput;
  /** Fresh questions asked for this guide this pass. */
  ask: number;
  /** Auto-gradeable pool this guide should hold afterwards. */
  targetPool: number;
  /** Question stems already in the OTHER guides — fresh
   *  questions must not duplicate these either (cross-topic
   *  duplicates grow a pool without growing the unique draw). */
  avoidQuestions: string[];
}) => Promise<CumulativeGuideInput["guide"] | null>;

export type CumulativeTopUpResult = {
  inputs: CumulativeGuideInput[];
  payload: CumulativeTestPayload;
  readiness: CumulativeReadiness;
  passes: number;
  /** Generation calls made, per guide index. */
  attempts: number[];
};

/**
 * Drive cumulative top-up to the exact target with every topic
 * represented (Wave 38 Job A) — the loop Mega-Merge runs.
 *
 * The Wave 37 client loop replaced its excluded set each pass,
 * so two failing thin guides ping-ponged (pass 1 excludes A,B;
 * pass 2 tries C,D and excludes them; pass 3 retries A,B…)
 * and guides beyond the first pairs were never reached before
 * the 5-pass budget ran out — a needing-5 top-up refused at
 * 62 twice. Here exclusions ACCUMULATE, failure counts reset
 * only on real progress (unique count up or an unrepresented
 * topic represented), and refusal happens only after every
 * guide has genuinely failed
 * CUMULATIVE_TOPUP_MAX_FAILURES_PER_GUIDE attempts since the
 * last progress (or the pass cap) — never silently fewer, and
 * the picker keeps the served count exact however much the
 * pools overshoot.
 */
export async function runCumulativeTopUp(
  initialInputs: CumulativeGuideInput[],
  generate: CumulativeTopUpGenerator,
  opts?: {
    maxPasses?: number;
    onProgress?: (readiness: CumulativeReadiness) => void;
  }
): Promise<CumulativeTopUpResult> {
  const inputs = initialInputs.slice(0, MAX_CUMULATIVE_TOPICS);
  const maxPasses = opts?.maxPasses ?? CUMULATIVE_TOPUP_MAX_PASSES;
  const attempts = inputs.map(() => 0);
  const failures = inputs.map(() => 0);
  let excluded = new Set<number>();
  let readiness = assessCumulativeReadiness(inputs);
  let passes = 0;
  const progressKey = (r: CumulativeReadiness) =>
    r.unique * 100 - r.unrepresented.length;
  let bestProgress = progressKey(readiness);

  while (!readiness.ready && passes < maxPasses) {
    const poolCounts = inputs.map((input) =>
      countAutoGradeableQuestions(input.guide)
    );
    const increments = planCumulativeTopUp(
      poolCounts,
      readiness.unique,
      readiness.target,
      excluded,
      readiness.contributions
    );
    if (increments.every((n) => n === 0)) {
      // Every guide is excluded. A genuine retry round remains
      // only while some guide has not yet failed the full
      // number of attempts since the last progress.
      if (
        failures.every(
          (n) => n >= CUMULATIVE_TOPUP_MAX_FAILURES_PER_GUIDE
        )
      ) {
        break;
      }
      excluded = new Set();
      continue;
    }
    passes += 1;
    opts?.onProgress?.(readiness);
    for (let i = 0; i < inputs.length; i++) {
      if (increments[i] === 0) continue;
      if (readiness.ready) break;
      const avoidQuestions = inputs
        .filter((_, j) => j !== i)
        .flatMap((input) =>
          pickFinalTestQuestions(input.guide, Number.MAX_SAFE_INTEGER).map(
            (q) => q.question
          )
        )
        .slice(0, 90);
      attempts[i] += 1;
      let updated: CumulativeGuideInput["guide"] | null = null;
      try {
        updated = await generate({
          index: i,
          input: inputs[i],
          ask: increments[i],
          targetPool: poolCounts[i] + increments[i],
          avoidQuestions,
        });
      } catch {
        updated = null;
      }
      const before = readiness;
      if (updated) {
        inputs[i] = { ...inputs[i], guide: updated };
        readiness = assessCumulativeReadiness(inputs);
      }
      if (progressKey(readiness) > progressKey(before)) {
        // Real progress: failure counts reset, exclusions clear
        // (a guide that failed against the old draw may fill
        // the new, smaller gap).
        failures.fill(0);
        excluded = new Set();
        bestProgress = progressKey(readiness);
      } else {
        // No unique/representation gain — provider failure,
        // duplicates of other topics, or filtered questions.
        // Exclude this guide until the others have had their
        // turn; exclusions accumulate across passes.
        failures[i] += 1;
        excluded.add(i);
      }
    }
    readiness = assessCumulativeReadiness(inputs);
    if (progressKey(readiness) > bestProgress) {
      bestProgress = progressKey(readiness);
    }
  }
  return {
    inputs,
    payload: buildCumulativeTest(inputs),
    readiness,
    passes,
    attempts,
  };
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
 *  is still rubric-gradeable (options + key among them). Null when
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
    const questions = parsed.questions
      .filter(
        (q): q is FinalTestQuestion =>
          !!q &&
          typeof q.question === "string" &&
          q.question.trim().length > 0 &&
          typeof q.correctAnswer === "string" &&
          q.correctAnswer.trim().length > 0 &&
          !isTrueFalseQuestion(q.question, q.options, q.correctAnswer)
      )
      .map((q) => ({ ...q, options: [], format: "open-ended" as const, scenario: q.scenario ?? isScenarioQuestion(q.question) }));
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
