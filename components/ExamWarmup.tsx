"use client";

import { useState } from "react";
import { CheckCircle2, Loader2, Timer, XCircle } from "lucide-react";
import type { GenerateResult } from "@/app/page";
import { authedFetch } from "@/lib/authedFetch";
import type { AgeTierId } from "@/lib/ageTier";

/**
 * Exam-Day 5-Minute Warmup (Dec 1–3 mega-spec, item 20): 5 quick
 * questions from the guide's highest-yield concepts, answered in
 * place, with instant right/wrong feedback. Built by /api/warmup
 * from the guide's own concepts only.
 */

type WarmupQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
};

export default function ExamWarmup({
  result,
  ageTier,
}: {
  result: GenerateResult;
  /** Student's age/grade tier — the warmup questions are worded
   *  for it. Optional: when absent, authedFetch below lets the
   *  route read the signed-in profile tier instead. */
  ageTier?: AgeTierId;
}) {
  const [questions, setQuestions] = useState<WarmupQuestion[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<number, string>>({});

  async function build() {
    setLoading(true);
    setError(null);
    try {
      const concepts = (result.modules ?? []).flatMap((m) => m.concepts ?? []).map((c) => ({
        title: c.title,
        definition: c.formulaOrDefinition,
      }));
      // authedFetch (Wave 10): the route reads ageTier from the
      // body first, then the signed-in profile — so a K–2 student
      // gets very simple wording even before an owner threads the
      // prop down. Signed out, a plain fetch and the route default.
      const res = await authedFetch("/api/warmup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guideTitle: result.guideTitle, concepts, ageTier }),
      });
      const data = (await res.json()) as { questions?: WarmupQuestion[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Couldn't build the warmup.");
      setQuestions(data.questions ?? []);
      setPicked({});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't build the warmup.");
    } finally {
      setLoading(false);
    }
  }

  const answered = Object.keys(picked).length;
  const correct = questions?.filter((q, i) => picked[i] === q.correctAnswer).length ?? 0;

  return (
    <section className="card p-4 sm:p-5" aria-label="Exam-day 5-minute warmup">
      <h3 className="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900">
        <Timer className="h-5 w-5 text-brand-600" /> Exam-day 5-minute warmup
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-ink-600">
        Test day? Five quick questions on the highest-yield ideas in this guide — a 5-minute refresher before you go in.
      </p>
      {!questions && (
        <button type="button" onClick={() => void build()} disabled={loading} className="btn-primary mt-3 px-3 py-1.5 text-sm">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Timer className="h-4 w-4" />}
          {loading ? "Building warmup…" : "Start the 5-minute warmup"}
        </button>
      )}
      {error && <p className="mt-2 text-sm font-medium text-rose-700">{error}</p>}
      {questions && questions.length > 0 && (
        <div className="mt-3 space-y-4">
          {answered === questions.length && (
            <p className="rounded-xl bg-brand-50 px-4 py-2 text-sm font-bold text-brand-800">
              You got {correct} of {questions.length} right. {correct === questions.length ? "You're ready — go get it." : "Review the ones you missed below, then go in."}
            </p>
          )}
          {questions.map((q, i) => {
            const choice = picked[i];
            return (
              <div key={i}>
                <p className="text-sm font-semibold leading-relaxed text-ink-900">
                  {i + 1}. {q.question}
                </p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {q.options.map((opt) => {
                    const isCorrect = opt === q.correctAnswer;
                    const isPicked = opt === choice;
                    let cls = "border-ink-200 bg-white";
                    if (choice) {
                      if (isCorrect) cls = "border-emerald-500 bg-emerald-50";
                      else if (isPicked) cls = "border-rose-500 bg-rose-50";
                      else cls = "border-ink-100 bg-white opacity-60";
                    }
                    return (
                      <button
                        key={opt}
                        type="button"
                        disabled={!!choice}
                        onClick={() => setPicked((prev) => ({ ...prev, [i]: opt }))}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm font-medium ${cls}`}
                      >
                        {choice && isCorrect && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />}
                        {choice && isPicked && !isCorrect && <XCircle className="h-4 w-4 shrink-0 text-rose-500" />}
                        {opt}
                      </button>
                    );
                  })}
                </div>
                {choice && (
                  <p className="mt-2 text-sm leading-relaxed text-ink-600">
                    {choice === q.correctAnswer ? "Correct. " : `Not quite — the answer is ${q.correctAnswer}. `}
                    {q.explanation}
                  </p>
                )}
              </div>
            );
          })}
          <button type="button" onClick={() => void build()} disabled={loading} className="btn-secondary px-3 py-1.5 text-sm">
            New warmup questions
          </button>
        </div>
      )}
    </section>
  );
}
