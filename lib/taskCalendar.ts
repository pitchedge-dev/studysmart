/**
 * Wave 121 — student Tasks filtering + calendar (Canvas-style).
 * Pure logic: filter teacher tasks by teacher and due-date bucket,
 * group by teacher, and build a month grid. No invented tasks —
 * everything derives from real school_tasks rows.
 */
export type TaskLike = {
  id: string;
  created_by: string;
  title: string;
  class_name?: string | null;
  due_date: string | null;
};

export type DueBucket = "all" | "overdue" | "today" | "tomorrow" | "week" | "later" | "nodate";

export const DUE_BUCKETS: Array<{ id: DueBucket; label: string }> = [
  { id: "all", label: "All dates" },
  { id: "overdue", label: "Overdue" },
  { id: "today", label: "Due today" },
  { id: "tomorrow", label: "Due tomorrow" },
  { id: "week", label: "This week" },
  { id: "later", label: "Later" },
  { id: "nodate", label: "No due date" },
];

/** Local YYYY-MM-DD for a Date (no UTC shift). */
export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function dueBucketOf(due: string | null, today: Date): Exclude<DueBucket, "all"> {
  if (!due) return "nodate";
  const key = due.slice(0, 10);
  const t = dayKey(today);
  if (key < t) return "overdue";
  if (key === t) return "today";
  const tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
  if (key === dayKey(tomorrow)) return "tomorrow";
  const weekEnd = new Date(today); weekEnd.setDate(today.getDate() + 7);
  if (key <= dayKey(weekEnd)) return "week";
  return "later";
}

export function filterTasks<T extends TaskLike>(
  tasks: T[],
  opts: { teacherId?: string | null; bucket?: DueBucket; query?: string; today?: Date }
): T[] {
  const today = opts.today ?? new Date();
  const q = (opts.query ?? "").trim().toLowerCase();
  return tasks.filter((t) => {
    if (opts.teacherId && t.created_by !== opts.teacherId) return false;
    if (opts.bucket && opts.bucket !== "all" && dueBucketOf(t.due_date, today) !== opts.bucket) return false;
    if (q && !`${t.title} ${t.class_name ?? ""}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

export type TeacherGroup<T extends TaskLike> = { teacherId: string; tasks: T[]; nextDue: string | null };

export function groupByTeacher<T extends TaskLike>(tasks: T[]): TeacherGroup<T>[] {
  const map = new Map<string, T[]>();
  for (const t of tasks) map.set(t.created_by, [...(map.get(t.created_by) ?? []), t]);
  return [...map.entries()]
    .map(([teacherId, list]) => ({
      teacherId,
      tasks: [...list].sort((a, b) => (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999")),
      nextDue: list.map((t) => t.due_date).filter(Boolean).sort()[0] ?? null,
    }))
    .sort((a, b) => (a.nextDue ?? "9999").localeCompare(b.nextDue ?? "9999"));
}

/** Stable color per teacher (Canvas course-color style). */
const COLORS = ["#0f766e", "#b45309", "#1d4ed8", "#be185d", "#6d28d9", "#15803d", "#c2410c", "#0369a1"];
export function teacherColor(teacherId: string): string {
  let h = 0;
  for (const c of teacherId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

export type CalendarCell<T extends TaskLike> = { date: string; day: number; inMonth: boolean; tasks: T[] };

/** 6-row month grid starting Sunday, tasks placed on due dates. */
export function monthGrid<T extends TaskLike>(tasks: T[], year: number, month0: number): CalendarCell<T>[] {
  const byDay = new Map<string, T[]>();
  for (const t of tasks) if (t.due_date) {
    const k = t.due_date.slice(0, 10);
    byDay.set(k, [...(byDay.get(k) ?? []), t]);
  }
  const first = new Date(year, month0, 1);
  const start = new Date(year, month0, 1 - first.getDay());
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const key = dayKey(d);
    return { date: key, day: d.getDate(), inMonth: d.getMonth() === month0, tasks: byDay.get(key) ?? [] };
  });
}
