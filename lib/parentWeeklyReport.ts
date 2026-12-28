/**
 * Wave 65 — Parent weekly report (Sunday summary).
 *
 * Aggregation + email rendering, pure and testable. Every number is
 * derived from rows the caller actually loaded (study_activity,
 * study_guides, arena_scores, guide_errors); a field with no data is
 * null / empty and the renderers omit it or show "—". Nothing is
 * estimated or invented.
 *
 * Sending is OFF until a sender email exists (Aarav will name the
 * from-address after buying the domain email). The API queues the
 * rendered HTML/text as a draft row (migration 0092); when a sender
 * is configured, a worker drains status='queued' rows. See
 * app/api/family/weekly-report/route.ts.
 */
import {
  summarizeWeek,
  streakFromRows,
  weekWindow,
  type ActivityDayRow,
} from "./familyPortal";
import { autoClassifySubject } from "./subjectClassifier";

export type WeeklyGuideRow = {
  topic: string | null;
  kind: string | null;
  subject_tag: string | null;
  created_at: string;
};

export type WeeklyArenaRow = {
  topic: string | null;
  correct: number | null;
  answered: number | null;
  played_at: string;
};

export type WeeklyErrorRow = {
  guide_key: string;
  concept_title: string;
  module_title: string | null;
  misses: number | null;
  correct_streak: number | null;
  total_attempts: number | null;
  updated_at?: string | null;
};

export type SubjectMastery = {
  subject: string;
  mastered: number;
  learning: number;
  weak: number;
  total: number;
  /** mastered / total, 0..1 */
  progress: number;
};

export type ParentWeeklyReport = {
  childName: string;
  /** Monday..Sunday of the report week (local YYYY-MM-DD). */
  weekStart: string;
  weekEnd: string;
  weekLabel: string;
  streak: number;
  activeDays: number;
  questionsAnswered: number;
  questionsCorrect: number;
  accuracyPercent: number | null;
  guidesMade: number;
  gamesMade: number;
  arenaGames: number;
  arenaWins: number;
  xp: number;
  conceptsMastered: number;
  /** Topics of guides/games created this week, newest first, deduped. */
  topicsStudied: string[];
  subjectsStudied: string[];
  masteryBySubject: SubjectMastery[];
  /** Weakest concepts (most misses, not mastered), max 5. */
  weakTopics: Array<{ concept: string; subject: string; misses: number }>;
  /** True when the week has no recorded activity at all. */
  quietWeek: boolean;
};

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export function weekLabel(startKey: string, endKey: string): string {
  const fmt = (k: string) => {
    const [, m, d] = k.split("-").map(Number);
    return `${MONTHS[(m ?? 1) - 1]} ${d}`;
  };
  return `${fmt(startKey)} – ${fmt(endKey)}`;
}

function inWeek(iso: string, startKey: string, endKey: string): boolean {
  const day = String(iso ?? "").slice(0, 10);
  return day >= startKey && day <= endKey;
}

