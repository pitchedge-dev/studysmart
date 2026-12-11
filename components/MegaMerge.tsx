"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { GitMerge, Loader2 } from "lucide-react";
import { listMyGuides, type StudyGuideRow } from "@/lib/supabase";
import {
  MAX_CUMULATIVE_TOPICS,
  MAX_FINAL_TEST_QUESTIONS,
  MIN_FINAL_TEST_QUESTIONS,
  buildCumulativeTest,
  countAutoGradeableQuestions,
  cumulativeTestQuestionCount,
  saveCumulativeTestForFinalTest,
  type CumulativeGuideInput,
  type GuideForFinalTest,
} from "@/lib/finalTest";

/**
 * Semester/Finals Mega-Merge (Batch 3, item 20; Wave 35 Job A;
 * sizing corrected Wave 36 Job A).
 *
 * Pick 2–10 of your own past guides and merge them into one
 * cumulative final exam. Wave 35 fix: the old merge pooled
 * question STRINGS guide-by-guide up to a 50 cap — a 7-guide
 * merge served questions from only the first 3 guides, as an
 * unanswerable inline list on the homepage. Now the merge draws
 * auto-gradeable questions ROUND-ROBIN across every selected
 * guide (lib/finalTest.ts buildCumulativeTest) and opens the
 * dedicated /final-test page — one question at a time, timed,
 * with progress, navigator and graded results.
 *
 * Sizing is the user's Dec 11 formula, 10 * topics - 5: 2 guides
 * -> 15 questions, 3 -> 25, 4 -> 35, up to the 10-guide limit
 * -> 95. The copy below promises exactly that count for the
 * current selection, and the 10-guide limit is stated plainly
 * (an 11th guide cannot be selected) instead of silently
 * building a different test. If the guides cannot supply the
 * full count, thin guides are topped up first
 * (/api/final-test-topup); still short, the exact shortfall is
 * named and no shorter test is opened. Weak-spot kit: guides
 * are listed in pick order — no invented accuracy scores.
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
    if (!selected.has(id) && selected.size >= MAX_CUMULATIVE_TOPICS) {
      setError(
        `Mega-Merge is limited to ${MAX_CUMULATIVE_TOPICS} guides (a ${MAX_FINAL_TEST_QUESTIONS}-question cumulative test) — unpick one before adding another.`
      );
      return;
    }
    setError(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_CUMULATIVE_TOPICS) next.add(id);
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
    try {
      const inputs: CumulativeGuideInput[] = chosen.map((g) => {
        const guide = (g.guide ?? {}) as Record<string, unknown>;
        return {
          title: (guide.guideTitle as string) || g.topic || "Guide",
          guide: guide as GuideForFinalTest,
        };
      });
      let payload = buildCumulativeTest(inputs);
      let triedTopUp = false;
      if (payload.questions.length < payload.target) {
        // Top up first: any guide below the 20 auto-gradeable
        // floor gets fresh questions generated (in-session only,
        // the saved guide is untouched), then the merge is
        // rebuilt from the topped-up guides.
        for (let i = 0; i < inputs.length; i++) {
          if (countAutoGradeableQuestions(inputs[i].guide) >= MIN_FINAL_TEST_QUESTIONS) {
            continue;
          }
          triedTopUp = true;
          try {
            const res = await fetch("/api/final-test-topup", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                guide: inputs[i].guide,
                target: MIN_FINAL_TEST_QUESTIONS,
              }),
            });
            const data = (await res.json()) as { guide?: GuideForFinalTest };
            if (res.ok && data.guide) {
              inputs[i] = { ...inputs[i], guide: data.guide };
            }
          } catch {
            // Keep the original guide; the shortfall message
            // below names whatever is still missing.
          }
        }
        if (triedTopUp) payload = buildCumulativeTest(inputs);
      }
      if (payload.questions.length < payload.target) {
        const shortfall = payload.target - payload.questions.length;
        setError(
          `Those ${chosen.length} guides only hold ${payload.questions.length} auto-gradeable questions between them — a ${chosen.length}-topic cumulative test needs ${payload.target} questions, so it's ${shortfall} short${triedTopUp ? " even after trying to generate more" : ""}. Generate more practice in those guides first, or pick different guides.`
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

  const promisedCount =
    selected.size >= 2 ? cumulativeTestQuestionCount(selected.size) : null;

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <GitMerge className="h-5 w-5 text-brand-600" /> Semester Mega-Merge
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Pick 2–{MAX_CUMULATIVE_TOPICS} past guides to merge into one cumulative final exam —
        questions drawn evenly from every guide you pick, opened as a full timed test. 2 guides
        make a 15-question test, 3 make 25, and each extra guide adds 10, up to{" "}
        {MAX_FINAL_TEST_QUESTIONS} questions at the {MAX_CUMULATIVE_TOPICS}-guide limit. (
        {selected.size} selected
        {promisedCount !== null ? ` — that makes a ${promisedCount}-question test` : ""})
      </p>
      {loading && <p className="mt-2 text-sm font-medium text-ink-500">Loading your guides…</p>}
      {guides.length === 0 && !loading && (
        <p className="mt-2 text-sm font-medium text-ink-500">No saved guides yet — generate some first.</p>
      )}
      <div className="mt-3 max-h-56 space-y-2 overflow-y-auto pr-1">
        {guides.map((g) => {
          const guide = (g.guide ?? {}) as Record<string, unknown>;
          const title = (guide.guideTitle as string) || g.topic || "Study guide";
          const isSelected = selected.has(g.id);
          const atLimit = !isSelected && selected.size >= MAX_CUMULATIVE_TOPICS;
          return (
            <label key={g.id} className="flex cursor-pointer items-center gap-2 rounded-xl border border-ink-200 px-3 py-2 text-sm font-semibold text-ink-800">
              <input
                type="checkbox"
                checked={isSelected}
                disabled={atLimit}
                onChange={() => toggle(g.id)}
              />
              {title}
            </label>
          );
        })}
      </div>
      <button type="button" onClick={() => void merge()} disabled={merging || selected.size < 2} className="btn-primary mt-3 text-xs">
        {merging ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitMerge className="h-4 w-4" />}
        {promisedCount !== null
          ? `Merge into a ${promisedCount}-question cumulative final exam`
          : "Merge into a cumulative final exam"}
      </button>
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
    </div>
  );
}
