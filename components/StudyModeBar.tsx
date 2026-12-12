"use client";

import { useEffect, useState } from "react";
import { Loader2, Lock, LockOpen, ShieldAlert } from "lucide-react";
import type { RegisteredSchool } from "@/lib/school";
import {
  createStudyModeSession,
  endStudyModeSession,
  listActiveStudyModeSessions,
  listSchoolMembers,
  listSchoolTasks,
  listStudyModeEvents,
  type SchoolTask,
  type StudyModeEvent,
  type StudyModeSession,
} from "@/lib/schoolSupabase";
import {
  DEFAULT_STUDY_MODE_SETTINGS,
  isSessionActive,
  studentLockStatus,
  type StudyModeSettings,
} from "@/lib/studyMode";
import { announceReviewMilestone } from "@/lib/reviews";

/**
 * Activate Study Mode — the live classroom control bar (Batch 4, B6).
 * A big red button at the top of /school-admin: while a session is
 * active, students in the school see the lock badge, tab exits and
 * fullscreen exits are logged with timestamps, and the checked aids
 * are blocked on their screens.
 *
 * HONEST SCOPING (shown under the button): full-screen / tab-lock
 * enforcement is browser-limited — Fullscreen API + visibilitychange
 * detection. It is NOT OS-level lockdown: a student can always close
 * the tab or switch apps, and the teacher sees that as a logged
 * tab-exit, not as a blocked action.
 */

const SETTING_LABELS: Array<{ key: keyof StudyModeSettings; label: string }> = [
  { key: "blockHints", label: "Block All Hints" },
  { key: "blockEli5", label: "Block ELI5 / reading simplifiers" },
  { key: "blockSimilar", label: "Block Generate Similar Problem / retries" },
  { key: "blockPinned", label: "Block Pinned Formulas / Notes" },
  { key: "blockCopyPaste", label: "Block Copy / Paste & Right-Click" },
  { key: "allowScientificCalculatorOnly", label: "Allow Scientific Calculator Only (otherwise the calculator is fully blocked)" },
];

function shortId(id: string): string {
  return `${id.slice(0, 8)}…`;
}

