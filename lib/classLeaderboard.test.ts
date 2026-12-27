/** Wave 82 class leaderboard logic. Run: npx tsx lib/classLeaderboard.test.ts */
import assert from "node:assert";
import {
  applyOptOut,
  leaderboardDisplayName,
  leaderboardWeekStart,
  rankLeaderboard,
  sameLeaderboardWeek,
  type LeaderboardRow,
} from "./classLeaderboard";

// Privacy: first name + last initial max
assert.equal(leaderboardDisplayName("Maya Chen"), "Maya C.");
assert.equal(leaderboardDisplayName("Aarav Khanna"), "Aarav K.");
assert.equal(leaderboardDisplayName("Sam"), "Sam");
assert.equal(leaderboardDisplayName("  Jo   Van Der Berg "), "Jo B.");
assert.equal(leaderboardDisplayName("kid@example.com"), "Student");
assert.equal(leaderboardDisplayName(""), "Student");
assert.equal(leaderboardDisplayName(null), "Student");

// Weekly reset: Monday start (Dec 27 2026 is a Sunday; Dec 28 Monday)
assert.equal(leaderboardWeekStart(new Date(2026, 11, 27)), "2026-12-21");
assert.equal(leaderboardWeekStart(new Date(2026, 11, 28)), "2026-12-28");
assert.equal(leaderboardWeekStart(new Date(2026, 11, 21)), "2026-12-21");
assert.equal(sameLeaderboardWeek(new Date(2026, 11, 21), new Date(2026, 11, 27)), true);
assert.equal(sameLeaderboardWeek(new Date(2026, 11, 27), new Date(2026, 11, 28)), false);

const row = (p: Partial<LeaderboardRow>): LeaderboardRow => ({
  userId: "u", displayName: "Sam Lee", xp: 0, questionsCorrect: 0,
  studyDays: 0, isYou: false, ...p,
});

// Ranking: XP first, then correct, then days; shared ranks on ties
const ranked = rankLeaderboard([
  row({ userId: "a", displayName: "Ana Ruiz", xp: 100, questionsCorrect: 9, studyDays: 3 }),
  row({ userId: "b", displayName: "Ben Ortiz", xp: 150, questionsCorrect: 5, studyDays: 2 }),
  row({ userId: "c", displayName: "Cyd Park", xp: 100, questionsCorrect: 9, studyDays: 3 }),
  row({ userId: "d", displayName: "Dee Fox", xp: 100, questionsCorrect: 12, studyDays: 1 }),
]);
assert.deepEqual(ranked.map((r) => r.userId), ["b", "d", "a", "c"]);
assert.deepEqual(ranked.map((r) => r.rank), [1, 2, 3, 3]);
assert.equal(ranked[0].displayName, "Ben O.");

// Garbage numbers clamp; study days cap at 7
const clamped = rankLeaderboard([
  row({ userId: "x", xp: -50, questionsCorrect: Number.NaN, studyDays: 99 }),
]);
assert.equal(clamped[0].xp, 0);
assert.equal(clamped[0].questionsCorrect, 0);
assert.equal(clamped[0].studyDays, 7);

// Opt-out removes instantly
const after = applyOptOut(ranked, "b");
assert.deepEqual(after.map((r) => r.userId), ["d", "a", "c"]);
assert.equal(applyOptOut(ranked, "nobody").length, 4);

console.log("classLeaderboard: all assertions passed");
