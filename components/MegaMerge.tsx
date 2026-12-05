"use client";

import { useEffect, useState } from "react";
import { GitMerge, Loader2 } from "lucide-react";
import { listMyGuides, type StudyGuideRow } from "@/lib/supabase";

/**
 * Semester/Finals Mega-Merge (Batch 3, item 20).
 *
 * Pick 2–10 of your own past guides and merge them into one
 * cumulative final exam: a de-duplicated question pool plus a
 * weak-spot review kit (weakest guides first, from measured
 * accuracy the caller supplied — here: accuracy is left blank
 * unless the guide row carries it, so weak spots are listed in
 * pick order and never from invented scores). The merge itself runs
 * in /api/mega-merge from the guides' real questions.
 */
export default function MegaMerge({ userId }: { userId: string | null }) {
  const [guides, setGuides] = useState<StudyGuideRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ questions: string[]; questionCount: number; weakest: Array<{ title: string; accuracy: number | null }> } | null>(null);

  useEffect(() => {
    if (!userId) return;
    setLoading(true);
    listMyGuides(userId)
      .then(setGuides)
      .catch(() => setGuides([]))
      .finally(() => setLoading(false));
  }, [userId]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < 10) next.add(id);
      return next;
    });
  }

  async function merge() {
    const chosen = guides.filter((g) => selected.has(g.id));
    if (chosen.length < 2) {
      setError("Pick at least 2 guides to merge.");
      return;
    }
    setMerging(true);
    setError(null);
    setResult(null);
    try {
      const payload = chosen.map((g) => {
        const guide = (g.guide ?? {}) as Record<string, unknown>;
        const questions: string[] = [];
        const quiz = (guide.quiz ?? []) as Array<{ question?: string }>;
        for (const q of quiz) if (q.question) questions.push(q.question);
        const modules = (guide.modules ?? []) as Array<{ practice?: Array<{ problems?: Array<{ question?: string }> }> }>;
        for (const m of modules) {
          for (const p of m.practice ?? []) {
            for (const prob of p.problems ?? []) if (prob.question) questions.push(prob.question);
          }
        }
        return { title: (guide.guideTitle as string) || g.topic || "Guide", accuracy: null, questions };
      });
      const res = await fetch("/api/mega-merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guides: payload }),
      });
      const data = (await res.json()) as { questions?: string[]; questionCount?: number; weakest?: Array<{ title: string; accuracy: number | null }>; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Couldn't merge those guides.");
      setResult({ questions: data.questions ?? [], questionCount: data.questionCount ?? 0, weakest: data.weakest ?? [] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't merge those guides.");
    } finally {
      setMerging(false);
    }
  }

  if (!userId) {
    return (
      <div className="card p-4 text-sm font-medium text-ink-500">
        Mega-Merge needs your saved guides — sign in to pick them.
      </div>
    );
  }

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <GitMerge className="h-5 w-5 text-brand-600" /> Semester Mega-Merge
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Pick 2–10 past guides to merge into one cumulative final exam + weak-spot review kit. ({selected.size}{" "}
        selected)
      </p>
      {loading && <p className="mt-2 text-sm font-medium text-ink-500">Loading your guides…</p>}
      {guides.length === 0 && !loading && (
        <p className="mt-2 text-sm font-medium text-ink-500">No saved guides yet — generate some first.</p>
      )}
      <div className="mt-3 max-h-56 space-y-2 overflow-y-auto pr-1">
        {guides.map((g) => {
          const guide = (g.guide ?? {}) as Record<string, unknown>;
          const title = (guide.guideTitle as string) || g.topic || "Study guide";
          return (
            <label key={g.id} className="flex cursor-pointer items-center gap-2 rounded-xl border border-ink-200 px-3 py-2 text-sm font-semibold text-ink-800">
              <input type="checkbox" checked={selected.has(g.id)} onChange={() => toggle(g.id)} />
              {title}
            </label>
          );
        })}
      </div>
      <button type="button" onClick={merge} disabled={merging || selected.size < 2} className="btn-primary mt-3 text-xs">
        {merging ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitMerge className="h-4 w-4" />}
        Merge into a cumulative final exam
      </button>
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
      {result && (
        <div className="mt-4">
          <p className="text-sm font-extrabold text-ink-900">
            Cumulative final: {result.questionCount} questions from {selected.size} guides.
          </p>
          <p className="mt-1 text-xs font-medium text-ink-400">
            Weak-spot review kit — study these guides first: {result.weakest.map((w) => w.title).join(" · ")}
          </p>
          <ol className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
            {result.questions.map((q, i) => (
              <li key={i} className="rounded-xl bg-ink-50 px-3 py-2 text-sm font-medium text-ink-700">
                {i + 1}. {q}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
