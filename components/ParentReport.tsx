"use client";

import { useState } from "react";
import { Printer, Send } from "lucide-react";
import type { ActivityDay } from "@/lib/activity";
import { totalXp, computeStreak } from "@/lib/activity";

/**
 * Parent-Teacher 1-click report card (Batch 3, item 24).
 *
 * One click builds a printable report card from the student's real
 * activity days: coins, streak, questions answered/correct, focus
 * sessions, guides generated. No grades are invented — a field with
 * no data shows "—". Print opens the browser print dialog; the
 * report is the card itself, so what the parent sees is exactly
 * what gets printed.
 */
export default function ParentReport({
  studentName,
  days,
}: {
  studentName: string;
  days: ActivityDay[];
}) {
  const [periodDays, setPeriodDays] = useState(30);
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - periodDays);
  const cutoffKey = cutoff.toISOString().slice(0, 10);
  const recent = days.filter((d) => d.date >= cutoffKey);
  const xp = recent.reduce((n, d) => n + d.xp, 0);
  const answered = recent.reduce((n, d) => n + d.questionsAnswered, 0);
  const correct = recent.reduce((n, d) => n + d.questionsCorrect, 0);
  const focus = recent.reduce((n, d) => n + (d.focusSessions ?? 0), 0);
  const guides = recent.reduce((n, d) => n + d.guidesGenerated, 0);
  const arenaGames = recent.reduce((n, d) => n + (d.arenaGames ?? 0), 0);
  const arenaWins = recent.reduce((n, d) => n + (d.arenaWins ?? 0), 0);
  const streak = computeStreak(Object.fromEntries(days.map((d) => [d.date, d])));
  const accuracy = answered === 0 ? null : correct / answered;

  return (
    <div className="card p-4 sm:p-5">
      <p className="text-base font-extrabold tracking-tight text-ink-900">Parent–Teacher Report Card</p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        One click, from {studentName || "the student"}'s real StudySMART activity — nothing estimated.
      </p>
      <label className="mt-3 flex items-center gap-2 text-sm font-bold text-ink-900">
        Period:
        <select
          value={periodDays}
          onChange={(e) => setPeriodDays(Number(e.target.value))}
          className="rounded-xl border border-ink-200 px-3 py-1.5 text-sm font-medium"
        >
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </label>
      <div className="mt-4 rounded-2xl border border-ink-200 p-4" id="parent-report-card">
        <p className="text-center text-lg font-extrabold tracking-tight text-ink-900">
          StudySMART Report — {studentName || "Student"}
        </p>
        <p className="text-center text-xs font-medium text-ink-400">
          Last {periodDays} days · generated {new Date().toLocaleDateString()}
        </p>
        <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
          <div className="rounded-xl bg-ink-50 p-3">
            <dt className="text-xs font-bold text-ink-400">coins earned</dt>
            <dd className="text-lg font-extrabold text-ink-900">{xp.toLocaleString()}</dd>
          </div>
          <div className="rounded-xl bg-ink-50 p-3">
            <dt className="text-xs font-bold text-ink-400">Current streak</dt>
            <dd className="text-lg font-extrabold text-ink-900">{streak} days</dd>
          </div>
          <div className="rounded-xl bg-ink-50 p-3">
            <dt className="text-xs font-bold text-ink-400">Questions answered</dt>
            <dd className="text-lg font-extrabold text-ink-900">{answered}</dd>
          </div>
          <div className="rounded-xl bg-ink-50 p-3">
            <dt className="text-xs font-bold text-ink-400">Accuracy</dt>
            <dd className="text-lg font-extrabold text-ink-900">
              {accuracy === null ? "—" : `${Math.round(accuracy * 100)}%`}
            </dd>
          </div>
          <div className="rounded-xl bg-ink-50 p-3">
            <dt className="text-xs font-bold text-ink-400">Focus sessions (25 min)</dt>
            <dd className="text-lg font-extrabold text-ink-900">{focus}</dd>
          </div>
          <div className="rounded-xl bg-ink-50 p-3">
            <dt className="text-xs font-bold text-ink-400">Guides generated</dt>
            <dd className="text-lg font-extrabold text-ink-900">{guides}</dd>
          </div>
          <div className="rounded-xl bg-ink-50 p-3">
            <dt className="text-xs font-bold text-ink-400">Battle Arena games</dt>
            <dd className="text-lg font-extrabold text-ink-900">{arenaGames}</dd>
          </div>
          <div className="rounded-xl bg-ink-50 p-3">
            <dt className="text-xs font-bold text-ink-400">Arena wins (≥70%)</dt>
            <dd className="text-lg font-extrabold text-ink-900">{arenaWins}</dd>
          </div>
          <div className="rounded-xl bg-ink-50 p-3">
            <dt className="text-xs font-bold text-ink-400">Total coins (all time)</dt>
            <dd className="text-lg font-extrabold text-ink-900">{totalXp(Object.fromEntries(days.map((d) => [d.date, d]))).toLocaleString()}</dd>
          </div>
        </dl>
        <p className="mt-3 text-center text-[11px] font-medium text-ink-400">
          Built only from recorded StudySMART activity. A “—” means no data was recorded in this period.
        </p>
      </div>
      <button type="button" onClick={() => window.print()} className="btn-primary mt-3 text-xs">
        <Printer className="h-4 w-4" /> Print / save as PDF
      </button>
      <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-ink-400">
        <Send className="h-3.5 w-3.5" /> To email it, print to PDF and attach it — sending from the app needs a
        parent email on file, which StudySMART doesn't store.
      </p>
    </div>
  );
}
