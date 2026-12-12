"use client";

import { useEffect, useState } from "react";
import { CalendarDays } from "lucide-react";
import { studyHoursLabel, studyHoursMinutes } from "@/lib/studyTime";
import { buildDayPlan } from "@/lib/dayPlan";
import {
  CONFIDENCE_PULSE_EVENT,
  loadConfidencePulses,
  loadConfidencePulsesMerged,
  stillConfusedTitles,
} from "@/lib/studySignals";

/**
 * Study plan from the test date the user already gave (Coursera pattern).
 * Spreads the guide's modules across the days until the test. Computed
 * from the real test timing — if there is no test date, renders nothing.
 * Never invents a date.
 *
 * Two inputs, in priority order (Dec 1–3 mega-spec, item 4):
 *  1. testDate — an exact calendar date (YYYY-MM-DD) from the Generate
 *     form. The plan runs from today through the day before the test
 *     (lib/dayPlan.ts); the last day is always review.
 *  2. testTiming — the old "In a week" / "In 2+ weeks" buckets, kept
 *     as the fallback when no exact date was given.
 */
export function testDaysFromTiming(testTiming: string | undefined): number | null {
  if (!testTiming) return null;
  switch (testTiming) {
    case "Today":
      return 0;
    case "Tomorrow":
      return 1;
    case "In 2–3 days":
      return 3;
    case "In a week":
      return 7;
    case "In 2+ weeks":
      return 14;
    default:
      return null; // "No test — just learning" and anything else: no plan.
  }
}

