"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, TriangleAlert } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import { authedFetch } from "@/lib/authedFetch";
import type { AgeTierId } from "@/lib/ageTier";
import { syncMyMetricsToSupabase } from "@/lib/schoolSupabase";
import {
  loadSnapMistakes,
  recordSnapMistakes,
  type SnapMistake,
} from "@/lib/autopsy";

/**
 * Snap-to-Solve mistake tracker (Dec 1–3 mega-spec, item 19):
 * photograph graded work → the AI reads the teacher's marks and
 * reports which questions look wrong, the likely misconception, and
 * 3 new problems per mistake.
 *
 * Labelled AI-assisted best-effort everywhere it appears: the
 * detection reads handwriting and marks from a photo and WILL
 * misread messy photos. Low-confidence results say "check this
 * yourself". Nothing here claims perfect detection.
 *
 * Persistence (Dec 5): mistakes found here are saved — locally and,
 * best-effort when signed in, in the snap_mistakes table (migration
 * 0025) — so Wrong Answer Autopsy can see them across sessions.
 */

type Mistake = {
  questionRef: string;
  whatWentWrong: string;
  misconception: string;
  confidence: "low" | "medium" | "high";
  newProblems: Array<{ question: string; correctAnswer: string; explanation: string }>;
};

export default function SnapToSolve({
  topic,
  ageTier,
}: {
  topic?: string;
  /** Student's age/grade tier — the misconception notes and new
   *  problems are worded for it. Optional: when absent,
   *  authedFetch below lets the route read the signed-in profile
   *  tier instead. */
  ageTier?: AgeTierId;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mistakes, setMistakes] = useState<Mistake[] | null>(null);
  const [unreadableNote, setUnreadableNote] = useState<string | null>(null);
  /** Mistakes found in earlier photos, persisted across sessions. */
  const [savedMistakes, setSavedMistakes] = useState<SnapMistake[]>([]);
  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const sb = getSupabase();
      if (!sb) {
        setSavedMistakes(await loadSnapMistakes(null));
        return;
      }
      const { data } = await sb.auth.getSession();
      const user = data.session?.user ?? null;
      if (user) {
        setUserId(user.id);
        // Best-effort: sync this device's measured scores (Music /100,
        // Pomodoro minutes) so the teacher tracker can read them.
        void syncMyMetricsToSupabase(user.id, data.session?.access_token ?? null);
      }
      setSavedMistakes(await loadSnapMistakes(user?.id ?? null));
    })();
  }, []);

  function onPickFile(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setPhoto(reader.result as string);
      setMistakes(null);
      setUnreadableNote(null);
      setError(null);
    };
    reader.onerror = () => setError("Couldn't read that photo — try another file.");
    reader.readAsDataURL(file);
  }

  async function analyze() {
    if (!photo) return;
    setBusy(true);
    setError(null);
    try {
      // authedFetch (Wave 10): the route reads ageTier from the
      // body first, then the signed-in profile — so the new problems
      // are worded for this student even before an owner threads
      // the prop down. Signed out, a plain fetch and the default.
      const res = await authedFetch("/api/snap-to-solve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: photo, topic, ageTier }),
      });
      const data = (await res.json()) as { mistakes?: Mistake[]; unreadableNote?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Couldn't read that photo.");
      setMistakes(data.mistakes ?? []);
      setUnreadableNote(data.unreadableNote ?? null);
      // Persist what was found — locally and (best-effort, signed-in)
      // in Supabase — so Wrong Answer Autopsy can see these mistakes
      // in later sessions instead of them vanishing on refresh.
      if ((data.mistakes ?? []).length > 0) {
        setSavedMistakes(await recordSnapMistakes(data.mistakes ?? [], userId, topic));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read that photo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-4 sm:p-5" aria-label="Snap to solve — check graded work">
      <h3 className="flex items-center gap-2 text-base font-bold tracking-tight text-ink-900">
        <Camera className="h-5 w-5 text-brand-600" /> Snap-to-Solve — photograph your graded work
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-ink-600">
        Snap a photo of work your teacher already marked. The AI reads the marks and tells you which questions look
        wrong, what the misconception probably is, and gives you 3 new problems per mistake.{" "}
        <strong>AI-assisted best-effort:</strong> it reads handwriting from a photo and can misread messy work —
        low-confidence results say so, and you should always check them yourself.
      </p>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          onPickFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => fileRef.current?.click()} className="btn-secondary px-3 py-1.5 text-sm">
          <Camera className="h-4 w-4" /> Take / choose a photo
        </button>
        {photo && (
          <button type="button" onClick={() => void analyze()} disabled={busy} className="btn-primary px-3 py-1.5 text-sm">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <TriangleAlert className="h-4 w-4" />}
            {busy ? "Reading the photo…" : "Find my mistakes"}
          </button>
        )}
      </div>
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo} alt="Your graded work" className="mt-3 max-h-64 rounded-xl border border-ink-200 object-contain" />
      )}
      {error && <p className="mt-2 text-sm font-medium text-rose-700">{error}</p>}
      {unreadableNote && <p className="mt-2 text-sm text-ink-600">{unreadableNote}</p>}
      {mistakes !== null && mistakes.length === 0 && (
        <p className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          Nothing in the photo looks marked wrong — nice work. If your teacher did mark something, try a clearer photo.
        </p>
      )}
      {mistakes !== null && mistakes.length > 0 && (
        <div className="mt-4 space-y-4">
          {mistakes.map((m, i) => (
            <div key={i} className="rounded-xl border border-ink-100 bg-white p-4">
              <p className="text-sm font-bold text-ink-900">
                {m.questionRef}{" "}
                <span className={`ml-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${m.confidence === "low" ? "bg-amber-100 text-amber-800" : m.confidence === "medium" ? "bg-sky-100 text-sky-800" : "bg-emerald-100 text-emerald-800"}`}>
                  {m.confidence} confidence{m.confidence === "low" ? " — check this yourself" : ""}
                </span>
              </p>
              <p className="mt-1 text-sm leading-relaxed text-ink-700">
                <strong>What went wrong:</strong> {m.whatWentWrong}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-ink-700">
                <strong>Likely misconception:</strong> {m.misconception}
              </p>
              <p className="mt-2 text-sm font-bold text-ink-900">3 new problems on this skill:</p>
              <ol className="mt-1 list-decimal space-y-2 pl-5 text-sm text-ink-700">
                {m.newProblems.map((p, j) => (
                  <li key={j}>
                    {p.question}
                    <details className="mt-0.5">
                      <summary className="cursor-pointer font-semibold text-brand-700">Answer + how to solve it</summary>
                      <p className="mt-1">
                        <strong>{p.correctAnswer}</strong> — {p.explanation}
                      </p>
                    </details>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
      {mistakes === null && savedMistakes.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-bold text-ink-900">Mistakes saved from earlier photos</p>
          <p className="mt-1 text-xs text-ink-500">
            Wrong Answer Autopsy uses these across sessions — they are the AI&apos;s best-effort
            reading, so check them yourself.
          </p>
          <ul className="mt-2 space-y-1 text-sm text-ink-700">
            {savedMistakes.slice(0, 5).map((m, i) => (
              <li key={i} className="rounded-xl bg-ink-50 px-3 py-2 dark:bg-ink-900">
                <span className="font-bold">{m.questionRef}</span> — {m.whatWentWrong}
                {m.topic ? <span className="text-ink-400"> · {m.topic}</span> : null}
              </li>
            ))}
          </ul>
          {savedMistakes.length > 5 && (
            <p className="mt-1 text-xs text-ink-400">+ {savedMistakes.length - 5} more saved.</p>
          )}
        </div>
      )}
    </section>
  );
}
