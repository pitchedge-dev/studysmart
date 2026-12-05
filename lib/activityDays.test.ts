/**
 * Logic tests for lib/activityDays.ts (pure, no React): todayKey,
 * dateKeyOffset, computeTabLockStreak. Pins the Wave 2 extraction
 * directly — lib/activity.test.ts also covers the streak through
 * the re-export, but this file proves the pure module stands alone
 * (server code imports it; a React import here would break the
 * production build, so this file would fail to compile if one
 * crept in).
 *
 * Run: npx tsx --test lib/activityDays.test.ts
 * (Same plain node:assert pattern as the other lib/*.test.ts files.)
 */
import assert from "node:assert";
import {
  computeTabLockStreak,
  dateKeyOffset,
  todayKey,
} from "./activityDays";

function key(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return todayKey(d);
}

// --- todayKey / dateKeyOffset -------------------------------------------

assert.equal(todayKey(), key(0));
assert.equal(dateKeyOffset(0), key(0));
assert.equal(dateKeyOffset(3), key(3));

// --- computeTabLockStreak -------------------------------------------------

assert.equal(computeTabLockStreak({}), 0);

assert.equal(
  computeTabLockStreak({ [key(0)]: { tabLockedSessions: 1 } }),
  1,
  "one locked session today = streak 1"
);

assert.equal(
  computeTabLockStreak({
    [key(0)]: { tabLockedSessions: 2 },
    [key(1)]: { tabLockedSessions: 1 },
    [key(2)]: { tabLockedSessions: 1 },
  }),
  3,
  "three consecutive locked days = streak 3"
);

assert.equal(
  computeTabLockStreak({
    [key(1)]: { tabLockedSessions: 1 },
    [key(2)]: { tabLockedSessions: 1 },
  }),
  2,
  "no locked session today yet: streak measured from yesterday"
);

assert.equal(
  computeTabLockStreak({
    [key(0)]: { tabLockedSessions: 1 },
    [key(1)]: { tabLockedSessions: 0 },
    [key(2)]: { tabLockedSessions: 1 },
  }),
  1,
  "a day with sessions but none locked breaks the streak"
);

assert.equal(
  computeTabLockStreak({
    [key(0)]: { tabLockedSessions: 1 },
    [key(2)]: { tabLockedSessions: 1 },
  }),
  1,
  "a gap day breaks the streak"
);

assert.equal(
  computeTabLockStreak({ [key(0)]: {} }),
  0,
  "missing tabLockedSessions counts as 0, never as locked"
);

console.log("activityDays.test.ts: all assertions passed");
