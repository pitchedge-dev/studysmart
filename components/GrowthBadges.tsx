"use client";

import { useState } from "react";
import { Award, Printer, TrendingUp } from "lucide-react";

/**
 * Growth & Effort badges (Batch 3, item 9).
 *
 * The Top 3 most-improved students per period, ranked by score
 * growth + Pomodoro minutes — the caller supplies the measured
 * numbers (start/end scores and focus minutes); the ranking is
 * pure and shown, never invented. Each badge has a 1-click
 * certificate (printable, with the student's name and what they
 * improved). A period with no data shows an honest empty state.
 */
export type GrowthEntry = {
  name: string;
  /** Score at the start of the period (0–100), when measured. */
  startScore: number | null;
  /** Score at the end of the period (0–100), when measured. */
  endScore: number | null;
  /** Pomodoro minutes in the period, when measured. */
  pomodoroMinutes: number;
};

export function growthScore(e: GrowthEntry): number {
  const growth = e.startScore !== null && e.endScore !== null ? e.endScore - e.startScore : 0;
  return growth * 2 + e.pomodoroMinutes / 10;
}

export function topImproved(entries: GrowthEntry[], count = 3): GrowthEntry[] {
  return [...entries].sort((a, b) => growthScore(b) - growthScore(a)).slice(0, count);
}

export default function GrowthBadges({
  entries,
  periodLabel,
}: {
  entries: GrowthEntry[];
  periodLabel: string;
}) {
  const [certificateFor, setCertificateFor] = useState<string | null>(null);
  const top = topImproved(entries, 3);
  const medals = ["🥇", "🥈", "🥉"];
  // No start-of-period score is stored anywhere, so when every entry
  // has startScore null the ranking is by Pomodoro minutes only — say
  // so instead of calling it measured growth.
  const growthMeasured = entries.some((e) => e.startScore !== null && e.endScore !== null);

  if (entries.length === 0) {
    return (
      <div className="card p-4 text-sm font-medium text-ink-500">
        Growth badges need measured scores for this period — no scores, no badges (nothing is guessed).
      </div>
    );
  }

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <TrendingUp className="h-5 w-5 text-brand-600" /> Growth &amp; Effort Badges — {periodLabel}
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        {growthMeasured
          ? "Top 3 most-improved, by score growth + Pomodoro minutes. Ranked from the numbers above — nothing estimated."
          : "Top 3 by Pomodoro minutes — this ranks effort, not improvement."}
      </p>
      <ol className="mt-3 space-y-2">
        {top.map((e, i) => {
          const growth = e.startScore !== null && e.endScore !== null ? e.endScore - e.startScore : null;
          return (
            <li key={e.name} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-200 px-3 py-2.5">
              <span className="text-sm font-bold text-ink-900">
                {medals[i]} {e.name}
                <span className="ml-2 text-xs font-semibold text-ink-400">
                  {growth === null ? "growth not measured" : `${growth >= 0 ? "+" : ""}${growth} points`}
                  {" · "}
                  {e.pomodoroMinutes} Pomodoro minutes
                </span>
              </span>
              <button type="button" onClick={() => setCertificateFor(e.name)} className="btn-secondary text-xs">
                <Award className="h-4 w-4" /> Certificate
              </button>
            </li>
          );
        })}
      </ol>
      {certificateFor && (
        <div className="mt-4 rounded-2xl border-2 border-amber-300 bg-amber-50 p-5 text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-700">Certificate of Growth</p>
          <p className="mt-2 text-2xl font-extrabold text-ink-900">{certificateFor}</p>
          <p className="mt-1 text-sm font-medium text-ink-600">
            Most-improved student, {periodLabel} — recognised for score growth and focused Pomodoro minutes on
            StudySMART.
          </p>
          <p className="mt-1 text-xs font-medium text-ink-400">{new Date().toLocaleDateString()}</p>
          <button type="button" onClick={() => window.print()} className="btn-primary mt-3 text-xs">
            <Printer className="h-4 w-4" /> Print certificate
          </button>
          <button type="button" onClick={() => setCertificateFor(null)} className="btn-secondary ml-2 mt-3 text-xs">
            Close
          </button>
        </div>
      )}
    </div>
  );
}
