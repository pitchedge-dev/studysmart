"use client";

import { useEffect, useState } from "react";
import {
  BookOpen,
  Check,
  Clock,
  Copy,
  GraduationCap,
  Loader2,
  RotateCcw,
  Send,
  Tag,
  Users,
} from "lucide-react";
import type { RegisteredSchool } from "@/lib/school";
import {
  addTaskFeedback,
  closeExitTicket,
  createExitTicket,
  createSchoolTask,
  createStudySquad,
  getStudentTracker,
  listExitTicketResponses,
  listExitTickets,
  listSchoolMembers,
  listSchoolTasks,
  listTaskProgress,
  type ExitTicket,
  type ExitTicketResponse,
  type SchoolTask,
} from "@/lib/schoolSupabase";
import { buildStudyGroups, classifyMastery, type GroupStudent } from "@/lib/studyGroups";
import { findLowScores, findMissingWork, nudgeMessage } from "@/lib/teacherAlerts";

type ToolProps = {
  school: RegisteredSchool;
  userId: string;
  /** Supabase access token for writes (same pattern as the other
   *  school-admin sections). */
  token: string | null;
  teacherName?: string;
};

function Card({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <h2 className="flex items-center gap-2 font-bold text-ink-900 dark:text-white">
        {icon} {title}
      </h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed">{children}</div>
    </section>
  );
}

const inputCls =
  "w-full rounded-lg border border-ink-300 px-3 py-2 text-sm dark:border-ink-600 dark:bg-ink-900";

/** Student display name: memberships carry no name, so the tracker
 *  shows the same short id the Student Tracker uses. */
function shortId(id: string): string {
  return `${id.slice(0, 8)}…`;
}

/* ---------------- Differentiated Reading Level Class Splitter ---------------- */

const READING_LEVELS = [
  { id: "eli5", label: "Foundational / Guided", hint: "Very simple words, everyday examples — for students still building the basics." },
  { id: "standard", label: "Grade-Level Standard", hint: "Standard school level — the version most of the class gets." },
  { id: "honors", label: "Honors / Extension", hint: "Precise academic language, deeper detail — for students ready for more." },
] as const;

