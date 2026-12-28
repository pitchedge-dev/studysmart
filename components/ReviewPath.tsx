"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2, Flame, Heart, Loader2, Lock, Map as MapIcon, Play,
  Sparkles, Trophy, XCircle,
} from "lucide-react";
import { authedFetch } from "@/lib/authedFetch";
import type { AgeTierId } from "@/lib/ageTier";
import { resolveClientAgeTier } from "@/lib/clientAgeTier";
import { applyAnswer, loadErrors, saveErrors } from "@/lib/errorTracking";
import type { DueConcept } from "@/lib/review";
import {
  buildSubjectPaths, fullReviewNodes, lessonXp, loadReviewPathProgress,
  nodeState, petMoodFor, saveReviewPathProgress, SUBJECT_TAGS,
  type ReviewNode, type ReviewPathProgress, type SubjectTag,
} from "@/lib/reviewPath";
import OpenEndedAnswer from "./OpenEndedAnswer";

type LessonQuestion = {
  conceptTitle: string; question: string; correctAnswer: string;
  explanation: string; teach: string; retryQuestion: string;
  retryAnswer: string; difficulty?: string;
};

type Phase = "question" | "teach" | "retry" | "feedback";

/**
 * Review Path — the Duolingo-style expansion of the review section.
 * Subject lanes built from the student's own due weak concepts, plus a
 * full-review generator (subject + topic they type) with five stage
 * nodes. Lessons are hard 1.2x open-ended questions, AI-graded; a miss
 * shows a teach card for the concept, then a retry variant re-tests it
 * a different way. Hearts, path coins, node unlocking, pet mood from the
 * session question %. Nothing premade: every lesson is generated on
 * demand by /api/review-path.
 */
