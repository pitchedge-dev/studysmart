"use client";

import { useEffect, useState } from "react";
import { Flag, HelpCircle, Lightbulb, Loader2, MessageSquareText, Users } from "lucide-react";
import type { SchoolFeedback, SchoolTask, StudySquad, TaskProgress } from "@/lib/schoolSupabase";
import { schoolTasksListState } from "@/lib/schoolSupabase";
import { decodeAssignmentDescription } from "@/lib/assignmentBuilder";
import AssignmentStudentView from "@/components/AssignmentStudentView";
import MessageTeacherCard from "@/components/MessageTeacherCard";
import TaskCalendar, { useTaskFilters } from "@/components/TaskCalendar";
import { getStudentDisplayNames } from "@/lib/schoolSupabase";
import { teacherColor } from "@/lib/taskCalendar";

/**
 * "From Your Teachers" — the Custom School Student Version's assigned
 * tasks feed. Every row is a real task from the school_tasks table:
 * title, due date, completion status, and a Hint-Only badge when the
 * teacher set hint_only (the tutor then gives hints only, never the
 * answer — enforced in the Homework Help flow, not just shown here).
 * Students can flag a task for their teacher and ask their teacher a
 * question 1-on-1 from any task; teacher feedback shows inline with
 * emoji reactions.
 *
 * Callbacks are props so the parent (Study Hub) owns the Supabase
 * calls in lib/schoolSupabase.ts; this component renders only.
 */
