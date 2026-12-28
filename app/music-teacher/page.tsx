"use client";

/**
 * Music Teacher dashboard (Wave 100, Dec 27 2026).
 *
 * The fifth school role: band / orchestra / choir directors sign up
 * with their school's Music Teacher code (MUS-…) and land here —
 * their students' music view, ensembles with sections/parts,
 * practice assignments into the real Music Studio tools, and
 * student progress. A music teacher is NOT a school admin: no
 * roster management, approvals, billing or school settings here
 * (lib/musicTeacher.ts boundary; RLS in migration 0110).
 *
 * Honest data only: students come from real school_memberships,
 * instrument/level from each student's saved music_profile,
 * completion from real music_assignment_completions rows. Until
 * migration 0110 is applied, ensembles/assignments save on this
 * device and the page says so.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { getSupabase } from "@/lib/supabase";
import {
  assignmentCompletion,
  assignmentDueState,
  canAccessMusicTeacherDashboard,
  ENSEMBLE_KINDS,
  ENSEMBLE_SECTIONS,
  isSchoolAdminRole,
  MUSIC_ASSIGNABLE_TOOLS,
  musicToolLabel,
  validateMusicAssignment,
} from "@/lib/musicTeacher";

type Student = {
  userId: string;
  name: string;
  instrument: string | null;
  level: string | null;
  goal: string | null;
};
type Ensemble = {
  id: string;
  name: string;
  kind: string;
  sections: string[];
  repertoire: string;
  memberIds: string[];
  memberSections: Record<string, string>;
};
type Assignment = {
  id: string;
  title: string;
  toolKey: string;
  ensembleId: string | null;
  piece: string;
  instructions: string;
  minutes: number;
  dueDate: string;
  completedBy: string[];
};
type Tab = "students" | "ensembles" | "assignments" | "progress";

const LOCAL_KEY = "studysmart-music-teacher:v1";

function loadLocal(): { ensembles: Ensemble[]; assignments: Assignment[] } {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* fresh device */
  }
  return { ensembles: [], assignments: [] };
}