export default function ReviewPath({
  userId, due, educationLevel, ageTier, onActivity,
}: {
  userId: string | null;
  due: DueConcept[];
  educationLevel?: string;
  ageTier?: AgeTierId;
  onActivity?: (correct: boolean) => void;
}) {
  const paths = useMemo(() => buildSubjectPaths(due), [due]);
  const [subject, setSubject] = useState<SubjectTag | null>(null);
  const activeSubject = subject ?? paths.find((p) => p.dueCount > 0)?.subject ?? "Math";
  const activePath = paths.find((p) => p.subject === activeSubject);

  const [progress, setProgress] = useState<ReviewPathProgress>({ completedNodeIds: [], pathXp: 0, lessonsDone: 0 });
  useEffect(() => { setProgress(loadReviewPathProgress(userId)); }, [userId]);

  const [topic, setTopic] = useState("");
  const [fullNodes, setFullNodes] = useState<ReviewNode[]>([]);
  const [fullTopic, setFullTopic] = useState("");

  const [node, setNode] = useState<ReviewNode | null>(null);
  const [questions, setQuestions] = useState<LessonQuestion[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<Phase>("question");
  const [hearts, setHearts] = useState(5);
  const [firstCorrect, setFirstCorrect] = useState(0);
  const [answered, setAnswered] = useState(0);
  const [lastCorrect, setLastCorrect] = useState(false);
  const [generating, setGenerating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lessonDone, setLessonDone] = useState<null | { xp: number; passed: boolean }>(null);

  const mood = petMoodFor(firstCorrect, answered);
  const q = questions?.[idx];

  async function startNode(n: ReviewNode, topicForNode?: string) {
    if (generating) return;
    setError(null); setGenerating(n.id); setLessonDone(null);
    try {
      const tier = await resolveClientAgeTier(ageTier);
      const res = await authedFetch("/api/review-path", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: n.subject,
          educationLevel: educationLevel ?? "",
          ageTier: tier,
          ...(n.concepts.length > 0
            ? { weakConcepts: n.concepts.map((d) => ({
                conceptTitle: d.record.conceptTitle,
                moduleTitle: d.record.moduleTitle,
                misses: d.record.misses,
                lastQuestion: d.record.lastQuestion,
                lastPicked: d.record.lastPicked,
                lastCorrect: d.record.lastCorrect,
                lastExplanation: d.record.lastExplanation,
              })) }
            : { topic: topicForNode ?? fullTopic, stageId: n.stageId }),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not build that lesson.");
      const list = data.questions as LessonQuestion[];
      if (!Array.isArray(list) || list.length === 0) throw new Error("No questions came back — try again.");
      setNode(n); setQuestions(list); setIdx(0); setPhase("question");
      setHearts(5); setFirstCorrect(0); setAnswered(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally { setGenerating(null); }
  }

  /** Record a weak-concept answer into the same error tracking / SM-2
   *  schedule the Review queue uses, so path lessons move due dates. */
  async function recordWeak(question: LessonQuestion, text: string, correct: boolean) {
    const entry = node?.concepts.find((d) => d.record.conceptTitle === question.conceptTitle);
    if (!entry) return;
    try {
      const records = await loadErrors(userId, entry.guideKey);
      const next = applyAnswer(records, {
        source: "personalized", moduleTitle: entry.record.moduleTitle ?? "",
        conceptTitle: question.conceptTitle, question: question.question,
        picked: text, correctAnswer: question.correctAnswer,
        explanation: question.explanation, correct,
      }, correct ? "good" : "again");
      await saveErrors(userId, entry.guideKey, next);
    } catch { /* bonus persistence — never break the lesson */ }
  }

  function onFirstAnswer(text: string, correct: boolean) {
    if (!q) return;
    setAnswered((a) => a + 1);
    setLastCorrect(correct);
    onActivity?.(correct);
    void recordWeak(q, text, correct);
    if (correct) { setFirstCorrect((c) => c + 1); setPhase("feedback"); }
    else { setHearts((h) => Math.max(0, h - 1)); setPhase("teach"); }
  }

  function onRetryAnswer(_text: string, correct: boolean) {
    setLastCorrect(correct);
    onActivity?.(correct);
    if (!correct) setHearts((h) => Math.max(0, h - 1));
    setPhase("feedback");
  }

  function advance() {
    if (!questions || !node) return;
    if (hearts <= 0 || idx + 1 >= questions.length) {
      const passed = hearts > 0;
      const xp = passed ? lessonXp(firstCorrect, questions.length) : 0;
      if (passed) {
        const next: ReviewPathProgress = {
          completedNodeIds: Array.from(new Set([...progress.completedNodeIds, node.id])),
          pathXp: progress.pathXp + xp,
          lessonsDone: progress.lessonsDone + 1,
        };
        setProgress(next); saveReviewPathProgress(userId, next);
      }
      setLessonDone({ xp, passed });
      return;
    }
    setIdx((i) => i + 1); setPhase("question");
  }

  function exitLesson() {
    setNode(null); setQuestions(null); setLessonDone(null); setPhase("question");
  }

  function renderNodes(nodes: ReviewNode[], topicForNode?: string) {
    return (
      <div className="mx-auto mt-4 flex max-w-sm flex-col items-center gap-3">
        {nodes.map((n, i) => {
          const state = nodeState(nodes, i, progress.completedNodeIds);
          const offset = [0, 56, 84, 56, 0, -56, -84, -56][i % 8];
          return (
            <div key={n.id} className="flex flex-col items-center" style={{ transform: `translateX(${offset}px)` }}>
              <button
                type="button"
                disabled={state === "locked" || generating !== null}
                onClick={() => void startNode(n, topicForNode)}
                aria-label={`${n.label} — ${state}`}
                className={`flex h-16 w-16 items-center justify-center rounded-full border-b-4 shadow-md transition ${
                  state === "done"
                    ? "border-emerald-700 bg-emerald-500 text-white"
                    : state === "current"
                      ? "border-brand-700 bg-brand-500 text-white hover:scale-105"
                      : "cursor-not-allowed border-ink-200 bg-ink-100 text-ink-400"
                }`}
              >
                {generating === n.id ? <Loader2 className="h-6 w-6 animate-spin" />
                  : state === "done" ? <CheckCircle2 className="h-7 w-7" />
                  : state === "locked" ? <Lock className="h-6 w-6" />
                  : <Play className="h-7 w-7" />}
              </button>
              <p className="mt-1 max-w-[220px] text-center text-xs font-bold leading-tight text-ink-700">{n.label}</p>
              {state === "current" && <span className="chip mt-0.5">Start</span>}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-extrabold tracking-tight">
            <MapIcon className="h-5 w-5 text-brand-600" /> Review path
          </h2>
          <p className="mt-1 max-w-xl text-sm leading-relaxed text-ink-400">
            Subject-by-subject review before your test. Hard questions, AI-graded.
            Miss one and it teaches you the concept, then re-tests you a different way.
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm font-extrabold">
          <span className="chip-amber"><Sparkles className="h-3.5 w-3.5" /> {progress.pathXp} path coins</span>
          <span className="chip"><Flame className="h-3.5 w-3.5" /> {progress.lessonsDone} lessons</span>
        </div>
      </div>

      {!questions && (
        <>
          <div className="mt-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Review subject">
            {paths.map((p) => (
              <button key={p.subject} type="button" role="tab" aria-selected={p.subject === activeSubject}
                onClick={() => setSubject(p.subject)}
                className={`rounded-full px-3 py-1.5 text-xs font-extrabold transition ${
                  p.subject === activeSubject ? "bg-brand-600 text-white" : "bg-ink-50 text-ink-600 hover:bg-ink-100"
                }`}>
                {p.subject}{p.dueCount > 0 ? ` · ${p.dueCount} due` : ""}
              </button>
            ))}
          </div>

          {activePath && activePath.nodes.length > 0 ? (
            renderNodes(activePath.nodes)
          ) : (
            <p className="mt-4 rounded-xl bg-ink-50 px-3 py-2 text-sm text-ink-600">
              No weak {activeSubject} concepts due — generate a full review below, or
              concepts you miss in guides will build this lane automatically.
            </p>
          )}

          <div className="mt-6 rounded-2xl border border-ink-100 bg-white p-4 shadow-sm">
            <h3 className="text-sm font-extrabold text-ink-900">Full review for a test</h3>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-400">
              Pick the subject above, type the topic your test covers, and get a
              five-node path: foundations → mechanisms → hard scenarios → traps → final boss.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <input value={topic} onChange={(e) => setTopic(e.target.value)}
                placeholder={`e.g. ${activeSubject} topic your test covers…`}
                aria-label="Test topic" className="input min-w-[220px] flex-1"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && topic.trim().length >= 2) {
                    setFullTopic(topic.trim());
                    setFullNodes(fullReviewNodes(activeSubject, topic.trim()));
                  }
                }} />
              <button type="button" className="btn-primary" disabled={topic.trim().length < 2}
                onClick={() => { setFullTopic(topic.trim()); setFullNodes(fullReviewNodes(activeSubject, topic.trim())); }}>
                Build my {activeSubject} path
              </button>
            </div>
            {fullNodes.length > 0 && (
              <>
                <p className="mt-3 text-sm font-bold text-ink-900">Full review: {fullTopic}</p>
                {renderNodes(fullNodes, fullTopic)}
              </>
            )}
          </div>
          {error && <p className="feedback-wrong mt-3 font-medium">{error}</p>}
        </>
      )}

      {questions && q && !lessonDone && (
        <div className="mt-5">
          <div className="flex items-center justify-between gap-2">
            <span className="chip">{node?.subject} · {node?.label}</span>
            <span className="flex items-center gap-1" aria-label={`${hearts} hearts left`}>
              {Array.from({ length: 5 }).map((_, i) => (
                <Heart key={i} className={`h-4 w-4 ${i < hearts ? "fill-rose-500 text-rose-500" : "text-ink-200"}`} />
              ))}
            </span>
          </div>
          <div className="progress-track mt-3">
            <div className="progress-fill" style={{ width: `${((idx + (phase === "feedback" ? 1 : 0)) / questions.length) * 100}%` }} />
          </div>
          <p className="mt-2 text-xs font-semibold text-ink-400">
            Question {idx + 1} of {questions.length} · {q.conceptTitle} · {mood.face} {mood.label}
          </p>

          {(phase === "question" || phase === "teach") && (
            <>
              <p className="mt-3 text-base font-bold leading-relaxed text-ink-900">{q.question}</p>
              <OpenEndedAnswer key={`q-${idx}`} question={q.question} correctAnswer={q.correctAnswer}
                explanation={q.explanation} hideFeedback onGraded={onFirstAnswer} />
            </>
          )}

          {phase === "teach" && (
            <div className="feedback-wrong mt-4">
              <p className="flex items-center gap-1.5 font-extrabold"><XCircle className="h-4 w-4" /> Not quite — let&apos;s learn it</p>
              <p className="mt-2 text-sm leading-relaxed"><strong>Model answer:</strong> {q.correctAnswer}</p>
              <div className="mt-3 rounded-xl bg-white/70 p-3">
                <p className="text-sm font-extrabold text-ink-900">Teach card — {q.conceptTitle}</p>
                <p className="mt-1 text-sm leading-relaxed text-ink-700">{q.teach}</p>
              </div>
              <button type="button" className="btn-primary mt-3" onClick={() => setPhase("retry")}>
                Now try it a different way
              </button>
            </div>
          )}

          {phase === "retry" && (
            <>
              <p className="mt-3 text-sm font-extrabold text-brand-700">Retry variant — same concept, new scenario</p>
              <p className="mt-1 text-base font-bold leading-relaxed text-ink-900">{q.retryQuestion}</p>
              <OpenEndedAnswer key={`r-${idx}`} question={q.retryQuestion} correctAnswer={q.retryAnswer}
                hideFeedback onGraded={onRetryAnswer} />
            </>
          )}

          {phase === "feedback" && (
            <div className={`mt-4 ${lastCorrect ? "feedback-correct" : "feedback-wrong"}`}>
              <p className="font-extrabold">{lastCorrect ? "Correct!" : "Still tricky — it will come back in your queue."}</p>
              <p className="mt-1 text-sm leading-relaxed"><strong>Why:</strong> {q.explanation}</p>
              <button type="button" className="btn-primary mt-3" onClick={advance}>
                {hearts <= 0 ? "See results" : idx + 1 >= questions.length ? "Finish lesson" : "Next question"}
              </button>
            </div>
          )}
          <button type="button" onClick={exitLesson} className="mt-3 text-xs font-bold text-ink-400 underline">
            Exit lesson
          </button>
        </div>
      )}

      {questions && lessonDone && (
        <div className="mt-5 rounded-2xl border border-ink-100 bg-white p-5 text-center shadow-sm">
          {lessonDone.passed
            ? <Trophy className="mx-auto h-10 w-10 text-amber-500" />
            : <Heart className="mx-auto h-10 w-10 text-rose-400" />}
          <h3 className="mt-2 text-lg font-extrabold tracking-tight">
            {lessonDone.passed ? `Lesson complete — +${lessonDone.xp} coins` : "Out of hearts"}
          </h3>
          <p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-ink-500">
            {firstCorrect} of {questions.length} right first try. {mood.face} {mood.label}
            {lessonDone.passed ? " Next node unlocked." : " The teach cards still counted — retry the node when ready."}
          </p>
          <button type="button" onClick={exitLesson} className="btn-primary mx-auto mt-4">Back to the path</button>
        </div>
      )}
    </div>
  );
}
