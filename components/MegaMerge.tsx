"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { GitMerge, Loader2 } from "lucide-react";
import { listMyGuides, type StudyGuideRow } from "@/lib/supabase";
import {
  MIN_FINAL_TEST_QUESTIONS,
  buildCumulativeTest,
  saveCumulativeTestForFinalTest,
  type GuideForFinalTest,
} from "@/lib/finalTest";

/**
 * Semester/Finals Mega-Merge (Batch 3, item 20; Wave 35 Job A).
 *
 * Pick 2–10 of your own past guides and merge them into one
 * cumulative final exam. Wave 35 fix: the old merge pooled
 * question STRINGS guide-by-guide up to a 50 cap — a 7-guide
 * merge served questions from only the first 3 guides, as an
 * unanswerable inline list on the homepage. Now the merge draws
 * auto-gradeable questions ROUND-ROBIN across every selected
 * guide (lib/finalTest.ts buildCumulativeTest, sized by the
 * topics scaling rule: 7 guides -> 56 questions) and opens the
 * dedicated /final-test page — one question at a time, timed,
 * with progress, navigator and graded results. Below the
 * 20-question minimum it says so honestly instead of opening a
 * fake test. Weak-spot kit: guides are listed in pick order —
 * no invented accuracy scores.
 */
export default function MegaMerge({ userId }: { userId: string | null }) {
  const router = useRouter();
  const [guides, setGuides] = useState<StudyGuideRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  function merge() {
    const chosen = guides.filter((g) => selected.has(g.id));
    if (chosen.length < 2) {
      setError("Pick at least 2 guides to merge.");
      return;
    }
    setMerging(true);
    setError(null);
    try {
      const payload = buildCumulativeTest(
        chosen.map((g) => {
          const guide = (g.guide ?? {}) as Record<string, unknown>;
          return {
            title: (guide.guideTitle as string) || g.topic || "Guide",
            guide: guide as GuideForFinalTest,
          };
        })
      );
      if (payload.questions.length < MIN_FINAL_TEST_QUESTIONS) {
        setError(
          `Those ${chosen.length} guides only hold ${payload.questions.length} auto-gradeable questions between them — a real cumulative test needs at least ${MIN_FINAL_TEST_QUESTIONS}. Pick more guides, or generate more practice in them first.`
        );
        return;
      }
      const id = saveCumulativeTestForFinalTest(payload);
      if (!id) {
        setError("Couldn't open the cumulative test in this tab — try again.");
        return;
      }
      router.push(`/final-test/${id}`);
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
        Pick 2–10 past guides to merge into one cumulative final exam — questions drawn evenly from
        every guide you pick, opened as a full timed test. ({selected.size} selected)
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
    </div>
  );
}
