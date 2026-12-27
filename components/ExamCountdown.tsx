"use client";

/**
 * Wave 80 — Exam countdown auto plan.
 *
 * Enter subject/topic + test date -> a day-by-day spaced plan
 * (learn, practice, weak spots, mock, light review the day
 * before) in Tasks, with a compact card in the homepage
 * continue area. Saved per account (Supabase exam_plans,
 * migration 0103) with a localStorage fallback signed-out.
 * Tasks check off via real same-day activity or an explicit
 * done tap — never by the calendar alone.
 */
import { useEffect, useMemo, useState } from "react";
import {
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import { useActivity } from "@/lib/activity";
import { todayKey } from "@/lib/activityDays";
import {
  PHASE_LABEL,
  buildExamDays,
  countdownLabel,
  createExamPlan,
  diffDaysKey,
  examPlanProgress,
  isExamTaskDone,
  type ExamPlan,
  type ExamPlanDay,
  type ExamPlanTask,
} from "@/lib/examCountdown";
import {
  loadExamPlans,
  persistExamPlan,
  persistExamPlanDelete,
} from "@/lib/examCountdownStore";
import type { PathTaskAction } from "@/components/PathTasks";

function newPlanId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function prettyDate(key: string): string {
  return new Date(`${key}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export default function ExamCountdown({
  userId,
  onAction,
  variant = "full",
  onOpenTasks,
}: {
  userId: string | null;
  onAction: (action: PathTaskAction) => void;
  variant?: "full" | "compact";
  onOpenTasks?: () => void;
}) {
  const activity = useActivity(userId);
  const [plans, setPlans] = useState<ExamPlan[] | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");
  const [testDate, setTestDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const today = todayKey();

  useEffect(() => {
    let cancelled = false;
    setPlans(null);
    loadExamPlans(userId)
      .then((p) => {
        if (!cancelled) setPlans(p);
      })
      .catch(() => {
        if (!cancelled) setPlans([]);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const upcoming = useMemo(
    () => (plans ?? []).filter((p) => diffDaysKey(today, p.testDate) >= 0),
    [plans, today]
  );
  const visible = variant === "compact" ? upcoming.slice(0, 1) : upcoming;

  function addPlan(e: React.FormEvent) {
    e.preventDefault();
    const result = createExamPlan(
      { subject, topic, testDate },
      today,
      newPlanId(),
      new Date().toISOString()
    );
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const next = [...(plans ?? []), result.plan].sort((a, b) =>
      a.testDate.localeCompare(b.testDate)
    );
    setPlans(next);
    persistExamPlan(userId, next, result.plan);
    setSubject("");
    setTopic("");
    setTestDate("");
    setError(null);
    setShowForm(false);
    setExpanded(result.plan.id);
  }

  function toggleDone(plan: ExamPlan, task: ExamPlanTask) {
    const done = plan.doneTaskIds.includes(task.id);
    const changed: ExamPlan = {
      ...plan,
      doneTaskIds: done
        ? plan.doneTaskIds.filter((id) => id !== task.id)
        : [...plan.doneTaskIds, task.id],
    };
    const next = (plans ?? []).map((p) => (p.id === plan.id ? changed : p));
    setPlans(next);
    persistExamPlan(userId, next, changed);
  }

  function removePlan(plan: ExamPlan) {
    const next = (plans ?? []).filter((p) => p.id !== plan.id);
    setPlans(next);
    persistExamPlanDelete(userId, next, plan.id);
  }

  function taskRow(plan: ExamPlan, day: ExamPlanDay, task: ExamPlanTask) {
    const done = isExamTaskDone(plan, day, task, activity.state.days, today);
    const explicit = plan.doneTaskIds.includes(task.id);
    return (
      <li
        key={task.id}
        className={`flex items-start gap-3 rounded-xl border p-3 ${
          done
            ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30"
            : "border-ink-100 bg-white dark:border-ink-700 dark:bg-ink-800"
        }`}
      >
        <button
          type="button"
          onClick={() => toggleDone(plan, task)}
          aria-label={explicit ? `Mark "${task.title}" not done` : `Mark "${task.title}" done`}
          aria-pressed={explicit}
          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition ${
            done
              ? "border-emerald-500 bg-emerald-500 text-white"
              : "border-ink-300 text-transparent hover:border-emerald-400 dark:border-ink-600"
          }`}
        >
          <Check className="h-3.5 w-3.5" strokeWidth={3.5} />
        </button>
        <div className="min-w-0 flex-1">
          <p
            className={`text-sm font-bold ${
              done
                ? "text-ink-500 line-through decoration-emerald-500/60 dark:text-ink-400"
                : "text-ink-900 dark:text-white"
            }`}
          >
            {task.title}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-500 dark:text-ink-400">
            {task.why}
          </p>
        </div>
        {!done && (
          <button
            type="button"
            onClick={() => onAction(task.action)}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-brand-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/30"
          >
            {task.actionLabel}
          </button>
        )}
      </li>
    );
  }

  const form = (
    <form onSubmit={addPlan} className="mt-3 space-y-2">
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="block">
          <span className="text-xs font-bold text-ink-500 dark:text-ink-400">Subject</span>
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. Biology"
            className="mt-1 w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:border-brand-400 dark:border-ink-700 dark:bg-ink-900 dark:text-white"
          />
        </label>
        <label className="block">
          <span className="text-xs font-bold text-ink-500 dark:text-ink-400">Topic / unit</span>
          <input
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g. Cellular respiration"
            required
            className="mt-1 w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:border-brand-400 dark:border-ink-700 dark:bg-ink-900 dark:text-white"
          />
        </label>
        <label className="block">
          <span className="text-xs font-bold text-ink-500 dark:text-ink-400">Test date</span>
          <input
            type="date"
            value={testDate}
            min={today}
            onChange={(e) => setTestDate(e.target.value)}
            required
            className="mt-1 w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:border-brand-400 dark:border-ink-700 dark:bg-ink-900 dark:text-white"
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <button type="submit" className="btn-primary justify-center">
        Build my plan
      </button>
      <p className="text-xs text-ink-400">
        Day-by-day: learn, practice, weak spots, a mock test, then light review
        the day before. {userId ? "Saved to your account." : "Saved on this device — sign in to keep it on your account."}
      </p>
    </form>
  );

  return (
    <section
      id="exam-countdown"
      aria-label="Exam countdown plan"
      className="scroll-mt-32 rounded-2xl border border-ink-200 bg-white p-4 shadow-sm dark:border-ink-700 dark:bg-ink-800 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-extrabold text-ink-900 dark:text-white">
          <CalendarClock className="h-5 w-5 text-brand-600" aria-hidden />
          Exam countdown
        </h3>
        <button
          type="button"
          onClick={() => setShowForm((s) => !s)}
          className="inline-flex items-center gap-1 rounded-full border border-brand-200 px-3 py-1.5 text-xs font-bold text-brand-700 transition hover:bg-brand-50 dark:border-brand-900 dark:text-brand-300 dark:hover:bg-brand-950"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          {showForm ? "Close" : "Add a test"}
        </button>
      </div>

      {plans === null ? (
        <div className="mt-3 flex items-center gap-2 text-sm text-ink-400">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading your plans…
        </div>
      ) : visible.length === 0 && !showForm ? (
        <p className="mt-2 text-sm text-ink-500 dark:text-ink-400">
          Got a test coming up? Add the topic and date and StudySMART builds
          your day-by-day plan — learn, practice, weak spots, mock, light
          review the day before.
        </p>
      ) : null}

      {showForm && form}

      <div className="mt-3 space-y-4">
        {visible.map((plan) => {
          const daysUntil = diffDaysKey(today, plan.testDate);
          const startKey =
            plan.createdAt && plan.createdAt.slice(0, 10) <= today
              ? plan.createdAt.slice(0, 10)
              : today;
          const days = buildExamDays(plan, startKey);
          const progress = examPlanProgress(plan, days, activity.state.days, today);
          const isOpen = variant === "full" && expanded === plan.id;
          return (
            <div
              key={plan.id}
              className="rounded-2xl border border-ink-100 p-3 dark:border-ink-700 sm:p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-ink-900 dark:text-white">
                    {plan.subject} — {plan.topic}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-500 dark:text-ink-400">
                    Test {prettyDate(plan.testDate)} · {progress.done} of{" "}
                    {progress.total} plan tasks done
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-extrabold ${
                    daysUntil <= 1
                      ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300"
                      : daysUntil <= 3
                        ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                        : "bg-brand-50 text-brand-700 dark:bg-brand-950 dark:text-brand-300"
                  }`}
                >
                  {countdownLabel(daysUntil)}
                </span>
              </div>

              {progress.today ? (
                <div className="mt-3">
                  <h4 className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-ink-400">
                    Today — {PHASE_LABEL[progress.today.phase]}
                  </h4>
                  <ul className="mt-2 space-y-2">
                    {progress.today.tasks.map((t) => taskRow(plan, progress.today!, t))}
                  </ul>
                </div>
              ) : (
                <p className="mt-3 text-sm font-medium text-ink-600 dark:text-ink-300">
                  {daysUntil === 0
                    ? "Test day — you did the work. Breathe, read each question twice."
                    : "Plan starts today."}
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                {variant === "full" ? (
                  <button
                    type="button"
                    onClick={() => setExpanded(isOpen ? null : plan.id)}
                    className="inline-flex items-center gap-1 text-xs font-bold text-brand-700 hover:underline dark:text-brand-300"
                  >
                    {isOpen ? (
                      <>
                        Hide day-by-day <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                      </>
                    ) : (
                      <>
                        See day-by-day plan <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                      </>
                    )}
                  </button>
                ) : (
                  onOpenTasks && (
                    <button
                      type="button"
                      onClick={onOpenTasks}
                      className="text-xs font-bold text-brand-700 hover:underline dark:text-brand-300"
                    >
                      See full plan in Tasks
                    </button>
                  )
                )}
                <button
                  type="button"
                  onClick={() => removePlan(plan)}
                  aria-label={`Remove plan for ${plan.topic}`}
                  className="inline-flex items-center gap-1 text-xs font-bold text-ink-400 transition hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden /> Remove
                </button>
              </div>

              {isOpen && (
                <div className="mt-3 space-y-4">
                  {days.map((day) => (
                    <div key={day.dateKey}>
                      <h4 className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-ink-400">
                        {prettyDate(day.dateKey)} — {PHASE_LABEL[day.phase]}
                        {day.dateKey === today ? " · today" : ""}
                        {day.dateKey < today ? " · past" : ""}
                      </h4>
                      <ul className="mt-2 space-y-2">
                        {day.tasks.map((t) => taskRow(plan, day, t))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
