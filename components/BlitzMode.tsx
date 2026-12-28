"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw, Trophy, Zap } from "lucide-react";
import {
  BLITZ_BASE_SECONDS,
  blitzBonusSeconds,
  isPersonalBest,
  scoreBlitz,
  type BlitzResult,
  type LeaderboardEntry,
} from "@/lib/blitz";

/**
 * 60-Second Blitz (Batch 3, item 2) — reusable round for Flashcards
 * and Battle Arena.
 *
 * Items are supplied by the caller from the student's own material:
 *  - Flashcards: { prompt, answer } — the student flips the card,
 *    then taps "Knew it" / "Missed it".
 *  - Battle Arena: { prompt, choices, answer } — multiple choice.
 *
 * Every 5-in-a-row streak adds +3 seconds (capped at +30s). The
 * timer, score and coins come from lib/blitz.ts. Personal best is
 * stored per scope (localStorage) — a first round has no best yet,
 * and the leaderboard shows only scores the caller supplies.
 */
export type BlitzItem = {
  prompt: string;
  answer: string;
  choices?: string[];
};

export default function BlitzMode({
  items,
  scope,
  leaderboard,
  onFinish,
}: {
  items: BlitzItem[];
  /** Personal-best storage scope, e.g. "flashcards" or "arena". */
  scope: string;
  /** Real scores only — the caller supplies friends/school entries, or none. */
  leaderboard?: LeaderboardEntry[];
  onFinish?: (result: BlitzResult) => void;
}) {
  const [running, setRunning] = useState(false);
  const [index, setIndex] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(BLITZ_BASE_SECONDS);
  const [answers, setAnswers] = useState<Array<{ correct: boolean }>>([]);
  const [showAnswer, setShowAnswer] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [result, setResult] = useState<BlitzResult | null>(null);
  const [personalBest, setPersonalBest] = useState<number | null>(null);
  const [isNewBest, setIsNewBest] = useState(false);
  const timerRef = useRef<number | null>(null);
  const answersRef = useRef<Array<{ correct: boolean }>>([]);
  const finishedRef = useRef(false);
  /** Bonus seconds already added to the clock, so a new 5-streak adds only the delta. */
  const awardedBonusRef = useRef(0);

  const storageKey = `studysmart-blitz-best:${scope}`;

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      setPersonalBest(raw === null ? null : Number(raw));
    } catch {
      setPersonalBest(null);
    }
  }, [storageKey]);

  const finish = useCallback(
    (finalAnswers: Array<{ correct: boolean }>) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      const r = scoreBlitz(finalAnswers);
      setResult(r);
      setRunning(false);
      const best = isPersonalBest(r.score, personalBest);
      setIsNewBest(best);
      if (best) {
        try {
          window.localStorage.setItem(storageKey, String(r.score));
        } catch {
          // Best still shows for this session.
        }
        setPersonalBest(r.score);
      }
      onFinish?.(r);
    },
    [onFinish, personalBest, storageKey]
  );

  // Countdown — bonus seconds are added live when a 5-streak lands.
  useEffect(() => {
    if (!running) return;
    timerRef.current = window.setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          window.clearInterval(timerRef.current ?? undefined);
          finish(answersRef.current);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, [running, finish]);

  function start() {
    if (items.length === 0) return;
    const order = [...items].sort(() => Math.random() - 0.5);
    setItemsOrder(order);
    setAnswers([]);
    answersRef.current = [];
    finishedRef.current = false;
    awardedBonusRef.current = 0;
    setIndex(0);
    setSecondsLeft(BLITZ_BASE_SECONDS);
    setShowAnswer(false);
    setSelected(null);
    setResult(null);
    setIsNewBest(false);
    setRunning(true);
  }

  const [itemsOrder, setItemsOrder] = useState<BlitzItem[]>(items);

  function recordAnswer(correct: boolean) {
    const next = [...answersRef.current, { correct }];
    answersRef.current = next;
    setAnswers(next);
    // +3s per 5-in-a-row streak, applied live — only the newly earned delta.
    let streak = 0;
    for (let i = next.length - 1; i >= 0; i--) {
      if (next[i].correct) streak += 1;
      else break;
    }
    const earned = blitzBonusSeconds(Math.floor(streak / 5));
    const delta = earned - awardedBonusRef.current;
    if (delta > 0) {
      awardedBonusRef.current = earned;
      setSecondsLeft((s) => s + delta);
    }
    setShowAnswer(false);
    setSelected(null);
    if (index + 1 >= itemsOrder.length) finish(next);
    else setIndex(index + 1);
  }

  if (items.length === 0) {
    return (
      <div className="card p-4 text-sm font-medium text-ink-500">
        Blitz needs cards or questions from your own guides — generate a guide first.
      </div>
    );
  }

  const current = itemsOrder[Math.min(index, itemsOrder.length - 1)];
  const streakNow = (() => {
    let s = 0;
    for (let i = answers.length - 1; i >= 0; i--) {
      if (answers[i].correct) s += 1;
      else break;
    }
    return s;
  })();

  return (
    <div className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
          <Zap className="h-5 w-5 text-amber-500" /> 60-Second Blitz
        </p>
        {personalBest !== null && (
          <p className="flex items-center gap-1 text-xs font-bold text-ink-500">
            <Trophy className="h-4 w-4 text-amber-500" /> Personal best: {personalBest}
          </p>
        )}
      </div>
      <p className="mt-1 text-sm font-medium text-ink-500">
        60 seconds, as many as you can. Every 5-in-a-row streak adds +3 seconds.
      </p>

      {!running && !result && (
        <button type="button" onClick={start} className="btn-primary mt-4">
          <Zap className="h-4 w-4" /> Start Blitz
        </button>
      )}

      {running && current && (
        <div className="mt-4">
          <div className="flex items-center justify-between text-sm font-bold">
            <span className={secondsLeft <= 10 ? "text-red-600" : "text-ink-900"}>
              ⏱ {secondsLeft}s left
            </span>
            <span className="text-ink-500">
              {answers.filter((a) => a.correct).length} correct · streak {streakNow}
            </span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-ink-100" aria-hidden>
            <div
              className="h-full rounded-full bg-amber-400 transition-all"
              style={{ width: `${Math.min(100, (secondsLeft / BLITZ_BASE_SECONDS) * 100)}%` }}
            />
          </div>
          <p className="mt-4 text-lg font-bold leading-snug text-ink-900">{current.prompt}</p>
          {current.choices ? (
            <div className="mt-3 grid gap-2">
              {current.choices.map((c) => (
                <button
                  key={c}
                  type="button"
                  disabled={selected !== null}
                  onClick={() => {
                    setSelected(c);
                    window.setTimeout(() => recordAnswer(c === current.answer), 350);
                  }}
                  className={`rounded-xl border px-4 py-2.5 text-left text-sm font-semibold transition ${
                    selected === null
                      ? "border-ink-200 bg-white hover:border-brand-300"
                      : c === current.answer
                        ? "border-emerald-400 bg-emerald-50 text-emerald-800"
                        : c === selected
                          ? "border-red-400 bg-red-50 text-red-800"
                          : "border-ink-200 bg-white opacity-60"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          ) : (
            <div className="mt-3">
              {showAnswer ? (
                <>
                  <p className="rounded-xl bg-brand-50 px-4 py-3 text-sm font-semibold text-brand-900">{current.answer}</p>
                  <div className="mt-3 flex gap-2">
                    <button type="button" onClick={() => recordAnswer(true)} className="btn-primary flex-1">
                      Knew it ✓
                    </button>
                    <button type="button" onClick={() => recordAnswer(false)} className="btn-secondary flex-1">
                      Missed it
                    </button>
                  </div>
                </>
              ) : (
                <button type="button" onClick={() => setShowAnswer(true)} className="btn-secondary">
                  Show answer
                </button>
              )}
            </div>
          )}
          <p className="mt-3 text-xs font-medium text-ink-400">
            Question {Math.min(index + 1, itemsOrder.length)} of {itemsOrder.length}
          </p>
        </div>
      )}

      {result && (
        <div className="mt-4 rounded-xl bg-brand-50 p-4">
          <p className="text-base font-extrabold text-ink-900">
            {isNewBest ? "🏆 New personal best! " : ""}Score: {result.score}
          </p>
          <p className="mt-1 text-sm font-medium text-ink-600">
            {result.correct} correct of {result.answered} · {Math.round(result.accuracy * 100)}% accuracy · best
            streak {result.bestStreak} · +{result.xp} coins
          </p>
          {(leaderboard ?? []).length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-bold uppercase tracking-wide text-ink-400">Leaderboard</p>
              <ol className="mt-1 space-y-1 text-sm font-semibold text-ink-700">
                {leaderboard!.map((e, i) => (
                  <li key={`${e.name}-${i}`}>
                    {i + 1}. {e.name} — {e.score} ({Math.round(e.accuracy * 100)}%)
                  </li>
                ))}
              </ol>
            </div>
          )}
          <button type="button" onClick={start} className="btn-secondary mt-4">
            <RotateCcw className="h-4 w-4" /> Play again
          </button>
        </div>
      )}
    </div>
  );
}
