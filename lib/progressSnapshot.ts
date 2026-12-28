/**
 * Parent/Teacher progress snapshot (Batch 4, A9) — pure types + builder.
 *
 * A snapshot is a shareable, read-only summary of a student's real
 * progress: total coins, streak, questions answered/correct, focus
 * sessions, arena wins, and the concepts they are still weak on.
 * Nothing in it is invented — every number comes from the activity
 * state and error records the dashboard already shows.
 */

import type { ActivityDay } from "./activity";
import { totalQuestions, totalXp } from "./activity";

export type ProgressSnapshot = {
  studentName: string;
  createdAt: string;
  totalXp: number;
  streakDays: number;
  questionsAnswered: number;
  questionsCorrect: number;
  accuracyPct: number | null;
  focusSessions: number;
  arenaWins: number;
  /** Last 7 days: questions + coins per day (for the mini chart). */
  last7Days: Array<{ date: string; questions: number; xp: number }>;
  /** Concepts the student is still weak on (from error records). */
  weakConcepts: string[];
};

export function buildProgressSnapshot(args: {
  studentName: string;
  days: Record<string, ActivityDay>;
  streak: number;
  weakConcepts: string[];
}): ProgressSnapshot {
  const totalQ = totalQuestions(args.days);
  const correct = Object.values(args.days).reduce((n, d) => n + d.questionsCorrect, 0);
  const focusSessions = Object.values(args.days).reduce((n, d) => n + (d.focusSessions ?? 0), 0);
  const arenaWins = Object.values(args.days).reduce((n, d) => n + (d.arenaWins ?? 0), 0);
  const last7Days: ProgressSnapshot["last7Days"] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    last7Days.push({
      date: key,
      questions: args.days[key]?.questionsAnswered ?? 0,
      xp: args.days[key]?.xp ?? 0,
    });
  }
  return {
    studentName: args.studentName,
    createdAt: new Date().toISOString(),
    totalXp: totalXp(args.days),
    streakDays: args.streak,
    questionsAnswered: totalQ,
    questionsCorrect: correct,
    accuracyPct: totalQ > 0 ? Math.round((correct / totalQ) * 100) : null,
    focusSessions,
    arenaWins,
    last7Days,
    weakConcepts: args.weakConcepts.slice(0, 10),
  };
}
