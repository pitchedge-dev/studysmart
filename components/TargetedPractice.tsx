"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Plus, Sparkles, XCircle } from "lucide-react";
import type { ErrorAnswerInput } from "@/lib/errorTracking";
import { authedFetch } from "@/lib/authedFetch";
import type { AgeTierId } from "@/lib/ageTier";
import { resolveClientAgeTier } from "@/lib/clientAgeTier";
import { gradeShortAnswer } from "@/lib/gradeAnswerClient";
import {
  practiceGroupsForDisplay,
  type PracticeGroupDisplay,
} from "@/lib/targetedPractice";
import {
  updateGuideProgress,
} from "@/lib/guideProgress";
import WhyWrongList, { type WhyWrongEntryLike } from "./WhyWrongList";

export type PracticeProblem = {
  type?: string;
  question: string;
  correctAnswer: string;
  options?: string[];
  explanation: string;
  /** One entry per wrong option, saying why it is wrong. */
  whyWrong?: WhyWrongEntryLike[];
};

export type PracticeGroup = {
  conceptTitle: string;
  problems: PracticeProblem[];
};

export type ReasoningExample = {
  question: string;
  solution: string;
  explanation: string;
};

export type CheckpointQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  /** One entry per wrong option, saying why it is wrong. */
  whyWrong?: WhyWrongEntryLike[];
};

export type StudyModule = {
  moduleNumber: number;
  title: string;
  intro: string;
  format?: string;
  concepts: {
    kind?: string;
    label: string;
    title: string;
    formulaOrDefinition: string;
    example: string;
    /** Step-by-step worked example with real numbers or a concrete case. */
    workedExample?: {
      problem: string;
      steps: string[];
      answer: string;
    };
    translation?: string;
    category?: string;
    pronunciation?: string;
    tip?: string;
    /** Full plain-language explanation of how the concept works. */
    explanation?: string;
    /** The most common mistake with this concept and how to avoid it. */
    commonMistake?: string;
    /** Short memory aid for this concept. */
    memoryTip?: string;
  }[];
  coreIdeas?: string[];
  reasoningExample?: ReasoningExample;
  checkpoint?: { questions: CheckpointQuestion[] };
  practice: PracticeGroup[];
};

