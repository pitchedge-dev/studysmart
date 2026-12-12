"use client";

import { useEffect, useRef, useState } from "react";
import { decodeAssignmentDescription } from "@/lib/assignmentBuilder";
import type { AssignmentDoc } from "@/lib/assignmentBuilder";
import type { SchoolTask, TaskProgress } from "@/lib/schoolSupabase";
import SymbolPalette from "@/components/SymbolPalette";
import { gradeTypedAnswer } from "@/lib/typedAnswer";
import {
  createAutosaveStore,
  resolveRestore,
  type AutosaveStore,
} from "@/lib/studyModeAutosave";

/**
 * Student side of an Assignment Builder task (Dec 5). Rendered inside
 * the "From Your Teachers" task list when a task's description carries
 * an assignment payload: the questions read-only, answer boxes with
 * the SAME subject-adaptive symbol palette the teacher used, and a
 * Submit that marks the task done.
 *
 * HONEST SCOPE: answers are saved on this device only (localStorage)
 * — there is no teacher-facing answer store for builder assignments
 * yet, so the teacher sees the task as done, not the answers. The
 * UI says so instead of pretending the teacher can read them.
 * Multiple-choice, fill-in-the-blank (against the teacher's answer
 * key) and matching answers are checked here — that grading is
 * real, computed locally with symbol equivalence (Wave 43 Job H:
 * 1/2 = 0.5, x^2 = x², H2O = H₂O; language subjects require
 * accents, since there the accent is part of the answer).
 * Free-response / multi-part / diagram writing is not auto-graded:
 * there is no per-part key to grade it against honestly.
 */
