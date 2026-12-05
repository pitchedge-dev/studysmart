"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getSupabase } from "@/lib/supabase";
import {
  askTeacher,
  joinSchool,
  listSchoolTasks,
  listStudySquads,
  listTaskFeedback,
  listTaskProgress,
  setTaskProgress,
  type SchoolFeedback,
  type SchoolTask,
  type StudySquad,
  type TaskProgress,
} from "@/lib/schoolSupabase";
import { needsStudentAutoJoin, type RegisteredSchool, type SchoolDetectResult } from "@/lib/school";
import SchoolStudentPanel from "@/components/SchoolStudentPanel";
import SchoolBranding from "@/components/SchoolBranding";

/**
 * /tasks — the student Tasks view as its own route (Dec 5 fix,
 * live test 2026-12-05: /tasks 404'd and the "From Your Teachers"
 * feed existed only at the top of the Hub's generate section, so
 * an assigned task was invisible to students anywhere else).
 *
 * Same feed as the Hub's My Tasks section, loaded the same way:
 * POST /api/school/detect is the source of truth for the school
 * match, a first-time student auto-joins (approved at once), then
 * school_tasks + progress + feedback + squads load for that
 * school. Teachers/admins are routed to /school-admin by the
 * detect result and never see this page's student feed. A signed-
 * out visitor, or a student whose email matches no registered
 * school, gets an honest message — never a silent blank page and
 * never invented tasks.
 */
export default function TasksPage() {
  const [state, setState] = useState<
    | { kind: "loading" }
    | { kind: "signed-out" }
    | { kind: "no-school" }
    | { kind: "school-admin" }
    | {
        kind: "ready";
        school: RegisteredSchool;
        userId: string;
      }
  >({ kind: "loading" });
  const [tasks, setTasks] = useState<SchoolTask[]>([]);
  const [progressByTask, setProgressByTask] = useState<
    Record<string, TaskProgress | undefined>
  >({});
  const [feedbackByTask, setFeedbackByTask] = useState<Record<string, SchoolFeedback[]>>({});
  const [squads, setSquads] = useState<StudySquad[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const sb = getSupabase();
      if (!sb) {
        if (!cancelled) setError("StudySMART could not reach its database right now.");
        return;
      }
      const { data } = await sb.auth.getSession();
      const sessionUser = data.session?.user ?? null;
      if (!sessionUser?.email) {
        if (!cancelled) setState({ kind: "signed-out" });
        return;
      }
      const token = data.session?.access_token ?? null;
      let api: SchoolDetectResult;
      try {
        const res = await fetch("/api/school/detect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: sessionUser.email,
            userId: sessionUser.id,
            accessToken: token,
          }),
        });
        if (!res.ok) throw new Error(`school detect ${res.status}`);
        api = (await res.json()) as SchoolDetectResult;
      } catch {
        if (!cancelled) {
          setError("Could not check your school right now — try reloading the page.");
        }
        return;
      }
      if (cancelled) return;
      if (!api.matched || !api.school || api.route === "standard") {
        setState({ kind: "no-school" });
        return;
      }
      if (api.route === "/school-admin") {
        setState({ kind: "school-admin" });
        return;
      }
      if (needsStudentAutoJoin(api)) {
        await joinSchool(api.school.id, sessionUser.id, "student", token);
        if (cancelled) return;
      }
      const school = api.school;
      setState({ kind: "ready", school, userId: sessionUser.id });
      const loaded = await listSchoolTasks(school.id);
      if (cancelled) return;
      setTasks(loaded);
      const progress: Record<string, TaskProgress | undefined> = {};
      const feedback: Record<string, SchoolFeedback[]> = {};
      for (const task of loaded) {
        const rows = await listTaskProgress(task.id);
        const mine = rows.find((r) => r.user_id === sessionUser.id);
        if (mine) progress[task.id] = mine;
        feedback[task.id] = await listTaskFeedback(task.id);
      }
      if (cancelled) return;
      setProgressByTask(progress);
      setFeedbackByTask(feedback);
      setSquads(await listStudySquads(school.id));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const userId = state.kind === "ready" ? state.userId : null;
  const school = state.kind === "ready" ? state.school : null;

  return (
    <div className="mx-auto min-h-screen max-w-5xl px-4 pb-24 sm:px-6">
      <header className="pt-6">
        <Link href="/" className="text-sm font-bold text-brand-700 underline-offset-2 hover:underline">
          ← Back to Study Hub
        </Link>
        <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-ink-900">
          My Tasks
        </h1>
        <p className="mt-1 text-sm text-ink-500">
          Work assigned by your teachers — open an assignment, answer it, and submit.
        </p>
      </header>

      <main className="mt-6 space-y-4">
        {error && (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 dark:bg-red-950 dark:text-red-200">
            {error}
          </p>
        )}
        {state.kind === "loading" && !error && (
          <p className="text-sm text-ink-500">Loading your tasks…</p>
        )}
        {state.kind === "signed-out" && (
          <div className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
            <p className="text-sm text-ink-600 dark:text-ink-300">
              Sign in to see tasks from your teachers. Your school tasks appear once you sign in
              with your school email address.
            </p>
            <Link href="/" className="mt-3 inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white">
              Go to Study Hub to sign in
            </Link>
          </div>
        )}
        {state.kind === "no-school" && (
          <div className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
            <p className="text-sm text-ink-600 dark:text-ink-300">
              No school tasks here yet. Tasks from your teachers show up once you sign in with
              your school email address — your school needs to be registered with StudySMART
              first. Your own study guides and practice are in the Study Hub.
            </p>
          </div>
        )}
        {state.kind === "school-admin" && (
          <div className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
            <p className="text-sm text-ink-600 dark:text-ink-300">
              You sign in as a teacher or School Admin — student tasks live in the Study Hub for
              students. Manage assignments in the school admin area instead.
            </p>
            <Link href="/school-admin" className="mt-3 inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white">
              Go to school admin
            </Link>
          </div>
        )}
        {state.kind === "ready" && school && (
          <>
            <SchoolBranding school={school} />
            <SchoolStudentPanel
              tasks={tasks}
              progressByTask={progressByTask}
              feedbackByTask={feedbackByTask}
              squads={squads}
              onSetProgress={(taskId, status) => {
                if (!userId) return;
                void setTaskProgress(taskId, userId, status, false).then((ok) => {
                  if (ok) {
                    setProgressByTask((prev) => ({
                      ...prev,
                      [taskId]: { ...(prev[taskId] ?? { task_id: taskId, user_id: userId }), status } as TaskProgress,
                    }));
                  }
                });
              }}
              onFlagTask={(taskId) => {
                if (!userId) return;
                const current = progressByTask[taskId]?.status ?? "not_started";
                void setTaskProgress(taskId, userId, current, true);
              }}
              onAskTeacher={(taskId, question) => {
                if (!userId) return;
                void askTeacher({
                  school_id: school.id,
                  task_id: taskId,
                  student_id: userId,
                  teacher_id: null,
                  question,
                  answer: null,
                });
              }}
            />
          </>
        )}
      </main>
    </div>
  );
}
