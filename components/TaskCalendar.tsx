"use client";
/** Wave 121 — Canvas-style Tasks filters + month calendar. */
import { useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, List } from "lucide-react";
import type { SchoolTask } from "@/lib/schoolSupabase";
import {
  DUE_BUCKETS, dayKey, filterTasks, groupByTeacher, monthGrid, teacherColor,
  type DueBucket,
} from "@/lib/taskCalendar";

export function useTaskFilters(tasks: SchoolTask[]) {
  const [teacherId, setTeacherId] = useState<string | null>(null);
  const [bucket, setBucket] = useState<DueBucket>("all");
  const [query, setQuery] = useState("");
  const filtered = useMemo(
    () => filterTasks(tasks, { teacherId, bucket, query }),
    [tasks, teacherId, bucket, query]
  );
  return { teacherId, setTeacherId, bucket, setBucket, query, setQuery, filtered };
}

export default function TaskCalendar({
  tasks, teacherNames, filters,
}: {
  tasks: SchoolTask[];
  teacherNames: Record<string, string>;
  filters: ReturnType<typeof useTaskFilters>;
}) {
  const [view, setView] = useState<"list" | "calendar">("list");
  const now = new Date();
  const [cursor, setCursor] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const teachers = groupByTeacher(tasks);
  const grid = monthGrid(filters.filtered, cursor.y, cursor.m);
  const monthLabel = new Date(cursor.y, cursor.m, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const move = (d: number) => setCursor((c) => {
    const n = new Date(c.y, c.m + d, 1);
    return { y: n.getFullYear(), m: n.getMonth() };
  });
  const chip = (active: boolean) =>
    `rounded-full px-3 py-1.5 text-xs font-bold ${active ? "bg-brand-600 text-white" : "border border-ink-300 text-ink-700 dark:border-ink-600 dark:text-ink-200"}`;

  return (
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2" aria-label="Filter by teacher">
        <button type="button" className={chip(!filters.teacherId)} onClick={() => filters.setTeacherId(null)}>
          All teachers
        </button>
        {teachers.map((g) => (
          <button key={g.teacherId} type="button" className={chip(filters.teacherId === g.teacherId)}
            onClick={() => filters.setTeacherId(filters.teacherId === g.teacherId ? null : g.teacherId)}>
            <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: teacherColor(g.teacherId) }} />
            {teacherNames[g.teacherId] ?? "Teacher"} ({g.tasks.length})
          </button>
        ))}
        <span className="ml-auto flex gap-1">
          <button type="button" aria-label="List view" className={chip(view === "list")} onClick={() => setView("list")}><List className="h-3.5 w-3.5" /></button>
          <button type="button" aria-label="Calendar view" className={chip(view === "calendar")} onClick={() => setView("calendar")}><CalendarDays className="h-3.5 w-3.5" /></button>
        </span>
      </div>
      <div className="flex flex-wrap gap-2" aria-label="Filter by due date">
        {DUE_BUCKETS.map((b) => (
          <button key={b.id} type="button" className={chip(filters.bucket === b.id)} onClick={() => filters.setBucket(b.id)}>
            {b.label}
          </button>
        ))}
        <input value={filters.query} onChange={(e) => filters.setQuery(e.target.value)}
          placeholder="Search tasks…" aria-label="Search tasks"
          className="min-w-36 flex-1 rounded-full border border-ink-300 px-3 py-1.5 text-xs dark:border-ink-600 dark:bg-ink-900" />
      </div>
      {view === "calendar" && (
        <div className="rounded-xl border border-ink-100 p-2 dark:border-ink-700">
          <div className="flex items-center justify-between px-1 pb-2">
            <button type="button" aria-label="Previous month" onClick={() => move(-1)}><ChevronLeft className="h-4 w-4" /></button>
            <strong className="text-sm">{monthLabel}</strong>
            <button type="button" aria-label="Next month" onClick={() => move(1)}><ChevronRight className="h-4 w-4" /></button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-ink-400">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <span key={d}>{d}</span>)}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {grid.map((cell) => (
              <div key={cell.date}
                className={`min-h-14 rounded-lg p-1 text-left ${cell.inMonth ? "" : "opacity-35"} ${cell.date === dayKey(now) ? "ring-2 ring-brand-500" : "bg-ink-50 dark:bg-ink-900"}`}>
                <span className="text-[11px] font-bold">{cell.day}</span>
                {cell.tasks.slice(0, 2).map((t) => (
                  <span key={t.id} title={t.title}
                    className="mt-0.5 block truncate rounded px-1 py-0.5 text-[10px] font-semibold text-white"
                    style={{ background: teacherColor(t.created_by) }}>{t.title}</span>
                ))}
                {cell.tasks.length > 2 && <span className="text-[10px] text-ink-500">+{cell.tasks.length - 2} more</span>}
              </div>
            ))}
          </div>
        </div>
      )}
      <p className="text-xs text-ink-500" role="status">
        Showing {filters.filtered.length} of {tasks.length} task{tasks.length === 1 ? "" : "s"}
      </p>
    </div>
  );
}
