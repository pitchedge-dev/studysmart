/**
 * Wave 75 — personal Path tasks derivation + Tasks gating.
 * Run: npx tsx lib/pathTasks.test.ts
 * Sample-shaped real data structures only (GuideErrorRecord /
 * ActivityDay), no network, no DB.
 */
import assert from "node:assert/strict";
import { buildPathTasks, weekStartKey } from "./pathTasks";
import { buildYourPath } from "./yourPath";
import { emptyDay, type ActivityDay } from "./activity";
import type { GuideErrorRecord } from "./errorTracking";
import {
  shouldShowTeacherTasksForUser,
  tasksViewForUser,
} from "./studentPortal";

function rec(p: Partial<GuideErrorRecord>): GuideErrorRecord {
  return {
    conceptTitle: "X",
    moduleTitle: "",
    misses: 0,
    correctStreak: 0,
    totalAttempts: 1,
    ...p,
  };
}
function day(date: string, p: Partial<ActivityDay>): ActivityDay {
  return { ...emptyDay(date), ...p };
}

// 2026-12-26 is a Saturday; its week starts Monday 2026-12-21.
assert.equal(weekStartKey("2026-12-26"), "2026-12-21");
assert.equal(weekStartKey("2026-12-21"), "2026-12-21");
assert.equal(weekStartKey("2026-12-27"), "2026-12-21"); // Sunday

// --- Gating: teacher tasks school-only, personal for all signed-in ---
assert.equal(shouldShowTeacherTasksForUser({ onboardingCompleted: true }), false);
assert.equal(shouldShowTeacherTasksForUser({ onboardingSchoolId: "s1" }), true);
assert.equal(shouldShowTeacherTasksForUser({ hasSchoolMembership: true }), true);
assert.equal(shouldShowTeacherTasksForUser({ schoolMatched: true }), true);
assert.equal(shouldShowTeacherTasksForUser({}), false);
// Individual / family / free: personal yes, teacher never.
assert.deepEqual(tasksViewForUser({ signedIn: true, onboardingCompleted: true }), {
  personal: true,
  teacher: false,
});
assert.deepEqual(tasksViewForUser({ signedIn: true }), {
  personal: true,
  teacher: false,
});
// School-linked: both, clearly separated blocks.
assert.deepEqual(
  tasksViewForUser({ signedIn: true, hasSchoolMembership: true }),
  { personal: true, teacher: true }
);
// Signed out: neither, even with a stale school signal.
assert.deepEqual(
  tasksViewForUser({ signedIn: false, hasSchoolMembership: true }),
  { personal: false, teacher: false }
);

// --- Brand-new student: honest first steps, nothing invented ---
const fresh = buildPathTasks({
  path: buildYourPath([]),
  due: [],
  days: {},
  streak: 0,
  lastGuide: null,
  todayKey: "2026-12-26",
});
assert.ok(fresh.today.some((t) => t.id === "first-guide" && !t.done));
assert.ok(fresh.today.some((t) => t.id === "streak" && !t.done));
assert.equal(fresh.todayDone, 0);
assert.ok(!fresh.today.some((t) => t.title.includes("Review")));

// --- Real progress: due reviews, weak spot, completion from activity ---
const entries = [
  {
    guideKey: "g1",
    record: rec({
      conceptTitle: "Photosynthesis light reactions",
      misses: 3,
      totalAttempts: 5,
    }),
  },
  {
    guideKey: "g1",
    record: rec({
      conceptTitle: "Cellular respiration",
      misses: 1,
      correctStreak: 1,
      totalAttempts: 4,
    }),
  },
  {
    guideKey: "g2",
    record: rec({
      conceptTitle: "Fractions on a number line",
      misses: 0,
      correctStreak: 1,
      totalAttempts: 2,
    }),
  },
];
const plan = buildPathTasks({
  path: buildYourPath(entries),
  due: [
    { conceptTitle: "Photosynthesis light reactions", misses: 3, overdueDays: 2 },
  ],
  days: {
    "2026-12-26": day("2026-12-26", { questionsAnswered: 7, guidesGenerated: 1 }),
    "2026-12-23": day("2026-12-23", { arenaGames: 1, guidesGenerated: 1 }),
    "2026-12-14": day("2026-12-14", { arenaGames: 5 }), // last week: ignored
  },
  streak: 4,
  lastGuide: {
    title: "Photosynthesis",
    guideId: "11111111-1111-4111-8111-111111111111",
    guideKey: null,
    openedAt: "2026-12-25T10:00:00.000Z",
  },
  todayKey: "2026-12-26",
});
const byId = new Map([...plan.today, ...plan.week].map((t) => [t.id, t]));
// Studied today + 7 questions: streak and daily goal really done.
assert.equal(byId.get("streak")?.done, true);
assert.equal(byId.get("daily-goal")?.done, true);
assert.equal(byId.get("daily-goal")?.progressLabel, "5 of 5");
// Due concept is a named review task with the real numbers.
const review = byId.get("review:photosynthesis light reactions");
assert.ok(review && !review.done && review.action.kind === "review");
assert.match(review.why, /Due 2 days ago — missed 3 times/);
// Continue last guide links to the exact guide.
assert.equal(byId.get("continue-guide")?.action.kind, "open-guide");
// Week: arena + 2 guides done from this week's real activity only.
assert.equal(byId.get("week-arena")?.done, true);
assert.equal(byId.get("week-guides")?.done, true);
// Memorize targets a real unmastered concept, not the due one again.
const memorize = plan.week.find((t) => t.id.startsWith("week-memorize:"));
assert.ok(memorize && memorize.action.kind === "memorize");
assert.ok(!memorize.id.includes("photosynthesis"));
// Ring math: done today / total today.
assert.equal(plan.todayDone, plan.today.filter((t) => t.done).length);
assert.equal(plan.todayProgress, plan.todayDone / plan.todayTotal);

// --- No activity today: nothing reads done (no fake completion) ---
const idle = buildPathTasks({
  path: buildYourPath(entries),
  due: [],
  days: { "2026-12-25": day("2026-12-25", { questionsAnswered: 9 }) },
  streak: 3,
  lastGuide: null,
  todayKey: "2026-12-26",
});
assert.equal(idle.todayDone, 0);
assert.match(
  idle.today.find((t) => t.id === "streak")?.title ?? "",
  /Keep your 3-day streak/
);
// Weakest weak spot surfaces when nothing is due.
assert.ok(idle.today.some((t) => t.id.startsWith("weak:")));

console.log("pathTasks.test.ts: all assertions passed");