export default function SchoolStudentPanel({
  tasks,
  /** Wave 33 Job F — true while the task list is still loading:
   *  the panel shows "Loading your tasks…" instead of the empty
   *  state, which is only earned by a completed load with zero
   *  tasks (schoolTasksListState). Defaults false so a caller that
   *  already holds a loaded list needs no change. */
  tasksLoading = false,
  progressByTask,
  feedbackByTask,
  squads,
  onSetProgress,
  onFlagTask,
  onAskTeacher,
  /** Wave 30 Job C — the student's school + id, so the prominent
   *  "Message your teacher" card can resolve their teacher(s).
   *  Null for non-school renders: the card then renders nothing. */
  schoolId = null,
  studentId = null,
}: {
  tasks: SchoolTask[];
  tasksLoading?: boolean;
  progressByTask: Record<string, TaskProgress | undefined>;
  feedbackByTask: Record<string, SchoolFeedback[]>;
  squads: StudySquad[];
  onSetProgress: (taskId: string, status: TaskProgress["status"]) => void;
  onFlagTask: (taskId: string) => void;
  onAskTeacher: (taskId: string, question: string) => void;
  schoolId?: string | null;
  studentId?: string | null;
}) {
  const [askingFor, setAskingFor] = useState<string | null>(null);
  const [questionText, setQuestionText] = useState("");
  const [openAssignmentFor, setOpenAssignmentFor] = useState<string | null>(null);
  // Wave 121: Canvas-style filter by teacher + due date, calendar view.
  const taskFilters = useTaskFilters(tasks);
  const [teacherNames, setTeacherNames] = useState<Record<string, string>>({});
  useEffect(() => {
    const ids = [...new Set(tasks.map((t) => t.created_by))];
    if (!ids.length) return;
    let live = true;
    void getStudentDisplayNames(ids).then((m) => {
      if (!live) return;
      const out: Record<string, string> = {};
      for (const [id, v] of m) out[id] = v.displayName || v.username || "Teacher";
      setTeacherNames(out);
    });
    return () => { live = false; };
  }, [tasks]);

  // Wave 33 Job F — computed once: loading / empty / list (see the
  // helper's contract — the empty state is only earned by a
  // completed load with zero tasks).
  const taskListState = schoolTasksListState(tasksLoading, tasks.length);

  const overdue = (t: SchoolTask) =>
    t.due_date ? new Date(t.due_date) < new Date(new Date().toISOString().slice(0, 10)) : false;

  return (
    <div className="space-y-4">
      {/* Wave 30 Job C — "Message your teacher", always visible at the
          top of the student home (above the task feed): the composer
          is open, no per-task button to hunt for. The per-task
          "Flag for my teacher" / "Ask my teacher" buttons below stay
          as they are — this card is the one-tap way to reach a
          teacher about anything, not just one task. */}
      <MessageTeacherCard schoolId={schoolId} studentId={studentId} />
      <div className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm dark:border-ink-700 dark:bg-ink-800">
        <h3 className="font-bold text-ink-900 dark:text-white">From Your Teachers</h3>
        {/* Wave 33 Job F — the list renders through
            schoolTasksListState: "loading" while the first load is
            in flight, "empty" only after a load completed with zero
            tasks, "list" otherwise. The old ternary keyed the empty
            state on `tasks.length === 0` alone, which is also true
            before the first load has even started — the Dec 10
            re-test's flicker between the Photosynthesis Quiz and
            "No assigned tasks yet" across loads. */}
        {taskListState === "loading" ? (
          <p className="mt-2 flex items-center gap-2 text-sm text-ink-500 dark:text-ink-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading your tasks…
          </p>
        ) : taskListState === "empty" ? (
          <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
            No assigned tasks yet. When a teacher assigns work, it shows up here with its due date.
          </p>
        ) : (
          <>
          <TaskCalendar tasks={tasks} teacherNames={teacherNames} filters={taskFilters} />
          {taskFilters.filtered.length === 0 ? (
            <p className="mt-3 text-sm text-ink-500 dark:text-ink-400">No tasks match those filters — try All teachers / All dates.</p>
          ) : (
          <ul className="mt-3 space-y-3">
            {taskFilters.filtered.map((t) => {
              const p = progressByTask[t.id];
              const done = p?.status === "done";
              const feedback = feedbackByTask[t.id] ?? [];
              // Assignment Builder tasks carry their questions in the
              // description as a versioned JSON payload — decoded
              // here, never shown as raw text.
              const assignment = decodeAssignmentDescription(t.description);
              return (
                <li
                  key={t.id}
                  className="rounded-xl border border-ink-100 p-3 dark:border-ink-700"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-ink-900 dark:text-white">{t.title}</span>
                    {t.class_name && (
                      <span className="text-xs text-ink-500 dark:text-ink-400">{t.class_name}</span>
                    )}
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink-500 dark:text-ink-400">
                      <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: teacherColor(t.created_by) }} />
                      {teacherNames[t.created_by] ?? "Teacher"}
                    </span>
                    {t.hint_only && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-800 dark:bg-violet-900/40 dark:text-violet-200">
                        <Lightbulb className="h-3 w-3" aria-hidden /> Hint-Only
                      </span>
                    )}
                    {t.due_date && (
                      <span
                        className={`text-xs font-semibold ${overdue(t) && !done ? "text-red-600" : "text-ink-500 dark:text-ink-400"}`}
                      >
                        Due {t.due_date}
                        {overdue(t) && !done ? " — overdue" : ""}
                      </span>
                    )}
                  </div>
                  {!assignment && t.description && (
                    <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">{t.description}</p>
                  )}
                  {feedback.length > 0 && (
                    <div className="mt-2 space-y-1">
                      {feedback.map((f) => (
                        <p key={f.id} className="text-sm text-ink-700 dark:text-ink-200">
                          <MessageSquareText className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                          {f.comment}
                          {f.emoji ? ` ${f.emoji}` : ""}
                        </p>
                      ))}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onSetProgress(t.id, done ? "not_started" : "done")}
                      className="rounded-full bg-emerald-600 px-3 py-1 text-xs font-bold text-white"
                    >
                      {done ? "Mark not done" : "Mark done"}
                    </button>
                    {/* Calculator permission (Batch 4, B7.4): when this
                        task has a guide, its Final Test opens with the
                        teacher's calculator setting (?calculator=).
                        "Full" is the default when no permission was set. */}
                    {t.guide_id && (
                      <a
                        href={`/final-test/${t.guide_id}?calculator=${t.calculator_permission ?? "full"}`}
                        className="inline-flex items-center gap-1 rounded-full border border-ink-300 px-3 py-1 text-xs font-bold text-ink-700 dark:border-ink-600 dark:text-ink-200"
                      >
                        Take final test
                        {(t.calculator_permission ?? "full") === "none"
                          ? " (no calculator)"
                          : (t.calculator_permission ?? "full") === "scientific"
                            ? " (scientific only)"
                            : ""}
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onFlagTask(t.id)}
                      className="inline-flex items-center gap-1 rounded-full border border-ink-300 px-3 py-1 text-xs font-bold text-ink-700 dark:border-ink-600 dark:text-ink-200"
                    >
                      <Flag className="h-3 w-3" aria-hidden />
                      {p?.flagged_for_teacher ? "Flagged for teacher" : "Flag for my teacher"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAskingFor(askingFor === t.id ? null : t.id);
                        setQuestionText("");
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-ink-300 px-3 py-1 text-xs font-bold text-ink-700 dark:border-ink-600 dark:text-ink-200"
                    >
                      <HelpCircle className="h-3 w-3" aria-hidden /> Ask my teacher
                    </button>
                    {assignment && (
                      <button
                        type="button"
                        onClick={() =>
                          setOpenAssignmentFor(openAssignmentFor === t.id ? null : t.id)
                        }
                        className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-3 py-1 text-xs font-bold text-white"
                      >
                        {openAssignmentFor === t.id
                          ? "Close assignment"
                          : `Open assignment (${assignment.questions.length} question${assignment.questions.length === 1 ? "" : "s"})`}
                      </button>
                    )}
                  </div>
                  {assignment && openAssignmentFor === t.id && (
                    <AssignmentStudentView task={t} onSetProgress={onSetProgress} studentId={studentId} />
                  )}
                  {askingFor === t.id && (
                    <div className="mt-2 flex gap-2">
                      <input
                        value={questionText}
                        onChange={(e) => setQuestionText(e.target.value)}
                        placeholder="Ask your teacher about this task…"
                        className="min-w-0 flex-1 rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900"
                      />
                      <button
                        type="button"
                        disabled={!questionText.trim()}
                        onClick={() => {
                          onAskTeacher(t.id, questionText.trim());
                          setAskingFor(null);
                        }}
                        className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                      >
                        Send
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          )}
          </>
        )}
      </div>

      <div className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm dark:border-ink-700 dark:bg-ink-800">
        <h3 className="flex items-center gap-2 font-bold text-ink-900 dark:text-white">
          <Users className="h-4 w-4" aria-hidden /> My Study Squads
        </h3>
        {squads.length === 0 ? (
          <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
            No squads yet — your school&apos;s squads will appear here.
          </p>
        ) : (
          <ul className="mt-2 space-y-1">
            {squads.map((s) => (
              <li key={s.id} className="text-sm text-ink-700 dark:text-ink-200">
                {s.name}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
