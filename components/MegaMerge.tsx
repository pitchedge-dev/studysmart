"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { GitMerge, Loader2 } from "lucide-react";
import { listMyGuides, type StudyGuideRow } from "@/lib/supabase";
import {
  CUMULATIVE_TOPUP_MAX_PASSES,
  MAX_CUMULATIVE_TOPICS,
  MAX_FINAL_TEST_QUESTIONS,
  buildCumulativeTest,
  countAutoGradeableQuestions,
  cumulativeTestQuestionCount,
  planCumulativeTopUp,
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
 * (picking an 11th guide shows the 10-guide limit message on
 * the spot — Wave 37 Job A: the checkbox used to be disabled,
 * so the attempt was blocked silently) instead of silently
 * building a different test. If the guides cannot supply the
 * full count, fresh questions are generated first
 * (/api/final-test-topup) in bounded, re-planned passes sized
 * from the real unique shortfall (lib/finalTest.ts
 * planCumulativeTopUp) — including when every guide is above
 * the old 20 floor but their pools overlap. Still short after
 * generation genuinely fails, the exact shortfall is named
 * and no shorter test is opened. Weak-spot kit: guides are
 * listed in pick order — no invented accuracy scores.
 */
export default function MegaMerge({ userId }: { userId: string | null }) {
  const router = useRouter();
  const [guides, setGuides] = useState<StudyGuideRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Shown the moment an 11th guide is attempted (Wave 37). */
  const [limitNotice, setLimitNotice] = useState<string | null>(null);
  /** Top-up progress while merging, so a long generation is
   *  explained instead of looking stuck. */
  const [mergeProgress, setMergeProgress] = useState<string | null>(null);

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
      // Wave 37 Job A — the attempt itself gets a plain answer.
      // The checkbox is NOT disabled at the limit: a disabled
      // box swallows the click and the block looks silent.
      setLimitNotice(
        `${MAX_CUMULATIVE_TOPICS}-guide limit: Mega-Merge takes at most ${MAX_CUMULATIVE_TOPICS} guides (a ${MAX_FINAL_TEST_QUESTIONS}-question cumulative test) — unpick one before adding another.`
      );
      return;
    }
    setLimitNotice(null);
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
      // Wave 37 Job A — generate the missing questions, sized
      // from the real UNIQUE shortfall, in bounded passes.
      // The old code topped up only guides below the 20 floor,
      // once each, to 20: a 7-guide merge holding 56 unique
      // questions of the 65 needed generated nothing when each
      // pool was already >= 20 (overlap), and a partial add was
      // never retried. Now every pass re-plans from the current
      // shortfall (planCumulativeTopUp: thin guides first, a
      // few fresh questions each, never more than the shortfall
      // in total, so the test cannot overshoot either), asks
      // each planned guide to grow by exactly its increment
      // (in-session only — saved guides are untouched), and
      // rebuilds. A guide whose call adds nothing is excluded
      // from the next pass so it cannot block the others. The
      // loop ends when the draw is exact, when a whole pass
      // adds no unique question (generation genuinely failing),
      // or after CUMULATIVE_TOPUP_MAX_PASSES passes.
      let excluded = new Set<number>();
      for (
        let pass = 0;
        pass < CUMULATIVE_TOPUP_MAX_PASSES &&
        payload.questions.length < payload.target;
        pass++
      ) {
        const poolCounts = inputs.map((input) =>
          countAutoGradeableQuestions(input.guide)
        );
        const increments = planCumulativeTopUp(
          poolCounts,
          payload.questions.length,
          payload.target,
          excluded
        );
        if (increments.every((n) => n === 0)) break;
        const missing = payload.target - payload.questions.length;
        setMergeProgress(
          `Generating ${missing} more question${missing === 1 ? "" : "s"} so this ${chosen.length}-guide test reaches exactly ${payload.target}…`
        );
        const beforeUnique = payload.questions.length;
        const failedThisPass = new Set<number>();
        for (let i = 0; i < inputs.length; i++) {
          if (increments[i] === 0) continue;
          triedTopUp = true;
          try {
            const res = await fetch("/api/final-test-topup", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                guide: inputs[i].guide,
                // Exactly this guide's share of the shortfall —
                // a cumulative share can be below the single-
                // guide 20, and the route honours it as given.
                target: poolCounts[i] + increments[i],
              }),
            });
            const data = (await res.json()) as { guide?: GuideForFinalTest };
            if (res.ok && data.guide) {
              const grew =
                countAutoGradeableQuestions(data.guide) > poolCounts[i];
              inputs[i] = { ...inputs[i], guide: data.guide };
              if (!grew) failedThisPass.add(i);
            } else {
              failedThisPass.add(i);
            }
          } catch {
            failedThisPass.add(i);
          }
          // Rebuild as we go: stop asking once the draw is exact.
          payload = buildCumulativeTest(inputs);
          if (payload.questions.length >= payload.target) break;
        }
        payload = buildCumulativeTest(inputs);
        if (payload.questions.length >= payload.target) break;
        if (payload.questions.length === beforeUnique) {
          // A whole pass added no unique question. One more
          // pass excluding the guides that just failed (the
          // planner rotates to the others); if every guide has
          // failed, generation is genuinely not answering and
          // the honest shortfall below stands.
          if (failedThisPass.size >= inputs.length) break;
          if (
            excluded.size > 0 &&
            [...failedThisPass].every((i) => excluded.has(i))
          ) {
            break;
          }
          excluded = failedThisPass;
        } else {
          excluded = new Set();
        }
      }
      setMergeProgress(null);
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
      setMergeProgress(null);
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
            <label
              key={g.id}
              className={`flex cursor-pointer items-center gap-2 rounded-xl border border-ink-200 px-3 py-2 text-sm font-semibold text-ink-800 ${atLimit ? "opacity-60" : ""}`}
            >
              {/* Not disabled at the limit (Wave 37 Job A): the
                  click must reach toggle() so the 10-guide limit
                  message shows instead of a silent block. */}
              <input
                type="checkbox"
                checked={isSelected}
                aria-disabled={atLimit || undefined}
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
      {limitNotice && (
        <p role="alert" className="mt-2 text-sm font-semibold text-red-600">
          {limitNotice}
        </p>
      )}
      {mergeProgress && (
        <p role="status" className="mt-2 flex items-center gap-2 text-sm font-medium text-ink-600">
          <Loader2 className="h-4 w-4 animate-spin" /> {mergeProgress}
        </p>
      )}
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
    </div>
  );
}
