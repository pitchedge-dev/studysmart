"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getSupabase } from "@/lib/supabase";
import { shouldShowTeacherTasksForUser } from "@/lib/studentPortal";
import PathTasks, { type PathTaskAction } from "@/components/PathTasks";
import {
  askTeacher,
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
import { type RegisteredSchool, type SchoolDetectResult } from "@/lib/school";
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
 * match, then school_tasks + progress + feedback + squads load for
 * that school — but ONLY when the user already holds a membership
 * there. Wave 12 Fix 1: this page NEVER auto-joins. A user
 * without a membership sees the join prompt (the honest
 * no-school message below), never a silently created membership.
 * Teachers/admins are routed to /school-admin by the
 * detect result and never see this page's student feed. A signed-
 * out visitor, or a student whose email matches no registered
 * school, gets an honest message — never a silent blank page and
 * never invented tasks.
 *
 * Wave 75: Tasks is every signed-in account's Your Path
 * improvement plan (components/PathTasks.tsx, derived from real
 * progress). The "From Your Teachers" block renders ONLY for
 * school-linked accounts (lib/studentPortal.ts gate, same as the
 * Hub) — individual/family/free accounts never see teacher-task
 * UI here. A student who onboarded with a school but whose email
 * domain does not match it yet sees their path tasks plus the
 * honest school-connected message.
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
  // Wave 33 Job F — true while the task list is still loading.
  // The panel mounts as soon as this page goes "ready" (below),
  // before listSchoolTasks resolves — with tasks starting as []
  // it would otherwise render the false "No assigned tasks yet"
  // empty state for one paint, the same flicker the Hub's panel
  // had. Cleared in a finally so a throw mid-load never strands
  // the panel on "Loading…". Only the ready branch renders the
  // panel, so early returns (no school, signed out) never need it.
  const [tasksLoading, setTasksLoading] = useState(true);
  const [progressByTask, setProgressByTask] = useState<
    Record<string, TaskProgress | undefined>
  >({});
  const [feedbackByTask, setFeedbackByTask] = useState<Record<string, SchoolFeedback[]>>({});
  const [squads, setSquads] = useState<StudySquad[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Wave 8: the onboarding columns (migration 0037) feed the Tasks
  // gate below. getMyProfile does not select them, so they are read
  // directly here; null when the select fails (migration not
  // applied live yet) — the gate then falls back to "no school".
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [onboardingState, setOnboardingState] = useState<{
    completed: boolean | null;
    schoolId: string | null;
  } | null>(null);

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
      if (sessionUser?.id && !cancelled) setSessionUserId(sessionUser.id);
      if (!sessionUser?.email) {
        if (!cancelled) setState({ kind: "signed-out" });
        return;
      }
      const token = data.session?.access_token ?? null;
      // Wave 8: read the onboarding columns for the Tasks gate (see
      // the state comment above).
      const { data: ob } = await sb
        .from("profiles")
        .select("onboarding_completed, onboarding_school_id")
        .eq("user_id", sessionUser.id)
        .maybeSingle();
      if (!cancelled) {
        const obRow = (ob as {
          onboarding_completed?: boolean | null;
          onboarding_school_id?: string | null;
        } | null) ?? null;
        setOnboardingState({
          completed: obRow?.onboarding_completed ?? null,
          schoolId: obRow?.onboarding_school_id ?? null,
        });
      }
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
      // Wave 12 Fix 1: no auto-join on visit. A domain match
      // without a membership is not a school account — the user
      // sees the join prompt (no-school branch), and no
      // membership row is ever created here. The school path
      // (verified role code in the onboarding wizard) or an
      // explicit join is what creates one.
      if (!api.hasMembership) {
        setState({ kind: "no-school" });
        return;
      }
      const school = api.school;
      setState({ kind: "ready", school, userId: sessionUser.id });
      // Wave 33 Job F — the task list is unknown until this load
      // lands (see the tasksLoading comment above).
      setTasksLoading(true);
      try {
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
      } finally {
        if (!cancelled) setTasksLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const userId = state.kind === "ready" ? state.userId : null;
  const school = state.kind === "ready" ? state.school : null;

  // Wave 75: in the no-school branch the detect result already said
  // "no match", so schoolMatched / hasSchoolMembership are false by
  // construction — the shared gate turns on the onboarding school
  // id alone. True here means "a school student whose email domain
  // does not match yet", false means "an individual learner".
  const teacherTasksNoSchool = shouldShowTeacherTasksForUser({
    onboardingCompleted: onboardingState?.completed ?? null,
    onboardingSchoolId: onboardingState?.schoolId ?? null,
    hasSchoolMembership: false,
    schoolMatched: false,
  });

  // Personal task actions leave this standalone route for the Hub
  // section that does the work (topic prefill via ?topic=, Wave 64).
  const onPathTaskAction = (action: PathTaskAction) => {
    if (action.kind === "review") window.location.href = "/?section=review";
    else if (action.kind === "arena") window.location.href = "/?section=arena";
    else if (action.kind === "open-guide" && action.guideId)
      window.location.href = `/guide/${action.guideId}`;
    else {
      const topic = action.topic
        ? `&topic=${encodeURIComponent(action.topic)}`
        : "";
      window.location.href = `/?section=generate${topic}`;
    }
  };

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
          What to do next to improve Your Path — plus work from your
          teachers, if your account is linked to a school.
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
              Sign in to see your path tasks — they build themselves from
              your real progress. Teacher tasks appear too, once your
              account is linked to a school.
            </p>
            <Link href="/" className="mt-3 inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white">
              Go to Study Hub to sign in
            </Link>
          </div>
        )}
        {state.kind === "no-school" && sessionUserId && (
          <>
            <PathTasks userId={sessionUserId} onAction={onPathTaskAction} />
            {teacherTasksNoSchool && (
              <div className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
                <h2 className="font-bold text-ink-900 dark:text-white">From Your Teachers</h2>
                <p className="mt-2 text-sm text-ink-600 dark:text-ink-300">
                  Your school is connected, but your teacher tasks
                  haven&apos;t loaded yet — your school email domain needs
                  to match a registered school for assigned work to appear
                  here.
                </p>
              </div>
            )}
          </>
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
            {sessionUserId && (
              <PathTasks userId={sessionUserId} onAction={onPathTaskAction} />
            )}
            <SchoolBranding school={school} />
            <SchoolStudentPanel
              tasks={tasks}
              tasksLoading={tasksLoading}
              progressByTask={progressByTask}
              feedbackByTask={feedbackByTask}
              squads={squads}
              schoolId={school.id}
              studentId={userId}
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
