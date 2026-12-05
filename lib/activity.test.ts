/**
 * Logic tests for the Tab-Lock streak (lib/activity.ts):
 * computeTabLockStreak, totalTabLockedSessions, and the pure
 * focus-session day-mutation (applyFocusSession) that recordFocusSession
 * runs inside the hook.
 *
 * Run: npx tsc lib/activity.test.ts --outDir /tmp/activity-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && NODE_PATH=$PWD/node_modules node /tmp/activity-test/activity.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.
 * NODE_PATH is needed because activity.ts imports react, which only
 * resolves from the worktree's node_modules when the output sits in /tmp.)
 * The hook itself is not unit-tested — no test renderer dependency.)
 */
import assert from "node:assert";
import {
  applyFocusSession,
  computeTabLockStreak,
  emptyDay,
  todayKey,
  totalTabLockedSessions,
  XP_PER_FOCUS_SESSION,
  XP_PER_FOCUS_SESSION_TAB_LOCKED,
  type ActivityDay,
} from "./activity";

function keyOffset(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return todayKey(d);
}

/** A day with `locked` Tab-Lock sessions out of `focus` focus sessions. */
function dayWith(date: string, locked: number, focus?: number): ActivityDay {
  const d = emptyDay(date);
  d.tabLockedSessions = locked;
  d.focusSessions = focus ?? locked;
  return d;
}

// --- computeTabLockStreak -----------------------------------------------
// (a) consecutive locked days ending today.
assert.equal(
  computeTabLockStreak({
    [keyOffset(0)]: dayWith(keyOffset(0), 1),
    [keyOffset(1)]: dayWith(keyOffset(1), 2),
    [keyOffset(2)]: dayWith(keyOffset(2), 1),
  }),
  3,
  "today + yesterday + 2 days ago locked = 3"
);

// (b) today empty but yesterday locked — streak counts from yesterday.
assert.equal(
  computeTabLockStreak({
    [keyOffset(1)]: dayWith(keyOffset(1), 1),
    [keyOffset(2)]: dayWith(keyOffset(2), 1),
  }),
  2,
  "no locked session today yet, yesterday + 2 days ago locked = 2"
);

// (c) a gap day breaks the streak.
assert.equal(
  computeTabLockStreak({
    [keyOffset(0)]: dayWith(keyOffset(0), 1),
    [keyOffset(2)]: dayWith(keyOffset(2), 1),
    [keyOffset(3)]: dayWith(keyOffset(3), 1),
  }),
  1,
  "yesterday empty breaks the run even though older days were locked"
);
assert.equal(
  computeTabLockStreak({
    [keyOffset(0)]: dayWith(keyOffset(0), 1),
    [keyOffset(1)]: dayWith(keyOffset(1), 0, 0),
    [keyOffset(2)]: dayWith(keyOffset(2), 1),
  }),
  1,
  "an explicit empty yesterday breaks the run"
);

// (d) focus sessions without locks do NOT count.
assert.equal(
  computeTabLockStreak({
    [keyOffset(0)]: dayWith(keyOffset(0), 0, 2),
    [keyOffset(1)]: dayWith(keyOffset(1), 0, 1),
  }),
  0,
  "focus sessions with zero locked sessions = no streak"
);
assert.equal(
  computeTabLockStreak({
    [keyOffset(0)]: dayWith(keyOffset(0), 0, 3),
    [keyOffset(1)]: dayWith(keyOffset(1), 1),
    [keyOffset(2)]: dayWith(keyOffset(2), 1),
  }),
  2,
  "an unlocked-only today does not break the streak — it is measured from yesterday"
);
assert.equal(
  computeTabLockStreak({
    [keyOffset(0)]: dayWith(keyOffset(0), 1),
    [keyOffset(1)]: dayWith(keyOffset(1), 0, 2),
    [keyOffset(2)]: dayWith(keyOffset(2), 1),
  }),
  1,
  "an unlocked-only yesterday breaks the streak"
);

// (e) empty days → 0.
assert.equal(computeTabLockStreak({}), 0);
assert.equal(
  computeTabLockStreak({ [keyOffset(0)]: emptyDay(keyOffset(0)) }),
  0,
  "a present-but-empty today is 0, not 1"
);
assert.equal(
  computeTabLockStreak({
    [keyOffset(5)]: dayWith(keyOffset(5), 1),
    [keyOffset(6)]: dayWith(keyOffset(6), 1),
  }),
  0,
  "locked days a week ago with a gap since = 0"
);

// --- totalTabLockedSessions ---------------------------------------------
assert.equal(totalTabLockedSessions({}), 0);
assert.equal(
  totalTabLockedSessions({
    [keyOffset(0)]: dayWith(keyOffset(0), 2),
    [keyOffset(1)]: dayWith(keyOffset(1), 1),
    [keyOffset(2)]: dayWith(keyOffset(2), 0, 4),
  }),
  3,
  "sums locked sessions only, ignoring unlocked focus sessions"
);
// Days saved before the field existed (old localStorage) count as 0.
assert.equal(
  totalTabLockedSessions({
    [keyOffset(0)]: { ...emptyDay(keyOffset(0)), tabLockedSessions: undefined } as unknown as ActivityDay,
  }),
  0
);
assert.equal(
  computeTabLockStreak({
    [keyOffset(0)]: { ...emptyDay(keyOffset(0)), tabLockedSessions: undefined } as unknown as ActivityDay,
  }),
  0,
  "a legacy day without the field never counts as a locked day"
);

// --- applyFocusSession (recordFocusSession's day-mutation) --------------
const unlocked = applyFocusSession(emptyDay(keyOffset(0)), false);
assert.equal(unlocked.focusSessions, 1, "one session either way");
assert.equal(unlocked.tabLockedSessions, 0, "unlocked session adds no lock");
assert.equal(unlocked.xp, XP_PER_FOCUS_SESSION, "+25 XP unlocked");

const locked = applyFocusSession(emptyDay(keyOffset(0)), true);
assert.equal(locked.focusSessions, 1, "one session either way");
assert.equal(locked.tabLockedSessions, 1, "locked session adds one lock");
assert.equal(locked.xp, XP_PER_FOCUS_SESSION_TAB_LOCKED, "+50 XP locked");

// Accumulation on a day that already has sessions.
const mixed = applyFocusSession(applyFocusSession(locked, false), true);
assert.equal(mixed.focusSessions, 3, "three sessions total");
assert.equal(mixed.tabLockedSessions, 2, "two of the three were locked");
assert.equal(
  mixed.xp,
  XP_PER_FOCUS_SESSION_TAB_LOCKED * 2 + XP_PER_FOCUS_SESSION,
  "XP adds per session, +50 locked / +25 unlocked"
);
// The input day is not mutated.
assert.equal(locked.focusSessions, 1);
assert.equal(locked.tabLockedSessions, 1);
assert.equal(locked.xp, XP_PER_FOCUS_SESSION_TAB_LOCKED);

console.log("activity.test.ts: all assertions passed");
