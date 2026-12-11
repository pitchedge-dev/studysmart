"use client";

import { useEffect, useRef, useState } from "react";
import { BellRing, FileSpreadsheet, Loader2, Megaphone } from "lucide-react";
import type { SilentHelpAlert } from "@/app/api/silent-help/route";
import { AGE_TIERS, type AgeTierId } from "@/lib/ageTier";
import { resolveClientAgeTier } from "@/lib/clientAgeTier";
import { authedFetch } from "@/lib/authedFetch";

/**
 * Teacher Portal tools (Batch 3, items 7, 8, 15) — used by the
 * /school-admin Teaching & Alerts sections.
 *
 * BellRingerTool: 3 warmup questions from yesterday's lesson
 * (projectable view + a link the teacher can show as a QR — the
 * projectable view is the panel itself, full-screen friendly).
 * GradebookExport: paste one student per line (name, final-test %,
 * Music Studio /100, arena games, arena win %) and download the
 * Canvas/PowerSchool/Google Classroom CSV — blank scores stay blank.
 * SilentHelpAlerts: the quiet pings + tab-switch alerts from
 * /api/silent-help, newest first. When migration 0017 isn't applied
 * live yet, the panel says so instead of failing.
 */

export function BellRingerTool({
  defaultAgeTier,
}: {
  /** The teacher's own profile tier, when the owner has it — only
   *  the picker's STARTING value, never silent: the teacher sees
   *  the picker and can change it to the class's grade. When the
   *  owner did not pass one, the teacher's profile tier is resolved
   *  the same way (lib/clientAgeTier) on mount. */
  defaultAgeTier?: AgeTierId;
} = {}) {
  const [lesson, setLesson] = useState("");
  const [className, setClassName] = useState("");
  // The CLASS's grade, not the teacher's own tier: a bell-ringer
  // for 3rd-graders must read like one. The picker below is the
  // source of truth — it starts at the teacher's tier (or Middle)
  // and the teacher changes it per class.
  const [classTier, setClassTier] = useState<AgeTierId>(
    defaultAgeTier ?? "middle"
  );
  const tierTouchedRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [questions, setQuestions] = useState<Array<{ question: string; options: string[]; correctAnswer: string; whyItMatters: string }> | null>(null);
  const [project, setProject] = useState(false);

  // Starting value only: when the owner passed no tier, resolve
  // the teacher's own profile tier once — but never override a
  // pick the teacher already made.
  useEffect(() => {
    if (defaultAgeTier) return;
    let cancelled = false;
    void resolveClientAgeTier().then((tier) => {
      if (!cancelled && tier && !tierTouchedRef.current) {
        setClassTier(tier);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function generate() {
    if (!lesson.trim() || busy) return;
    setBusy(true);
    setError(null);
    setQuestions(null);
    try {
      const res = await fetch("/api/bell-ringer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // ageTier (Wave 10): the CLASS's tier from the picker above
        // — the route words the questions for those students, not
        // for the teacher's own tier and not Middle by default.
        body: JSON.stringify({ lessonSummary: lesson.trim(), className: className.trim() || undefined, ageTier: classTier }),
      });
      const data = (await res.json()) as { questions?: typeof questions; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Couldn't build the bell-ringer.");
      setQuestions(data.questions ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't build the bell-ringer.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <p className="flex items-center gap-2 text-base font-extrabold text-ink-900">
        <BellRing className="h-5 w-5 text-brand-600" /> Bell-Ringer Generator
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        3 warmup questions from yesterday's lesson. Project the panel, or copy the link — students scan the QR from
        the projected view (the QR is the page URL; print it from your browser).
      </p>
      <label className="mt-3 block">
        <span className="text-sm font-bold text-ink-900">Class (optional)</span>
        <input type="text" value={className} onChange={(e) => setClassName(e.target.value)} placeholder="e.g. Period 2 Biology" className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium" />
      </label>
      <label className="mt-2 block">
        <span className="text-sm font-bold text-ink-900">Class grade / level</span>
        <select
          value={classTier}
          onChange={(e) => {
            tierTouchedRef.current = true;
            setClassTier(e.target.value as AgeTierId);
          }}
          className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium"
        >
          {AGE_TIERS.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label} ({t.grades})
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs font-medium text-ink-400">
          The questions are worded for this level — pick the class you are teaching, not your own grade.
        </span>
      </label>
      <label className="mt-2 block">
        <span className="text-sm font-bold text-ink-900">Yesterday's lesson — short summary</span>
        <textarea value={lesson} onChange={(e) => setLesson(e.target.value)} rows={3} placeholder="What did you teach yesterday? e.g. Photosynthesis: light reactions make ATP and NADPH in the thylakoid…" className="mt-1 w-full rounded-xl border border-ink-200 px-3 py-2 text-sm font-medium" />
      </label>
      <button type="button" onClick={generate} disabled={busy || !lesson.trim()} className="btn-primary mt-2 text-xs">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BellRing className="h-4 w-4" />} Generate bell-ringer
      </button>
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
      {questions && (
        <div className="mt-4">
          <button type="button" onClick={() => setProject((v) => !v)} className="btn-secondary text-xs">
            {project ? "Exit projectable view" : "Projectable view"}
          </button>
          <ol className={`mt-3 space-y-3 ${project ? "text-lg" : ""}`}>
            {questions.map((q, i) => (
              <li key={i} className="rounded-xl bg-ink-50 p-4">
                <p className="font-extrabold text-ink-900">
                  {i + 1}. {q.question}
                </p>
                <ul className="mt-2 space-y-1 text-sm font-medium text-ink-700">
                  {q.options.map((o) => (
                    <li key={o} className={o === q.correctAnswer ? "font-bold text-emerald-700" : ""}>
                      {o === q.correctAnswer ? "✓ " : "· "}{o}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs font-medium italic text-ink-400">Why it matters: {q.whyItMatters}</p>
              </li>
            ))}
          </ol>
          <p className="mt-2 text-xs font-medium text-ink-400">
            Project this page and students scan the QR from your projector app — the questions above are the
            bell-ringer.
          </p>
        </div>
      )}
    </section>
  );
}

export function GradebookExport() {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);

  async function exportCsv() {
    const rows = input
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split(",").map((p) => p.trim());
        const num = (v: string | undefined): number | null => {
          if (v === undefined || v === "") return null;
          const n = Number(v);
          return Number.isFinite(n) ? n : null;
        };
        return {
          studentName: parts[0] ?? "",
          finalTestScore: num(parts[1]),
          musicStudioScore: num(parts[2]),
          arenaGamesPlayed: num(parts[3]),
          arenaWinRate: parts[4] === undefined || parts[4] === "" ? null : num(parts[4]) !== null ? (num(parts[4]) as number) / 100 : null,
        };
      })
      .filter((r) => r.studentName);
    if (rows.length === 0) {
      setError("Paste at least one student line: Name, final test %, Music Studio /100, arena games, arena win %.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/gradebook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows }),
      });
      const data = (await res.json()) as { csv?: string; filename?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Couldn't build the CSV.");
      const blob = new Blob([data.csv ?? ""], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      setDownloadUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't build the CSV.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <p className="flex items-center gap-2 text-base font-extrabold text-ink-900">
        <FileSpreadsheet className="h-5 w-5 text-brand-600" /> Gradebook CSV Export
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Canvas / PowerSchool / Google Classroom format: final-test scores, Music Studio /100, Battle Arena
        participation. One student per line — <code>Name, final test %, Music /100, arena games, arena win %</code>.
        Leave a score blank when it wasn't measured; blanks stay blank in the CSV.
      </p>
      <textarea
        value={input}
        onChange={(e) => setInput(e.target.value)}
        rows={4}
        placeholder={"Ada Lovelace, 92, 87, 5, 80\nAlan Turing, , , 2, 50"}
        className="mt-3 w-full rounded-xl border border-ink-200 px-3 py-2 font-mono text-sm"
      />
      <button type="button" onClick={exportCsv} disabled={busy} className="btn-primary mt-2 text-xs">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />} Build CSV
      </button>
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
      {downloadUrl && (
        <a href={downloadUrl} download="studysmart-gradebook.csv" className="btn-primary mt-2 inline-flex text-xs">
          <FileSpreadsheet className="h-4 w-4" /> Download studysmart-gradebook.csv
        </a>
      )}
    </section>
  );
}

export function SilentHelpAlerts({ schoolId }: { schoolId: string | null }) {
  const [alerts, setAlerts] = useState<SilentHelpAlert[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [needsMigration, setNeedsMigration] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoaded(false);
    setError(null);
    try {
      const url = schoolId ? `/api/silent-help?schoolId=${encodeURIComponent(schoolId)}` : "/api/silent-help";
      // authedFetch: the route forwards the staff session token so
      // the RLS staff branch can match (Wave 35 Job D).
      const res = await authedFetch(url, { cache: "no-store" });
      const data = (await res.json()) as { alerts?: SilentHelpAlert[]; needsMigration?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Could not load alerts.");
      setAlerts(data.alerts ?? []);
      setNeedsMigration(Boolean(data.needsMigration));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load alerts.");
    } finally {
      setLoaded(true);
    }
  }

  // Load once when the section mounts.
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="rounded-2xl border border-ink-200 bg-white p-4 dark:border-ink-700 dark:bg-ink-800">
      <p className="flex items-center gap-2 text-base font-extrabold text-ink-900">
        <Megaphone className="h-5 w-5 text-brand-600" /> Silent Help &amp; Tab-Switch Alerts
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Quiet pings from students (name + exact problem/step) and tab/window-switch alerts from test-day lockscreen
        mode, newest first.
      </p>
      <button type="button" onClick={load} className="btn-secondary mt-2 text-xs">
        Refresh
      </button>
      {!loaded && <p className="mt-2 text-sm font-medium text-ink-500">Loading alerts…</p>}
      {needsMigration && (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800">
          The alert inbox isn't set up yet — migration 0017 (silent_help_alerts) hasn't been applied live. Students
          who tap "Quietly alert my teacher" are told to raise their hand instead.
        </p>
      )}
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
      {loaded && !needsMigration && alerts.length === 0 && (
        <p className="mt-2 text-sm font-medium text-ink-500">No alerts — nobody has pinged quietly yet.</p>
      )}
      <ul className="mt-3 space-y-2">
        {alerts.map((a) => (
          <li key={a.id} className="rounded-xl bg-ink-50 px-3 py-2 text-sm">
            <span className="font-extrabold text-ink-900">
              {a.kind === "tab-switch" ? "⚠️ Tab switch — " : "🔔 "}
              {a.student_name}
            </span>
            {a.class_name && <span className="ml-2 text-xs font-semibold text-ink-400">{a.class_name}</span>}
            <span className="block font-medium text-ink-700">{a.problem}</span>
            {a.step && <span className="block text-xs font-medium text-ink-400">Step: {a.step}</span>}
            <span className="block text-[11px] font-medium text-ink-400">
              {new Date(a.created_at).toLocaleString()}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
