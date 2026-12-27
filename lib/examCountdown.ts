/**
 * Wave 80 — Exam countdown auto plan (idea 2, approved Dec 27).
 *
 * The student enters a subject/topic + test date; this builds a
 * day-by-day spaced plan from today to the day before the test:
 * learn -> practice -> weak spots -> mock -> light review the day
 * before. The topic is always the student's own entry — nothing
 * premade, no invented subtopics: every task acts on that topic
 * through a real app action (make a guide, review, Arena, test).
 *
 * A task reads done only via an explicit done tap (stored on the
 * plan) or real same-day activity (lib/activity) matching its
 * action — never by the calendar alone.
 */
import type { ActivityDay } from "./activity";
import type { PathTaskActionKind } from "./pathTasks";

export type ExamPhase =
  | "learn"
  | "practice"
  | "weak-spots"
  | "mock"
  | "light-review"
  | "rest";

export type ExamPlanTask = {
  /** Stable within a plan: `${dateKey}:${index}`. */
  id: string;
  title: string;
  why: string;
  actionLabel: string;
  action: { kind: PathTaskActionKind; topic: string };
};

export type ExamPlanDay = {
  dateKey: string; // YYYY-MM-DD local
  phase: ExamPhase;
  /** Days before the test (1 = day before). */
  daysBeforeTest: number;
  tasks: ExamPlanTask[];
};

export type ExamPlan = {
  id: string;
  subject: string;
  topic: string;
  testDate: string; // YYYY-MM-DD local
  createdAt: string; // ISO
  /** Task ids the student explicitly tapped done. */
  doneTaskIds: string[];
};

export type ExamPlanResult =
  | { ok: true; plan: ExamPlan; days: ExamPlanDay[]; daysUntilTest: number }
  | { ok: false; error: string };

export const EXAM_PLAN_MAX_DAYS = 180;

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDateKey(v: unknown): v is string {
  if (typeof v !== "string" || !DATE_KEY_RE.test(v)) return false;
  const d = new Date(`${v}T12:00:00`);
  return !Number.isNaN(d.getTime()) && dateKeyOf(d) === v;
}

export function dateKeyOf(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function addDaysKey(key: string, days: number): string {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + days);
  return dateKeyOf(d);
}

/** Whole days from aKey to bKey (b - a), DST-safe via noon anchors. */
export function diffDaysKey(aKey: string, bKey: string): number {
  const a = new Date(`${aKey}T12:00:00`).getTime();
  const b = new Date(`${bKey}T12:00:00`).getTime();
  return Math.round((b - a) / 86_400_000);
}

export function countdownLabel(daysUntilTest: number): string {
  if (daysUntilTest < 0) return "Test day passed";
  if (daysUntilTest === 0) return "Test today";
  if (daysUntilTest === 1) return "Test tomorrow";
  return `${daysUntilTest} days to test`;
}

export const PHASE_LABEL: Record<ExamPhase, string> = {
  learn: "Learn",
  practice: "Practice",
  "weak-spots": "Weak spots",
  mock: "Mock test",
  "light-review": "Light review",
  rest: "Rest & recall",
};

/**
 * Phase for plan-day index i of n plan days (today .. day before
 * test). Guarantees for n >= 5, in order: learn, practice,
 * weak-spots, mock (second-to-last), light-review (last). Long
 * plans get a rest/recall day every 7th day outside the final two.
 */
export function phaseForDay(i: number, n: number): ExamPhase {
  if (n === 1) return "light-review";
  if (i === n - 1) return "light-review";
  if (n >= 3 && i === n - 2) return "mock";
  if (n > 14 && (i + 1) % 7 === 0) return "rest";
  const body = n >= 3 ? n - 2 : n - 1; // days before mock/light tail
  const learnEnd = Math.max(1, Math.round(body * 0.4));
  const practiceEnd = Math.max(learnEnd + (body > 2 ? 1 : 0), Math.round(body * 0.75));
  if (i < learnEnd) return "learn";
  if (i < practiceEnd) return "practice";
  return "weak-spots";
}

function tasksForDay(
  phase: ExamPhase,
  topic: string,
  dateKey: string,
  daysBeforeTest: number,
  isOnlyPlanDay = false
): ExamPlanTask[] {
  const t = topic;
  const mk = (
    title: string,
    why: string,
    actionLabel: string,
    kind: PathTaskActionKind
  ): Omit<ExamPlanTask, "id"> => ({
    title,
    why,
    actionLabel,
    action: { kind, topic: t },
  });
  let list: Array<Omit<ExamPlanTask, "id">>;
  switch (phase) {
    case "learn":
      list = [
        mk(
          `Learn ${t} — make your study guide`,
          "First pass: build the guide from your topic and read it properly, section by section.",
          "Make guide",
          "make-guide"
        ),
        mk(
          `Answer the guide questions on ${t}`,
          "Answering right after reading is what turns reading into memory.",
          "Practice",
          "review"
        ),
      ];
      break;
    case "practice":
      list = [
        mk(
          `Practice questions on ${t}`,
          "Spaced reps: questions today, not just re-reading, are what stick.",
          "Practice",
          "review"
        ),
        mk(
          `Battle Arena game on ${t}`,
          "A timed game finds the gaps a calm re-read hides.",
          "Play Arena",
          "arena"
        ),
      ];
      break;
    case "weak-spots":
      list = [
        mk(
          `Fix your weak spots in ${t}`,
          "Review the concepts you have actually missed — they are queued from your real answers.",
          "Review weak spots",
          "review"
        ),
        mk(
          `Memorize the facts you keep missing in ${t}`,
          "Memorization mode drills exactly the facts that keep slipping.",
          "Memorize",
          "memorize"
        ),
      ];
      break;
    case "mock":
      list = [
        mk(
          `Mock test on ${t} — full final test, timed`,
          "One honest run under test conditions, two days out, while there is still time to fix what it finds.",
          "Start mock",
          "test"
        ),
        mk(
          `Review every mock miss in ${t}`,
          "The misses are the study list for your last day — work through each one.",
          "Review misses",
          "review"
        ),
      ];
      break;
    case "light-review":
      list =
        !isOnlyPlanDay
          ? [
              mk(
                `Light review of ${t} — skim, don't cram`,
                "The day before: a calm skim of your guide and weak spots. No new material, early night.",
                "Light review",
                "review"
              ),
              mk(
                `Quick Arena warm-up on ${t} (optional)`,
                "One short game to feel sharp, then stop. Confidence beats cramming tonight.",
                "Warm up",
                "arena"
              ),
            ]
          : [
              mk(
                `Quick mock check on ${t}`,
                "Test is tomorrow and the plan just started: one honest check of where you stand.",
                "Start check",
                "test"
              ),
              mk(
                `Light review of ${t} — skim, don't cram`,
                "Skim your guide and weak spots, then stop early. Sleep is part of the plan.",
                "Light review",
                "review"
              ),
            ];
      break;
    case "rest":
      list = [
        mk(
          `Rest day — light recall of ${t} only`,
          "Spaced plans need rest: one short review, then leave it. Memory consolidates off the desk.",
          "Light recall",
          "review"
        ),
      ];
      break;
  }
  return list.map((task, idx) => ({ ...task, id: `${dateKey}:${idx}` }));
}