export default function MusicTeacherPage() {
  const [state, setState] = useState<
    "loading" | "signed-out" | "no-access" | "ready"
  >("loading");
  const [role, setRole] = useState<string | null>(null);
  const [schoolName, setSchoolName] = useState<string | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [ensembles, setEnsembles] = useState<Ensemble[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [dbReady, setDbReady] = useState(false);
  const [tab, setTab] = useState<Tab>("students");
  const [notice, setNotice] = useState("");

  // Ensemble form
  const [ensName, setEnsName] = useState("");
  const [ensKind, setEnsKind] = useState<string>("Band");
  const [ensRepertoire, setEnsRepertoire] = useState("");
  // Assignment form
  const [asTitle, setAsTitle] = useState("");
  const [asTool, setAsTool] = useState<string>("music-warmup");
  const [asEnsemble, setAsEnsemble] = useState<string>("");
  const [asPiece, setAsPiece] = useState("");
  const [asInstructions, setAsInstructions] = useState("");
  const [asMinutes, setAsMinutes] = useState(20);
  const [asDue, setAsDue] = useState("");

  const persistLocal = useCallback(
    (ens: Ensemble[], asg: Assignment[]) => {
      try {
        localStorage.setItem(
          LOCAL_KEY,
          JSON.stringify({ ensembles: ens, assignments: asg }),
        );
      } catch {
        /* storage full/blocked — DB path still works */
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const sb = getSupabase();
      if (!sb) {
        if (!cancelled) setState("signed-out");
        return;
      }
      const {
        data: { user },
      } = await sb.auth.getUser();
      if (!user) {
        if (!cancelled) setState("signed-out");
        return;
      }
      const [{ data: profile }, { data: memberships }] = await Promise.all([
        sb
          .from("profiles")
          .select("onboarding_school_role, onboarding_school_id")
          .eq("user_id", user.id)
          .maybeSingle(),
        sb
          .from("school_memberships")
          .select("school_id, role, status")
          .eq("user_id", user.id),
      ]);
      if (cancelled) return;
      const membership = (memberships ?? []).find(
        (m: { status: string }) => m.status === "approved",
      ) as { school_id: string; role: string } | undefined;
      const myRole =
        membership?.role ??
        (profile as { onboarding_school_role?: string } | null)
          ?.onboarding_school_role ??
        null;
      setRole(myRole);
      if (!canAccessMusicTeacherDashboard(myRole as never)) {
        setState("no-access");
        return;
      }
      const schoolId =
        membership?.school_id ??
        (profile as { onboarding_school_id?: string } | null)
          ?.onboarding_school_id ??
        null;

      if (schoolId) {
        const [{ data: school }, { data: roster }] = await Promise.all([
          sb.from("schools").select("name").eq("id", schoolId).maybeSingle(),
          sb
            .from("school_memberships")
            .select("user_id")
            .eq("school_id", schoolId)
            .eq("role", "student")
            .eq("status", "approved"),
        ]);
        if (cancelled) return;
        setSchoolName(
          (school as { name?: string } | null)?.name ?? null,
        );
        const ids = (roster ?? []).map(
          (r: { user_id: string }) => r.user_id,
        );
        if (ids.length) {
          const { data: profiles } = await sb
            .from("profiles")
            .select("user_id, display_name, music_profile")
            .in("user_id", ids);
          if (!cancelled && profiles) {
            setStudents(
              profiles.map(
                (p: {
                  user_id: string;
                  display_name: string | null;
                  music_profile: {
                    instrument?: string;
                    level?: string;
                    goal?: string;
                  } | null;
                }) => ({
                  userId: p.user_id,
                  name: p.display_name?.trim() || "Student",
                  instrument: p.music_profile?.instrument ?? null,
                  level: p.music_profile?.level ?? null,
                  goal: p.music_profile?.goal ?? null,
                }),
              ),
            );
          }
        }
      }

      // Ensembles + assignments: DB when migration 0110 is applied,
      // this-device copy until then (labelled in the UI).
      const { data: ensRows, error: ensError } = await sb
        .from("music_ensembles")
        .select("id, name, kind, sections, repertoire")
        .eq("teacher_id", user.id)
        .order("created_at", { ascending: true });
      if (cancelled) return;
      if (!ensError && ensRows) {
        setDbReady(true);
        const { data: memberRows } = await sb
          .from("music_ensemble_members")
          .select("ensemble_id, student_id, section");
        const { data: asgRows } = await sb
          .from("music_assignments")
          .select(
            "id, title, tool_key, ensemble_id, piece, instructions, minutes, due_date",
          )
          .eq("teacher_id", user.id)
          .order("due_date", { ascending: true });
        const { data: compRows } = await sb
          .from("music_assignment_completions")
          .select("assignment_id, student_id");
        if (cancelled) return;
        setEnsembles(
          ensRows.map(
            (e: {
              id: string;
              name: string;
              kind: string;
              sections: string[] | null;
              repertoire: string | null;
            }) => {
              const members = (memberRows ?? []).filter(
                (m: { ensemble_id: string }) => m.ensemble_id === e.id,
              ) as { student_id: string; section: string }[];
              return {
                id: e.id,
                name: e.name,
                kind: e.kind,
                sections: e.sections ?? [],
                repertoire: e.repertoire ?? "",
                memberIds: members.map((m) => m.student_id),
                memberSections: Object.fromEntries(
                  members.map((m) => [m.student_id, m.section]),
                ),
              };
            },
          ),
        );
        setAssignments(
          (asgRows ?? []).map(
            (a: {
              id: string;
              title: string;
              tool_key: string;
              ensemble_id: string | null;
              piece: string | null;
              instructions: string | null;
              minutes: number;
              due_date: string;
            }) => ({
              id: a.id,
              title: a.title,
              toolKey: a.tool_key,
              ensembleId: a.ensemble_id,
              piece: a.piece ?? "",
              instructions: a.instructions ?? "",
              minutes: a.minutes,
              dueDate: a.due_date,
              completedBy: (compRows ?? [])
                .filter(
                  (c: { assignment_id: string }) =>
                    c.assignment_id === a.id,
                )
                .map((c: { student_id: string }) => c.student_id),
            }),
          ),
        );
      } else {
        const local = loadLocal();
        setEnsembles(local.ensembles);
        setAssignments(local.assignments);
      }
      setState("ready");
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const stats = useMemo(() => {
    const withInstrument = students.filter((s) => s.instrument).length;
    const open = assignments.filter(
      (a) => assignmentDueState(a.dueDate, null) !== "overdue",
    ).length;
    return { withInstrument, open };
  }, [students, assignments]);

  async function createEnsemble() {
    if (!ensName.trim()) {
      setNotice("Give the ensemble a name — e.g. Concert Band.");
      return;
    }
    const ensemble: Ensemble = {
      id: crypto.randomUUID(),
      name: ensName.trim(),
      kind: ensKind,
      sections: ENSEMBLE_SECTIONS[ensKind] ?? [],
      repertoire: ensRepertoire.trim(),
      memberIds: [],
      memberSections: {},
    };
    const next = [...ensembles, ensemble];
    setEnsembles(next);
    persistLocal(next, assignments);
    setEnsName("");
    setEnsRepertoire("");
    setNotice(`${ensemble.name} created — add students below.`);
    const sb = getSupabase();
    if (sb && dbReady) {
      const {
        data: { user },
      } = await sb.auth.getUser();
      if (user) {
        await sb.from("music_ensembles").insert({
          id: ensemble.id,
          teacher_id: user.id,
          name: ensemble.name,
          kind: ensemble.kind,
          sections: ensemble.sections,
          repertoire: ensemble.repertoire,
        });
      }
    }
  }

  async function toggleMember(ensemble: Ensemble, studentId: string) {
    const isMember = ensemble.memberIds.includes(studentId);
    const next = ensembles.map((e) =>
      e.id !== ensemble.id
        ? e
        : {
            ...e,
            memberIds: isMember
              ? e.memberIds.filter((id) => id !== studentId)
              : [...e.memberIds, studentId],
          },
    );
    setEnsembles(next);
    persistLocal(next, assignments);
    const sb = getSupabase();
    if (sb && dbReady) {
      if (isMember) {
        await sb
          .from("music_ensemble_members")
          .delete()
          .eq("ensemble_id", ensemble.id)
          .eq("student_id", studentId);
      } else {
        await sb.from("music_ensemble_members").insert({
          ensemble_id: ensemble.id,
          student_id: studentId,
          section:
            ensemble.memberSections[studentId] ??
            ensemble.sections[0] ??
            "",
        });
      }
    }
  }

  async function createAssignment() {
    const input = {
      title: asTitle,
      toolKey: asTool,
      ensembleId: asEnsemble || null,
      piece: asPiece,
      instructions: asInstructions,
      minutes: asMinutes,
      dueDate: asDue,
    };
    const problem = validateMusicAssignment(input);
    if (problem) {
      setNotice(problem);
      return;
    }
    const assignment: Assignment = {
      id: crypto.randomUUID(),
      title: asTitle.trim(),
      toolKey: asTool,
      ensembleId: asEnsemble || null,
      piece: asPiece.trim(),
      instructions: asInstructions.trim(),
      minutes: asMinutes,
      dueDate: asDue,
      completedBy: [],
    };
    const next = [...assignments, assignment].sort((a, b) =>
      a.dueDate.localeCompare(b.dueDate),
    );
    setAssignments(next);
    persistLocal(ensembles, next);
    setAsTitle("");
    setAsPiece("");
    setAsInstructions("");
    setNotice(
      `Assigned “${assignment.title}” — students open it in ${musicToolLabel(assignment.toolKey)}.`,
    );
    const sb = getSupabase();
    if (sb && dbReady) {
      const {
        data: { user },
      } = await sb.auth.getUser();
      if (user) {
        await sb.from("music_assignments").insert({
          id: assignment.id,
          teacher_id: user.id,
          title: assignment.title,
          tool_key: assignment.toolKey,
          ensemble_id: assignment.ensembleId,
          piece: assignment.piece,
          instructions: assignment.instructions,
          minutes: assignment.minutes,
          due_date: assignment.dueDate,
        });
      }
    }
  }

  const assignedCount = (a: Assignment) =>
    a.ensembleId
      ? (ensembles.find((e) => e.id === a.ensembleId)?.memberIds.length ??
        0)
      : students.length;

  if (state === "loading") {
    return (
      <main className="mx-auto max-w-5xl px-4 py-16 text-center">
        <p className="text-lg font-semibold">Loading your music program…</p>
      </main>
    );
  }

  if (state !== "ready") {
    return (
      <main className="mx-auto max-w-3xl px-4 py-12">
        <div className="rounded-3xl bg-gradient-to-br from-violet-700 via-indigo-700 to-indigo-900 p-8 text-white shadow-xl">
          <p className="text-sm font-bold uppercase tracking-widest opacity-80">
            StudySMART for Schools
          </p>
          <h1 className="mt-2 text-3xl font-extrabold sm:text-4xl">
            The Music Teacher dashboard
          </h1>
          <p className="mt-3 max-w-xl text-indigo-100">
            For band, orchestra and choir directors: assign Music Studio
            practice, run your ensembles by section, and see every
            student&apos;s instrument, level and progress in one place.
          </p>
        </div>
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {state === "signed-out" ? (
            <>
              <h2 className="text-xl font-bold">Sign in to open it</h2>
              <p className="mt-2 text-slate-600">
                Music teachers sign up with their school&apos;s{" "}
                <strong>Music Teacher code</strong> (it starts with MUS-).
                Your school gets one automatically with its other role
                codes — enter the school code from our email on the
                schools page to see all five.
              </p>
            </>
          ) : (
            <>
              <h2 className="text-xl font-bold">
                This dashboard is for music teachers
              </h2>
              <p className="mt-2 text-slate-600">
                Your account isn&apos;t set up as a Music Teacher, Teacher
                or Administration account at a school, so there&apos;s no
                music program to show here. If you direct your
                school&apos;s band, orchestra or choir, ask your school
                office for the <strong>Music Teacher code</strong> (MUS-…)
                and add it in your account settings.
              </p>
            </>
          )}
          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              href="/schools-partner"
              className="rounded-xl bg-indigo-600 px-5 py-3 font-bold text-white hover:bg-indigo-700"
            >
              Schools page &amp; pilot info
            </Link>
            <Link
              href="/"
              className="rounded-xl border border-slate-300 px-5 py-3 font-bold text-slate-700 hover:bg-slate-50"
            >
              Back to StudySMART
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "students", label: "My Students" },
    { id: "ensembles", label: "Ensembles" },
    { id: "assignments", label: "Assignments" },
    { id: "progress", label: "Progress" },
  ];

  return (
    <main className="mx-auto max-w-6xl px-4 pb-24 pt-6 sm:pt-10">
      <header className="rounded-3xl bg-gradient-to-br from-violet-700 via-indigo-700 to-indigo-900 p-6 text-white shadow-xl sm:p-8">
        <p className="text-xs font-bold uppercase tracking-widest opacity-80">
          {schoolName ? `${schoolName} · ` : ""}Music Teacher
          {isSchoolAdminRole(role as never) ? " · Administration view" : ""}
        </p>
        <h1 className="mt-1 text-3xl font-extrabold sm:text-4xl">
          Your music program
        </h1>
        <p className="mt-2 max-w-2xl text-indigo-100">
          Assign practice in the real Music Studio tools, organize
          ensembles by section, and watch progress — without touching
          school admin, billing or rosters.
        </p>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            [`${students.length}`, "students at your school"],
            [`${stats.withInstrument}`, "set up in Music Studio"],
            [`${ensembles.length}`, "ensembles"],
            [`${stats.open}`, "open assignments"],
          ].map(([value, label]) => (
            <div
              key={label}
              className="rounded-2xl bg-white/10 px-4 py-3 backdrop-blur"
            >
              <p className="text-2xl font-extrabold">{value}</p>
              <p className="text-xs text-indigo-100">{label}</p>
            </div>
          ))}
        </div>
      </header>

      {!dbReady ? (
        <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Ensembles and assignments are saving on this device for now —
          they sync to your account as soon as the music database update
          is applied. Students and progress below are live.
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm font-semibold text-indigo-900"
        >
          {notice}
        </p>
      ) : null}

      <nav
        aria-label="Music teacher sections"
        className="mt-6 flex gap-2 overflow-x-auto pb-1"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            aria-pressed={tab === t.id}
            className={`min-h-[44px] whitespace-nowrap rounded-full px-5 py-2.5 font-bold ${
              tab === t.id
                ? "bg-indigo-600 text-white"
                : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === "students" ? (
        <section className="mt-6">
          {students.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
              <h2 className="text-xl font-bold">No students yet</h2>
              <p className="mx-auto mt-2 max-w-md text-slate-600">
                When students join your school with the Student code,
                they appear here with their instrument and level from
                Music Studio onboarding.
              </p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {students.map((s) => (
                <article
                  key={s.userId}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <h3 className="text-lg font-bold">{s.name}</h3>
                  {s.instrument ? (
                    <p className="mt-1 text-slate-600">
                      {s.instrument}
                      {s.level ? ` · ${s.level}` : ""}
                      {s.goal ? ` · goal: ${s.goal}` : ""}
                    </p>
                  ) : (
                    <p className="mt-1 text-slate-500">
                      Hasn&apos;t opened Music Studio yet — no instrument
                      on file.
                    </p>
                  )}
                  <p className="mt-3 text-sm font-semibold text-indigo-700">
                    {ensembles
                      .filter((e) => e.memberIds.includes(s.userId))
                      .map((e) => e.name)
                      .join(" · ") || "Not in an ensemble yet"}
                  </p>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {tab === "ensembles" ? (
        <section className="mt-6 space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-xl font-bold">Create an ensemble</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="text-sm font-bold">Name</span>
                <input
                  value={ensName}
                  onChange={(e) => setEnsName(e.target.value)}
                  placeholder="Concert Band"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5"
                />
              </label>
              <label className="block">
                <span className="text-sm font-bold">Kind</span>
                <select
                  value={ensKind}
                  onChange={(e) => setEnsKind(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5"
                >
                  {ENSEMBLE_KINDS.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-sm font-bold">
                  Repertoire (optional)
                </span>
                <input
                  value={ensRepertoire}
                  onChange={(e) => setEnsRepertoire(e.target.value)}
                  placeholder="Spring concert pieces…"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5"
                />
              </label>
            </div>
            <p className="mt-3 text-sm text-slate-500">
              Sections start as{" "}
              {(ENSEMBLE_SECTIONS[ensKind] ?? []).join(", ")} — assign
              students to the ensemble below.
            </p>
            <button
              onClick={createEnsemble}
              className="mt-4 min-h-[44px] rounded-xl bg-indigo-600 px-6 py-3 font-bold text-white hover:bg-indigo-700"
            >
              Create ensemble
            </button>
          </div>

          {ensembles.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">
              No ensembles yet — create your first band, orchestra or
              choir above.
            </p>
          ) : (
            ensembles.map((e) => (
              <article
                key={e.id}
                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-xl font-bold">
                    {e.name}{" "}
                    <span className="text-sm font-semibold text-indigo-600">
                      {e.kind}
                    </span>
                  </h3>
                  <p className="text-sm text-slate-500">
                    {e.memberIds.length} member
                    {e.memberIds.length === 1 ? "" : "s"}
                  </p>
                </div>
                {e.repertoire ? (
                  <p className="mt-1 text-slate-600">
                    Repertoire: {e.repertoire}
                  </p>
                ) : null}
                <p className="mt-2 flex flex-wrap gap-1.5">
                  {e.sections.map((section) => (
                    <span
                      key={section}
                      className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-800"
                    >
                      {section}
                    </span>
                  ))}
                </p>
                {students.length ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {students.map((s) => {
                      const member = e.memberIds.includes(s.userId);
                      return (
                        <button
                          key={s.userId}
                          onClick={() => toggleMember(e, s.userId)}
                          aria-pressed={member}
                          className={`min-h-[40px] rounded-full px-4 py-2 text-sm font-bold ${
                            member
                              ? "bg-indigo-600 text-white"
                              : "border border-slate-300 text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          {member ? "✓ " : "+ "}
                          {s.name}
                          {s.instrument ? ` (${s.instrument})` : ""}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-slate-500">
                    Students appear here to add once they join your
                    school.
                  </p>
                )}
              </article>
            ))
          )}
        </section>
      ) : null}

      {tab === "assignments" ? (
        <section className="mt-6 space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-xl font-bold">Assign practice</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="text-sm font-bold">Title</span>
                <input
                  value={asTitle}
                  onChange={(e) => setAsTitle(e.target.value)}
                  placeholder="Scales before Friday rehearsal"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5"
                />
              </label>
              <label className="block">
                <span className="text-sm font-bold">Music Studio tool</span>
                <select
                  value={asTool}
                  onChange={(e) => setAsTool(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5"
                >
                  {MUSIC_ASSIGNABLE_TOOLS.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-sm font-bold">For</span>
                <select
                  value={asEnsemble}
                  onChange={(e) => setAsEnsemble(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5"
                >
                  <option value="">All my students</option>
                  {ensembles.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-sm font-bold">Piece (optional)</span>
                <input
                  value={asPiece}
                  onChange={(e) => setAsPiece(e.target.value)}
                  placeholder="e.g. Holst — First Suite, mvt. 1"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5"
                />
              </label>
              <label className="block">
                <span className="text-sm font-bold">Minutes</span>
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={asMinutes}
                  onChange={(e) => setAsMinutes(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5"
                />
              </label>
              <label className="block">
                <span className="text-sm font-bold">Due date</span>
                <input
                  type="date"
                  value={asDue}
                  onChange={(e) => setAsDue(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-sm font-bold">
                  Instructions (optional)
                </span>
                <textarea
                  value={asInstructions}
                  onChange={(e) => setAsInstructions(e.target.value)}
                  rows={2}
                  placeholder="Focus on measures 17–32, slow tempo first."
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5"
                />
              </label>
            </div>
            <button
              onClick={createAssignment}
              className="mt-4 min-h-[44px] rounded-xl bg-indigo-600 px-6 py-3 font-bold text-white hover:bg-indigo-700"
            >
              Assign practice
            </button>
          </div>

          {assignments.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">
              No assignments yet — your first practice assignment will
              show here with real completion as students finish it.
            </p>
          ) : (
            assignments.map((a) => {
              const completion = assignmentCompletion({
                assigned: assignedCount(a),
                completedStudentIds: a.completedBy,
              });
              const due = assignmentDueState(a.dueDate, completion.percent);
              return (
                <article
                  key={a.id}
                  className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-lg font-bold">{a.title}</h3>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-bold ${
                        due === "done"
                          ? "bg-emerald-100 text-emerald-800"
                          : due === "overdue"
                            ? "bg-rose-100 text-rose-800"
                            : due === "due-today"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-indigo-50 text-indigo-800"
                      }`}
                    >
                      {due === "done"
                        ? "Complete"
                        : due === "overdue"
                          ? `Overdue · was due ${a.dueDate}`
                          : due === "due-today"
                            ? "Due today"
                            : `Due ${a.dueDate}`}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-600">
                    {musicToolLabel(a.toolKey)} · {a.minutes} min
                    {a.piece ? ` · ${a.piece}` : ""} ·{" "}
                    {a.ensembleId
                      ? (ensembles.find((e) => e.id === a.ensembleId)
                          ?.name ?? "Ensemble")
                      : "All my students"}
                  </p>
                  {a.instructions ? (
                    <p className="mt-1 text-slate-600">{a.instructions}</p>
                  ) : null}
                  <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-indigo-600"
                      style={{ width: `${completion.percent ?? 0}%` }}
                    />
                  </div>
                  <p className="mt-2 text-sm font-semibold text-slate-600">
                    {completion.percent === null
                      ? "Nobody assigned yet — add students to the ensemble."
                      : `${completion.completed} of ${completion.assigned} students completed (${completion.percent}%)`}
                  </p>
                </article>
              );
            })
          )}
        </section>
      ) : null}

      {tab === "progress" ? (
        <section className="mt-6">
          {students.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-600">
              Progress appears here once students join your school and
              set up Music Studio.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="px-5 py-3 font-bold">Student</th>
                    <th className="px-5 py-3 font-bold">Instrument</th>
                    <th className="px-5 py-3 font-bold">Level</th>
                    <th className="px-5 py-3 font-bold">Ensembles</th>
                    <th className="px-5 py-3 font-bold">
                      Assignments done
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((s) => (
                    <tr
                      key={s.userId}
                      className="border-b border-slate-100 last:border-0"
                    >
                      <td className="px-5 py-3 font-bold">{s.name}</td>
                      <td className="px-5 py-3">
                        {s.instrument ?? "Not set up yet"}
                      </td>
                      <td className="px-5 py-3">{s.level ?? "—"}</td>
                      <td className="px-5 py-3">
                        {ensembles
                          .filter((e) => e.memberIds.includes(s.userId))
                          .map((e) => e.name)
                          .join(", ") || "—"}
                      </td>
                      <td className="px-5 py-3">
                        {
                          assignments.filter((a) =>
                            a.completedBy.includes(s.userId),
                          ).length
                        }{" "}
                        of {assignments.length}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-sm text-slate-500">
            Instrument and level come from each student&apos;s Music
            Studio setup; assignment counts are real completions only —
            nothing is estimated.
          </p>
        </section>
      ) : null}
    </main>
  );
}
