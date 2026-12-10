"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Calculator as CalculatorIcon, CheckCircle2, Clock, GraduationCap, Loader2, XCircle } from "lucide-react";
import { getGuideById, getSupabase, isSupabaseConfigured, type StudyGuideRow } from "@/lib/supabase";
import { localGuideKey } from "@/lib/errorTracking";
import { recordFinalTestResult } from "@/lib/guideProgress";
import Calculator, { type CalculatorPermission } from "@/components/Calculator";
import {
  FINAL_TEST_LOCAL_PREFIX,
  gradeFinalTest,
  pickFinalTestQuestions,
  readLocalGuideForFinalTest,
  type FinalTestQuestion,
} from "@/lib/finalTest";
import type { GenerateResult } from "@/app/page";

/**
 * Graded Final Test (Dec 1–3 mega-spec, item 7) — its own page at
 * /final-test/[id].
 *
 * Questions are sampled from the guide itself (never invented — see
 * lib/finalTest.ts pickFinalTestQuestions; a guide with few
 * multiple-choice questions gets a shorter test, and the page says
 * so). Timed: 1 minute per question. Each question has an optional
 * "show your work" box; that work is NOT auto-graded (an auto-grader
 * cannot honestly judge working) — it counts as submitted work in
 * the breakdown, and the letter grade comes from the auto-graded
 * questions only. The results screen shows the letter grade, the
 * breakdown, and every question with its explanation.
 */
