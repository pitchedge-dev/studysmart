"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Loader2, Share2 } from "lucide-react";
import type { ProgressSnapshot } from "@/lib/progressSnapshot";

/**
 * Shared progress snapshot (Batch 4, A9) — a read-only page anyone
 * with the link can open: a parent or teacher sees the student's real
 * progress (XP, streak, accuracy, last 7 days, weak concepts) as of
 * the moment the snapshot was shared. No live data, no editing.
 */
export default function ShareSnapshotPage() {
  const params = useParams();
  const token = Array.isArray(params.token) ? params.token[0] : params.token;
  const [snapshot, setSnapshot] = useState<ProgressSnapshot | null>(null);
  const [studentName, setStudentName] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    fetch(`/api/share-snapshot?token=${encodeURIComponent(token)}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : "Could not load that snapshot.");
        setSnapshot(data.snapshot as ProgressSnapshot);
        setStudentName(data.studentName as string);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load that snapshot."));
  }, [token]);

  if (error) {
    return (
      <main className="mx-auto max-w-2xl px-4 py-16 text-center">
        <Share2 className="mx-auto h-8 w-8 text-brand-600" />
        <p className="mt-3 text-lg font-bold">That snapshot couldn&apos;t be opened</p>
        <p className="mt-1 text-sm text-ink-600">{error}</p>
        <Link href="/" className="btn-primary mt-4 inline-flex">Back to StudySMART</Link>
      </main>
    );
  }

  if (!snapshot) {
    return (
      <main className="mx-auto flex max-w-2xl items-center justify-center gap-2 px-4 py-16 text-sm text-ink-600">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading the progress snapshot…
      </main>
    );
  }

  const maxDayQ = Math.max(1, ...snapshot.last7Days.map((d) => d.questions));

  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <p className="text-xs font-bold uppercase tracking-wide text-ink-400">Shared progress snapshot</p>
      <h1 className="mt-1 text-2xl font-extrabold tracking-tight">{studentName}&apos;s progress</h1>
      <p className="mt-1 text-sm text-ink-500">
        Shared on {new Date(snapshot.createdAt).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })} · read-only · numbers as of that moment.
      </p>
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[
          { label: "Total XP", value: String(snapshot.totalXp) },
          { label: "Day streak", value: `${snapshot.streakDays} day${snapshot.streakDays === 1 ? "" : "s"}` },
          { label: "Questions answered", value: String(snapshot.questionsAnswered) },
          { label: "Accuracy", value: snapshot.accuracyPct === null ? "—" : `${snapshot.accuracyPct}%` },
          { label: "Focus sessions", value: String(snapshot.focusSessions) },
          { label: "Arena wins", value: String(snapshot.arenaWins) },
        ].map((s) => (
          <div key={s.label} className="card p-4 text-center">
            <p className="text-2xl font-extrabold">{s.value}</p>
            <p className="mt-0.5 text-xs font-semibold text-ink-500">{s.label}</p>
          </div>
        ))}
      </div>
      <div className="card mt-4 p-4">
        <p className="text-sm font-bold">Last 7 days</p>
        <div className="mt-3 flex items-end gap-2">
          {snapshot.last7Days.map((d) => (
            <div key={d.date} className="flex-1 text-center">
              <div className="mx-auto w-full max-w-8 rounded-t bg-brand-500" style={{ height: `${Math.max(4, (d.questions / maxDayQ) * 64)}px` }} title={`${d.questions} questions, ${d.xp} XP`} />
              <p className="mt-1 text-[10px] font-semibold text-ink-400">{new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" })}</p>
              <p className="text-[10px] text-ink-500">{d.questions} q</p>
            </div>
          ))}
        </div>
      </div>
      {snapshot.weakConcepts.length > 0 && (
        <div className="card mt-4 p-4">
          <p className="text-sm font-bold">Still working on</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink-600">
            {snapshot.weakConcepts.map((c) => <li key={c}>{c}</li>)}
          </ul>
        </div>
      )}
      <p className="mt-4 text-center text-xs text-ink-400">
        Made with StudySMART · <Link href="/" className="font-semibold text-brand-600 hover:underline">study your own way</Link>
      </p>
    </main>
  );
}