export default function AssignmentStudentView({
  task,
  onSetProgress,
  studentId = null,
}: {
  task: SchoolTask;
  onSetProgress: (taskId: string, status: TaskProgress["status"]) => void;
  /** Per-student autosave key (Wave 43 Job T). Null falls back to
   *  a device-scoped key — still crash-safe, just not separated
   *  between accounts on a shared device. */
  studentId?: string | null;
}) {
  const doc: AssignmentDoc | null = decodeAssignmentDescription(task.description);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [score, setScore] = useState<{
    correct: number;
    total: number;
    autoChecked: number;
  } | null>(null);
  const activeFieldRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  const storageKey = `studysmart-assignment-answers:${task.id}`;
  const autosaveStudentId = studentId ?? "this-device";
  const autosaveRef = useRef<AutosaveStore | null>(null);
  if (!autosaveRef.current && typeof window !== "undefined") {
    autosaveRef.current = createAutosaveStore(window.localStorage);
  }
  const [restoredDraft, setRestoredDraft] = useState(false);

  // Restore: a newer autosaved draft (crash/refresh mid-answer)
  // wins over the last submitted copy; the submitted copy wins
  // when there is no draft. resolveRestore owns the rule.
  useEffect(() => {
    const store = autosaveRef.current;
    let legacy: Record<string, string> | null = null;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) legacy = JSON.parse(raw) as Record<string, string>;
    } catch {
      legacy = null;
    }
    const decision = resolveRestore({
      local: store ? store.restore(task.id, autosaveStudentId) : null,
      server: legacy
        ? { answers: legacy, updatedAt: 0, submitted: false }
        : null,
    });
    if (decision.discardLocal && store) {
      store.clearOnSubmit(task.id, autosaveStudentId);
    }
    if (Object.keys(decision.answers).length > 0) {
      setAnswers(decision.answers);
      setRestoredDraft(decision.source === "local");
    }
    const flush = () => autosaveRef.current?.flush();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id, autosaveStudentId]);

  if (!doc) return null;

  const answersRef = useRef(answers);
  answersRef.current = answers;
  const setAnswer = (key: string, value: string) => {
    const next = { ...answersRef.current, [key]: value };
    answersRef.current = next;
    setAnswers(next);
    setSubmitted(false);
    setScore(null);
    // Every keystroke autosaves (debounced) so a crash, refresh,
    // or dead battery restores the draft exactly.
    autosaveRef.current?.scheduleSave({
      assignmentId: task.id,
      studentId: autosaveStudentId,
      answers: next,
    });
  };

  const submit = () => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(answers));
    } catch {
      // Storage unavailable — the task is still marked done below.
    }
    // Language assignments: accents are part of the answer, so
    // equivalence must not strip them. Everywhere else a missing
    // accent is formatting, never a wrong answer.
    const accentInsensitive = ![
      "Spanish",
      "French",
      "German",
      "Mandarin",
      "Latin",
    ].includes(doc.subject);
    let correct = 0;
    let total = 0;
    let autoChecked = 0;
    for (const q of doc.questions) {
      if (q.type === "multiple-choice" && q.correctOption !== null) {
        total += 1;
        if (answers[q.id] === String(q.correctOption)) correct += 1;
      } else if (q.type === "fill-blank" && q.answerKey.trim()) {
        total += 1;
        autoChecked += 1;
        if (
          gradeTypedAnswer(answers[q.id] ?? "", q.answerKey, {
            accentInsensitive,
          })
        )
          correct += 1;
      } else if (q.type === "matching") {
        q.pairs.forEach((pair, pi) => {
          if (!pair.right.trim()) return;
          total += 1;
          autoChecked += 1;
          if (
            gradeTypedAnswer(
              answers[`${q.id}:pair:${pi}`] ?? "",
              pair.right,
              { accentInsensitive },
            )
          )
            correct += 1;
        });
      }
    }
    setScore({ correct, total, autoChecked });
    setSubmitted(true);
    // Draft cleared only now that submission is recorded, so a
    // stale draft can never resurrect over submitted answers.
    autosaveRef.current?.clearOnSubmit(task.id, autosaveStudentId);
    setRestoredDraft(false);
    onSetProgress(task.id, "done");
  };

  return (
    <div className="mt-3 space-y-4 rounded-xl border border-ink-100 bg-ink-50 p-3 dark:border-ink-700 dark:bg-ink-900/40">
      <p className="text-xs font-bold uppercase tracking-wide text-ink-500 dark:text-ink-400">
        Assignment · {doc.subject || "General"}
        {task.hint_only ? " · Hint-Only — your tutor gives hints, not answers" : ""}
      </p>
      {doc.questions.map((q, i) => (
        <div key={q.id} className="rounded-xl border border-ink-100 bg-white p-3 dark:border-ink-700 dark:bg-ink-800">
          <p className="text-sm font-semibold text-ink-900 dark:text-white">
            {i + 1}. {q.prompt || "(No question text yet — ask your teacher.)"}
          </p>

          {q.type === "multiple-choice" && (
            <div className="mt-2 grid gap-1.5">
              {q.options.map((opt, oi) => (
                <button
                  key={oi}
                  type="button"
                  onClick={() => setAnswer(q.id, String(oi))}
                  aria-pressed={answers[q.id] === String(oi)}
                  className={`rounded-lg border px-3 py-1.5 text-left text-sm ${
                    answers[q.id] === String(oi)
                      ? "border-indigo-500 bg-indigo-50 font-bold dark:bg-indigo-950"
                      : "border-ink-200 dark:border-ink-600"
                  }`}
                >
                  {"ABCD"[oi]}. {opt}
                </button>
              ))}
            </div>
          )}

          {q.type === "multi-part" && (
            <div className="mt-2 space-y-1.5">
              {q.parts.map((part, pi) => (
                <label key={pi} className="block">
                  <span className="text-xs font-bold text-ink-500">
                    {"abc"[pi]}) {part}
                  </span>
                  <textarea
                    value={answers[`${q.id}:part:${pi}`] ?? ""}
                    onChange={(e) => setAnswer(`${q.id}:part:${pi}`, e.target.value)}
                    onFocus={(e) => {
                      activeFieldRef.current = e.target;
                    }}
                    rows={2}
                    placeholder="Your answer…"
                    aria-label={`Answer to part ${"abc"[pi]} of question ${i + 1}`}
                    className="mt-1 w-full rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
                  />
                </label>
              ))}
            </div>
          )}

          {q.type === "matching" && (
            <div className="mt-2 space-y-1.5">
              {q.pairs.map((pair, pi) => (
                <label key={pi} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 text-sm text-ink-800 dark:text-ink-100">
                    {pair.left}
                  </span>
                  <span className="text-ink-400">→</span>
                  <input
                    value={answers[`${q.id}:pair:${pi}`] ?? ""}
                    onChange={(e) => setAnswer(`${q.id}:pair:${pi}`, e.target.value)}
                    onFocus={(e) => {
                      activeFieldRef.current = e.target;
                    }}
                    placeholder="Type the match…"
                    aria-label={`Match for ${pair.left}`}
                    className="min-w-0 flex-1 rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
                  />
                </label>
              ))}
            </div>
          )}

          {q.type === "diagram" && q.imageDataUrl && (
            <div className="mt-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={q.imageDataUrl}
                alt={q.imageName ?? `Diagram for question ${i + 1}`}
                className="max-h-64 max-w-full rounded-lg border border-ink-200 dark:border-ink-700"
              />
            </div>
          )}

          {(q.type === "free-response" || q.type === "fill-blank" || q.type === "diagram") && (
            <div className="mt-2">
              {q.type === "fill-blank" ? (
                <input
                  value={answers[q.id] ?? ""}
                  onChange={(e) => setAnswer(q.id, e.target.value)}
                  onFocus={(e) => {
                    activeFieldRef.current = e.target;
                  }}
                  placeholder="Type the missing word or phrase…"
                  aria-label={`Answer to question ${i + 1}`}
                  className="w-full rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
                />
              ) : (
                <textarea
                  value={answers[q.id] ?? ""}
                  onChange={(e) => setAnswer(q.id, e.target.value)}
                  onFocus={(e) => {
                    activeFieldRef.current = e.target;
                  }}
                  rows={3}
                  placeholder="Show your work and your answer…"
                  aria-label={`Answer to question ${i + 1}`}
                  className="w-full rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
                />
              )}
            </div>
          )}
        </div>
      ))}

      {/* Same palette the teacher used, under the answer boxes. */}
      <SymbolPalette
        subject={doc.subject}
        targetRef={activeFieldRef}
        label={`Symbols — ${doc.subject || "Assignment"}`}
      />

      {restoredDraft && !submitted && (
        <p className="rounded-xl bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-800 dark:bg-sky-950 dark:text-sky-200">
          Your saved draft was restored — pick up right where you left off.
        </p>
      )}
      {submitted && (
        <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
          Submitted — your answers are saved on this device, and the task is marked done for
          your teacher.
          {score && score.total > 0
            ? ` Checked answers: ${score.correct} of ${score.total} right${
                score.autoChecked > 0
                  ? " (equivalent forms count — 1/2 = 0.5, x^2 = x²)"
                  : ""
              }.`
            : ""}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={submit}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white"
        >
          Submit assignment
        </button>
        <p className="text-xs text-ink-500 dark:text-ink-400">
          Written answers stay on this device — your teacher sees the task as done.
        </p>
      </div>
    </div>
  );
}