export function ReadingLevelSplitter() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [versions, setVersions] = useState<Array<{ level: string; label: string; text: string }> | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  async function split() {
    if (text.trim().length < 20) {
      setError("Paste the kit text first — at least a sentence or two.");
      return;
    }
    setBusy(true);
    setError(null);
    setVersions(null);
    const out: Array<{ level: string; label: string; text: string }> = [];
    for (const level of READING_LEVELS) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const res = await fetch("/api/guide-extra", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "relevel", text: text.trim(), level: level.id, ageTier: "high" }),
        });
        const body = (await res.json()) as { text?: string; error?: string };
        if (!res.ok || !body.text) {
          setError(body.error ?? `Could not re-level the ${level.label} version.`);
          break;
        }
        out.push({ level: level.id, label: level.label, text: body.text });
      } catch {
        setError("Could not reach the generator — try again.");
        break;
      }
    }
    setVersions(out.length > 0 ? out : null);
    setBusy(false);
  }

  return (
    <Card title="Differentiated Reading Level Class Splitter" icon={<BookOpen className="h-5 w-5 text-indigo-600" />}>
      <p className="text-ink-600 dark:text-ink-300">
        Paste a study kit once — get three versions in one click: Foundational / Guided, Grade-Level Standard, and Honors / Extension. Same facts, different reading level. Copy each version into the task it belongs to.
      </p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Paste the kit text here…"
        rows={5}
        className={inputCls}
      />
      <button type="button" onClick={split} disabled={busy} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
        {busy ? <><Loader2 className="inline h-4 w-4 animate-spin" /> Splitting…</> : "Split into 3 reading levels"}
      </button>
      {error && <p className="font-medium text-red-600">{error}</p>}
      {versions && (
        <div className="grid gap-3 md:grid-cols-3">
          {versions.map((v) => (
            <div key={v.level} className="rounded-xl border border-ink-200 p-3 dark:border-ink-700">
              <p className="font-bold">{v.label}</p>
              <p className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap text-sm text-ink-700 dark:text-ink-200">{v.text}</p>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(v.text).then(() => setCopied(v.level));
                }}
                className="mt-2 inline-flex items-center gap-1 rounded-lg border border-ink-300 px-2 py-1 text-xs font-bold"
              >
                <Copy className="h-3.5 w-3.5" /> {copied === v.level ? "Copied" : "Copy version"}
              </button>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/* ---------------- Missing Work & Low-Score Nudge Alerts ---------------- */

export function MissingWorkNudges({ school, userId, token, teacherName }: ToolProps) {
  const [loaded, setLoaded] = useState(false);
  const [missing, setMissing] = useState<Array<{ task: SchoolTask; studentId: string; studentName: string; hoursUntilDue: number }>>([]);
  const [lowScores, setLowScores] = useState<Array<{ studentId: string; studentName: string; answered: number; correct: number; accuracy: number }>>([]);
  const [latestTaskByStudent, setLatestTaskByStudent] = useState<Record<string, SchoolTask>>({});
  const [sent, setSent] = useState<Set<string>>(new Set());
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const members = await listSchoolMembers(school.id);
      const students = members.filter((m) => m.role === "student" && m.status === "approved");
      const studentIds = students.map((s) => s.user_id);
      const names = new Map(studentIds.map((id) => [id, shortId(id)]));
      const tasks = await listSchoolTasks(school.id);
      const allProgress = [];
      for (const t of tasks) {
        // eslint-disable-next-line no-await-in-loop
        allProgress.push(...(await listTaskProgress(t.id)));
      }
      setMissing(findMissingWork(tasks, allProgress, studentIds, names));
      const rows = await getStudentTracker(studentIds, 7);
      setLowScores(findLowScores(rows, names));
      // For low-score nudges: the student's most recent task (by due date) is where the reminder lands.
      const latest: Record<string, SchoolTask> = {};
      const sorted = [...tasks].sort((a, b) => (b.due_date ?? "").localeCompare(a.due_date ?? ""));
      for (const id of studentIds) latest[id] = sorted[0];
      setLatestTaskByStudent(latest);
      setLoaded(true);
    })();
  }, [school.id]);

  async function sendNudge(taskId: string, studentId: string, taskTitle: string, dueDate: string | null, key: string) {
    setBusyKey(key);
    const row = await addTaskFeedback(
      {
        task_id: taskId,
        student_id: studentId,
        teacher_id: userId,
        comment: nudgeMessage(taskTitle, dueDate, teacherName),
        emoji: "👋",
      },
      token
    );
    setBusyKey(null);
    if (row) {
      setSent((prev) => new Set(prev).add(key));
    }
  }

  if (!loaded) return <Card title="Missing Work & Low-Score Nudges" icon={<Clock className="h-5 w-5 text-indigo-600" />}><p>Loading…</p></Card>;

  return (
    <Card title="Missing Work & Low-Score Nudges" icon={<Clock className="h-5 w-5 text-indigo-600" />}>
      <p className="text-ink-600 dark:text-ink-300">
        Missing work: not started, due within 24 hours. Low score: under 70% accuracy this week (at least 5 questions answered — fewer is not enough evidence to flag anyone). A reminder lands on the student&apos;s dashboard as teacher feedback on the task.
      </p>
      {missing.length === 0 && lowScores.length === 0 && (
        <p className="text-ink-500">Nothing to flag right now — no missing work due within 24 hours and no student under 70% this week.</p>
      )}
      {missing.length > 0 && (
        <div>
          <p className="font-bold">Missing work ({missing.length})</p>
          <ul className="mt-2 space-y-2">
            {missing.map((m) => {
              const key = `missing:${m.task.id}:${m.studentId}`;
              return (
                <li key={key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-200 px-3 py-2 dark:border-ink-700">
                  <span>
                    <strong>{m.studentName}</strong> — “{m.task.title}” · due {m.task.due_date ?? "soon"}
                    {m.hoursUntilDue < 0 ? " (overdue)" : ` (in ${Math.max(1, Math.round(m.hoursUntilDue))}h)`}
                  </span>
                  <button
                    type="button"
                    disabled={sent.has(key) || busyKey === key}
                    onClick={() => void sendNudge(m.task.id, m.studentId, m.task.title, m.task.due_date, key)}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" /> {sent.has(key) ? "Reminder sent ✓" : busyKey === key ? "Sending…" : "Send friendly reminder"}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {lowScores.length > 0 && (
        <div>
          <p className="font-bold">Low scores this week ({lowScores.length})</p>
          <ul className="mt-2 space-y-2">
            {lowScores.map((s) => {
              const task = latestTaskByStudent[s.studentId];
              const key = `low:${s.studentId}`;
              return (
                <li key={key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-200 px-3 py-2 dark:border-ink-700">
                  <span>
                    <strong>{s.studentName}</strong> — {Math.round(s.accuracy * 100)}% ({s.correct}/{s.answered} correct this week)
                  </span>
                  {task ? (
                    <button
                      type="button"
                      disabled={sent.has(key) || busyKey === key}
                      onClick={() => void sendNudge(task.id, s.studentId, task.title, task.due_date, key)}
                      className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" /> {sent.has(key) ? "Reminder sent ✓" : busyKey === key ? "Sending…" : `Nudge via “${task.title}”`}
                    </button>
                  ) : (
                    <span className="text-xs text-ink-400">No task to attach a reminder to — create a task first.</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Card>
  );
}

/* ---------------- Auto-Balanced Study Groups ---------------- */

export function StudyGroupsBuilder({ school, userId, token }: ToolProps) {
  const [students, setStudents] = useState<GroupStudent[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [mode, setMode] = useState<"balanced" | "shared-weakness">("balanced");
  const [groupSize, setGroupSize] = useState(4);
  const [groups, setGroups] = useState<Array<{ name: string; members: GroupStudent[]; rationale: string }> | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const members = await listSchoolMembers(school.id);
      const ids = members.filter((m) => m.role === "student" && m.status === "approved").map((s) => s.user_id);
      const rows = await getStudentTracker(ids, 7);
      setStudents(
        rows.map((r) => ({
          id: r.user_id,
          name: shortId(r.user_id),
          accuracy: r.questions_answered_7d >= 5 ? r.questions_correct_7d / r.questions_answered_7d : null,
          answered: r.questions_answered_7d,
          strugglingConcepts: r.struggling_concepts,
        }))
      );
      setLoaded(true);
    })();
  }, [school.id]);

  function build() {
    setGroups(buildStudyGroups(students, groupSize, mode));
    setSaved(false);
  }

  async function save() {
    if (!groups) return;
    setBusy(true);
    for (const g of groups) {
      // eslint-disable-next-line no-await-in-loop
      await createStudySquad(school.id, g.name, userId, token);
    }
    setBusy(false);
    setSaved(true);
  }

  if (!loaded) return <Card title="Auto-Balanced Study Groups" icon={<Users className="h-5 w-5 text-indigo-600" />}><p>Loading…</p></Card>;

  return (
    <Card title="Auto-Balanced Study Groups" icon={<Users className="h-5 w-5 text-indigo-600" />}>
      <p className="text-ink-600 dark:text-ink-300">
        Built from live class mastery data (7-day accuracy + struggling concepts from real wrong answers). Balanced mixes mastered and struggling students in every group; Shared Weakness groups students who struggle with the same concepts.
      </p>
      {students.length === 0 ? (
        <p className="text-ink-500">No students with activity yet — groups appear once the class has answered questions.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-sm font-semibold">
              Mode
              <select value={mode} onChange={(e) => setMode(e.target.value as "balanced" | "shared-weakness")} className="rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900">
                <option value="balanced">Balanced (mixed levels)</option>
                <option value="shared-weakness">Shared weakness</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-sm font-semibold">
              Group size
              <input type="number" min={2} max={6} value={groupSize} onChange={(e) => setGroupSize(Math.max(2, Math.min(6, Number(e.target.value) || 4)))} className="w-16 rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900" />
            </label>
            <button type="button" onClick={build} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white">
              Generate groups ({students.length} students)
            </button>
          </div>
          {groups && (
            <div className="space-y-3">
              {groups.map((g) => (
                <div key={g.name} className="rounded-xl border border-ink-200 p-3 dark:border-ink-700">
                  <p className="font-bold">{g.name} <span className="font-normal text-ink-500">— {g.rationale}</span></p>
                  <ul className="mt-1 flex flex-wrap gap-2">
                    {g.members.map((m) => (
                      <li key={m.id} className="rounded-full bg-ink-100 px-2.5 py-1 text-xs font-semibold dark:bg-ink-700">
                        {m.name} · {classifyMastery(m)}{m.accuracy !== null ? ` ${Math.round(m.accuracy * 100)}%` : " (no data yet)"}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              <button type="button" onClick={save} disabled={busy || saved} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                {saved ? "Saved as squads ✓" : busy ? "Saving…" : "Save groups as squads"}
              </button>
              {saved && <p className="text-xs text-ink-500">Saved to the school&apos;s study squads — students see them on the Study Hub.</p>}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/* ---------------- Live Classroom Pulse — 1-click Exit Ticket ---------------- */

function sortResponses(
  responses: ExitTicketResponse[],
  memberIds: string[]
): { ready: ExitTicketResponse[]; review: ExitTicketResponse[]; noAnswer: string[] } {
  const ready = responses.filter((r) => r.correct);
  const review = responses.filter((r) => !r.correct);
  const answered = new Set(responses.map((r) => r.student_id));
  const noAnswer = memberIds.filter((id) => !answered.has(id));
  return { ready, review, noAnswer };
}

export function ExitTicketLive({ school, userId, token }: ToolProps) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [tickets, setTickets] = useState<ExitTicket[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [responses, setResponses] = useState<ExitTicketResponse[]>([]);
  const [memberIds, setMemberIds] = useState<string[]>([]);

  useEffect(() => {
    (async () => {
      setTickets(await listExitTickets(school.id));
      const members = await listSchoolMembers(school.id);
      setMemberIds(members.filter((m) => m.role === "student" && m.status === "approved").map((s) => s.user_id));
    })();
  }, [school.id]);

  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    const load = async () => {
      const rows = await listExitTicketResponses(activeId);
      if (!cancelled) setResponses(rows);
    };
    void load();
    const id = window.setInterval(load, 10000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [activeId]);

  async function create() {
    if (question.trim().length < 3 || answer.trim().length === 0) {
      setMsg("Write the question and the expected answer first.");
      return;
    }
    setBusy(true);
    setMsg(null);
    const ticket = await createExitTicket(
      { school_id: school.id, teacher_id: userId, question: question.trim(), correct_answer: answer.trim() },
      token
    );
    setBusy(false);
    if (ticket) {
      setTickets((prev) => [ticket, ...prev]);
      setActiveId(ticket.id);
      setResponses([]);
      setQuestion("");
      setAnswer("");
      setMsg("Exit ticket is live — students see it on their Study Hub. Close it when the 60 seconds are up.");
    } else {
      setMsg("Could not create the ticket — the exit-ticket tables may not be set up yet (migration 0019).");
    }
  }

  async function close(id: string) {
    if (await closeExitTicket(id, token)) {
      setTickets((prev) => prev.map((t) => (t.id === id ? { ...t, status: "closed" } : t)));
    }
  }

  const active = tickets.find((t) => t.id === activeId) ?? null;
  const sorted = active ? sortResponses(responses, memberIds) : null;

  return (
    <Card title="Live Classroom Pulse — 1-click Exit Ticket" icon={<GraduationCap className="h-5 w-5 text-indigo-600" />}>
      <p className="text-ink-600 dark:text-ink-300">
        Final 3 minutes: one 60-second question to every student. Answers are graded by symbol-equivalence-aware text match against your expected answer — 1/2 = 0.5 and x^2 = x² count (labelled as such — it is a text match, not a judgement of understanding). Students who answer correctly are Ready to Move On; wrong answers need a Quick Review; no answer by close needs 1-on-1 Help.
      </p>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
        <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Exit ticket question — e.g. What is 7 × 8?" className={inputCls} />
        <input value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Expected answer — e.g. 56" className={inputCls} />
      </div>
      <button type="button" onClick={create} disabled={busy} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
        {busy ? <><Loader2 className="inline h-4 w-4 animate-spin" /> Posting…</> : "Post exit ticket (60s)"}
      </button>
      {msg && <p className="font-medium text-ink-700 dark:text-ink-200">{msg}</p>}
      {tickets.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {tickets.slice(0, 5).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => { setActiveId(t.id); setResponses([]); }}
              className={`rounded-full px-3 py-1.5 text-xs font-bold ${activeId === t.id ? "bg-indigo-600 text-white" : "border border-ink-300"}`}
            >
              {t.question.slice(0, 40)}{t.status === "closed" ? " (closed)" : " (live)"}
            </button>
          ))}
        </div>
      )}
      {active && sorted && (
        <div className="space-y-2 rounded-xl border border-ink-200 p-3 dark:border-ink-700">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold">“{active.question}” — {responses.length} answer{responses.length === 1 ? "" : "s"} so far</p>
            {active.status === "open" && (
              <button type="button" onClick={() => void close(active.id)} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white">Close ticket</button>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-lg bg-emerald-50 p-2 dark:bg-emerald-950">
              <p className="font-bold text-emerald-800 dark:text-emerald-200">Ready to Move On ({sorted.ready.length})</p>
              <ul className="mt-1 text-xs">{sorted.ready.map((r) => <li key={r.id}>{shortId(r.student_id ?? "")} — “{r.answer}” ({r.seconds_taken}s)</li>)}</ul>
            </div>
            <div className="rounded-lg bg-amber-50 p-2 dark:bg-amber-950">
              <p className="font-bold text-amber-800 dark:text-amber-200">Needs Quick Review ({sorted.review.length})</p>
              <ul className="mt-1 text-xs">{sorted.review.map((r) => <li key={r.id}>{shortId(r.student_id ?? "")} — “{r.answer}” ({r.seconds_taken}s)</li>)}</ul>
            </div>
            <div className="rounded-lg bg-rose-50 p-2 dark:bg-rose-950">
              <p className="font-bold text-rose-800 dark:text-rose-200">Needs 1-on-1 Help ({sorted.noAnswer.length})</p>
              <ul className="mt-1 text-xs">{sorted.noAnswer.map((id) => <li key={id}>{shortId(id)} — no answer</li>)}</ul>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

/* ---------------- Curriculum Standards Tagger ---------------- */

export function StandardsTagger() {
  const [text, setText] = useState("");
  const [subject, setSubject] = useState("");
  const [state, setState] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [standards, setStandards] = useState<Array<{ code: string; description: string; source: string }> | null>(null);
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState(false);

  async function tag() {
    if (text.trim().length < 20) {
      setError("Paste the kit or quiz text first.");
      return;
    }
    setBusy(true);
    setError(null);
    setStandards(null);
    setConfirmed(new Set());
    try {
      const res = await fetch("/api/tag-standards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: text.trim(), subject: subject.trim() || undefined, state: state.trim() || undefined }),
      });
      const body = (await res.json()) as { standards?: Array<{ code: string; description: string; source: string }>; error?: string };
      if (!res.ok || !body.standards) {
        setError(body.error ?? "Could not tag standards.");
      } else {
        setStandards(body.standards);
      }
    } catch {
      setError("Could not reach the tagger — try again.");
    }
    setBusy(false);
  }

  const confirmedList = (standards ?? []).filter((s) => confirmed.has(s.code));

  return (
    <Card title="Curriculum Standards Tagger" icon={<Tag className="h-5 w-5 text-indigo-600" />}>
      <p className="text-ink-600 dark:text-ink-300">
        Auto-tag a kit or quiz with Common Core / NGSS / state standards. Suggestions only — confirm the ones that genuinely match, then copy them into the task. The tagger never applies or stores a tag by itself.
      </p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the kit or quiz text…" rows={4} className={inputCls} />
      <div className="flex gap-2">
        <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject (optional)" className={inputCls} />
        <input value={state} onChange={(e) => setState(e.target.value)} placeholder="State, e.g. Massachusetts (optional)" className={inputCls} />
      </div>
      <button type="button" onClick={tag} disabled={busy} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
        {busy ? <><Loader2 className="inline h-4 w-4 animate-spin" /> Tagging…</> : "Tag standards"}
      </button>
      {error && <p className="font-medium text-red-600">{error}</p>}
      {standards && (
        <ul className="space-y-2">
          {standards.map((s) => (
            <li key={s.code} className="flex items-start gap-2 rounded-xl border border-ink-200 px-3 py-2 dark:border-ink-700">
              <input
                type="checkbox"
                checked={confirmed.has(s.code)}
                onChange={(e) => {
                  setConfirmed((prev) => {
                    const next = new Set(prev);
                    if (e.target.checked) next.add(s.code);
                    else next.delete(s.code);
                    return next;
                  });
                }}
                className="mt-1 accent-indigo-600"
                aria-label={`Confirm ${s.code}`}
              />
              <span>
                <strong>{s.code}</strong> <span className="text-xs text-ink-400">({s.source})</span>
                <span className="block text-ink-600 dark:text-ink-300">{s.description}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {confirmedList.length > 0 && (
        <button
          type="button"
          onClick={() => {
            const textOut = confirmedList.map((s) => `${s.code} — ${s.description} (${s.source})`).join("\n");
            void navigator.clipboard?.writeText(textOut).then(() => setCopied(true));
          }}
          className="inline-flex items-center gap-1 rounded-lg border border-ink-300 px-3 py-1.5 text-xs font-bold"
        >
          <Copy className="h-3.5 w-3.5" /> {copied ? "Copied ✓" : `Copy ${confirmedList.length} confirmed tag${confirmedList.length === 1 ? "" : "s"}`}
        </button>
      )}
    </Card>
  );
}

/* ---------------- Retake Ticket generator ---------------- */

export function RetakeTicketGenerator({ school, userId, token }: ToolProps) {
  const [students, setStudents] = useState<Array<{ id: string; accuracy: number | null; answered: number; struggling: string[] }>>([]);
  const [tasks, setTasks] = useState<SchoolTask[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [studentId, setStudentId] = useState("");
  const [taskId, setTaskId] = useState("");
  const [threshold, setThreshold] = useState(75);
  const [checklist, setChecklist] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const members = await listSchoolMembers(school.id);
      const ids = members.filter((m) => m.role === "student" && m.status === "approved").map((s) => s.user_id);
      const rows = await getStudentTracker(ids, 7);
      setStudents(
        rows.map((r) => ({
          id: r.user_id,
          accuracy: r.questions_answered_7d > 0 ? r.questions_correct_7d / r.questions_answered_7d : null,
          answered: r.questions_answered_7d,
          struggling: r.struggling_concepts,
        }))
      );
      setTasks(await listSchoolTasks(school.id));
      setLoaded(true);
    })();
  }, [school.id]);

  const student = students.find((s) => s.id === studentId) ?? null;
  const task = tasks.find((t) => t.id === taskId) ?? null;
  const belowThreshold = student !== null && student.accuracy !== null && student.accuracy * 100 < threshold;

  useEffect(() => {
    if (student) setChecklist(student.struggling);
  }, [studentId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function createRetake() {
    if (!student || !task) {
      setMsg("Pick a student and a task first.");
      return;
    }
    setBusy(true);
    setMsg(null);
    const due = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const description = [
      `Retake for ${shortId(student.id)} — scored ${student.accuracy === null ? "no questions yet" : `${Math.round(student.accuracy * 100)}%`} (threshold ${threshold}%).`,
      "Remediation checklist — work through these first:",
      ...checklist.map((c) => `• ${c}`),
      `Original task: “${task.title}”.`,
    ].join("\n");
    const created = await createSchoolTask(
      {
        school_id: school.id,
        created_by: userId,
        title: `Retake: ${task.title}`,
        description,
        class_name: task.class_name,
        due_date: due,
        hint_only: task.hint_only,
        guide_id: task.guide_id,
      },
      token
    );
    setBusy(false);
    setMsg(created ? `Retake task “Retake: ${task.title}” created, due ${due}.` : "Could not create the retake — the school tables may not be set up yet (migration 0016).");
  }

  if (!loaded) return <Card title="Retake Ticket Generator" icon={<RotateCcw className="h-5 w-5 text-indigo-600" />}><p>Loading…</p></Card>;

  return (
    <Card title="Retake Ticket Generator" icon={<RotateCcw className="h-5 w-5 text-indigo-600" />}>
      <p className="text-ink-600 dark:text-ink-300">
        Below the teacher&apos;s threshold, a student gets a remediation checklist (their real struggling concepts) and a fresh retake version of the task. Accuracy comes from the last 7 days of real answers.
      </p>
      <div className="flex flex-wrap gap-2">
        <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className="rounded-lg border border-ink-300 px-2 py-2 text-sm dark:border-ink-600 dark:bg-ink-900">
          <option value="">Pick a student…</option>
          {students.map((s) => (
            <option key={s.id} value={s.id}>
              {shortId(s.id)} — {s.accuracy === null ? "no data yet" : `${Math.round(s.accuracy * 100)}% (${s.answered} answered)`}
            </option>
          ))}
        </select>
        <select value={taskId} onChange={(e) => setTaskId(e.target.value)} className="rounded-lg border border-ink-300 px-2 py-2 text-sm dark:border-ink-600 dark:bg-ink-900">
          <option value="">Pick a task…</option>
          {tasks.map((t) => (
            <option key={t.id} value={t.id}>{t.title}</option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-sm font-semibold">
          Threshold
          <input type="number" min={0} max={100} value={threshold} onChange={(e) => setThreshold(Math.max(0, Math.min(100, Number(e.target.value) || 75)))} className="w-16 rounded-lg border border-ink-300 px-2 py-1.5 text-sm dark:border-ink-600 dark:bg-ink-900" />
          %
        </label>
      </div>
      {student && (
        <p className={belowThreshold ? "font-semibold text-amber-700" : "text-ink-600"}>
          {student.accuracy === null
            ? "This student has not answered questions in the last 7 days — there is nothing to score yet, so a retake cannot be judged against the threshold."
            : belowThreshold
              ? `Below the ${threshold}% threshold (${Math.round(student.accuracy * 100)}%) — a retake ticket applies.`
              : `At or above the ${threshold}% threshold (${Math.round(student.accuracy * 100)}%) — no retake needed, but you can still create one.`}
        </p>
      )}
      {student && student.struggling.length > 0 && (
        <div>
          <p className="font-bold">Remediation checklist (their struggling concepts)</p>
          <ul className="mt-1 space-y-1">
            {student.struggling.map((c) => (
              <li key={c}>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={checklist.includes(c)}
                    onChange={(e) => setChecklist((prev) => (e.target.checked ? [...prev, c] : prev.filter((x) => x !== c)))}
                    className="accent-indigo-600"
                  />
                  <Check className="h-3.5 w-3.5 text-emerald-600" /> {c}
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
      {student && student.struggling.length === 0 && (
        <p className="text-ink-500">No struggling concepts recorded for this student — the retake will just be a fresh version of the task.</p>
      )}
      <button type="button" onClick={createRetake} disabled={busy || !student || !task} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
        {busy ? <><Loader2 className="inline h-4 w-4 animate-spin" /> Creating…</> : "Create retake task (due in 7 days)"}
      </button>
      {msg && <p className="font-medium text-ink-700 dark:text-ink-200">{msg}</p>}
    </Card>
  );
}
