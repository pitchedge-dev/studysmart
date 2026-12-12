"use client";

import { useEffect, useRef, useState } from "react";
import { Lightbulb, Zap } from "lucide-react";
import type { CurveballQuestion } from "@/lib/curveball";

/**
 * Curveball application questions (Dec 1–3 mega-spec, item 5).
 *
 * The guide's 2 unfamiliar problems, in their own dedicated section.
 * Each one shows the skill it tests, a revealable hint, and a
 * revealable answer + step-by-step explanation — the student tries
 * the problem first and only then checks the answer. Nothing here is
 * generated on the spot: these are the curveballQuestions the guide
 * itself was generated with.
 */
export default function CurveballSection({
  questions,
  onAttempt,
  attempted,
}: {
  questions: CurveballQuestion[];
  /**
   * Fired once per question, the first time the student reveals its
   * answer — they tried the problem, so it counts as attempted in
   * "Your progress" (answered / total questions). Curveballs are
   * never scored as right or wrong: they are open-ended, so they
   * count toward answered, never toward correct (Wave 20 Job B).
   */
  onAttempt?: (index: number) => void;
  /**
   * Attempts restored from the guide's persisted progress (Wave 22
   * Job B — the parent owns this map and restores it on load). A
   * curveball attempted before a reload re-opens with its answer
   * revealed, matching the "Your progress" count. Without it the
   * section behaves exactly as before.
   */
  attempted?: Record<number, boolean>;
}) {
  const [hintOpen, setHintOpen] = useState<Record<number, boolean>>({});
  const [answerOpen, setAnswerOpen] = useState<Record<number, boolean>>(() => attempted ?? {});

  // Wave 22 Job B — the parent restores `attempted` after mount
  // (its restore effect runs post-render), so merge restored
  // attempts in when they arrive. Attempts only ever gain `true`
  // entries. The merged set remembers which indices were already
  // merged in, so hiding an answer the student re-hid is never
  // undone by revealing a different one later — a re-hide is
  // local display state, not an un-attempt.
  const mergedAttemptedRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    if (!attempted) return;
    const fresh: number[] = [];
    for (const [k, v] of Object.entries(attempted)) {
      const idx = Number(k);
      if (v && !mergedAttemptedRef.current.has(idx)) {
        mergedAttemptedRef.current.add(idx);
        fresh.push(idx);
      }
    }
    if (fresh.length === 0) return;
    setAnswerOpen((prev) => {
      const next = { ...prev };
      for (const idx of fresh) next[idx] = true;
      return next;
    });
  }, [attempted]);

  if (!questions || questions.length === 0) return null;

  function toggleAnswer(i: number) {
    // First reveal only: re-hiding and re-showing is the same
    // attempt, not a new one.
    if (!answerOpen[i]) onAttempt?.(i);
    setAnswerOpen((prev) => ({ ...prev, [i]: !prev[i] }));
  }

  return (
    <section id="curveball" data-guide-section="curveball" className="scroll-mt-32">
      <h2 className="flex items-center gap-2 text-xl font-extrabold tracking-tight">
        <Zap className="h-5 w-5 text-brand-600" /> Curveball questions
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-ink-400">
        Unfamiliar problems — solve them by connecting the fundamentals in this guide. Try each one before revealing
        the answer.
      </p>
      <div className="mt-4 space-y-4">
        {questions.map((q, i) => (
          <div key={i} className="card p-5 sm:p-6">
            <p className="text-sm font-semibold text-brand-700">
              {q.label ? `${q.label} · ` : ""}Tests: {q.skill}
            </p>
            <p className="mt-2 text-base font-bold leading-relaxed text-ink-900">{q.question}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {q.hint && (
                <button
                  type="button"
                  onClick={() => setHintOpen((prev) => ({ ...prev, [i]: !prev[i] }))}
                  className="btn-secondary px-3 py-1.5 text-sm"
                >
                  <Lightbulb className="h-4 w-4" /> {hintOpen[i] ? "Hide hint" : "Show hint"}
                </button>
              )}
              <button
                type="button"
                onClick={() => toggleAnswer(i)}
                className="btn-secondary px-3 py-1.5 text-sm"
              >
                {answerOpen[i] ? "Hide answer" : "Show answer + explanation"}
              </button>
            </div>
            {hintOpen[i] && q.hint && (
              <p className="feedback-neutral mt-3">
                <strong>Hint:</strong> {q.hint}
              </p>
            )}
            {answerOpen[i] && (
              <div className="feedback-neutral mt-3">
                <p>
                  <strong>Answer:</strong> {q.answer}
                </p>
                <p className="mt-1">{q.explanation}</p>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