export default function TargetedPractice({
  modules,
  ageTier,
  onAskTutor,
  onProgress,
  onAnswer,
  studyModeLocks,
  guideKey,
  userId,
  initialAnswers,
  progressRestoredKey,
}: {
  modules: StudyModule[];
  /** Student's age/grade tier — the new similar problems are
   *  worded for it. This route has NO server-side profile
   *  fallback, so the tier MUST travel in the body: when no owner
   *  threaded the prop, resolveClientAgeTier reads the signed-in
   *  profile tier (same source as the app's effective tier) at
   *  click time. */
  ageTier?: AgeTierId;
  onAskTutor: (args: {
    question: string;
    picked: string;
    correctAnswer: string;
    explanation: string;
    conceptTitle: string;
  }) => void;
  onProgress?: (answered: number, correct: number) => void;
  /** Fired for every answered problem, so the guide can track errors per
   *  user per guide and build personalized practice from them. */
  onAnswer?: (answer: ErrorAnswerInput) => void;
  /** Study Mode (Batch 4, B6): the teacher blocked Generate Similar
   *  Problem / retries — the button is disabled with a note. Answering
   *  the problems themselves stays available: that is the test. */
  studyModeLocks?: { blockSimilar?: boolean };
  /** Progress persistence (Wave 22 Job B): the guide copy these
   *  problems belong to, and the signed-in account (null = guest).
   *  Answers are stored per (account, guide) in localStorage
   *  (lib/guideProgress.ts) and restored on load — a reload must
   *  not wipe them. `initialAnswers` is the parent's restored
   *  snapshot slice; `progressRestoredKey` is null until the parent
   *  has actually loaded that snapshot for this account + guide,
   *  so the mount-time empty state can never clobber stored
   *  progress. All three are optional: without them the component
   *  behaves exactly as before (session-only answers). */
  guideKey?: string | null;
  userId?: string | null;
  initialAnswers?: Record<string, { picked: string; correct: boolean }>;
  progressRestoredKey?: string | null;
}) {
  // key: `${moduleIdx}-${groupIdx}-${problemIdx}` -> { picked, correct }
  const [answers, setAnswers] = useState<
    Record<string, { picked: string; correct: boolean }>
  >(() => initialAnswers ?? {});

  // Wave 22 Job B — restore + persist this component's answers.
  // The sync runs whenever the parent hands us a (new) restored
  // snapshot: a fresh mount, a different guide, or the signed-in
  // account arriving after the session loads. The save is gated
  // on having synced for the current restored key, so the empty
  // mount-time state is never written over stored answers — and on
  // the answers actually being the synced ones (or changed by the
  // student since): without the dirty check, the render where a
  // new snapshot arrives would save the PREVIOUS account's answers
  // into the new account's key, since the ref updates synchronously
  // while the state lags one render behind.
  const syncedProgressKeyRef = useRef<string | null>(null);
  const syncedAnswersRef = useRef<Record<string, { picked: string; correct: boolean }> | null>(null);
  const answersDirtyRef = useRef(false);
  useEffect(() => {
    if (!progressRestoredKey) return;
    const restored = initialAnswers ?? {};
    setAnswers(restored);
    // Wave 23 Job D — a new restored snapshot means a different
    // guide copy (or a different account): the typed drafts and
    // the on-demand extra problems belong to the PREVIOUS copy.
    // The old code kept them — drafts are keyed by problem index
    // (`0-0-0` …), so the old guide's half-typed text showed up
    // under the new guide's same-index problems, and the old
    // extras rendered under the new guide's groups. A fresh copy
    // starts with empty drafts and no extras.
    setDrafts({});
    setExtraProblems({});
    syncedProgressKeyRef.current = progressRestoredKey;
    syncedAnswersRef.current = restored;
    answersDirtyRef.current = false;
  }, [progressRestoredKey, initialAnswers]);
  useEffect(() => {
    if (!progressRestoredKey || !guideKey) return;
    if (syncedProgressKeyRef.current !== progressRestoredKey) return;
    if (!answersDirtyRef.current && answers !== syncedAnswersRef.current) return;
    updateGuideProgress(userId ?? null, guideKey, { practiceAnswers: answers });
  }, [answers, progressRestoredKey, guideKey, userId]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  // Wave 23 Job B — one short-answer grade in flight per problem
  // key. The state drives the "Checking…" button label; the ref
  // is the double-submit guard (a second Enter in the same tick
  // reads state that has not applied yet, the ref has).
  const [grading, setGrading] = useState<Record<string, boolean>>({});
  const gradingRef = useRef<Set<string>>(new Set());
  // Infinite practice (Dec 1–3 mega-spec, item 6): extra problems
  // generated on demand per concept, keyed by group. They render
  // with the same UI as the guide's own problems and count in the
  // same totals — they are new problems, never repeats.
  const [extraProblems, setExtraProblems] = useState<Record<string, PracticeProblem[]>>({});
  const [moreBusy, setMoreBusy] = useState<Record<string, boolean>>({});
  const [moreError, setMoreError] = useState<Record<string, string | null>>({});

  async function generateMore(groupKey: string, group: PracticeGroup, moduleTitle?: string) {
    if (moreBusy[groupKey]) return;
    const extras = extraProblems[groupKey] ?? [];
    const allQuestions = [...group.problems, ...extras].map((p) => p.question);
    const seed = group.problems[group.problems.length - 1] ?? extras[extras.length - 1];
    if (!seed) return;
    setMoreBusy((prev) => ({ ...prev, [groupKey]: true }));
    setMoreError((prev) => ({ ...prev, [groupKey]: null }));
    try {
      // No profile fallback on this route — resolve the tier here
      // (prop first, else the signed-in profile) so the body
      // always carries one when the student has one.
      const tier = await resolveClientAgeTier(ageTier);
      const res = await authedFetch("/api/more-practice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          concept: group.conceptTitle,
          topic: moduleTitle,
          question: seed.question,
          existingQuestions: allQuestions,
          ageTier: tier,
          // Wave 43 Job E: the seed's answer/options/working, so the
          // route can validate exact difficulty + symbol formatting.
          originalAnswer: seed.correctAnswer,
          originalOptions: seed.options,
          originalExplanation: seed.explanation,
        }),
      });
      const data = (await res.json()) as {
        problems?: Array<{ question: string; correctAnswer: string; options?: string[]; explanation: string }>;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Couldn't generate a new problem.");
      const fresh: PracticeProblem[] = (data.problems ?? [])
        .filter((p) => p.question && p.correctAnswer && !allQuestions.includes(p.question))
        .map((p) => ({ type: "practice", question: p.question, correctAnswer: p.correctAnswer, options: p.options, explanation: p.explanation }));
      if (fresh.length === 0) {
        setMoreError((prev) => ({ ...prev, [groupKey]: "The generator returned a repeat — try again." }));
        return;
      }
      setExtraProblems((prev) => ({ ...prev, [groupKey]: [...(prev[groupKey] ?? []), ...fresh] }));
    } catch (err) {
      setMoreError((prev) => ({ ...prev, [groupKey]: err instanceof Error ? err.message : "Couldn't generate a new problem." }));
    } finally {
      setMoreBusy((prev) => ({ ...prev, [groupKey]: false }));
    }
  }

  // Wave 31 Job F — flattened through practiceGroupsForDisplay:
  // the same groups in the same order, with `showModuleLabel`
  // flagging the ones whose concept title repeats anywhere in the
  // guide (the Moon guide's "Orbit and phases" in module 1 and
  // module 2) so the card can name its module. Nothing is merged
  // and no index changes — the answer keys below are
  // `${moduleIdx}-${groupIdx}-${problemIdx}`, and shifting them
  // would land stored progress on the wrong problems.
  const groups: (PracticeGroupDisplay & { group: PracticeGroup })[] =
    practiceGroupsForDisplay(modules).map((g) => ({
      ...g,
      group: modules[g.moduleIdx]?.practice[g.groupIdx] as PracticeGroup,
    }));

  function reportTotals(
    next: Record<string, { picked: string; correct: boolean }>
  ) {
    if (!onProgress) return;
    let answered = 0;
    let correct = 0;
    for (const { group, moduleIdx, groupIdx } of groups) {
      const all = [...group.problems, ...(extraProblems[`${moduleIdx}-${groupIdx}`] ?? [])];
      all.forEach((_, pi) => {
        const a = next[`${moduleIdx}-${groupIdx}-${pi}`];
        if (a) {
          answered += 1;
          if (a.correct) correct += 1;
        }
      });
    }
    onProgress(answered, correct);
  }

  function recordAnswer(
    key: string,
    picked: string,
    correct: boolean,
    problem?: PracticeProblem,
    group?: PracticeGroup,
    moduleTitle?: string
  ) {
    // Wave 22 Job B — a student edit since the last sync: the save
    // effect may persist it (see the dirty gate there).
    answersDirtyRef.current = true;
    setAnswers((prev) => {
      const next = { ...prev, [key]: { picked, correct } };
      reportTotals(next);
      return next;
    });
    if (problem && group) {
      onAnswer?.({
        source: "practice",
        moduleTitle: moduleTitle ?? "",
        conceptTitle: group.conceptTitle,
        question: problem.question,
        picked,
        correctAnswer: problem.correctAnswer,
        explanation: problem.explanation,
        correct,
      });
    }
  }

  if (groups.length === 0) return null;

  async function submitShortAnswer(
    key: string,
    problem: PracticeProblem,
    group?: PracticeGroup,
    moduleTitle?: string
  ) {
    const typed = drafts[key] ?? "";
    if (!typed.trim()) return;
    // Double-submit guard: Enter + a fast second tap must not
    // grade (and record) the same answer twice.
    if (gradingRef.current.has(key)) return;
    gradingRef.current.add(key);
    setGrading((prev) => ({ ...prev, [key]: true }));
    try {
      // Wave 23 Job B — the ONLY short-answer grading path, and
      // the reason this component is shared: the dedicated
      // /guide/[id] page (GuideView) and the home inline view
      // (app/page.tsx) both render TargetedPractice, so both grade
      // through here. Fast local verdict first (exact, coverage,
      // subset of a verbose key, bare matching number; wrong
      // numbers and flipped negations fail at once and never reach
      // the AI); a paraphrase the local check cannot decide gets
      // one semantic AI grade (12s cap, unreachable AI counts as
      // incorrect — never a faked pass). See
      // lib/gradeAnswerClient.ts.
      const result = await gradeShortAnswer(
        typed,
        problem.correctAnswer,
        problem.question
      );
      recordAnswer(
        key,
        typed.trim(),
        result.correct,
        problem,
        group,
        moduleTitle
      );
    } finally {
      gradingRef.current.delete(key);
      setGrading((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-extrabold tracking-tight">Targeted practice</h2>
        <p className="mt-1 text-sm leading-relaxed text-ink-400">
          Practice problems per concept. Wrong answers open the AI Tutor with a
          step-by-step breakdown.
        </p>
      </div>

      {groups.map(
        ({ group, moduleIdx, groupIdx, moduleNumber, moduleTitle, showModuleLabel }) => {
        const groupKey = `${moduleIdx}-${groupIdx}`;
        const allProblems = [...group.problems, ...(extraProblems[groupKey] ?? [])];
        const correctCount = allProblems.filter((p, pi) => {
          const a = answers[`${moduleIdx}-${groupIdx}-${pi}`];
          return a?.correct;
        }).length;
        const answeredCount = allProblems.filter(
          (_, pi) => answers[`${moduleIdx}-${groupIdx}-${pi}`]
        ).length;
        return (
          <div
            key={`${moduleIdx}-${groupIdx}`}
            className="card card-hover p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-semibold">{group.conceptTitle}</h3>
                {/* Wave 31 Job F — this concept title appears in
                    more than one module, so the card names its
                    module: without it the Moon guide showed two
                    identical "Orbit and phases" headings and the
                    module-2 problems read as module-1's. Unique
                    titles render exactly as before (no label). */}
                {showModuleLabel && (
                  <p className="mt-0.5 text-xs font-semibold text-ink-400">
                    Module {moduleNumber}
                    {moduleTitle && moduleTitle !== group.conceptTitle
                      ? ` · ${moduleTitle}`
                      : ""}
                  </p>
                )}
              </div>
              <span className="chip">
                {correctCount} of {allProblems.length} correct
                {answeredCount > 0 && answeredCount < allProblems.length
                  ? ` · ${answeredCount} answered`
                  : ""}
              </span>
            </div>

            <div className="mt-4 space-y-5">
              {allProblems.map((problem, pi) => {
                const key = `${moduleIdx}-${groupIdx}-${pi}`;
                const answer = answers[key];
                // Multiple-choice problems show their options as
                // clickable choices. The schema allows three OR four
                // options — the old check demanded exactly four, so a
                // 3-option question fell through to the free-text box
                // despite its MULTIPLE-CHOICE label (live re-test
                // 2026-11-26). Any problem with two or more options
                // gets the choices; anything else keeps the text box.
                const options = problem.options ?? [];
                return (
                  <div key={pi} className="border-t border-ink-100 pt-5 first:border-t-0 first:pt-0">
                    <p className="eyebrow">
                      Problem {pi + 1}
                      {problem.type ? ` · ${problem.type}` : ""}
                    </p>
                    <p className="mt-1.5 text-base font-bold leading-relaxed text-ink-900">
                      {problem.question}
                    </p>

                    {options.length >= 2 ? (
                      <div className="mt-3 grid gap-2 sm:grid-cols-2">
                        {options.map((opt) => {
                          const isCorrect = opt === problem.correctAnswer;
                          const isPicked = answer?.picked === opt;
                          let cls =
                            "";
                          if (answer) {
                            if (isCorrect)
                              cls = "option-correct";
                            else if (isPicked)
                              cls = "option-wrong";
                            else
                              cls = "option-dimmed";
                          }
                          return (
                            <button
                              key={opt}
                              type="button"
                              onClick={() =>
                                recordAnswer(
                                  key,
                                  opt,
                                  opt === problem.correctAnswer,
                                  problem,
                                  group,
                                  modules[moduleIdx]?.title
                                )
                              }
                              disabled={!!answer}
                              className={`option-btn ${cls}`}
                            >
                              <span>{opt}</span>
                              {answer && isCorrect && (
                                <CheckCircle2 className="h-5 w-5 shrink-0 text-green-600" />
                              )}
                              {answer && isPicked && !isCorrect && (
                                <XCircle className="h-5 w-5 shrink-0 text-red-600" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                        <input
                          value={drafts[key] ?? ""}
                          onChange={(e) =>
                            setDrafts((prev) => ({ ...prev, [key]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter")
                              submitShortAnswer(key, problem, group, modules[moduleIdx]?.title);
                          }}
                          disabled={!!answer || !!grading[key]}
                          placeholder="Type your answer…"
                          className="input min-w-0 flex-1 disabled:bg-ink-50"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            submitShortAnswer(key, problem, group, modules[moduleIdx]?.title)
                          }
                          disabled={!!answer || !!grading[key] || !(drafts[key] ?? "").trim()}
                          className="btn-primary"
                        >
                          {grading[key] ? "Checking…" : "Check"}
                        </button>
                      </div>
                    )}

                    {answer && (
                      <div
                        className={`mt-3 ${answer.correct ? "feedback-correct" : "feedback-wrong"}`}
                      >
                        <p className="font-semibold">
                          {answer.correct
                            ? "Correct!"
                            : `Not quite — the correct answer is: ${problem.correctAnswer}`}
                        </p>
                        <p className="mt-1">
                          <strong>Explanation:</strong> {problem.explanation}
                        </p>
                        <WhyWrongList
                          whyWrong={problem.whyWrong}
                          correctAnswer={problem.correctAnswer}
                        />
                        {!answer.correct && (
                          <button
                            type="button"
                            onClick={() =>
                              onAskTutor({
                                question: problem.question,
                                picked: answer.picked,
                                correctAnswer: problem.correctAnswer,
                                explanation: problem.explanation,
                                conceptTitle: group.conceptTitle,
                              })
                            }
                            className="btn-secondary mt-3 px-3 py-1.5"
                          >
                            <Sparkles className="h-4 w-4 text-brand-600" />
                            Ask AI Tutor
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Infinite practice (Dec 1–3 mega-spec, item 6): one tap
                generates a new similar problem for this concept — the
                same skill, different numbers/scenario, never a repeat. */}
            <div className="mt-4 border-t border-ink-100 pt-4">
              <button
                type="button"
                onClick={() => void generateMore(groupKey, group, modules[moduleIdx]?.title)}
                disabled={!!moreBusy[groupKey] || studyModeLocks?.blockSimilar}
                title={studyModeLocks?.blockSimilar ? "Similar problems are blocked during Study Mode" : undefined}
                className="btn-secondary px-3 py-1.5 text-sm"
              >
                {moreBusy[groupKey] ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                {moreBusy[groupKey] ? "Making a new problem…" : studyModeLocks?.blockSimilar ? "Similar problems blocked during Study Mode" : "New similar problem"}
              </button>
              {moreError[groupKey] && (
                <p className="mt-2 text-sm font-medium text-rose-700">{moreError[groupKey]}</p>
              )}
              {(extraProblems[groupKey] ?? []).length > 0 && (
                <p className="mt-2 text-xs font-medium text-ink-400">
                  {(extraProblems[groupKey] ?? []).length} extra problem{(extraProblems[groupKey] ?? []).length === 1 ? "" : "s"} generated for this concept — keep going as long as you like.
                </p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
