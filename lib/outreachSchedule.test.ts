/**
 * Logic tests for outreach scheduling (lib/outreachSchedule.ts).
 *
 * Run: npx tsc lib/outreachSchedule.test.ts --outDir /tmp/outreach-sched-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/outreach-sched-test/outreachSchedule.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.
 *  Relative imports only — the @/ alias does not resolve when a test
 *  file is compiled standalone.)
 *
 * Date facts used below were checked with `date -d` on this machine:
 * 2026-12-05 is a Saturday, 2026-12-07 a Monday, 2026-12-11 a Friday,
 * 2026-12-14 a Monday; 7:30 AM EST is 12:30 UTC in December.
 */
import assert from "node:assert";
import {
  daysUntilStep,
  localParts,
  nextStepSlot,
  nextWeekday730,
  remainingDailyCap,
  staggerMinutes,
  zonedTimeToUtc,
  isWeekdayLocal,
} from "./outreachSchedule";

const NY = "America/New_York";

// Local parts: 2026-12-05 12:30 UTC is Saturday 07:30 in New York.
const satParts = localParts(new Date("2026-12-05T12:30:00Z"), NY);
assert.equal(satParts.hour, 7);
assert.equal(satParts.minute, 30);
assert.equal(satParts.weekday, 6);
assert.equal(isWeekdayLocal(new Date("2026-12-05T12:30:00Z"), NY), false);
assert.equal(isWeekdayLocal(new Date("2026-12-07T12:30:00Z"), NY), true);

// Round-trip: 7:30 AM on Monday 2026-12-07 in New York is 12:30 UTC.
assert.equal(
  zonedTimeToUtc(2026, 11, 7, 7, 30, NY).toISOString(),
  "2026-12-07T12:30:00.000Z"
);
// And the same wall time in Los Angeles is 15:30 UTC.
assert.equal(
  zonedTimeToUtc(2026, 11, 7, 7, 30, "America/Los_Angeles").toISOString(),
  "2026-12-07T15:30:00.000Z"
);

// Next 7:30 slot: from Saturday 07:30 local → Monday 07:30 (weekend skipped).
assert.equal(
  nextWeekday730(new Date("2026-12-05T12:30:00Z"), NY).toISOString(),
  "2026-12-07T12:30:00.000Z"
);
// From Monday 07:00 local → the same morning's 07:30.
assert.equal(
  nextWeekday730(new Date("2026-12-07T12:00:00Z"), NY).toISOString(),
  "2026-12-07T12:30:00.000Z"
);
// From Monday 08:00 local (past 07:30) → Tuesday 07:30.
assert.equal(
  nextWeekday730(new Date("2026-12-07T13:00:00Z"), NY).toISOString(),
  "2026-12-08T12:30:00.000Z"
);
// From Friday 08:00 local → Monday 07:30 (weekend skipped).
assert.equal(
  nextWeekday730(new Date("2026-12-11T13:00:00Z"), NY).toISOString(),
  "2026-12-14T12:30:00.000Z"
);

// Step slots: Monday + 4 days = Friday 07:30.
assert.equal(
  nextStepSlot(new Date("2026-12-07T12:30:00Z"), 4, NY).toISOString(),
  "2026-12-11T12:30:00.000Z"
);
// Wednesday + 4 days lands on Sunday → pushed to Monday 07:30.
assert.equal(
  nextStepSlot(new Date("2026-12-09T12:30:00Z"), 4, NY).toISOString(),
  "2026-12-14T12:30:00.000Z"
);
// Friday + 5 days = Wednesday 07:30.
assert.equal(
  nextStepSlot(new Date("2026-12-11T12:30:00Z"), 5, NY).toISOString(),
  "2026-12-16T12:30:00.000Z"
);

// Drip gaps (Wave 43 Job U owner dates): Day-4 bump is step-1 + 3
// (Tue Jan 12 2027 -> Fri Jan 15), Day-9 final is step-2 + 6
// (Fri Jan 15 -> Thu Jan 21).
assert.equal(daysUntilStep(2), 3);
assert.equal(daysUntilStep(3), 6);

// Pacing: 4 minutes per already-scheduled slot inside the 3-hour window.
const base = new Date("2026-12-07T12:30:00Z");
assert.equal(staggerMinutes([], base), 0);
assert.equal(
  staggerMinutes(
    [new Date("2026-12-07T12:30:00Z"), new Date("2026-12-07T13:30:00Z")],
    base
  ),
  8
);
assert.equal(staggerMinutes([new Date("2026-12-07T11:30:00Z")], base), 0);
assert.equal(staggerMinutes([new Date("2026-12-07T15:30:00Z")], base), 0);

// Daily cap: 45/day, never negative.
assert.equal(remainingDailyCap(0), 45);
assert.equal(remainingDailyCap(40), 5);
assert.equal(remainingDailyCap(45), 0);
assert.equal(remainingDailyCap(50), 0);
assert.equal(remainingDailyCap(40, 50), 10);

console.log("lib/outreachSchedule.test.ts: all assertions passed");
