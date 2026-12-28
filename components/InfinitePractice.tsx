"use client";
import TrophyCard from "@/components/TrophyCard";

/**
 * Infinite Practice — Endless Mode (Wave 43 Job J).
 *
 * Self-contained so BattleArena / GuideView / Flashcards integration
 * stays minimal (import + one element): this file owns the setup
 * (mode choice), the run (HUD, quick reveal, milestone drops, Cash
 * Out), batch prefetching, banking, Personal Best, and the School &
 * Friends leaderboard. All rules live in lib/infinitePractice.ts.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Crown,
  Flame,
  Heart,
  Infinity as InfinityIcon,
  Loader2,
  RotateCcw,
  Shield,
  Sparkles,
  Trophy,
  X,
  Zap,
} from "lucide-react";
import MathText from "./MathText";
import { authedFetch } from "@/lib/authedFetch";
import { bankEndlessRunXp } from "@/lib/activity";
import type { AgeTierId } from "@/lib/ageTier";
import {
  applyAnswer,
  bankRun,
  buildBatchRequest,
  cashOut,
  createRun,
  emptySeen,
  fetchBatchWithTiming,
  markRecyclesRequested,
  releaseRecycleRequests,
  shouldPrefetch,
  streakMultiplier,
  summarizeRun,
  tierForCorrect,
  correctToNextTier,
  MILESTONE_LABELS,
  type AnswerEvent,
  type EndlessBatchRequest,
  type EndlessMode,
  type EndlessQuestion,
  type EndlessRunState,
  type LeaderboardEntry,
  type PersonalBest,
  type RunSummary,
  type SeenQuestions,
} from "@/lib/infinitePractice";
import {
  fetchEndlessLeaderboard,
  loadLocalBest,
  saveEndlessRun,
  saveLocalBest,
} from "@/lib/infinitePracticeStore";

export type InfinitePracticeSourceKind =
  EndlessBatchRequest["sourceKind"];

export type InfinitePracticeProps = {
  topic: string;
  sourceText?: string;
  sourceKind?: InfinitePracticeSourceKind;
  userId?: string | null;
  displayName?: string;
  ageTier?: AgeTierId;
  initialMode?: EndlessMode;
  /** Quick-start card already chose topic + mode: start immediately. */
  autoStart?: boolean;
  onExit?: () => void;
};

function eventNotice(event: AnswerEvent): string | null {
  switch (event.kind) {
    case "milestone":
      return `Mystery Milestone Drop: ${MILESTONE_LABELS[event.drop]} — ${event.note}`;
    case "tier-up":
      return `Tier up: ${event.tier.label}! Questions get harder from here.`;
    case "heart-gained":
      return `10-streak heart refill: back to ${event.hearts} heart${event.hearts === 1 ? "" : "s"}.`;
    case "heart-cap":
      return "10-streak reached — hearts already full (max 3).";
    case "shield-used":
      return "Hint Shield used: no heart lost, streak kept. The miss still counts and the concept will recycle.";
    case "concept-mastered":
      return `Weak spot mastered: ${event.concept}.`;
    case "boss-bonus":
      return `Boss Challenge cleared: +${event.amount} bonus coins.`;
    default:
      return null;
  }
}

