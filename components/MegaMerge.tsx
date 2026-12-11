"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { GitMerge, Loader2 } from "lucide-react";
import { listMyGuides, type StudyGuideRow } from "@/lib/supabase";
import {
  MAX_CUMULATIVE_TOPICS,
  MAX_FINAL_TEST_QUESTIONS,
  buildCumulativeTest,
  cumulativeInputFromSavedGuide,
  cumulativeTestQuestionCount,
  runCumulativeTopUp,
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
 * full count — or a selected topic would contribute nothing —
 * fresh questions are generated first (/api/final-test-topup)
 * via lib/finalTest.ts runCumulativeTopUp: bounded, re-planned
 * passes sized from the real unique shortfall, thin and
 * unrepresented topics first, game guides' quiz/game questions
 * counted (Wave 38 Job A). Still short after generation
 * genuinely fails, the exact shortfall (or the unrepresented
 * topic) is named and no shorter test is opened. Weak-spot
 * kit: guides are listed in pick order — no invented scores.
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
      // Wave 38 Job A — normalise each saved row first: a game
      // row's questions live in its quiz/game columns, not in
      // guide JSON, so reading guide alone counted a
      // 20-question game as a zero-question topic (and the
      // top-up route rejected its module-less guide).
      const inputs: CumulativeGuideInput[] = chosen.map((g) =>
        cumulativeInputFromSavedGuide(g)
      );
      let payload = buildCumulativeTest(inputs);
      let triedTopUp = false;
      // Wave 38 Job A — runCumulativeTopUp drives generation
      // until the draw is exact AND every selected topic is
      // represented (planCumulativeTopUp inside it: thin and
      // unrepresented topics first, over-asked so filtering
      // loss still lands the shortfall). Exclusions accumulate
      // across passes — the old loop replaced them, so two
      // failing thin guides ping-ponged and the pass budget
      // ran out before other guides were tried (needing 5
      // refused at 62 twice). Each call carries the guide's
      // real topic (a game guide has no source material) and
      // the other topics' stems, so fresh questions are on
      // topic and never duplicate another topic's question.
      // Refusal below happens only after genuine retries.
      // Run even when the count is already exact: a selected
      // topic may still be unrepresented in the draw.
      const needsTopUp = payload.questions.length < payload.target;
      void needsTopUp;
      {
        const result = await runCumulativeTopUp(
          inputs,
          async ({ input, ask, targetPool, avoidQuestions }) => {
            triedTopUp = true;
            try {
              const res = await fetch("/api/final-test-topup", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  guide: input.guide,
                  topic: input.topic ?? input.title,
                  avoidQuestions,
                  // Exactly this guide's planned share of the
                  // shortfall — a cumulative share can be below
                  // the single-guide 20, and the route honours
                  // it as given. (ask is targetPool minus the
                  // current pool; the route over-asks within
                  // its batch so filtering loss still lands.)
                  target: targetPool,
                }),
              });
              void ask;
              const data = (await res.json().catch(() => ({}))) as {
                guide?: GuideForFinalTest;
              };
              return res.ok && data.guide ? data.guide : null;
            } catch {
              return null;
            }
          },
          {
            onProgress: (readiness) => {
              const missing = readiness.shortfall;
              const unrepresented = readiness.unrepresented
                .map((i) => inputs[i]?.title)
                .filter(Boolean);
              setMergeProgress(
                missing > 0
                  ? `Generating ${missing} more question${missing === 1 ? "" : "s"} so this ${chosen.length}-guide test reaches exactly ${readiness.target}…`
                  : `Generating questions for ${unrepresented.join(", ")} so every topic you picked is in the test…`
              );
            },
          }
        );
        payload = result.payload;
        if (!result.readiness.ready) {
          setMergeProgress(null);
          const shortfall = result.readiness.shortfall;
          const unrepresentedTitles = result.readiness.unrepresented
            .map((i) => result.inputs[i]?.title)
            .filter(Boolean);
          setError(
            shortfall > 0
              ? `Those ${chosen.length} guides only hold ${payload.questions.length} auto-gradeable questions between them — a ${chosen.length}-topic cumulative test needs ${payload.target} questions, so it's ${shortfall} short${triedTopUp ? " even after trying to generate more" : ""}. Generate more practice in those guides first, or pick different guides.`
              : `That test reaches ${payload.target} questions, but ${unrepresentedTitles.join(", ")} contributed none of them even after trying to generate questions for ${unrepresentedTitles.length === 1 ? "it" : "them"} — pick a different guide for that topic, or generate more practice in it first.`
          );
          return;
        }
      }
      setMergeProgress(null);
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