export default function StudyModeBar({
  school,
  userId,
  token,
  preselectedAssignmentId,
}: {
  school: RegisteredSchool;
  userId: string;
  token: string | null;
  /** A task the teacher picked from the assignment list below —
   *  the bar preselects it as the session's assignment. */
  preselectedAssignmentId?: string | null;
}) {
  const [tasks, setTasks] = useState<SchoolTask[]>([]);
  const [sessions, setSessions] = useState<StudyModeSession[]>([]);
  const [events, setEvents] = useState<StudyModeEvent[]>([]);
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [settings, setSettings] = useState<StudyModeSettings>(DEFAULT_STUDY_MODE_SETTINGS);
  const [durationMin, setDurationMin] = useState(45);
  const [assignmentId, setAssignmentId] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    setTasks([]);
    (async () => {
      setTasks(await listSchoolTasks(school.id));
      const members = await listSchoolMembers(school.id);
      setStudentIds(members.filter((m) => m.role === "student" && m.status === "approved").map((s) => s.user_id));
    })();
  }, [school.id]);

  useEffect(() => {
    if (preselectedAssignmentId) setAssignmentId(preselectedAssignmentId);
  }, [preselectedAssignmentId]);

  // Poll active sessions + their events (the live per-student board).
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const list = await listActiveStudyModeSessions(school.id);
      if (cancelled) return;
      setSessions(list);
      setLoaded(true);
      const active = list.find((s) => isSessionActive({ ...s, settings: s.settings ?? {} } as never));
      if (active) {
        const rows = await listStudyModeEvents(active.id);
        if (!cancelled) setEvents(rows);
      } else {
        setEvents([]);
      }
    };
    void load();
    const id = window.setInterval(load, 10000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [school.id]);

  const active = sessions.find((s) =>
    isSessionActive({
      id: s.id,
      school_id: s.school_id,
      teacher_id: s.teacher_id,
      assignment_id: s.assignment_id,
      status: s.status,
      settings: s.settings ?? {},
      ends_at: s.ends_at,
    })
  ) ?? null;

  async function activate() {
    setBusy(true);
    setMsg(null);
    const endsAt = durationMin > 0 ? new Date(Date.now() + durationMin * 60 * 1000).toISOString() : null;
    const session = await createStudyModeSession(
      {
        school_id: school.id,
        teacher_id: userId,
        assignment_id: assignmentId || null,
        settings: settings as Record<string, boolean>,
        ends_at: endsAt,
      },
      token
    );
    setBusy(false);
    if (session) {
      setSessions((prev) => [session, ...prev]);
      setMsg(`Study Mode is live${endsAt ? ` until ${new Date(endsAt).toLocaleTimeString()}` : ""}. Students see the lock badge now.`);
      // Wave 38 Job B — a teacher's Study Mode session is a review
      // milestone. The host asks once per account, ever, so only
      // the first session can ever prompt.
      announceReviewMilestone("teacher-first");
    } else {
      setMsg("Could not start Study Mode — the study-mode tables may not be set up yet (migration 0018).");
    }
  }

  async function end() {
    if (!active) return;
    setBusy(true);
    const ok = await endStudyModeSession(active.id, token);
    setBusy(false);
    if (ok) {
      setSessions((prev) => prev.filter((s) => s.id !== active.id));
      setEvents([]);
      setMsg("Study Mode ended — every student is unlocked instantly.");
    } else {
      setMsg("Could not end Study Mode — try again.");
    }
  }

  const activeTask = tasks.find((t) => t.id === active?.assignment_id) ?? null;
  const studentsWithEvents = Array.from(new Set(events.map((e) => e.student_id).filter((id): id is string => id !== null)));
  const allStudentIds = Array.from(new Set([...studentIds, ...studentsWithEvents]));

  return (
    <div className="rounded-2xl border-2 border-rose-300 bg-rose-50 p-4 dark:border-rose-800 dark:bg-rose-950/40">
      <h2 className="flex items-center gap-2 font-bold text-rose-900 dark:text-rose-100">
        <ShieldAlert className="h-5 w-5" /> Live Classroom — Study Mode
      </h2>
      <p className="mt-1 text-sm text-rose-800/80 dark:text-rose-200/70">
        Browser-limited lock, not OS lockdown: students see the lock badge and tab exits are logged with timestamps — but a student can always close the tab or switch apps. Pressing Esc gets a 3-second re-enter warning before it counts as leaving; switching tabs or apps flags immediately. What you see here is what actually happened, never a claim that they could not leave.
      </p>
      {!loaded ? (
        <p className="mt-3 text-sm">Loading…</p>
      ) : active ? (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-3 py-1.5 text-sm font-bold text-white">
              <Lock className="h-4 w-4" /> Study Mode Active
            </span>
            <span className="text-sm font-semibold">
              Started {active.started_at ? new Date(active.started_at).toLocaleTimeString() : "just now"}
              {active.ends_at ? ` · ends ${new Date(active.ends_at).toLocaleTimeString()} (auto-unlock)` : " · until ended"}
              {activeTask ? ` · ${activeTask.title}` : ""}
            </span>
            <button type="button" onClick={end} disabled={busy} className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              {busy ? <><Loader2 className="inline h-4 w-4 animate-spin" /> Ending…</> : "End Study Mode"}
            </button>
          </div>
          <p className="text-xs text-rose-800/70 dark:text-rose-200/60">
            Blocks in force: {Object.entries(active.settings ?? {}).filter(([, v]) => v).map(([k]) => SETTING_LABELS.find((l) => l.key === k)?.label ?? k).join(", ") || "none"} · Calculator: {active.settings?.allowScientificCalculatorOnly ? "scientific only" : "fully blocked"}
          </p>
          <div>
            <p className="font-bold text-sm">Live student status ({allStudentIds.length} students)</p>
            {allStudentIds.length === 0 ? (
              <p className="mt-1 text-sm text-ink-500">No students yet — status appears here as students open their Study Hub during the session.</p>
            ) : (
              <ul className="mt-2 space-y-1">
                {allStudentIds.map((id) => {
                  const s = studentLockStatus(
                    events.map((e) => ({ ...e, kind: e.kind as "tab-exit" | "tab-return" | "fullscreen-exit" | "unlock" })),
                    id
                  );
                  return (
                    <li key={id} className="flex flex-wrap items-center gap-2 rounded-lg bg-white/70 px-3 py-1.5 text-sm dark:bg-ink-800/70">
                      <span className="font-semibold">{shortId(id)}</span>
                      <span className={s.status === "locked-in" ? "font-bold text-emerald-700" : "font-bold text-rose-700"}>
                        {s.status === "locked-in" ? "Locked In" : "Left Tab"}
                      </span>
                      <span className="text-ink-500">{s.switches} tab switch{s.switches === 1 ? "" : "es"}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <select value={assignmentId} onChange={(e) => setAssignmentId(e.target.value)} className="rounded-lg border border-rose-300 bg-white px-2 py-2 text-sm dark:border-rose-700 dark:bg-ink-900" aria-label="Assignment for this Study Mode session">
              <option value="">No specific assignment (whole class)</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>{t.title}</option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-sm font-semibold">
              Lasts
              <select value={durationMin} onChange={(e) => setDurationMin(Number(e.target.value))} className="rounded-lg border border-rose-300 bg-white px-2 py-1.5 text-sm dark:border-rose-700 dark:bg-ink-900" aria-label="Study Mode duration">
                <option value={30}>30 minutes</option>
                <option value={45}>45 minutes</option>
                <option value={60}>60 minutes</option>
                <option value={0}>Until I end it</option>
              </select>
            </label>
            <button type="button" onClick={activate} disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-5 py-2.5 text-sm font-extrabold text-white shadow disabled:opacity-50">
              <Lock className="h-4 w-4" /> {busy ? "Starting…" : "Activate Study Mode"}
            </button>
          </div>
          <div className="grid gap-1 sm:grid-cols-2">
            {SETTING_LABELS.map(({ key, label }) => (
              <label key={key} className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings[key]}
                  onChange={(e) => setSettings((prev) => ({ ...prev, [key]: e.target.checked }))}
                  className="mt-0.5 accent-rose-600"
                />
                {label}
              </label>
            ))}
          </div>
        </div>
      )}
      {msg && <p className="mt-3 text-sm font-semibold text-rose-900 dark:text-rose-100">{msg}</p>}
    </div>
  );
}
