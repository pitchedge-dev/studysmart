"use client";

/**
 * Wave 75 — Personal Tasks: "Your path tasks".
 *
 * The improvement checklist for every signed-in account, derived
 * from real progress only (lib/pathTasks.ts): due reviews, weak
 * concepts, streak, daily goal, last guide, weekly Arena/guides.
 * A task checks itself off when the real action behind it happens
 * — there is no manual checkbox to fake.
 *
 * Teacher tasks are NOT here: they live in SchoolStudentPanel and
 * render only for school-linked accounts (lib/studentPortal.ts).
 */
import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Brain,
  Check,
  ClipboardList,
  Flame,
  Loader2,
  RotateCcw,
  Swords,
  Target,
} from "lucide-react";
import { useActivity } from "@/lib/activity";
import { todayKey } from "@/lib/activityDays";
import { dueConcepts, loadAllErrors } from "@/lib/review";
import { buildYourPath } from "@/lib/yourPath";
import {
  buildPathTasks,
  type PathTask,
  type PathTaskActionKind,
} from "@/lib/pathTasks";
import type { GuideErrorRecord } from "@/lib/errorTracking";

export type PathTaskAction = PathTask["action"];

const ACTION_ICON: Record<PathTaskActionKind, typeof BookOpen> = {
  review: RotateCcw,
  "make-guide": BookOpen,
  memorize: Brain,
  arena: Swords,
  "open-guide": BookOpen,
  test: ClipboardList,
};

function ProgressRing({ progress, label }: { progress: number; label: string }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative h-16 w-16 shrink-0" role="img" aria-label={label}>
      <svg viewBox="0 0 64 64" className="h-16 w-16 -rotate-90">
        <circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          strokeWidth="7"
          className="stroke-ink-100 dark:stroke-ink-700"
        />
        <circle
          cx="32"
          cy="32"
          r={r}
          fill="none"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.max(0, Math.min(1, progress)))}
          className="stroke-emerald-500 transition-[stroke-dashoffset] duration-500"
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-sm font-extrabold text-ink-900 dark:text-white">
        {Math.round(progress * 100)}%
      </span>
    </div>
  );
}

function TaskRow({
  task,
  onAction,
}: {
  task: PathTask;
  onAction: (action: PathTaskAction) => void;
}) {
  const Icon = task.id === "streak" ? Flame : ACTION_ICON[task.action.kind];
  return (
    <li
      className={`flex items-start gap-3 rounded-xl border p-3 ${
        task.done
          ? "border-emerald-200 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30"
          : "border-ink-100 bg-white dark:border-ink-700 dark:bg-ink-800"
      }`}
    >
      <span
        aria-hidden
        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${
          task.done
            ? "border-emerald-500 bg-emerald-500 text-white"
            : "border-ink-300 text-transparent dark:border-ink-600"
        }`}
      >
        <Check className="h-3.5 w-3.5" strokeWidth={3.5} />
      </span>
      <div className="min-w-0 flex-1">
        <p
          className={`text-sm font-bold ${
            task.done
              ? "text-ink-500 line-through decoration-emerald-500/60 dark:text-ink-400"
              : "text-ink-900 dark:text-white"
          }`}
        >
          {task.title}
          {task.progressLabel && (
            <span className="ml-2 rounded-full bg-ink-100 px-2 py-0.5 text-[11px] font-extrabold text-ink-600 no-underline dark:bg-ink-700 dark:text-ink-200">
              {task.progressLabel}
            </span>
          )}
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-ink-500 dark:text-ink-400">
          {task.why}
        </p>
      </div>
      {!task.done && (
        <button
          type="button"
          onClick={() => onAction(task.action)}
          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-600 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-brand-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-500/30"
        >
          <Icon className="h-3.5 w-3.5" aria-hidden />
          {task.actionLabel}
          <ArrowRight className="h-3 w-3" aria-hidden />
        </button>
      )}
    </li>
  );
}

export default function PathTasks({
  userId,
  onAction,
}: {
  userId: string;
  onAction: (action: PathTaskAction) => void;
}) {
  const activity = useActivity(userId);
  const [entries, setEntries] = useState<Array<{
    guideKey: string;
    record: GuideErrorRecord;
  }> | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadAllErrors(userId)
      .then((e) => {
        if (!cancelled) setEntries(e);
      })
      .catch(() => {
        if (!cancelled) setEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const plan = useMemo(() => {
    if (entries === null || !activity.ready) return null;
    return buildPathTasks({
      path: buildYourPath(entries),
      due: dueConcepts(entries).map((d) => ({
        conceptTitle: d.record.conceptTitle,
        misses: d.record.misses,
        overdueDays: d.overdueDays,
      })),
      days: activity.state.days,
      streak: activity.streak,
      lastGuide: activity.state.lastGuide,
      todayKey: todayKey(),
    });
  }, [entries, activity.ready, activity.state, activity.streak]);

  return (
    <section
      aria-label="Your path tasks"
      className="rounded-2xl border border-ink-200 bg-white p-4 shadow-sm dark:border-ink-700 dark:bg-ink-800 sm:p-5"
    >
      <div className="flex items-center gap-4">
        {plan ? (
          <ProgressRing
            progress={plan.todayProgress}
            label={`Today: ${plan.todayDone} of ${plan.todayTotal} path tasks done`}
          />
        ) : (
          <div className="flex h-16 w-16 shrink-0 items-center justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-ink-400" aria-hidden />
          </div>
        )}
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-base font-extrabold text-ink-900 dark:text-white">
            <Target className="h-5 w-5 text-brand-600" aria-hidden />
            Your path tasks
          </h3>
          <p className="mt-0.5 text-sm text-ink-500 dark:text-ink-400">
            {plan
              ? plan.todayDone === plan.todayTotal
                ? "Today's plan is done — nice work. This week's tasks are below."
                : `${plan.todayDone} of ${plan.todayTotal} done today. Built from your real progress — tasks check themselves off as you study.`
              : "Building your plan from your real progress…"}
          </p>
        </div>
      </div>

      {plan && (
        <div className="mt-4 space-y-5">
          <div>
            <h4 className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.14em] text-ink-400">
              <ClipboardList className="h-3.5 w-3.5" aria-hidden /> Today
            </h4>
            <ul className="mt-2 space-y-2">
              {plan.today.map((t) => (
                <TaskRow key={t.id} task={t} onAction={onAction} />
              ))}
            </ul>
          </div>
          <div>
            <h4 className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-ink-400">
              This week
            </h4>
            <ul className="mt-2 space-y-2">
              {plan.week.map((t) => (
                <TaskRow key={t.id} task={t} onAction={onAction} />
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