export default function FinalTestPage() {
  const params = useParams();
  const id = Array.isArray(params.id) ? params.id[0] : params.id;
  const [row, setRow] = useState<StudyGuideRow | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "not-found">("loading");
  /** When a local (unsaved-guide) id has no stashed guide — a new
   *  tab, cleared storage — the page says so instead of the generic
   *  "wasn't found". */
  const [localMissing, setLocalMissing] = useState(false);
  const [started, setStarted] = useState(false);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [work, setWork] = useState<Record<number, string>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const submittedRef = useRef(false);
  /** Calculator toggle (Batch 4, B7.3) in the test header. The
   *  permission comes from the teacher's assignment setting when the
   *  test was launched from an assignment (?calculator=scientific or
   *  ?calculator=none); a self-started test allows the full calculator. */
  const [showCalculator, setShowCalculator] = useState(false);
  const [calculatorPermission, setCalculatorPermission] = useState<CalculatorPermission>("full");
  useEffect(() => {
    // Read ?calculator= from the URL on the client (avoids a
    // Suspense boundary for useSearchParams on this page).
    const param = new URLSearchParams(window.location.search).get("calculator");
    if (param === "scientific" || param === "none") setCalculatorPermission(param);
  }, []);

  useEffect(() => {
    if (!id) {
      setStatus("not-found");
      return;
    }
    // Unsaved in-session guide (Dec 5 fix): the guide was stashed
    // in this tab's sessionStorage by the "Take the graded final
    // test" button — read it back instead of Supabase. A missing
    // stash (new tab, cleared storage) is a plain not-found with an
    // honest hint, never a broken test.
    if (id.startsWith(FINAL_TEST_LOCAL_PREFIX)) {
      const local = readLocalGuideForFinalTest(id);
      if (local) {
        setRow({
          id,
          user_id: "",
          topic:
            (local.guideTitle as string | undefined) ||
            (local.topic as string | undefined) ||
            "Study guide",
          guide: local,
          kind: "guide",
          // Local-only row: never public, no author on file, stamped now.
          is_public: false,
          author_name: "",
          created_at: new Date().toISOString(),
        });
        setStatus("ready");
      } else {
        setLocalMissing(true);
        setStatus("not-found");
      }
      return;
    }
    if (!isSupabaseConfigured()) {
      setStatus("not-found");
      return;
    }
    getGuideById(id)
      .then((r) => {
        setRow(r);
        setStatus(r ? "ready" : "not-found");
      })
      .catch(() => setStatus("not-found"));
  }, [id]);

  const questions: FinalTestQuestion[] = useMemo(() => {
    if (!row) return [];
    return pickFinalTestQuestions(row.guide as unknown as GenerateResult, 20);
  }, [row]);

  // 1 minute per question, 10–45 minutes.
  const timeLimitSeconds = useMemo(
    () => Math.min(45, Math.max(10, questions.length)) * 60,
    [questions.length]
  );

  useEffect(() => {
    if (!started || submitted) return;
    setSecondsLeft(timeLimitSeconds);
    const timer = window.setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          window.clearInterval(timer);
          submit();
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
    // submit is stable enough here (reads refs/state via closure on submit)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, submitted, timeLimitSeconds]);

  function submit() {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setSubmitted(true);
  }

  const score = useMemo(() => {
    if (!submitted) return null;
    let correct = 0;
    questions.forEach((q, i) => {
      if (answers[i] === q.correctAnswer) correct++;
    });
    const showWorkSubmitted = questions.filter((_, i) => (work[i] ?? "").trim().length > 0).length;
    return gradeFinalTest({
      mcqTotal: questions.length,
      mcqCorrect: correct,
      showWorkTotal: questions.length,
      showWorkSubmitted,
    });
  }, [submitted, questions, answers, work]);

  /** Wave 31 Job C — record the submitted score into the guide's
   *  progress snapshot, so the readiness meter's "Section
   *  checkpoints" part counts it when the student goes back to
   *  the guide. Before this the score lived only on this page: a
   *  5/5 final test awarded 0/15 checkpoints and 0 readiness
   *  (Dec 10 re-test). The record uses the same (account, guide
   *  copy) identity the guide views use — `guide:<id>` for a
   *  saved guide, localGuideKey(title, studyGuide) for an
   *  unsaved one — and the current session's user (guest when
   *  signed out). The signature guard records each distinct
   *  result once, so a re-render never double-records and a
   *  retake with a different score records again (the snapshot
   *  keeps the best attempt). Best-effort: a failed record never
   *  breaks the results screen. */
  const recordedResultRef = useRef<string | null>(null);
  useEffect(() => {
    if (!submitted || !score || !row || !id) return;
    const signature = `${row.id}:${score.mcqCorrect}/${score.mcqTotal}`;
    if (recordedResultRef.current === signature) return;
    recordedResultRef.current = signature;
    void (async () => {
      try {
        const sb = getSupabase();
        const session = sb ? (await sb.auth.getSession()).data.session : null;
        const userId = session?.user?.id ?? null;
        const guide = row.guide as Record<string, unknown>;
        const guideKey = id.startsWith(FINAL_TEST_LOCAL_PREFIX)
          ? localGuideKey(
              (guide.guideTitle as string | undefined) || row.topic || "Study guide",
              typeof guide.studyGuide === "string" ? guide.studyGuide : ""
            )
          : `guide:${id}`;
        recordFinalTestResult(userId, guideKey, {
          correct: score.mcqCorrect,
          total: score.mcqTotal,
          passed: score.passed,
        });
      } catch {
        // The results screen stands on its own — a failed record
        // only means the meter won't count this attempt yet.
      }
    })();
  }, [submitted, score, row, id]);

  const mm = Math.floor(secondsLeft / 60);
  const ss = String(secondsLeft % 60).padStart(2, "0");

  if (status === "loading") {
    return (
      <main className="mx-auto flex max-w-2xl items-center justify-center gap-2 px-4 py-16 text-sm text-ink-600">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading your final test…
      </main>
    );
  }

  if (status === "not-found" || !row) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-16 text-center">
        <GraduationCap className="mx-auto h-8 w-8 text-brand-600" />
        <p className="mt-3 text-lg font-bold">That guide wasn&apos;t found</p>
        <p className="mt-1 text-sm text-ink-600">
          {localMissing
            ? "This test was started from an unsaved guide in another tab — go back to the guide and tap “Take the graded final test” again."
            : "The final test needs a saved guide to draw its questions from."}
        </p>
        <Link href="/" className="btn-primary mt-4 inline-flex">
          <ArrowLeft className="h-4 w-4" /> Back to Study Hub
        </Link>
      </main>
    );
  }

  const guideTitle =
    ((row.guide as Record<string, unknown>).guideTitle as string | undefined) || row.topic || "Study guide";

  if (!started) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-10">
        <Link href={`/guide/${row.id}`} className="text-sm font-semibold text-brand-600 hover:underline">
          ← Back to {guideTitle}
        </Link>
        <h1 className="mt-4 flex items-center gap-2 text-2xl font-bold tracking-tight">
          <GraduationCap className="h-6 w-6 text-brand-600" /> Graded Final Test
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          {questions.length} questions drawn from <strong>{guideTitle}</strong> — every question comes from the guide
          itself, nothing invented. Timed: {Math.round(timeLimitSeconds / 60)} minutes. Each question has an optional
          &ldquo;show your work&rdquo; box; that work is shown in your results but not auto-graded — only the
          multiple-choice answers are scored.
        </p>
        {questions.length < 10 && (
          <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
            This guide has only {questions.length} auto-gradeable questions, so the test is shorter than the usual 20.
            Generate more practice in the guide to get a full-length test.
          </p>
        )}
        <button type="button" onClick={() => setStarted(true)} className="btn-primary mt-6" disabled={questions.length === 0}>
          <Clock className="h-4 w-4" /> Start the test ({Math.round(timeLimitSeconds / 60)} min)
        </button>
      </main>
    );
  }

  if (submitted && score) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-10">
        <h1 className="text-2xl font-bold tracking-tight">Your result</h1>
        <div className="card mt-4 p-6 text-center">
          <p className="text-6xl font-bold tracking-tight">{score.letter}</p>
          <p className="mt-2 text-lg font-semibold">
            {score.mcqCorrect} / {score.mcqTotal} correct ({score.scorePct}%)
          </p>
          <p className="mt-2 text-sm leading-relaxed text-ink-600">{score.summary}</p>
          <p className="mt-1 text-sm font-semibold text-ink-700">
            {score.passed ? "Passed — nice work." : "Below the 70% pass mark — review the questions below, then retake it."}
          </p>
          <p className="mt-1 text-sm text-ink-600">
            This counts toward your guide&apos;s Section checkpoints — your readiness meter will include it when you go back.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link href={`/guide/${row.id}`} className="btn-secondary">
              Back to the guide
            </Link>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                submittedRef.current = false;
                setSubmitted(false);
                setAnswers({});
                setWork({});
                setStarted(true);
              }}
            >
              Retake the test
            </button>
          </div>
        </div>
        <div className="mt-6 space-y-4">
          {questions.map((q, i) => {
            const picked = answers[i];
            const correct = picked === q.correctAnswer;
            return (
              <div key={i} className="card p-4">
                <p className="text-sm font-semibold leading-relaxed">
                  {i + 1}. {q.question}
                </p>
                <p className={`mt-2 flex items-start gap-2 text-sm ${correct ? "text-emerald-700" : "text-rose-700"}`}>
                  {correct ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
                  <span>
                    Your answer: {picked ?? "— no answer —"}
                    {/* Wave 33 Job F — the corrected-value note, next
                        to the corrected value wherever it is shown:
                        after "Your answer" when the student got the
                        repaired key right, after "Correct:" when they
                        did not. The note never appears during the
                        test itself (it would leak the answer). */}
                    {correct && q.keyNote === "repaired" && (
                      <span className="italic"> (corrected to match the working)</span>
                    )}
                    {!correct && (
                      <>
                        {" "}
                        · Correct: <strong>{q.correctAnswer}</strong>
                        {q.keyNote === "repaired" && (
                          <span className="italic"> (corrected to match the working)</span>
                        )}
                      </>
                    )}
                  </span>
                </p>
                {q.explanation && <p className="mt-1 text-sm leading-relaxed text-ink-600">{q.explanation}</p>}
                {(work[i] ?? "").trim() && (
                  <p className="mt-2 rounded-lg bg-ink-50 px-3 py-2 text-sm text-ink-700">
                    <span className="font-semibold">Your working (not auto-graded):</span> {work[i]}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold tracking-tight">Final Test — {guideTitle}</h1>
        <span className={`flex items-center gap-1 rounded-full px-3 py-1 text-sm font-bold ${secondsLeft < 120 ? "bg-rose-100 text-rose-800" : "bg-ink-100 text-ink-700"}`}>
          <Clock className="h-4 w-4" /> {mm}:{ss} left
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setShowCalculator((v) => !v)}
          className="btn-secondary btn-sm"
          aria-expanded={showCalculator}
        >
          <CalculatorIcon className="h-4 w-4" /> {showCalculator ? "Hide calculator" : "Calculator"}
        </button>
        {calculatorPermission === "scientific" && (
          <span className="text-xs font-medium text-ink-500">Your teacher set this test to Scientific Only — no graphing.</span>
        )}
        {calculatorPermission === "none" && (
          <span className="text-xs font-medium text-ink-500">Your teacher set this test to No Calculator.</span>
        )}
      </div>
      {showCalculator && (
        <div className="card mt-3 p-4">
          <Calculator permission={calculatorPermission} />
        </div>
      )}
      <p className="mt-3 text-sm text-ink-500">
        {questions.length} questions · {Math.round(timeLimitSeconds / 60)} minutes · auto-submits when time runs out.
      </p>
      <div className="mt-6 space-y-5">
        {questions.map((q, i) => (
          <div key={i} className="card p-4">
            <p className="text-sm font-semibold leading-relaxed">
              {i + 1}. {q.question}
            </p>
            <div className="mt-3 grid gap-2">
              {q.options.map((opt) => (
                <label
                  key={opt}
                  className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium ${
                    answers[i] === opt ? "border-brand-500 bg-brand-50/50" : "border-ink-200 bg-white"
                  }`}
                >
                  <input
                    type="radio"
                    name={`final-q-${i}`}
                    checked={answers[i] === opt}
                    onChange={() => setAnswers((prev) => ({ ...prev, [i]: opt }))}
                    className="h-4 w-4 accent-indigo-600"
                  />
                  {opt}
                </label>
              ))}
            </div>
            <label className="mt-3 block text-xs font-semibold text-ink-500">
              Show your work (optional — shown in your results, not auto-graded)
              <textarea
                value={work[i] ?? ""}
                onChange={(e) => setWork((prev) => ({ ...prev, [i]: e.target.value }))}
                rows={2}
                className="input mt-1 w-full"
                placeholder="Write out your working here…"
              />
            </label>
          </div>
        ))}
      </div>
      <button type="button" onClick={submit} className="btn-primary mt-6 w-full justify-center">
        Submit test
      </button>
    </main>
  );
}