function formatDay(date: Date): string {
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export default function StudyPlan({
  testTiming,
  testDate,
  modules,
  studyHours,
  guideKey = null,
  userId = null,
}: {
  testTiming: string | undefined;
  /** Exact test date (YYYY-MM-DD) — wins over testTiming when present. */
  testDate?: string;
  modules: Array<{ moduleNumber: number; title: string }>;
  /** "How long will you study?" — sizes each day's session. */
  studyHours?: string;
  /** Wave 43 Job E — guide/account identity for Confidence Pulse
   *  priority: Still-confused sections lead tomorrow's plan. */
  guideKey?: string | null;
  userId?: string | null;
}) {
  const [priorityTitles, setPriorityTitles] = useState<string[]>([]);
  useEffect(() => {
    if (!guideKey) return;
    const read = () =>
      setPriorityTitles(stillConfusedTitles(loadConfidencePulses(userId, guideKey)));
    read();
    void loadConfidencePulsesMerged(userId, guideKey).then((pulses) =>
      setPriorityTitles(stillConfusedTitles(pulses))
    );
    const onPulse = (e: Event) => {
      const detail = (e as CustomEvent).detail as { guideKey?: string } | undefined;
      if (detail?.guideKey === guideKey) read();
    };
    window.addEventListener(CONFIDENCE_PULSE_EVENT, onPulse);
    return () => window.removeEventListener(CONFIDENCE_PULSE_EVENT, onPulse);
  }, [guideKey, userId]);
  const totalMinutes = studyHoursMinutes(studyHours);
  const hoursLabel = studyHoursLabel(studyHours);

  // Exact date first: a real calendar plan (see lib/dayPlan.ts).
  if (testDate) {
    const plan = buildDayPlan(
      testDate,
      modules.map((m) => ({ title: `Module ${m.moduleNumber}: ${m.title}` })),
      totalMinutes,
      new Date(),
      { priorityTitles }
    );
    if (plan) {
      return (
        <div className="card p-4 sm:p-5">
          <p className="flex items-center gap-2 text-sm font-bold tracking-tight text-ink-900">
            <CalendarDays className="h-4 w-4 text-brand-600" /> Your study plan — day by day
          </p>
          <p className="mt-1 text-xs font-medium text-ink-400">
            {plan.totalDays} day{plan.totalDays === 1 ? "" : "s"} until your test on{" "}
            {new Date(`${testDate}T12:00:00`).toLocaleDateString(undefined, {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
            . The last day is review, not new material.
            {hoursLabel ? ` Built for a ${hoursLabel}.` : ""}
          </p>
          <ol className="mt-3 space-y-2">
            {plan.days.map((day) => (
              <li key={day.date} className="flex gap-3 text-sm leading-relaxed">
                <span className="w-36 shrink-0 font-bold text-ink-900">
                  {day.isReviewDay ? "Review day" : day.label}
                  <span className="block text-xs font-medium text-ink-400">
                    {new Date(`${day.date}T12:00:00`).toLocaleDateString(undefined, {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                    })}
                    {day.minutes !== null ? ` · ~${day.minutes} min` : ""}
                  </span>
                </span>
                <span className="text-ink-600">
                  {day.priority && day.priority.length > 0 && (
                    <span className="mb-1 block rounded-lg bg-amber-50 px-2 py-1 font-semibold text-amber-800">
                      Start with what&apos;s still confusing:{" "}
                      {day.priority.join(" · ")}
                    </span>
                  )}
                  {day.isReviewDay
                    ? day.modules.length > 0
                      ? `Revisit: ${day.modules.join(" · ")} — then the final review quiz.`
                      : "Revisit everything — cheat sheet, then the final review quiz."
                    : day.modules.join(" · ")}
                </span>
              </li>
            ))}
          </ol>
        </div>
      );
    }
    // Invalid / past date: fall through to the timing buckets (or
    // nothing) instead of showing a made-up plan.
  }

  const days = testDaysFromTiming(testTiming);
  if (days === null || modules.length === 0) return null;

  // Total study time, spread across the days until the test.
  const minutesPerDay =
    totalMinutes !== null && days > 0
      ? Math.max(5, Math.round(totalMinutes / days))
      : null;

  if (days === 0) {
    return (
      <div className="card p-4 sm:p-5">
        <p className="flex items-center gap-2 text-sm font-bold tracking-tight text-ink-900">
          <CalendarDays className="h-4 w-4 text-brand-600" /> Your study plan
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          Your test is today — skip to the cheat sheet and the final review,
          then work through the modules you feel least sure about.
          {hoursLabel ? ` Built for a ${hoursLabel}.` : ""}
        </p>
      </div>
    );
  }

  // Spread modules across the days until the test: group consecutive
  // modules onto each study day, starting tomorrow.
  const plan: Array<{ date: Date; label: string; titles: string[] }> = [];
  const perDay = Math.ceil(modules.length / days);
  for (let d = 1; d <= days; d++) {
    const slice = modules.slice((d - 1) * perDay, d * perDay);
    if (slice.length === 0) break;
    const date = new Date();
    date.setDate(date.getDate() + d);
    plan.push({
      date,
      label: d === days ? `Day ${d} — test day` : `Day ${d}`,
      titles: slice.map((m) => `Module ${m.moduleNumber}: ${m.title}`),
    });
  }

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-sm font-bold tracking-tight text-ink-900">
        <CalendarDays className="h-4 w-4 text-brand-600" /> Your study plan
      </p>
      <p className="mt-1 text-xs font-medium text-ink-400">
        {modules.length} module{modules.length === 1 ? "" : "s"} spread across{" "}
        {days} day{days === 1 ? "" : "s"} until your test ({testTiming}).
        {hoursLabel
          ? ` Built for a ${hoursLabel}${
              minutesPerDay !== null ? ` — about ${minutesPerDay} min a day` : ""
            }.`
          : ""}
      </p>
      <ol className="mt-3 space-y-2">
        {plan.map((day) => (
          <li key={day.label} className="flex gap-3 text-sm leading-relaxed">
            <span className="w-36 shrink-0 font-bold text-ink-900">
              {day.label}
              <span className="block text-xs font-medium text-ink-400">
                {formatDay(day.date)}
              </span>
            </span>
            <span className="text-ink-600">
              {day.label.startsWith("Day 1") && priorityTitles.length > 0 && (
                <span className="mb-1 block rounded-lg bg-amber-50 px-2 py-1 font-semibold text-amber-800">
                  Start with what&apos;s still confusing:{" "}
                  {priorityTitles.join(" · ")}
                </span>
              )}
              {day.titles.join(" · ")}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
