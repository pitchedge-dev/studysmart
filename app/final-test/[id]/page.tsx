"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Calculator as CalculatorIcon, CheckCircle2, ChevronLeft, ChevronRight, Clock, GraduationCap, Loader2, RefreshCw, XCircle } from "lucide-react";
import { getGuideById, getSupabase, isSupabaseConfigured, type StudyGuideRow } from "@/lib/supabase";
import { localGuideKey } from "@/lib/errorTracking";
import { recordFinalTestResult } from "@/lib/guideProgress";
import Calculator, { type CalculatorPermission } from "@/components/Calculator";
import {
  FINAL_TEST_CUMULATIVE_PREFIX,
  FINAL_TEST_LOCAL_PREFIX,
  MAX_FINAL_TEST_QUESTIONS,
  MIN_FINAL_TEST_QUESTIONS,
  exactCumulativeQuestions,
  finalTestTargetCount,
  gradeFinalTest,
  pickFinalTestQuestionsWeighted,
  readCumulativeTestForFinalTest,
  readLocalGuideForFinalTest,
  type CumulativeTestPayload,
  type FinalTestQuestion,
} from "@/lib/finalTest";
import type { GenerateResult } from "@/app/page";
import { announceReviewMilestone } from "@/lib/reviews";
import {
  loadBlindSpots,
  loadBlindSpotsMerged,
  type BlindSpot,
} from "@/lib/studySignals";
import { sanitizeGuide } from "@/lib/guideQuality";
import ShareResultCard from "@/components/ShareResultCard";
import ReviewPromptHost from "@/components/ReviewPromptHost";
import { createAutosaveStore, type AutosaveStore } from "@/lib/studyModeAutosave";

