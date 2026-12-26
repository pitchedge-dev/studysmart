import assert from "node:assert/strict";
import {
  buildParentWeeklyReport,
  renderWeeklyReportHtml,
  renderWeeklyReportText,
  weeklyReportSubject,
} from "./parentWeeklyReport";

// Fixed "now": Sunday 2026-12-27 (week Mon 21 – Sun 27 Dec 2026).
const now = new Date(2026, 11, 27, 12, 0, 0);

const report = buildParentWeeklyReport({
  childName: "Anya <script>",
  now,
  activityRows: [
    { activity_date: "2026-12-21", xp: 50, questions_answered: 10, questions_correct: 8, guides_generated: 1, sections_completed: 2, concepts_mastered: 1, arena_games: 1 },
    { activity_date: "2026-12-23", xp: 30, questions_answered: 10, questions_correct: 6, guides_generated: 1, sections_completed: 1, concepts_mastered: 0, arena_games: 0 },
    // Outside the week — must not count toward week totals.
    { activity_date: "2026-12-14", xp: 999, questions_answered: 99, questions_correct: 99, guides_generated: 9, sections_completed: 9, concepts_mastered: 9, arena_games: 9 },
  ],
  guideRows: [
    { topic: "Photosynthesis", kind: "guide", subject_tag: "Science", created_at: "2026-12-22T10:00:00Z" },
    { topic: "Fractions game", kind: "game", subject_tag: "Math", created_at: "2026-12-23T10:00:00Z" },
    { topic: "Old topic", kind: "guide", subject_tag: "Science", created_at: "2026-12-01T10:00:00Z" },
  ],
  arenaRows: [
    { topic: "Photosynthesis", correct: 8, answered: 10, played_at: "2026-12-22T11:00:00Z" },
    { topic: "Fractions", correct: 3, answered: 10, played_at: "2026-12-23T11:00:00Z" },
  ],
  errorRows: [
    { guide_key: "g1", concept_title: "Light reactions", module_title: "Photosynthesis", misses: 0, correct_streak: 3, total_attempts: 4 },
    { guide_key: "g1", concept_title: "Calvin cycle", module_title: "Photosynthesis", misses: 3, correct_streak: 0, total_attempts: 5 },
    { guide_key: "g2", concept_title: "Adding fractions", module_title: "Fractions", misses: 2, correct_streak: 0, total_attempts: 4 },
  ],
});

assert.equal(report.weekStart, "2026-12-21");
assert.equal(report.weekEnd, "2026-12-27");
assert.equal(report.questionsAnswered, 20);
assert.equal(report.accuracyPercent, 70);
assert.equal(report.guidesMade, 1);
assert.equal(report.gamesMade, 1);
assert.deepEqual(report.topicsStudied, ["Photosynthesis", "Fractions game"]);
assert.equal(report.arenaWins, 1);
assert.equal(report.quietWeek, false);
assert.ok(report.masteryBySubject.length >= 1);
assert.ok(report.weakTopics.some((w) => w.concept === "Calvin cycle"));
assert.ok(report.weakTopics[0].misses >= report.weakTopics[report.weakTopics.length - 1].misses);

// Quiet week: no rows at all -> honest empty, no invented numbers.
const quiet = buildParentWeeklyReport({
  childName: "Sam",
  now,
  activityRows: [],
  guideRows: [],
  arenaRows: [],
  errorRows: [],
});
assert.equal(quiet.quietWeek, true);
assert.equal(quiet.accuracyPercent, null);
assert.equal(quiet.questionsAnswered, 0);
assert.match(renderWeeklyReportText(quiet), /No study activity was recorded/);

// HTML escaping + rendering.
const html = renderWeeklyReportHtml(report);
assert.ok(!html.includes("<script>"), "child name must be escaped");
assert.ok(html.includes("Parent weekly report"));
assert.ok(html.includes("Photosynthesis"));
assert.ok(weeklyReportSubject(report).includes("StudySMART"));
assert.match(renderWeeklyReportText(report), /Mastery by subject/);

console.log("parentWeeklyReport.test PASS");
