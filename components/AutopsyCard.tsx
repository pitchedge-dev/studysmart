"use client";

import { Search } from "lucide-react";
import { autopsy, type AutopsyAttempt } from "@/lib/autopsy";

/**
 * Wrong Answer Autopsy (Batch 3, item 4).
 *
 * Reads the student's own wrong answers (with measured seconds per
 * question) and names their #1 Test Trap — rushing, second-guessing,
 * look-alike words, or slow-but-stuck — as a card to show before the
 * exam. A pattern needs at least 2 matching misses; one bad question
 * is noise, and the card says so when there is no pattern yet.
 */
export default function AutopsyCard({ attempts }: { attempts: AutopsyAttempt[] }) {
  const result = autopsy(attempts);
  if (attempts.length === 0) return null;
  return (
    <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/40">
      <p className="flex items-center gap-2 text-sm font-extrabold text-amber-900 dark:text-amber-200">
        <Search className="h-4 w-4" /> Wrong Answer Autopsy — {result.totalWrong} miss
        {result.totalWrong === 1 ? "" : "es"} analysed
      </p>
      {result.card ? (
        <>
          <p className="mt-2 text-base font-extrabold text-ink-900">{result.card}</p>
          <p className="mt-1 text-sm font-medium text-ink-600">{result.advice}</p>
          <p className="mt-2 text-xs font-medium text-ink-400">
            Rushing: {result.counts.rushing} · Second-guessing: {result.counts["second-guessing"]} · Look-alike
            words: {result.counts["similar-vocab"]} · Slow but stuck: {result.counts["slow-but-wrong"]}
          </p>
        </>
      ) : (
        <p className="mt-2 text-sm font-medium text-ink-600">
          No pattern yet — a trap needs at least 2 matching misses. Keep answering and it will show up here before
          your exam.
        </p>
      )}
    </div>
  );
}