/**
 * Graded Final Test (Dec 1–3 mega-spec, item 7) — its own page at
 * /final-test/[id].
 *
 * Questions are sampled from the guide itself (never invented — see
 * lib/finalTest.ts pickFinalTestQuestions). Timed: 1 minute per
 * question. Each question has an optional "show your work" box; that
 * work is NOT auto-graded (an auto-grader cannot honestly judge
 * working) — it counts as submitted work in the breakdown, and the
 * letter grade comes from the auto-graded questions only. The
 * results screen shows the letter grade, the breakdown, and every
 * question with its explanation.
 *
 * Wave 34 Job D — a test must actually be a test (sizing
 * corrected by the user Dec 11, Wave 36 Job A; single-topic
 * count made uniform Wave 37 Job A):
 *  - a single guide is a single topic: exactly 20 questions,
 *    however many modules it has, and never 5. A cumulative
 *    test over several guides is 10 * topics - 5 (2 topics
 *    -> exactly 15, 3 -> 25, 7 -> 65, capped at 10 / 95);
 *  - when the guide's auto-gradeable pool is short of the target,
 *    the page tops the guide up via /api/final-test-topup (fresh
 *    questions generated from the guide's own concepts, in-session
 *    only — the saved guide is untouched);
 *  - when a single guide's pool is still below the 20-question
 *    minimum after the top-up, the page shows an honest error
 *    and NEVER starts a test — no silent 5-question "test".
 *    Short of the target but at/above the minimum, the intro
 *    screen names the exact shortfall before the student
 *    chooses to start. A cumulative test must meet its exact
 *    formula target (15 included — the 20 floor is for single
 *    guides); short of it, the page refuses and names the
 *    shortfall instead of silently serving fewer questions;
 *  - the test itself is one question at a time — a focused
 *    full-page view with a progress bar, an answered count, and a
 *    question navigator to jump to any question — not a long
 *    scrolling list of every question at once.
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
  /** The guide the test draws from: the saved guide, replaced by
   *  the topped-up guide when /api/final-test-topup adds fresh
   *  questions. In-session only — the saved guide is never
   *  rewritten here. */
  const [testGuide, setTestGuide] = useState<GenerateResult | null>(null);
  /** Top-up state (Wave 34 Job D): "idle" before the first
   *  attempt, "topping" while the route runs, "done" when it
   *  landed (or was never needed), "failed" when the route
   *  answered with an error or added nothing. */
  const [topUpState, setTopUpState] = useState<"idle" | "topping" | "done" | "failed">("idle");
  /** Honest detail from the last top-up attempt (Wave 35 Job A):
   *  the route's error, or how many questions it actually added —
   *  shown on the shortfall screen so a retry never looks like a
   *  silent no-op. */
  const [topUpMessage, setTopUpMessage] = useState<string | null>(null);
  /** Mega-Merge cumulative test payload (Wave 35 Job A), when the
   *  id is cumulative-*: questions already drawn round-robin
   *  across every merged guide by lib/finalTest.ts. */
  const [cumulative, setCumulative] = useState<CumulativeTestPayload | null>(null);
  const topUpTriedRef = useRef<string | null>(null);
  /** Wave 43 Job E — the yellow Brain Dump blind spots for this
   *  guide (empty when no dump was ever graded, or the last grade
   *  missed nothing: the test then behaves exactly as before). */
  const [blindSpots, setBlindSpots] = useState<BlindSpot[]>([]);
  const blindSpotsLoadedRef = useRef(false);
  /** True once the blind-spot load settled (found or not) — the
   *  top-up waits for it so fresh questions can aim at the spots. */
  const [blindSpotsReady, setBlindSpotsReady] = useState(false);
  /** Blind spots frozen at test start: a late load must never swap
   *  questions mid-test. */
  const [frozenBlindSpots, setFrozenBlindSpots] = useState<BlindSpot[] | null>(null);
  const [started, setStarted] = useState(false);
  const [current, setCurrent] = useState(0);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [work, setWork] = useState<Record<number, string>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [grading, setGrading] = useState(false);
  const [gradeError, setGradeError] = useState<string | null>(null);
  const [grades, setGrades] = useState<Record<number, { points: number; feedback: string }>>({});
  const submittedRef = useRef(false);
  // Wave 48 keystroke autosave: answers + work saved locally on
  // every change (400ms debounce, inside the 1s watchdog target),
  // restored after a crash/refresh, cleared on submit.
  const autosaveRef = useRef<AutosaveStore | null>(null);
  if (!autosaveRef.current && typeof window !== "undefined") {
    autosaveRef.current = createAutosaveStore(window.localStorage);
  }
  const autosaveRestoredRef = useRef(false);
  useEffect(() => {
    if (!id || autosaveRestoredRef.current) return;
    autosaveRestoredRef.current = true;
    const rec = autosaveRef.current?.restore(`final-test:${id}`, "this-device");
    if (!rec) return;
    const a: Record<number, string> = {}; const w: Record<number, string> = {};
    for (const [k, v] of Object.entries(rec.answers)) {
      const m = /^([aw]):(\d+)$/.exec(k);
      if (m) (m[1] === "a" ? a : w)[Number(m[2])] = v;
    }
    if (Object.keys(a).length) setAnswers(a);
    if (Object.keys(w).length) setWork(w);
    const flush = () => autosaveRef.current?.flush();
    window.addEventListener("pagehide", flush);
    return () => { window.removeEventListener("pagehide", flush); flush(); };
  }, [id]);
  useEffect(() => {
    if (!id || submittedRef.current) return;
    if (!Object.keys(answers).length && !Object.keys(work).length) return;
    const merged: Record<string, string> = {};
    for (const [k, v] of Object.entries(answers)) merged[`a:${k}`] = v;
    for (const [k, v] of Object.entries(work)) merged[`w:${k}`] = v;
    autosaveRef.current?.scheduleSave({
      assignmentId: `final-test:${id}`, studentId: "this-device", answers: merged });
  }, [answers, work, id]);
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
    if (id.startsWith(FINAL_TEST_CUMULATIVE_PREFIX)) {
      const payload = readCumulativeTestForFinalTest(id);
      if (payload) {
        setCumulative(payload);
        setRow({
          id,
          user_id: "",
          topic: payload.title,
          guide: { guideTitle: payload.title },
          kind: "guide",
          is_public: false,
          author_name: "",
          created_at: new Date().toISOString(),
        });
        setTopUpState("done");
        setStatus("ready");
      } else {
        setLocalMissing(true);
        setStatus("not-found");
      }
      return;
    }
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
        setTestGuide(sanitizeGuide(local as never) as unknown as GenerateResult);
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
        if (r) setTestGuide(sanitizeGuide(r.guide as never) as unknown as GenerateResult);
        setStatus(r ? "ready" : "not-found");
      })
      .catch(() => setStatus("not-found"));
  }, [id]);

  // The target (Wave 37 Job A): a single guide is exactly 20;
  // a cumulative test is its formula count (2 guides 15,
  // 3 -> 25, 7 -> 65, capped at 95).
  const target = useMemo(
    () =>
      cumulative
        ? cumulative.target
        : testGuide
          ? finalTestTargetCount(testGuide)
          : MIN_FINAL_TEST_QUESTIONS,
    [cumulative, testGuide]
  );
  // Topics are guides: a single guide is 1 topic however many
  // modules it has (Wave 37 Job A — module count used to leak
  // into this copy, promising e.g. a 25-question test for a
  // 3-module guide while 20 were served).
  const topicCount = cumulative ? cumulative.topics.length : 1;

  // Load this guide's blind spots once the guide identity is known:
  // guide:<id> for a saved guide, the content-hash key for a local
  // one — the same identity the Brain Dump saved them under.
  useEffect(() => {
    if (!row || !id || cumulative || blindSpotsLoadedRef.current) return;
    blindSpotsLoadedRef.current = true;
    const guide = row.guide as Record<string, unknown>;
    const guideKey = id.startsWith(FINAL_TEST_LOCAL_PREFIX)
      ? localGuideKey(
          (guide.guideTitle as string | undefined) || row.topic || "Study guide",
          typeof guide.studyGuide === "string" ? guide.studyGuide : ""
        )
      : `guide:${id}`;
    void (async () => {
      try {
        const sb = getSupabase();
        const session = sb ? (await sb.auth.getSession()).data.session : null;
        const userId = session?.user?.id ?? null;
        setBlindSpots(loadBlindSpots(userId, guideKey));
        setBlindSpots(await loadBlindSpotsMerged(userId, guideKey));
      } catch {
        // No blind spots loaded — the test is the plain test.
      } finally {
        setBlindSpotsReady(true);
      }
    })();
  }, [row, id, cumulative]);

  const picked = useMemo(() => {
    if (!testGuide) {
      return { questions: [] as FinalTestQuestion[], allocation: { reservedSlots: 0, targetedSpots: [] as string[] } };
    }
    return pickFinalTestQuestionsWeighted(
      testGuide,
      target,
      frozenBlindSpots ?? blindSpots
    );
  }, [testGuide, target, blindSpots, frozenBlindSpots]);

  useEffect(() => {
    if (started && frozenBlindSpots === null) setFrozenBlindSpots(blindSpots);
  }, [started, blindSpots, frozenBlindSpots]);

  const questions: FinalTestQuestion[] = useMemo(() => {
    // Exact means exact (Wave 37 Job A): even an oversized
    // stashed payload serves only its formula target.
    if (cumulative) return exactCumulativeQuestions(cumulative.questions, target);
    return picked.questions;
  }, [cumulative, picked, target]);

  /** Wave 34 Job D — top the guide up when its pool is short of
   *  the target. Runs once per guide, before the test starts:
   *  the route generates fresh multiple-choice questions from the
   *  guide's own concepts and returns the topped-up guide, which
   *  replaces the in-session guide above (the saved guide is
   *  untouched). A failed top-up leaves the original pool and the
   *  shortfall handling below says so honestly — the page never
   *  invents questions itself. */
  const runTopUp = async (guide: GenerateResult, wanted: number) => {
    // Wave 35 Job A — the retry button calls this DIRECTLY (the
    // old button only reset state and relied on the effect below
    // re-firing; combined with the route returning the guide
    // unchanged, it looked like a no-op). Loading shows via
    // topUpState === "topping"; the outcome is named in
    // topUpMessage either way.
    setTopUpState("topping");
    setTopUpMessage(null);
    try {
      const res = await fetch("/api/final-test-topup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guide,
          target: wanted,
          // Wave 43 Job E: fresh questions aim their toughest at
          // the yellow blind spots (empty = plain top-up).
          blindSpots: blindSpots.map((spot) => spot.concept),
        }),
      });
      const data = (await res.json()) as {
        guide?: GenerateResult;
        added?: number;
        autoGradeable?: number;
        error?: string;
      };
      if (data.guide) setTestGuide(sanitizeGuide(data.guide as never) as typeof data.guide);
      if (!res.ok || !data.guide) {
        setTopUpState("failed");
        setTopUpMessage(
          data.error ?? "The question generator didn't answer — try again in a moment."
        );
        return;
      }
      setTestGuide(sanitizeGuide(data.guide as never) as typeof data.guide);
      setTopUpState("done");
      setTopUpMessage(
        typeof data.added === "number" && data.added > 0
          ? `Added ${data.added} new question${data.added === 1 ? "" : "s"} — this guide now has ${data.autoGradeable ?? "?"} rubric-gradeable open-ended questions.`
          : "The generator couldn't add any new questions this time."
      );
    } catch {
      setTopUpState("failed");
      setTopUpMessage("Couldn't reach the question generator — check your connection and try again.");
    }
  };

  useEffect(() => {
    if (!testGuide || !id || started || cumulative) return;
    if (!blindSpotsReady) return;
    if (topUpState !== "idle") return;
    if (topUpTriedRef.current === id) return;
    if (questions.length >= target) {
      setTopUpState("done");
      return;
    }
    topUpTriedRef.current = id;
    void runTopUp(testGuide, target);
    // questions/target are derived from testGuide; re-running on
    // them would re-enter after the top-up lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testGuide, id, started, topUpState, target, blindSpotsReady]);

  // Shortfall, from the real sampled pool (Wave 34 Job D; Wave 36
  // Job A): a single guide below the 20-question minimum cannot
  // start at all; short of its target but at/above the minimum
  // the intro screen names the gap before the student chooses to
  // start. A cumulative test has no 20 floor — its formula
  // target IS the minimum (a 2-topic test is 15), and anything
  // short of that target is refused with the exact shortfall
  // rather than silently served as a shorter test.
  const minimum = cumulative ? target : MIN_FINAL_TEST_QUESTIONS;
  const meetsMinimum = questions.length >= minimum;
  const meetsTarget = questions.length >= target;
  const answeredCount = useMemo(
    () => questions.filter((_, i) => (answers[i] ?? "").trim().length > 0).length,
    [questions, answers]
  );

  // 1 minute per question, 10 minutes to the 95-question cap —
  // a 95-question cumulative test gets its full 95 minutes.
  const timeLimitSeconds = useMemo(
    () => Math.min(MAX_FINAL_TEST_QUESTIONS, Math.max(10, questions.length)) * 60,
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

  async function gradeAnswers(onlyPending = false) {
    const pendingIdx = questions.map((_, i) => i).filter((i) =>
      (answers[i] ?? "").trim().length > 0 && (!onlyPending || grades[i] === undefined));
    const next: Record<number, { points: number; feedback: string }> = { ...grades };
    questions.forEach((_, i) => {
      if (!(answers[i] ?? "").trim()) next[i] = { points: 0, feedback: "No answer written — 0 points. Work the model solution below step by step, then retake." };
    });
    if (!pendingIdx.length) { setGrades(next); setGradeError(null); return; }
    setGrading(true); setGradeError(null);
    try {
      const res = await fetch("/api/final-test-grade", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: pendingIdx.map((i) => ({
          index: i, question: questions[i].question, modelAnswer: questions[i].correctAnswer,
          rubric: questions[i].rubric ?? questions[i].explanation, studentAnswer: answers[i],
        })) }),
      });
      const data = (await res.json()) as { grades?: Array<{ index: number; points: number; feedback: string }>; error?: string };
      for (const g of data.grades ?? []) next[g.index] = { points: g.points, feedback: g.feedback };
      setGrades(next);
      if (!res.ok) setGradeError(data.error ?? "Rubric grading is busy — answers saved, no score invented. Retry grading.");
    } catch {
      setGrades(next);
      setGradeError("Couldn't reach the rubric grader — answers saved, no score invented. Retry grading.");
    } finally { setGrading(false); }
  }

  function submit() {
    if (submittedRef.current) return;
    submittedRef.current = true;
    if (id) autosaveRef.current?.clearOnSubmit(`final-test:${id}`, "this-device");
    setSubmitted(true);
    void gradeAnswers();
  }

  const pendingCount = questions.filter((_, i) => grades[i] === undefined).length;
  const score = useMemo(() => {
    if (!submitted) return null;
    const points = questions.reduce((sum, _, i) => sum + (grades[i]?.points ?? 0), 0);
    return gradeFinalTest({ total: questions.length, pointsEarned: points,
      graded: questions.length - pendingCount, pending: pendingCount });
  }, [submitted, questions, grades, pendingCount]);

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
    if (!submitted || !score || score.pending > 0 || !row || !id || cumulative) return;
    const signature = `${row.id}:${score.pointsEarned}/${score.total}`;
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
          correct: Math.round(score.pointsEarned),
          total: score.total,
          passed: score.passed,
        });
      } catch {
        // The results screen stands on its own — a failed record
        // only means the meter won't count this attempt yet.
      }
    })();
  }, [submitted, score, row, id]);

  // Wave 38 Job B — a submitted Graded Final Test (single-topic or
  // cumulative) is a review milestone. Announced only once the
  // results screen exists, never during the test; the host asks
  // once per account, ever, after a delay. The signature guard
  // keeps a re-render / retake in this mount from re-announcing.
  const reviewMilestoneRef = useRef(false);
  useEffect(() => {
    if (!submitted || !score || score.pending > 0 || reviewMilestoneRef.current) return;
    reviewMilestoneRef.current = true;
    announceReviewMilestone("final-test");
  }, [submitted, score]);

  const mm = Math.floor(secondsLeft / 60);
  const ss = String(secondsLeft % 60).padStart(2, "0");
  const currentQuestion = questions[current];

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
    cumulative?.title ||
    ((row.guide as Record<string, unknown>).guideTitle as string | undefined) || row.topic || "Study guide";
  const backHref = cumulative ? "/" : `/guide/${row.id}`;
  const backLabel = cumulative ? "Back to Study Hub" : `Back to ${guideTitle}`;

  if (!started) {
    // Wave 34 Job D — the top-up is still running: say what is
    // happening instead of showing a test that is about to grow.
    // Wave 35 Job A: this screen IS the retry button's loading
    // state — tapping "Try generating more questions" calls the
    // top-up directly and lands here until it answers.
    if (topUpState === "topping") {
      return (
        <main className="mx-auto flex max-w-2xl flex-col items-center justify-center gap-2 px-4 py-16 text-center">
          <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
          <p className="text-sm font-semibold">Building your full test…</p>
          <p className="text-sm text-ink-600">
            Your guide has {questions.length} test questions so far — generating {target - questions.length} more to
            reach the {target}-question target for its {topicCount} topic{topicCount === 1 ? "" : "s"}.
          </p>
        </main>
      );
    }
    // Wave 34 Job D — below the minimum even after the top-up
    // (20 for a single guide; the exact formula target for a
    // cumulative test): an honest error naming the shortfall,
    // and NO test. A 5-question "test" is never served, and a
    // cumulative test is never silently shorter than promised.
    if (!meetsMinimum) {
      return (
        <main className="mx-auto max-w-2xl px-4 py-10">
          <Link href={backHref} className="text-sm font-semibold text-brand-600 hover:underline">
            ← {backLabel}
          </Link>
          <h1 className="mt-4 flex items-center gap-2 text-2xl font-bold tracking-tight">
            <GraduationCap className="h-6 w-6 text-brand-600" /> Graded Final Test
          </h1>
          <div className="card mt-4 border-rose-200 bg-rose-50 p-4">
            <p className="text-sm font-bold text-rose-800">
              {cumulative
                ? "Couldn't build the full cumulative test"
                : "Couldn't build a full test from this guide"}
            </p>
            <p className="mt-1 text-sm leading-relaxed text-rose-700">
              {cumulative ? (
                <>
                  These {topicCount} guides only supplied {questions.length} rubric-gradeable open-ended question
                  {questions.length === 1 ? "" : "s"} — a {topicCount}-topic cumulative test needs{" "}
                  {target} questions, so it&apos;s {target - questions.length} short. Generate more
                  practice in those guides first, then merge them again.
                </>
              ) : (
                <>
                  This guide has only {questions.length} rubric-gradeable open-ended question{questions.length === 1 ? "" : "s"} — a
                  single-topic test is exactly {target} questions. The question generator
                  {topUpState === "failed" ? " didn't answer when we tried to add more" : " couldn't add enough"}.
                  Generate more practice in the guide first, then come back for the test.
                </>
              )}
            </p>
            {topUpMessage && <p className="mt-2 text-sm font-semibold text-rose-800">{topUpMessage}</p>}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {testGuide && !cumulative && (
              <button
                type="button"
                className="btn-primary"
                onClick={() => void runTopUp(testGuide, target)}
              >
                <RefreshCw className="h-4 w-4" /> Try generating more questions
              </button>
            )}
            <Link href={backHref} className="btn-secondary">
              {cumulative ? "Back to Study Hub" : "Back to the guide"}
            </Link>
          </div>
        </main>
      );
    }
    return (
      <main className="mx-auto max-w-2xl px-4 py-10">
        <Link href={backHref} className="text-sm font-semibold text-brand-600 hover:underline">
          ← {backLabel}
        </Link>
        <h1 className="mt-4 flex items-center gap-2 text-2xl font-bold tracking-tight">
          <GraduationCap className="h-6 w-6 text-brand-600" /> Graded Final Test
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          {questions.length} open-ended multi-step questions drawn from <strong>{guideTitle}</strong> at 1.2× above-test
          intensity (at least 70% scenario/data, no multiple choice, no True/False). Timed: {Math.round(timeLimitSeconds / 60)} minutes.
          Write your full working — Equivalent-Answer/Rubric AI grades every step with partial credit.
        </p>
        {!cumulative && picked.allocation.reservedSlots > 0 && (
          <p className="mt-3 rounded-xl bg-yellow-50 px-3 py-2 text-sm font-medium text-yellow-900">
            {picked.allocation.reservedSlots} of the toughest questions
            target your yellow Brain Dump blind spots
            {picked.allocation.targetedSpots.length > 0
              ? `: ${picked.allocation.targetedSpots.slice(0, 3).join(" · ")}${picked.allocation.targetedSpots.length > 3 ? " · …" : ""}`
              : ""}
            . The rest still cover the whole guide.
          </p>
        )}
        {!meetsTarget && (
          <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
            This test is short of its {target}-question target — the guide only had{" "}
            {questions.length} rubric-gradeable open-ended questions{topUpState === "failed" ? ", and the question generator didn't answer when we tried to add more" : ""}. You can
            start with {questions.length} questions, or go back to the guide and generate more practice first.
          </p>
        )}
        <div className="mt-6 flex flex-wrap gap-2">
          <button type="button" onClick={() => setStarted(true)} className="btn-primary">
            <Clock className="h-4 w-4" /> Start the test ({Math.round(timeLimitSeconds / 60)} min)
          </button>
          {!meetsTarget && testGuide && !cumulative && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => void runTopUp(testGuide, target)}
            >
              <RefreshCw className="h-4 w-4" /> Try topping up again
            </button>
          )}
        </div>
      </main>
    );
  }

  if (submitted && score) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-10">
        {/* Wave 38 Job B — milestone review popup host (results
            screen only; never mounted during the test). */}
        <ReviewPromptHost />
        <h1 className="text-2xl font-bold tracking-tight">Your result</h1>
        <div className="card mt-4 p-6 text-center">
          <p className="text-6xl font-bold tracking-tight">{score.letter}</p>
          <p className="mt-2 text-lg font-semibold">
            {grading || score.pending > 0 ? "Grading…" : `${score.pointsEarned.toFixed(score.pointsEarned % 1 ? 1 : 0)} / ${score.total} points (${score.scorePct}%)`}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-ink-600">{score.summary}</p>
          {score.pending > 0 ? (
            <div className="mt-2">
              <p className="text-sm font-semibold text-amber-800">{grading ? "Rubric grader is marking your steps…" : gradeError ?? "Some answers are still queued for grading — no final score yet."}</p>
              {!grading && <button type="button" className="btn-primary mt-2" onClick={() => void gradeAnswers(true)}><RefreshCw className="h-4 w-4" /> Retry grading</button>}
            </div>
          ) : (
            <p className="mt-1 text-sm font-semibold text-ink-700">
              {score.passed ? "Passed — nice work." : "Below the 70% pass mark — review the step feedback below, then retake it."}
            </p>
          )}
          {!meetsTarget && (
            <p className="mt-1 text-sm text-ink-600">
              This test had {questions.length} questions, short of the {target}-question target — generate more
              practice in the guide for a full-length test next time.
            </p>
          )}
          {!cumulative && (
            <p className="mt-1 text-sm text-ink-600">
              This counts toward your guide&apos;s Section checkpoints — your readiness meter will include it when you go back.
            </p>
          )}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link href={backHref} className="btn-secondary">
              {cumulative ? "Back to Study Hub" : "Back to the guide"}
            </Link>
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                submittedRef.current = false;
                setSubmitted(false);
                setAnswers({});
                setWork({});
                setGrades({}); setGradeError(null);
                setCurrent(0);
                setStarted(true);
              }}
            >
              Retake the test
            </button>
            {score.pending === 0 && (
              <ShareResultCard
                data={{
                  kind: "test",
                  headline: `${score.scorePct}%`,
                  topic: guideTitle,
                  detail: `${score.pointsEarned}/${score.total} points`,
                  grade: score.letter,
                }}
              />
            )}
          </div>
        </div>
        <div className="mt-6 space-y-4">
          {questions.map((q, i) => {
            const g = grades[i];
            const full = g !== undefined && g.points >= 0.999;
            return (
              <div key={i} className="card p-4">
                <p className="text-sm font-semibold leading-relaxed">{i + 1}. {q.question}</p>
                <p className={`mt-2 flex items-start gap-2 text-sm ${full ? "text-emerald-700" : "text-rose-700"}`}>
                  {full ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
                  <span>{g ? `${g.points.toFixed(g.points % 1 ? 2 : 0)} / 1 point${g.points === 1 ? "" : "s"}` : "Queued for rubric grading — no score yet"}</span>
                </p>
                <p className="mt-2 rounded-lg bg-ink-50 px-3 py-2 text-sm text-ink-700">
                  <span className="font-semibold">Your answer:</span> {(answers[i] ?? "").trim() || "— no answer —"}
                </p>
                {g && <p className="mt-2 text-sm leading-relaxed text-ink-700"><span className="font-semibold">Step feedback:</span> {g.feedback}</p>}
                <p className="mt-2 text-sm leading-relaxed text-ink-600">
                  <span className="font-semibold">Model answer:</span> {q.correctAnswer}
                  {q.keyNote === "repaired" && <span className="italic"> (corrected to match the working)</span>}
                </p>
                {q.explanation && <p className="mt-1 text-sm leading-relaxed text-ink-600"><span className="font-semibold">Full step solution:</span> {q.explanation}</p>}
              </div>
            );
          })}
        </div>
      </main>
    );
  }

  // Wave 34 Job D — the test itself: one question at a time, a
  // focused full-page view with a progress bar, an answered count,
  // and a navigator to jump to any question.
  const unanswered = questions.length - answeredCount;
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
      <div className="mt-4">
        <div className="flex items-center justify-between text-sm font-semibold text-ink-700">
          <span>
            Question {current + 1} of {questions.length}
          </span>
          <span>
            {answeredCount} answered · {unanswered} left
          </span>
        </div>
        <div
          className="mt-1 h-2 overflow-hidden rounded-full bg-ink-100"
          role="progressbar"
          aria-valuenow={answeredCount}
          aria-valuemin={0}
          aria-valuemax={questions.length}
          aria-label="Questions answered"
        >
          <div
            className="h-full rounded-full bg-brand-600 transition-all"
            style={{ width: `${questions.length > 0 ? (answeredCount / questions.length) * 100 : 0}%` }}
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Jump to a question">
          {questions.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setCurrent(i)}
              aria-label={`Question ${i + 1}${(answers[i] ?? "").trim() ? " (answered)" : ""}`}
              aria-current={i === current ? "true" : undefined}
              className={`flex h-8 w-8 items-center justify-center rounded-lg text-xs font-bold ${
                i === current
                  ? "bg-brand-600 text-white ring-2 ring-brand-600 ring-offset-2"
                  : (answers[i] ?? "").trim()
                    ? "bg-brand-100 text-brand-800"
                    : "bg-ink-100 text-ink-700 hover:bg-ink-200"
              }`}
            >
              {i + 1}
            </button>
          ))}
        </div>
      </div>
      {currentQuestion && (
        <div className="card mt-4 p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-ink-400">{currentQuestion.source}</p>
          <p className="mt-1 text-sm font-semibold leading-relaxed">
            {current + 1}. {currentQuestion.question}
          </p>
          <label className="mt-3 block text-xs font-semibold text-ink-500">
            Your answer — show every step (rubric-graded, partial credit per step)
            <textarea
              value={answers[current] ?? ""}
              onChange={(e) => setAnswers((prev) => ({ ...prev, [current]: e.target.value }))}
              rows={6}
              className="input mt-1 w-full"
              placeholder="Compute / derive / explain the causal chain in your own words…"
            />
          </label>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCurrent((c) => Math.max(0, c - 1))}
          disabled={current === 0}
          className="btn-secondary disabled:opacity-50"
        >
          <ChevronLeft className="h-4 w-4" /> Previous
        </button>
        {current < questions.length - 1 ? (
          <button type="button" onClick={() => setCurrent((c) => Math.min(questions.length - 1, c + 1))} className="btn-primary">
            Next <ChevronRight className="h-4 w-4" />
          </button>
        ) : (
          <button type="button" onClick={submit} className="btn-primary">
            Submit test{unanswered > 0 ? ` (${unanswered} unanswered)` : ""}
          </button>
        )}
      </div>
      <p className="mt-3 text-center text-sm text-ink-500">
        {questions.length} questions · {Math.round(timeLimitSeconds / 60)} minutes · auto-submits when time runs out.
      </p>
    </main>
  );
}
