"use client";
import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { RELEVEL_LABELS, RELEVEL_LEVELS, type RelevelLevel } from "@/lib/relevel";
import type { AgeTierId } from "@/lib/ageTier";

/** Wave 85 (idea 10): real ELI5 ↔ Professor slider at the top of
 * every guide. "My grade" is the original guide (instant, no AI
 * call). ELI5/Professor call /api/guide-extra relevel with the
 * chosen level and show the rewritten explanation; results are
 * cached per level so sliding back is instant. Questions are
 * never changed — only the explanation wording. */
export default function RelevelSlider({
  studyGuide,
  ageTier,
  blocked,
}: {
  studyGuide: string;
  ageTier?: AgeTierId;
  blocked?: boolean;
}) {
  const [idx, setIdx] = useState(1); // My grade = original
  const [cache, setCache] = useState<Partial<Record<RelevelLevel, string>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const level = RELEVEL_LEVELS[idx];

  async function apply(next: number) {
    setIdx(next);
    setError(null);
    const lv = RELEVEL_LEVELS[next];
    if (lv === "grade" || cache[lv] || loading) return;
    setLoading(true);
    try {
      const res = await fetch("/api/guide-extra", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "relevel", text: studyGuide, level: lv, ageTier: ageTier ?? "middle" }),
      });
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
      if (!res.ok || !data.text) throw new Error(data.error || "Could not re-level this guide — try again.");
      setCache((c) => ({ ...c, [lv]: data.text }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
      setIdx(1);
    } finally {
      setLoading(false);
    }
  }

  if (blocked)
    return (
      <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800">
        Reading-level changes are blocked during Study Mode.
      </p>
    );
  const shown = level === "grade" ? null : cache[level];
  return (
    <div className="card p-4" id="relevel-slider">
      <p className="flex items-center gap-2 text-sm font-extrabold">
        <Sparkles className="h-4 w-4 text-brand-600" /> Explanation level
        <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-extrabold text-brand-700">
          {RELEVEL_LABELS[level]}
        </span>
        {loading && <Loader2 className="h-4 w-4 animate-spin text-brand-600" />}
      </p>
      <input
        type="range"
        min={0}
        max={2}
        step={1}
        value={idx}
        disabled={loading}
        onChange={(e) => void apply(Number(e.target.value))}
        aria-label="Explanation level: ELI5, my grade, or professor"
        className="mt-3 w-full accent-indigo-600"
      />
      <div className="flex justify-between text-xs font-bold text-ink-500">
        <span>🧒 ELI5 — simple words</span>
        <span>My grade</span>
        <span>🎓 Professor — 1.2× deep</span>
      </div>
      <p className="mt-1 text-xs text-ink-400">
        Slide to re-read the same guide simpler or deeper. Your questions stay exactly as hard.
      </p>
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
      {shown && (
        <div className="mt-3 max-h-96 overflow-y-auto whitespace-pre-wrap rounded-xl bg-ink-50 p-3 text-sm leading-relaxed dark:bg-ink-800">
          {shown}
        </div>
      )}
    </div>
  );
}