/** Day-by-day plan for an existing plan record, from its start. */
export function buildExamDays(plan: ExamPlan, startKey: string): ExamPlanDay[] {
  const n = diffDaysKey(startKey, plan.testDate);
  if (n <= 0) return [];
  const days: ExamPlanDay[] = [];
  for (let i = 0; i < n; i++) {
    const dateKey = addDaysKey(startKey, i);
    const phase = phaseForDay(i, n);
    days.push({
      dateKey,
      phase,
      daysBeforeTest: n - i,
      tasks: tasksForDay(phase, plan.topic, dateKey, n - i, n === 1),
    });
  }
  return days;
}

export function createExamPlan(
  input: { subject: string; topic: string; testDate: string },
  todayKey: string,
  id: string,
  nowIso: string
): ExamPlanResult {
  const subject = input.subject.trim();
  const topic = input.topic.trim();
  if (!topic) return { ok: false, error: "Enter the topic or unit the test covers." };
  if (!isDateKey(input.testDate) || !isDateKey(todayKey)) {
    return { ok: false, error: "Pick a valid test date." };
  }
  const daysUntilTest = diffDaysKey(todayKey, input.testDate);
  if (daysUntilTest <= 0) {
    return {
      ok: false,
      error:
        daysUntilTest === 0
          ? "That test is today — pick a future test date to build a plan."
          : "That date has passed — pick a future test date.",
    };
  }
  if (daysUntilTest > EXAM_PLAN_MAX_DAYS) {
    return {
      ok: false,
      error: `That's more than ${EXAM_PLAN_MAX_DAYS} days away — set the plan closer to the test.`,
    };
  }
  const plan: ExamPlan = {
    id,
    subject: subject || topic,
    topic,
    testDate: input.testDate,
    createdAt: nowIso,
    doneTaskIds: [],
  };
  return { ok: true, plan, days: buildExamDays(plan, todayKey), daysUntilTest };
}

/**
 * Done only by explicit tap, or by real activity on that task's
 * own date matching its action kind. Future days never auto-done.
 */
export function isExamTaskDone(
  plan: ExamPlan,
  day: ExamPlanDay,
  task: ExamPlanTask,
  activityDays: Record<string, ActivityDay>,
  todayKey: string
): boolean {
  if (plan.doneTaskIds.includes(task.id)) return true;
  if (day.dateKey > todayKey) return false;
  const dayActivity = activityDays[day.dateKey];
  if (!dayActivity) return false;
  switch (task.action.kind) {
    case "make-guide":
    case "test":
      return dayActivity.guidesGenerated > 0 || dayActivity.questionsAnswered >= 10;
    case "arena":
      return dayActivity.arenaGames > 0;
    case "review":
    case "memorize":
      return dayActivity.questionsAnswered >= 5;
    default:
      return false;
  }
}

export function examPlanProgress(
  plan: ExamPlan,
  days: ExamPlanDay[],
  activityDays: Record<string, ActivityDay>,
  todayKey: string
): { done: number; total: number; today: ExamPlanDay | null } {
  let done = 0;
  let total = 0;
  let today: ExamPlanDay | null = null;
  for (const day of days) {
    if (day.dateKey === todayKey) today = day;
    for (const task of day.tasks) {
      total += 1;
      if (isExamTaskDone(plan, day, task, activityDays, todayKey)) done += 1;
    }
  }
  return { done, total, today };
}

/** Validate an untrusted stored plan (localStorage / DB row). */
export function parseExamPlan(v: unknown): ExamPlan | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  if (
    typeof r.id !== "string" || !r.id ||
    typeof r.topic !== "string" || !r.topic.trim() ||
    !isDateKey(r.testDate)
  ) {
    return null;
  }
  return {
    id: r.id,
    subject: typeof r.subject === "string" && r.subject.trim() ? r.subject : r.topic,
    topic: r.topic,
    testDate: r.testDate,
    createdAt: typeof r.createdAt === "string" ? r.createdAt : "",
    doneTaskIds: Array.isArray(r.doneTaskIds)
      ? r.doneTaskIds.filter((x): x is string => typeof x === "string")
      : [],
  };
}