export default function InfinitePractice({
  topic,
  sourceText = "",
  sourceKind = "topic",
  userId = null,
  displayName = "",
  ageTier,
  initialMode = "survival",
  autoStart = false,
  onExit,
}: InfinitePracticeProps) {
  const [mode, setMode] = useState<EndlessMode>(initialMode);
  const [run, setRun] = useState<EndlessRunState | null>(null);
  const [queue, setQueue] = useState<EndlessQuestion[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [lastXp, setLastXp] = useState<number | null>(null);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [lastBatchMs, setLastBatchMs] = useState<number | null>(null);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [personalBest, setPersonalBest] = useState<PersonalBest | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [leaderboardNote, setLeaderboardNote] = useState<string | null>(null);

  const runRef = useRef<EndlessRunState | null>(null);
  runRef.current = run;
  const queueRef = useRef<EndlessQuestion[]>([]);
  queueRef.current = queue;
  const seenRef = useRef<SeenQuestions>(emptySeen());
  const inFlightRef = useRef(false);
  const bankedRef = useRef(false);
  const batchIndexRef = useRef(0);
  const startedRef = useRef(false);

  const refreshBoards = useCallback(async () => {
    setPersonalBest(loadLocalBest(userId));
    if (!userId) {
      setLeaderboard([]);
      setLeaderboardNote(
        "Signed out: Personal Best is saved on this device only. Sign in for the School & Friends leaderboard."
      );
      return;
    }
    const result = await fetchEndlessLeaderboard(userId);
    setLeaderboard(result.entries);
    if (result.personalBest) {
      const local = loadLocalBest(userId);
      setPersonalBest({
        bestStreak: Math.max(
          result.personalBest.bestStreak,
          local?.bestStreak ?? 0
        ),
        mostQuestions: Math.max(
          result.personalBest.mostQuestions,
          local?.mostQuestions ?? 0
        ),
        bestXp: Math.max(result.personalBest.bestXp, local?.bestXp ?? 0),
        runs: Math.max(result.personalBest.runs, local?.runs ?? 0),
      });
    }
    setLeaderboardNote(
      result.needsMigration
        ? "Leaderboard storage isn't switched on yet — runs still play and bank coins, and your best is saved on this device."
        : result.scopeNote
    );
  }, [userId]);

  useEffect(() => {
    void refreshBoards();
  }, [refreshBoards]);

  const fetchBatch = useCallback(async () => {
    const state = runRef.current;
    if (!state || state.phase !== "playing" || inFlightRef.current) return;
    inFlightRef.current = true;
    setGenerating(true);
    const request = buildBatchRequest({
      state,
      topic,
      sourceText,
      sourceKind,
      seen: seenRef.current,
      ageTier,
      batchIndex: batchIndexRef.current,
    });
    if (request.recycleConcepts.length > 0) {
      const marked = markRecyclesRequested(state, request.recycleConcepts);
      runRef.current = marked;
      setRun(marked);
    }
    try {
      const result = await fetchBatchWithTiming(
        request,
        async (req) => {
          const res = await authedFetch("/api/infinite-practice", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(req),
          });
          const data = (await res.json().catch(() => ({}))) as {
            questions?: EndlessQuestion[];
            error?: string;
          };
          if (!res.ok || !Array.isArray(data.questions)) {
            throw new Error(
              data.error ??
                "Couldn't generate more questions right now. Your run is safe — tap Retry."
            );
          }
          return data.questions;
        },
        seenRef.current
      );
      seenRef.current = result.seen;
      setLastBatchMs(result.latencyMs);
      if (result.accepted.length === 0) {
        // Everything generated was a repeat or untrustworthy: honest
        // retry state, never a repeated/fake question.
        if (runRef.current) {
          const released = releaseRecycleRequests(
            runRef.current,
            request.recycleConcepts
          );
          runRef.current = released;
          setRun(released);
        }
        setGenError(
          "The new questions came back as repeats, so none were shown. Tap Retry for a fresh batch."
        );
        return;
      }
      setGenError(null);
      batchIndexRef.current += 1;
      setQueue((prev) => [...prev, ...result.accepted]);
    } catch (err) {
      if (runRef.current) {
        const released = releaseRecycleRequests(
          runRef.current,
          request.recycleConcepts
        );
        runRef.current = released;
        setRun(released);
      }
      setGenError(
        err instanceof Error
          ? err.message
          : "Couldn't generate more questions right now. Your run is safe — tap Retry."
      );
    } finally {
      inFlightRef.current = false;
      setGenerating(false);
    }
  }, [topic, sourceText, sourceKind, ageTier]);

  const startRun = useCallback(
    (chosenMode: EndlessMode) => {
      const fresh = createRun(chosenMode);
      seenRef.current = emptySeen();
      bankedRef.current = false;
      batchIndexRef.current = 0;
      runRef.current = fresh;
      setRun(fresh);
      setQueue([]);
      queueRef.current = [];
      setSelected(null);
      setNotices([]);
      setLastXp(null);
      setSummary(null);
      setSaveNote(null);
      setGenError(null);
      void fetchBatch();
    },
    [fetchBatch]
  );

  useEffect(() => {
    if (autoStart && !startedRef.current) {
      startedRef.current = true;
      startRun(initialMode);
    }
  }, [autoStart, initialMode, startRun]);

  // Prefetch: next batch requested while questions still remain.
  useEffect(() => {
    if (!run || run.phase !== "playing") return;
    const remainingAfterCurrent = Math.max(0, queue.length - 1);
    if (
      shouldPrefetch(remainingAfterCurrent, inFlightRef.current, run.phase) &&
      !genError
    ) {
      void fetchBatch();
    }
  }, [queue.length, run, genError, fetchBatch]);

  const bankFinishedRun = useCallback(
    (ended: EndlessRunState) => {
      const banked = bankRun(ended);
      if (!banked || bankedRef.current) {
        setSummary(summarizeRun(ended));
        return;
      }
      bankedRef.current = true;
      runRef.current = banked.state;
      setRun(banked.state);
      const payout = banked.payout;
      setSummary(payout);
      if (payout.answered > 0) {
        bankEndlessRunXp(
          {
            xp: payout.xp,
            answered: payout.answered,
            correct: payout.correct,
          },
          { userId }
        );
        setPersonalBest(saveLocalBest(userId, payout));
        if (userId) {
          void saveEndlessRun({
            userId,
            displayName,
            topic,
            summary: payout,
          }).then((result) => {
            setSaveNote(
              result.saved
                ? "Run saved to your account — Personal Best and leaderboard updated."
                : result.message
            );
            void refreshBoards();
          });
        } else {
          setSaveNote(
            "Signed out: coins banked on this device and your best is saved here only."
          );
        }
      }
    },
    [userId, displayName, topic, refreshBoards]
  );

  const current = queue[0] ?? null;
  const displayQuestion: EndlessQuestion | null =
    current && run?.bossPending && !current.isBossChallenge
      ? { ...current, isBossChallenge: true }
      : current;

  function answer(option: string) {
    if (!run || !displayQuestion || selected !== null || run.phase !== "playing") {
      return;
    }
    const wasCorrect = option === displayQuestion.correctAnswer;
    const stateForAnswer = run.bossPending
      ? { ...run, bossPending: false }
      : run;
    const result = applyAnswer(stateForAnswer, displayQuestion, wasCorrect);
    runRef.current = result.state;
    setRun(result.state);
    setSelected(option);
    setLastXp(result.xpEarned);
    setNotices(
      result.events
        .map(eventNotice)
        .filter((n): n is string => n !== null)
    );
  }

  function nextQuestion() {
    if (!run) return;
    if (run.phase === "ended") {
      bankFinishedRun(run);
      return;
    }
    setQueue((prev) => prev.slice(1));
    setSelected(null);
    setNotices([]);
    setLastXp(null);
  }

  function handleCashOut() {
    if (!run || run.phase !== "playing") return;
    const ended = cashOut(run);
    runRef.current = ended;
    setRun(ended);
    bankFinishedRun(ended);
  }

  const tier = run ? tierForCorrect(run.correct) : null;
  const accuracy =
    run && run.answered > 0
      ? Math.round((run.correct / run.answered) * 100)
      : 100;

  // ---- Summary ------------------------------------------------------------
  if (summary && run?.phase === "ended") {
    return (
      <div className="rounded-2xl border border-brand-100 bg-gradient-to-br from-brand-50 to-accent-50 p-4 sm:p-5">
        <p className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-ink-900">
          <Trophy className="h-5 w-5 text-brand-600" />
          {summary.endReason === "hearts-out"
            ? "Out of hearts — run over"
            : "Cashed out — run banked"}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
          <div className="rounded-xl bg-white p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-ink-400">Questions</p>
            <p className="text-xl font-extrabold">{summary.answered}</p>
          </div>
          <div className="rounded-xl bg-white p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-ink-400">Accuracy</p>
            <p className="text-xl font-extrabold">{Math.round(summary.accuracy * 100)}%</p>
          </div>
          <div className="rounded-xl bg-white p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-ink-400">Best streak</p>
            <p className="text-xl font-extrabold">{summary.bestStreak}</p>
          </div>
          <div className="rounded-xl bg-white p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-ink-400">Tier reached</p>
            <p className="text-xl font-extrabold">{summary.tierLabel}</p>
          </div>
          <div className="rounded-xl bg-white p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-ink-400">coins banked</p>
            <p className="text-xl font-extrabold text-brand-700">+{summary.xp} coins</p>
          </div>
          <div className="rounded-xl bg-white p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-ink-400">Mode</p>
            <p className="text-xl font-extrabold">
              {summary.mode === "survival" ? "Survival" : "Chill Zen"}
            </p>
          </div>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-ink-700">
          <strong>Weak spots mastered:</strong>{" "}
          {summary.masteredConcepts.length > 0
            ? summary.masteredConcepts.join(", ")
            : "none yet — miss a concept and its recycle variation is your chance to master it."}
        </p>
        <p className="mt-1 text-sm leading-relaxed text-ink-700">
          <strong>Still shaky:</strong>{" "}
          {summary.shakyConcepts.length > 0
            ? summary.shakyConcepts.join(", ")
            : "nothing — clean run."}
        </p>
        {personalBest && (
          <p className="mt-2 text-sm font-semibold text-ink-700">
            Personal Best: {personalBest.mostQuestions} questions in one run ·{" "}
            {personalBest.bestStreak} best streak · {personalBest.bestXp} coins best run
            {!userId ? " (this device only — signed out)" : ""}
          </p>
        )}
        {saveNote && <p className="mt-1 text-sm text-ink-500">{saveNote}</p>}
        <LeaderboardList entries={leaderboard} note={leaderboardNote} />
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => startRun(summary.mode)}
            className="btn-primary"
          >
            <RotateCcw className="h-4 w-4" /> Play again
          </button>
          {summary.xp>0&&(!personalBest||summary.xp>=personalBest.bestXp)&&<TrophyCard title="Infinite Practice High Score" score={`+${summary.xp} coins`} detail={`${summary.answered} questions • best streak ${summary.bestStreak}`} />}
          {onExit && (
            <button type="button" onClick={onExit} className="btn-secondary">
              <X className="h-4 w-4" /> Close
            </button>
          )}
        </div>
      </div>
    );
  }

  // ---- Setup --------------------------------------------------------------
  if (!run) {
    return (
      <div className="rounded-2xl border border-brand-100 bg-gradient-to-br from-brand-50 to-accent-50 p-4 sm:p-5">
        <p className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-ink-900">
          <InfinityIcon className="h-5 w-5 text-brand-600" /> Infinite Practice
        </p>
        <p className="mt-1 text-sm leading-relaxed text-ink-600">
          Endless fresh questions on <strong>{topic || "your material"}</strong> —
          no cap, never a repeat. Tiers rise every 10 correct: Level 1 Warmup →
          Level 2 Challenger → Honors → Boss. Missed concepts come back as new
          variations a few questions later. Mystery drops every 15 questions.
          Cash Out any time to bank your coins.
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setMode("survival")}
            aria-pressed={mode === "survival"}
            className={`rounded-xl border p-3 text-left text-sm ${
              mode === "survival"
                ? "border-brand-500 bg-white ring-2 ring-brand-200"
                : "border-ink-200 bg-white"
            }`}
          >
            <span className="flex items-center gap-1.5 font-extrabold text-ink-900">
              <Heart className="h-4 w-4 text-rose-500" /> Survival
            </span>
            <span className="mt-1 block leading-relaxed text-ink-600">
              3 hearts. Wrong = −1 heart. Every 10-streak refills +1 heart
              (max 3). Streak multipliers 1.5x / 2x / 3x / 5x coins.
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMode("chill")}
            aria-pressed={mode === "chill"}
            className={`rounded-xl border p-3 text-left text-sm ${
              mode === "chill"
                ? "border-brand-500 bg-white ring-2 ring-brand-200"
                : "border-ink-200 bg-white"
            }`}
          >
            <span className="flex items-center gap-1.5 font-extrabold text-ink-900">
              <Sparkles className="h-4 w-4 text-brand-600" /> Chill Zen
            </span>
            <span className="mt-1 block leading-relaxed text-ink-600">
              No lives, no game over. Accuracy % and streak in the HUD. Cash
              Out whenever you like.
            </span>
          </button>
        </div>
        {personalBest && (
          <p className="mt-3 text-sm font-semibold text-ink-700">
            Personal Best: {personalBest.mostQuestions} questions ·{" "}
            {personalBest.bestStreak} best streak
            {!userId ? " (this device only — signed out)" : ""}
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => startRun(mode)}
            className="btn-primary"
          >
            <InfinityIcon className="h-4 w-4" /> Start{" "}
            {mode === "survival" ? "Survival" : "Chill Zen"}
          </button>
          {onExit && (
            <button type="button" onClick={onExit} className="btn-secondary">
              <X className="h-4 w-4" /> Close
            </button>
          )}
        </div>
        <LeaderboardList entries={leaderboard} note={leaderboardNote} />
      </div>
    );
  }

  // ---- Playing ------------------------------------------------------------
  return (
    <div className="rounded-2xl border border-brand-100 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-ink-800">
        <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 text-brand-800">
          <InfinityIcon className="h-4 w-4" /> {tier?.label}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-ink-100 px-2.5 py-1">
          <Flame className="h-4 w-4 text-orange-500" /> Streak {run.streak}
          {run.mode === "survival" && (
            <span className="text-brand-700">
              · {streakMultiplier(Math.max(1, run.streak))}x coins
            </span>
          )}
        </span>
        <span className="rounded-full bg-ink-100 px-2.5 py-1">
          {run.answered} answered · {accuracy}%
        </span>
        <span className="rounded-full bg-ink-100 px-2.5 py-1">
          {run.xpPool} coins in pool
        </span>
        {run.mode === "survival" && (
          <span
            className="inline-flex items-center gap-0.5 rounded-full bg-rose-50 px-2.5 py-1"
            aria-label={`${run.hearts} hearts left`}
          >
            {[0, 1, 2].map((i) => (
              <Heart
                key={i}
                className={`h-4 w-4 ${
                  i < run.hearts ? "fill-rose-500 text-rose-500" : "text-ink-200"
                }`}
              />
            ))}
          </span>
        )}
        {run.boosterQuestionsLeft > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-amber-800">
            <Zap className="h-4 w-4" /> 2x coins · {run.boosterQuestionsLeft} left
          </span>
        )}
        {run.hintShields > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-1 text-sky-800">
            <Shield className="h-4 w-4" /> Hint Shield held
          </span>
        )}
        <button
          type="button"
          onClick={handleCashOut}
          className="btn-secondary ml-auto px-3 py-1.5 text-sm"
          title="End the run now and bank your coins pool into your real coins."
        >
          Cash Out &amp; End Run
        </button>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-ink-400">
        {tier?.id === "boss"
          ? `${correctToNextTier(run.correct)} more correct to Boss ${(tier?.bossLevel ?? 1) + 1}.`
          : `${correctToNextTier(run.correct)} more correct to the next tier.`}{" "}
        Mystery drop every 15 answered (next at{" "}
        {(Math.floor(run.answered / 15) + 1) * 15}).
        {lastBatchMs !== null &&
          ` Last batch of fresh questions took ${(lastBatchMs / 1000).toFixed(1)}s to generate.`}
      </p>

      {!displayQuestion && (
        <div className="mt-4 rounded-xl bg-ink-50 p-5 text-center">
          {generating || !genError ? (
            <>
              <Loader2 className="mx-auto h-6 w-6 animate-spin text-brand-600" />
              <p className="mt-2 text-sm font-semibold text-ink-700">
                Generating more fresh questions…
              </p>
              <p className="mt-1 text-xs text-ink-400">
                Your run, streak, and coins pool are safe while this loads.
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold text-ink-700">
                {genError ?? "No questions ready yet."}
              </p>
              <button
                type="button"
                onClick={() => {
                  setGenError(null);
                  void fetchBatch();
                }}
                className="btn-primary mt-3"
              >
                <RotateCcw className="h-4 w-4" /> Retry
              </button>
            </>
          )}
        </div>
      )}

      {displayQuestion && (
        <div className="mt-4">
          <p className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-wide text-ink-400">
            <span>{displayQuestion.concept}</span>
            {displayQuestion.isRecycle && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800">
                Weak-spot recycle — new variation
              </span>
            )}
            {displayQuestion.isBossChallenge && (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-rose-800">
                <Crown className="h-3.5 w-3.5" /> Boss Challenge · +500 coins if right
              </span>
            )}
          </p>
          <p className="mt-2 text-lg font-bold leading-snug text-ink-900">
            <MathText text={displayQuestion.question} />
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {displayQuestion.options.map((option) => {
              const isPicked = selected === option;
              const isCorrect = option === displayQuestion.correctAnswer;
              const revealed = selected !== null;
              return (
                <button
                  key={option}
                  type="button"
                  disabled={revealed}
                  onClick={() => answer(option)}
                  className={`rounded-xl border p-3 text-left text-sm font-semibold transition ${
                    revealed && isCorrect
                      ? "border-emerald-500 bg-emerald-50 text-emerald-900"
                      : revealed && isPicked
                        ? "border-rose-500 bg-rose-50 text-rose-900"
                        : "border-ink-200 bg-white text-ink-800 hover:border-brand-300 hover:bg-brand-50/50"
                  }`}
                >
                  <MathText text={option} />
                </button>
              );
            })}
          </div>

          {selected !== null && (
            <div
              className={`mt-3 rounded-xl p-3 text-sm leading-relaxed ${
                selected === displayQuestion.correctAnswer
                  ? "bg-emerald-50 text-emerald-900"
                  : "bg-rose-50 text-rose-900"
              }`}
              role="status"
            >
              <p className="font-extrabold">
                {selected === displayQuestion.correctAnswer
                  ? `Correct!${lastXp ? ` +${lastXp} coins` : ""}`
                  : `Not quite — the answer is ${displayQuestion.correctAnswer}.`}
              </p>
              <p className="mt-1">
                <MathText text={displayQuestion.explanation} />
              </p>
              {notices.map((notice) => (
                <p key={notice} className="mt-1 font-semibold">
                  {notice}
                </p>
              ))}
              <button
                type="button"
                onClick={nextQuestion}
                className="btn-primary mt-3"
              >
                {run.phase === "ended" ? "See run summary" : "Next question"}
              </button>
            </div>
          )}

          {genError && queue.length <= 1 && selected !== null && (
            <p className="mt-3 text-sm text-ink-600">
              {genError}{" "}
              <button
                type="button"
                onClick={() => {
                  setGenError(null);
                  void fetchBatch();
                }}
                className="font-bold text-brand-700 underline"
              >
                Retry now
              </button>
            </p>
          )}
          {generating && queue.length <= 2 && (
            <p className="mt-3 flex items-center gap-2 text-xs text-ink-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Generating the
              next batch in the background…
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function LeaderboardList({
  entries,
  note,
}: {
  entries: LeaderboardEntry[];
  note: string | null;
}) {
  return (
    <div className="mt-4">
      <p className="flex items-center gap-1.5 text-sm font-extrabold text-ink-900">
        <Trophy className="h-4 w-4 text-brand-600" /> School &amp; Friends —
        Most Questions in One Run
      </p>
      {entries.length === 0 ? (
        <p className="mt-1 text-sm leading-relaxed text-ink-500">
          No finished runs yet in your school &amp; friends circle — finish a
          run and you will be the first on the board.
        </p>
      ) : (
        <ol className="mt-2 space-y-1">
          {entries.map((entry, i) => (
            <li
              key={entry.userId}
              className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm ${
                entry.isSelf ? "bg-brand-100 font-bold" : "bg-white"
              }`}
            >
              <span className="w-6 shrink-0 text-ink-400">{i + 1}.</span>
              <span className="min-w-0 flex-1 truncate">
                {entry.displayName}
                {entry.isSelf ? " (you)" : ""}
              </span>
              <span className="shrink-0 text-ink-600">
                {entry.bestQuestions} questions · best streak {entry.bestStreak}
              </span>
            </li>
          ))}
        </ol>
      )}
      {note && <p className="mt-1 text-xs leading-relaxed text-ink-400">{note}</p>}
    </div>
  );
}

/**
 * Launch button + inline panel — the Guide / Flashcard Deck entry
 * point. One element to insert alongside the standard Arena button.
 */
export function InfinitePracticeLaunch(
  props: Omit<InfinitePracticeProps, "sourceText"> & {
    label?: string;
    /** String, or a thunk resolved only when opened (guide content
     *  building is not free — GuideView passes a thunk). */
    sourceText?: string | (() => string);
  }
) {
  const [open, setOpen] = useState(false);
  const { label = "Infinite Practice", sourceText, ...panelProps } = props;
  const resolvedSource =
    open && typeof sourceText === "function"
      ? sourceText()
      : typeof sourceText === "string"
        ? sourceText
        : "";
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="btn-secondary px-3 py-1.5 text-sm"
        title="Endless fresh questions from this material — Survival or Chill Zen, cash out to bank coins."
        aria-expanded={open}
      >
        <InfinityIcon className="h-4 w-4 text-brand-600" /> {label}
      </button>
      {open && (
        <div className="mt-3 w-full">
          <InfinitePractice
            {...panelProps}
            sourceText={resolvedSource}
            onExit={() => setOpen(false)}
          />
        </div>
      )}
    </>
  );
}

/**
 * Arena hub quick-start card: topic + mode, straight into a run.
 * Uses the guide material / uploaded notes when the Arena already
 * has them; otherwise the typed topic alone.
 */
export function InfinitePracticeQuickStart({
  guideTopic,
  guideContent,
  uploadedText,
  userId = null,
  displayName = "",
  ageTier,
}: {
  guideTopic?: string;
  guideContent?: string;
  uploadedText?: string;
  userId?: string | null;
  displayName?: string;
  ageTier?: AgeTierId;
}) {
  const [topic, setTopic] = useState(guideTopic ?? "");
  const [mode, setMode] = useState<EndlessMode>("survival");
  const [started, setStarted] = useState(false);
  const [localBest, setLocalBest] = useState<PersonalBest | null>(null);
  useEffect(() => {
    setLocalBest(loadLocalBest(userId));
  }, [userId, started]);
  const sourceText = [guideContent ?? "", uploadedText ?? ""]
    .filter((s) => s.trim().length > 0)
    .join("\n\n");
  const sourceKind: InfinitePracticeSourceKind = guideContent
    ? "guide"
    : uploadedText
      ? "notes"
      : "topic";
  const effectiveTopic = topic.trim() || guideTopic || "";

  if (started) {
    return (
      <InfinitePractice
        topic={effectiveTopic || "Your material"}
        sourceText={sourceText}
        sourceKind={sourceKind}
        userId={userId}
        displayName={displayName}
        ageTier={ageTier}
        initialMode={mode}
        autoStart
        onExit={() => setStarted(false)}
      />
    );
  }

  return (
    <div className="rounded-2xl border border-brand-100 bg-gradient-to-br from-brand-50 to-accent-50 p-4">
      <p className="flex items-center gap-2 font-extrabold tracking-tight text-ink-900">
        <InfinityIcon className="h-5 w-5 text-brand-600" /> Infinite Practice —
        Endless Mode
      </p>
      <p className="mt-1 text-sm leading-relaxed text-ink-600">
        Zero question cap. Fresh batches prefetch while you play, tiers rise
        every 10 correct, missed concepts recycle as new variations, mystery
        drops every 15. Cash Out to bank coins.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder={
            sourceText
              ? "Topic (your guide / notes are already loaded)"
              : "Topic to practice endlessly…"
          }
          className="input min-w-52 flex-1"
          aria-label="Infinite Practice topic"
        />
        {(["survival", "chill"] as EndlessMode[]).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            aria-pressed={mode === m}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium ${
              mode === m
                ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-glow"
                : "bg-ink-100 text-ink-700 hover:bg-ink-200"
            }`}
          >
            {m === "survival" ? (
              <>
                <Heart className="h-4 w-4" /> Survival
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" /> Chill Zen
              </>
            )}
          </button>
        ))}
        <button
          type="button"
          disabled={!effectiveTopic && !sourceText}
          onClick={() => setStarted(true)}
          className="btn-primary disabled:opacity-50"
        >
          <InfinityIcon className="h-4 w-4" /> Start Endless
        </button>
      </div>
      {localBest && (
        <p className="mt-2 text-xs font-semibold text-ink-600">
          Personal Best: {localBest.mostQuestions} questions in one run ·{" "}
          {localBest.bestStreak} best streak
          {!userId ? " (this device only — signed out)" : ""}
        </p>
      )}
      {!effectiveTopic && !sourceText && (
        <p className="mt-2 text-xs text-ink-400">
          Type a topic — or upload notes / open a guide below and Infinite
          Practice will use that material.
        </p>
      )}
    </div>
  );
}
