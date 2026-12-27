/**
 * Wave 80 — exam countdown plan generation.
 * Run: npx sucrase-node lib/examCountdown.test.ts (or tsx)
 * Pure date/phase logic, no network, no DB.
 */
import assert from "node:assert/strict";
import {
  buildExamDays,
  countdownLabel,
  createExamPlan,
  diffDaysKey,
  examPlanProgress,
  isExamTaskDone,
  parseExamPlan,
  phaseForDay,
} from "./examCountdown";
import { emptyDay, type ActivityDay } from "./activity";

const TODAY = "2026-12-27";

// Past date rejected; today rejected; bad date/topic rejected.
assert.equal(createExamPlan({ subject: "Bio", topic: "Cells", testDate: "2026-12-26" }, TODAY, "id1", "").ok, false);
assert.equal(createExamPlan({ subject: "Bio", topic: "Cells", testDate: TODAY }, TODAY, "id1", "").ok, false);
assert.equal(createExamPlan({ subject: "Bio", topic: "Cells", testDate: "2026-02-30" }, TODAY, "id1", "").ok, false);
assert.equal(createExamPlan({ subject: "Bio", topic: "  ", testDate: "2027-01-05" }, TODAY, "id1", "").ok, false);
assert.equal(createExamPlan({ subject: "Bio", topic: "Cells", testDate: "2027-12-27" }, TODAY, "id1", "").ok, false);

// Tomorrow: one plan day (today), light review with a mock check.
const tomorrow = createExamPlan(
  { subject: "Biology", topic: "Cellular respiration", testDate: "2026-12-28" },
  TODAY, "id-tomorrow", "2026-12-27T08:00:00.000Z"
);
assert.ok(tomorrow.ok);
if (tomorrow.ok) {
  assert.equal(tomorrow.daysUntilTest, 1);
  assert.equal(tomorrow.days.length, 1);
  assert.equal(tomorrow.days[0].dateKey, TODAY);
  assert.equal(tomorrow.days[0].phase, "light-review");
  assert.equal(tomorrow.days[0].daysBeforeTest, 1);
  assert.ok(tomorrow.days[0].tasks.some((t) => t.action.kind === "test"));
  assert.ok(tomorrow.days.every((d) => d.tasks.every((t) => t.action.topic === "Cellular respiration")));
}
assert.equal(countdownLabel(1), "Test tomorrow");
assert.equal(countdownLabel(0), "Test today");
assert.equal(countdownLabel(9), "9 days to test");

// 7 days: phases in order, mock second-to-last, light last.
const week = createExamPlan(
  { subject: "Math", topic: "Quadratic equations", testDate: "2027-01-03" },
  TODAY, "id-week", "2026-12-27T08:00:00.000Z"
);
assert.ok(week.ok);
if (week.ok) {
  assert.equal(week.days.length, 7);
  const phases = week.days.map((d) => d.phase);
  assert.equal(phases[0], "learn");
  assert.equal(phases[5], "mock");
  assert.equal(phases[6], "light-review");
  assert.ok(phases.includes("practice"));
  assert.ok(phases.includes("weak-spots"));
  const order = ["learn", "practice", "weak-spots", "mock", "light-review"];
  const idx = phases.map((p) => order.indexOf(p));
  assert.ok(idx.every((v, i) => i === 0 || v >= idx[i - 1]), `phases out of order: ${phases}`);
  assert.equal(week.days[6].dateKey, "2027-01-02");
}

// 30 days: full span, rest days present, tail intact, no test-day entry.
const month = createExamPlan(
  { subject: "History", topic: "World War II causes", testDate: "2027-01-26" },
  TODAY, "id-month", "2026-12-27T08:00:00.000Z"
);
assert.ok(month.ok);
if (month.ok) {
  assert.equal(month.days.length, 30);
  assert.equal(month.days[0].dateKey, TODAY);
  assert.equal(month.days[29].dateKey, "2027-01-25");
  assert.equal(month.days[28].phase, "mock");
  assert.equal(month.days[29].phase, "light-review");
  assert.ok(month.days.some((d) => d.phase === "rest"));
  assert.ok(month.days.every((d) => d.dateKey < "2027-01-26"));
  // Unique task ids across the plan.
  const ids = month.days.flatMap((d) => d.tasks.map((t) => t.id));
  assert.equal(new Set(ids).size, ids.length);
}

// phaseForDay small-n sanity.
assert.equal(phaseForDay(0, 1), "light-review");
assert.equal(phaseForDay(0, 2), "learn");
assert.equal(phaseForDay(1, 2), "light-review");
assert.equal(phaseForDay(0, 3), "learn");
assert.equal(phaseForDay(1, 3), "mock");
assert.equal(diffDaysKey("2026-12-31", "2027-01-01"), 1);

// Completion: explicit tap, real same-day activity, never future.
assert.ok(week.ok);
if (week.ok) {
  const plan = week.plan;
  const day0 = week.days[0];
  const guideTask = day0.tasks.find((t) => t.action.kind === "make-guide")!;
  const noActivity: Record<string, ActivityDay> = {};
  assert.equal(isExamTaskDone(plan, day0, guideTask, noActivity, TODAY), false);

  const tapped = { ...plan, doneTaskIds: [guideTask.id] };
  assert.equal(isExamTaskDone(tapped, day0, guideTask, noActivity, TODAY), true);

  const studied: Record<string, ActivityDay> = {
    [TODAY]: { ...emptyDay(TODAY), guidesGenerated: 1 },
  };
  assert.equal(isExamTaskDone(plan, day0, guideTask, studied, TODAY), true);

  const futureDay = week.days[3];
  const futureTask = futureDay.tasks[0];
  const futureActivity: Record<string, ActivityDay> = {
    [futureDay.dateKey]: { ...emptyDay(futureDay.dateKey), guidesGenerated: 3, questionsAnswered: 50, arenaGames: 2 },
  };
  assert.equal(isExamTaskDone(plan, futureDay, futureTask, futureActivity, TODAY), false);

  const progress = examPlanProgress(tapped, week.days, noActivity, TODAY);
  assert.equal(progress.done, 1);
  assert.equal(progress.today?.dateKey, TODAY);
  assert.ok(progress.total > 7);
}

// Stored-plan validation.
assert.equal(parseExamPlan(null), null);
assert.equal(parseExamPlan({ id: "x", topic: "Cells", testDate: "nope" }), null);
const parsed = parseExamPlan({
  id: "x", subject: "Bio", topic: "Cells", testDate: "2027-01-05",
  doneTaskIds: ["2026-12-27:0", 42], createdAt: "2026-12-27T00:00:00.000Z",
});
assert.ok(parsed);
assert.deepEqual(parsed?.doneTaskIds, ["2026-12-27:0"]);

// buildExamDays from a past start keeps past days (history), ends day before test.
assert.ok(week.ok);
if (week.ok) {
  const days = buildExamDays(week.plan, "2026-12-27");
  assert.equal(days[days.length - 1].daysBeforeTest, 1);
}

console.log("examCountdown.test.ts: all assertions passed");
