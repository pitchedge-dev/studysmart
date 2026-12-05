"use client";

import { useEffect, useRef, useState } from "react";
import { AlarmClock, CheckCircle2, Loader2, Zap } from "lucide-react";
import { panicCheckSize, type PanicFact } from "@/lib/panic";

/**
 * Panic Mode (Batch 3, item 11).
 *
 * The bright red "Test Starts in 15 Mins!" button. It calls
 * /api/panic with the guide's concepts (weighted by how often each
 * appears in the guide) and shows the top 20% highest-probability
 * facts, formulas and trick questions — then a rapid-fire 3-minute
 * check at the end (one question per ~15 seconds, from the facts
 * actually picked). Nothing is invented: the facts are the guide's
 * own concepts, ranked, not new material.
 */
export default function PanicMode({
  facts,
  onFinish,
}: {
  /** The guide's concepts with a caller-measured weight. */
  facts: PanicFact[];
  onFinish?: (known: number, total: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [top, setTop] = useState<PanicFact[] | null>(null);
  const [checkSize, setCheckSize] = useState(0);
  const [checking, setChecking] = useState(false);
  const [checkIndex, setCheckIndex] = useState(0);
  const [known, setKnown] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(180);
  const [done, setDone] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
    };
  }, []);

  async function start() {
    if (facts.length === 0) {
      setError("Panic Mode needs a guide's concepts — generate a guide first.");
      return;
    }
    setOpen(true);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/panic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ facts }),
      });
      const data = (await res.json()) as { facts?: PanicFact[]; checkSize?: number; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Couldn't build the Panic list.");
      setTop(data.facts ?? []);
      setCheckSize(data.checkSize ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't build the Panic list.");
    } finally {
      setLoading(false);
    }
  }

  function startCheck() {
    if (!top || top.length === 0) return;
    setChecking(true);
    setCheckIndex(0);
    setKnown(0);
    setSecondsLeft(180);
    setDone(false);
    timerRef.current = window.setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          window.clearInterval(timerRef.current ?? undefined);
          finishCheck(known);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
  }

  function finishCheck(knownCount: number) {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    setChecking(false);
    setDone(true);
    onFinish?.(knownCount, Math.min(checkSize, top?.length ?? 0));
  }

  function answerCheck(knewIt: boolean) {
    const nextKnown = known + (knewIt ? 1 : 0);
    setKnown(nextKnown);
    const total = Math.min(checkSize, top?.length ?? 0);
    if (checkIndex + 1 >= total) finishCheck(nextKnown);
    else setCheckIndex(checkIndex + 1);
  }

  if (!open) {
    return (
      <div className="space-y-2">
        <button
          type="button"
          onClick={start}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-red-600 px-5 py-4 text-base font-extrabold text-white shadow-lg transition hover:bg-red-700"
        >
          <AlarmClock className="h-5 w-5" /> Test Starts in 15 Mins!
        </button>
        {/* Dec 5 fix — the "needs a guide" error used to be set but
            never rendered (it only shows inside the open panel), so
            clicking the button with no guide did nothing visible. */}
        {error && (
          <p className="text-sm font-medium text-red-600">{error}</p>
        )}
      </div>
    );
  }

  const checkFacts = top?.slice(0, checkSize) ?? [];

  return (
    <div className="card border-2 border-red-200 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-base font-extrabold text-red-700">
          <Zap className="h-5 w-5" /> Panic Mode — top {top?.length ?? 0} facts
        </p>
        <button type="button" onClick={() => setOpen(false)} className="text-xs font-bold text-ink-400">
          Close
        </button>
      </div>
      {loading && (
        <p className="mt-3 flex items-center gap-2 text-sm font-medium text-ink-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Ranking your highest-probability facts…
        </p>
      )}
      {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
      {top && !checking && !done && (
        <>
          <p className="mt-1 text-xs font-medium text-ink-400">
            The top 20% of your guide's concepts, by how often they appear — read these first.
          </p>
          <ol className="mt-3 space-y-2">
            {top.map((f, i) => (
              <li key={i} className="rounded-xl bg-red-50 px-3 py-2 text-sm">
                <span className="font-extrabold text-ink-900">{f.title}</span>
                {f.detail && <span className="block font-medium text-ink-600">{f.detail}</span>}
              </li>
            ))}
          </ol>
          <button type="button" onClick={startCheck} className="btn-primary mt-4 bg-red-600 hover:bg-red-700">
            <CheckCircle2 className="h-4 w-4" /> Start 3-minute rapid-fire check ({checkSize} questions)
          </button>
        </>
      )}
      {checking && checkFacts[checkIndex] && (
        <div className="mt-3">
          <p className="text-sm font-bold text-ink-900">
            ⏱ {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")} left · Question{" "}
            {checkIndex + 1} of {checkFacts.length}
          </p>
          <p className="mt-3 text-lg font-extrabold text-ink-900">{checkFacts[checkIndex].title}</p>
          {checkFacts[checkIndex].detail && (
            <p className="mt-1 text-sm font-medium text-ink-500">Can you explain it? {checkFacts[checkIndex].detail}</p>
          )}
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => answerCheck(true)} className="btn-primary flex-1">
              I know it ✓
            </button>
            <button type="button" onClick={() => answerCheck(false)} className="btn-secondary flex-1">
              Not yet
            </button>
          </div>
        </div>
      )}
      {done && (
        <p className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800">
          Rapid-fire check done: you knew {known} of {checkFacts.length}. Re-read the ones you missed — they are at
          the top of the list above.
        </p>
      )}
      {top && top.length > 0 && (
        <p className="mt-2 text-[11px] font-medium text-ink-400">
          Panic check size: {panicCheckSize(top.length)} questions in 3 minutes (one per ~15 seconds).
        </p>
      )}
    </div>
  );
}