export function buildParentWeeklyReport(input: {
  childName: string;
  activityRows: ActivityDayRow[];
  guideRows: WeeklyGuideRow[];
  arenaRows: WeeklyArenaRow[];
  errorRows: WeeklyErrorRow[];
  now?: Date;
}): ParentWeeklyReport {
  const now = input.now ?? new Date();
  const { startKey, endKey } = weekWindow(now);
  const week = summarizeWeek(input.activityRows, now);
  const streak = streakFromRows(input.activityRows, now);

  const weekGuides = input.guideRows.filter((g) =>
    inWeek(g.created_at, startKey, endKey)
  );
  const guidesMade = weekGuides.filter((g) => g.kind !== "game").length;
  const gamesMade = weekGuides.filter((g) => g.kind === "game").length;

  const topicsStudied: string[] = [];
  const subjectsStudied: string[] = [];
  for (const g of weekGuides) {
    const topic = (g.topic ?? "").trim().split("\n")[0]?.slice(0, 80);
    if (topic && !topicsStudied.includes(topic)) topicsStudied.push(topic);
    const subject = (g.subject_tag ?? "").trim();
    if (subject && !subjectsStudied.includes(subject))
      subjectsStudied.push(subject);
  }

  const weekArena = input.arenaRows.filter((a) =>
    inWeek(a.played_at, startKey, endKey)
  );
  const arenaWins = weekArena.filter((a) => {
    const answered = Number(a.answered) || 0;
    const correct = Number(a.correct) || 0;
    return answered > 0 && correct / answered >= 0.7;
  }).length;

  // Mastery by subject + weak topics from real answer records
  // (all-time concepts; same status rule as Your Path: mastered =
  // 2+ correct in a row, weak = missed and not yet mastered).
  // Kept self-contained: lib/yourPath pulls in React hooks via
  // errorTracking, which must not enter this server route.
  const byConcept = new Map<string, WeeklyErrorRow>();
  for (const r of input.errorRows) {
    if (!r.concept_title?.trim() || (Number(r.total_attempts) || 0) <= 0)
      continue;
    const key = r.concept_title.trim().toLowerCase();
    const prev = byConcept.get(key);
    if (
      !prev ||
      (Number(r.total_attempts) || 0) > (Number(prev.total_attempts) || 0)
    )
      byConcept.set(key, r);
  }
  const laneMap = new Map<string, SubjectMastery>();
  const weakAll: Array<{ concept: string; subject: string; misses: number }> =
    [];
  for (const r of byConcept.values()) {
    const subject = autoClassifySubject({
      title: `${r.concept_title} ${r.module_title ?? ""}`,
    }).subject_tag as string;
    const lane =
      laneMap.get(subject) ??
      { subject, mastered: 0, learning: 0, weak: 0, total: 0, progress: 0 };
    const misses = Number(r.misses) || 0;
    const streak = Number(r.correct_streak) || 0;
    lane.total += 1;
    if (streak >= 2) lane.mastered += 1;
    else if (misses > 0) {
      lane.weak += 1;
      weakAll.push({ concept: r.concept_title, subject, misses });
    } else lane.learning += 1;
    lane.progress = lane.total ? lane.mastered / lane.total : 0;
    laneMap.set(subject, lane);
  }
  const masteryBySubject = [...laneMap.values()].sort(
    (a, b) => b.total - a.total
  );
  const weakTopics = weakAll.sort((a, b) => b.misses - a.misses).slice(0, 5);

  return {
    childName: input.childName || "Your child",
    weekStart: startKey,
    weekEnd: endKey,
    weekLabel: weekLabel(startKey, endKey),
    streak,
    activeDays: week.activeDays,
    questionsAnswered: week.questionsAnswered,
    questionsCorrect: week.questionsCorrect,
    accuracyPercent: week.avgScorePercent,
    guidesMade,
    gamesMade,
    arenaGames: Math.max(week.arenaGames, weekArena.length),
    arenaWins,
    xp: week.xp,
    conceptsMastered: week.conceptsMastered,
    topicsStudied: topicsStudied.slice(0, 8),
    subjectsStudied,
    masteryBySubject,
    weakTopics,
    quietWeek:
      week.activeDays === 0 && weekGuides.length === 0 && weekArena.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Email rendering (queued as draft; sending off until sender exists)
// ---------------------------------------------------------------------------

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function weeklyReportSubject(r: ParentWeeklyReport): string {
  return r.quietWeek
    ? `${r.childName}'s StudySMART week (${r.weekLabel})`
    : `${r.childName} studied ${r.activeDays} day${r.activeDays === 1 ? "" : "s"} this week — StudySMART summary`;
}

export function renderWeeklyReportText(r: ParentWeeklyReport): string {
  const lines: string[] = [
    `StudySMART — ${r.childName}'s week (${r.weekLabel})`,
    "",
  ];
  if (r.quietWeek) {
    lines.push(
      `No study activity was recorded for ${r.childName} this week. A short session counts — even one guide keeps the streak alive.`
    );
  } else {
    lines.push(
      `Active days: ${r.activeDays} of 7 · Streak: ${r.streak} day${r.streak === 1 ? "" : "s"}`,
      `Questions answered: ${r.questionsAnswered}` +
        (r.accuracyPercent !== null
          ? ` (${r.accuracyPercent}% correct)`
          : ""),
      `Study guides made: ${r.guidesMade} · Battle Arena games: ${r.arenaGames}` +
        (r.arenaWins ? ` (${r.arenaWins} won)` : ""),
      `coins earned: ${r.xp}`
    );
    if (r.topicsStudied.length)
      lines.push("", "Studied this week:", ...r.topicsStudied.map((t) => `  • ${t}`));
    if (r.masteryBySubject.length) {
      lines.push("", "Mastery by subject:");
      for (const m of r.masteryBySubject)
        lines.push(
          `  • ${m.subject}: ${m.mastered}/${m.total} concepts mastered`
        );
    }
    if (r.weakTopics.length) {
      lines.push("", "Worth another look:");
      for (const w of r.weakTopics)
        lines.push(`  • ${w.concept} (${w.subject})`);
    }
  }
  lines.push(
    "",
    "Built only from recorded StudySMART activity — the same progress your child sees in My Progress.",
    "Open the Parent Portal: https://studysmart-tau.vercel.app/parent-portal"
  );
  return lines.join("\n");
}

export function renderWeeklyReportHtml(r: ParentWeeklyReport): string {
  const stat = (label: string, value: string) =>
    `<td style="padding:6px"><div style="background:#f5f3ff;border-radius:12px;padding:12px;text-align:center"><div style="font-size:22px;font-weight:800;color:#1e1b4b">${escapeHtml(value)}</div><div style="font-size:11px;font-weight:700;color:#6d28d9;text-transform:uppercase;letter-spacing:.04em">${escapeHtml(label)}</div></div></td>`;
  const body = r.quietWeek
    ? `<p style="color:#374151;line-height:1.6">No study activity was recorded for ${escapeHtml(r.childName)} this week. A short session counts — even one guide keeps the streak alive.</p>`
    : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        ${stat("Active days", `${r.activeDays}/7`)}
        ${stat("Streak", `${r.streak}d`)}
        ${stat("Questions", String(r.questionsAnswered))}
        ${stat("Accuracy", r.accuracyPercent === null ? "—" : `${r.accuracyPercent}%`)}
      </tr><tr>
        ${stat("Guides made", String(r.guidesMade))}
        ${stat("Arena games", String(r.arenaGames))}
        ${stat("Arena wins", String(r.arenaWins))}
        ${stat("coins earned", String(r.xp))}
      </tr></table>
      ${
        r.topicsStudied.length
          ? `<h3 style="color:#1e1b4b;margin:20px 0 8px">Studied this week</h3><ul style="color:#374151;line-height:1.7;margin:0;padding-left:18px">${r.topicsStudied
              .map((t) => `<li>${escapeHtml(t)}</li>`)
              .join("")}</ul>`
          : ""
      }
      ${
        r.masteryBySubject.length
          ? `<h3 style="color:#1e1b4b;margin:20px 0 8px">Mastery by subject</h3>${r.masteryBySubject
              .map(
                (m) =>
                  `<div style="margin:8px 0"><div style="display:flex;justify-content:space-between;color:#374151;font-size:14px"><span>${escapeHtml(m.subject)}</span><span>${m.mastered}/${m.total} mastered</span></div><div style="background:#ede9fe;border-radius:999px;height:10px"><div style="background:#7c3aed;border-radius:999px;height:10px;width:${Math.round(m.progress * 100)}%"></div></div></div>`
              )
              .join("")}`
          : ""
      }
      ${
        r.weakTopics.length
          ? `<h3 style="color:#1e1b4b;margin:20px 0 8px">Worth another look</h3><ul style="color:#374151;line-height:1.7;margin:0;padding-left:18px">${r.weakTopics
              .map(
                (w) =>
                  `<li>${escapeHtml(w.concept)} <span style="color:#9ca3af">(${escapeHtml(w.subject)})</span></li>`
              )
              .join("")}</ul>`
          : ""
      }`;
  return `<!doctype html><html><body style="margin:0;background:#f9fafb;font-family:Arial,Helvetica,sans-serif">
  <div style="max-width:600px;margin:0 auto;padding:24px 16px">
    <div style="background:linear-gradient(135deg,#6d28d9,#4f46e5);border-radius:20px 20px 0 0;padding:24px;color:#fff">
      <div style="font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;opacity:.85">StudySMART · Parent weekly report</div>
      <h1 style="margin:8px 0 4px;font-size:26px">${escapeHtml(r.childName)}'s week</h1>
      <div style="opacity:.9">${escapeHtml(r.weekLabel)}</div>
    </div>
    <div style="background:#fff;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 20px 20px;padding:24px">
      ${body}
      <p style="margin:24px 0 0"><a href="https://studysmart-tau.vercel.app/parent-portal" style="display:inline-block;background:#6d28d9;color:#fff;font-weight:700;text-decoration:none;padding:12px 20px;border-radius:12px">Open the Parent Portal</a></p>
      <p style="color:#9ca3af;font-size:12px;line-height:1.6;margin:20px 0 0">Built only from recorded StudySMART activity — the same progress your child sees in My Progress. Nothing here is estimated.</p>
    </div>
  </div></body></html>`;
}
