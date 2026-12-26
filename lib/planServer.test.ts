/**
 * Tests for server-side Free-plan enforcement (Dec 5, plans job):
 *  - lib/planServer.ts — plan resolution, usage windows, limit checks
 *    (under / at / over the limit for each kind), school-member
 *    exemption, weekly reset (guides/arenas) and daily reset
 *    (homework), honest limit messages.
 * Run: npx tsc lib/planServer.test.ts --outDir /tmp/planServer-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && NODE_PATH=$PWD/node_modules node /tmp/planServer-test/planServer.test.js
 * (NODE_PATH because the compiled output lives in /tmp, outside the
 * worktree's node_modules. No test runner in package.json; plain
 * node:assert, no network, no DB.
 * The database-backed helpers — countUsageInWindow, recordUsageEvent,
 * getPlanContext — are NOT covered here: they need the live Supabase
 * tables from migration 0027, so they are covered by the live
 * re-test, not by this file. What IS covered is every decision those
 * helpers make from the rows they read.)
 */
import assert from "node:assert";
import {
  bucketFor,
  dayKeyUTC,
  limitForKind,
  limitMessage,
  resolvePlanFromRows,
  usageAllowed,
  weekKeyUTC,
} from "./planServer";

// --- Buckets: weekly for guides/arenas, daily for homework ------------
assert.strictEqual(weekKeyUTC(new Date("2026-12-05T12:00:00Z")), "2026-W49");
assert.strictEqual(weekKeyUTC(new Date("2026-12-06T23:59:59Z")), "2026-W49");
assert.strictEqual(weekKeyUTC(new Date("2026-12-07T00:00:00Z")), "2026-W50");
assert.strictEqual(dayKeyUTC(new Date("2026-12-05T23:59:59Z")), "2026-12-05");
assert.strictEqual(dayKeyUTC(new Date("2026-12-06T00:00:00Z")), "2026-12-06");
assert.deepStrictEqual(bucketFor("guide"), {
  column: "week_key",
  value: weekKeyUTC(new Date()),
});
assert.deepStrictEqual(bucketFor("arena", new Date("2026-12-05T12:00:00Z")), {
  column: "week_key",
  value: "2026-W49",
});
assert.deepStrictEqual(bucketFor("homework", new Date("2026-12-05T12:00:00Z")), {
  column: "day_key",
  value: "2026-12-05",
});
// Weekly reset: Saturday and Sunday share a week, Monday is a new one.
assert.strictEqual(
  weekKeyUTC(new Date("2026-12-05T12:00:00Z")),
  weekKeyUTC(new Date("2026-12-06T12:00:00Z"))
);
assert.notStrictEqual(
  weekKeyUTC(new Date("2026-12-06T12:00:00Z")),
  weekKeyUTC(new Date("2026-12-07T12:00:00Z"))
);
// Daily reset: homework bucket changes at UTC midnight.
assert.notStrictEqual(
  dayKeyUTC(new Date("2026-12-05T23:59:59Z")),
  dayKeyUTC(new Date("2026-12-06T00:00:00Z"))
);

// --- Limits: under / at / over, for each kind --------------------------
assert.strictEqual(limitForKind("free", "guide"), 2);
assert.strictEqual(limitForKind("free", "homework"), 4);
assert.strictEqual(limitForKind("free", "arena"), 10);
assert.strictEqual(limitForKind("scholar", "guide"), null);
assert.strictEqual(limitForKind("school", "homework"), null);

// Guide (2/week): 0 and 1 allowed, 2 refused, 3 refused.
assert.strictEqual(usageAllowed("free", "guide", 0), true);
assert.strictEqual(usageAllowed("free", "guide", 1), true);
assert.strictEqual(usageAllowed("free", "guide", 2), false);
assert.strictEqual(usageAllowed("free", "guide", 3), false);
// Homework (4/day): 3 allowed, 4 refused.
assert.strictEqual(usageAllowed("free", "homework", 3), true);
assert.strictEqual(usageAllowed("free", "homework", 4), false);
assert.strictEqual(usageAllowed("free", "homework", 9), false);
// Arena (10/week): 9 allowed, 10 refused.
assert.strictEqual(usageAllowed("free", "arena", 9), true);
assert.strictEqual(usageAllowed("free", "arena", 10), false);
// Scholar and school are unlimited at any count.
assert.strictEqual(usageAllowed("scholar", "guide", 100), true);
assert.strictEqual(usageAllowed("scholar", "homework", 100), true);
assert.strictEqual(usageAllowed("scholar", "arena", 100), true);
assert.strictEqual(usageAllowed("school", "guide", 100), true);
assert.strictEqual(usageAllowed("school", "arena", 100), true);

// --- Limit message: honest, names the limit + reset + upgrade ---------
const guideMsg = limitMessage("guide", 2);
assert.match(guideMsg, /2 free study guides/);
assert.match(guideMsg, /this week/);
assert.match(guideMsg, /\$5\.99\/month/);
assert.match(limitMessage("homework", 4), /4 free homework problems/);
assert.match(limitMessage("homework", 4), /today/);
assert.match(limitMessage("arena", 10), /10 free arena games/);
assert.match(limitMessage("arena", 10), /this week/);

// --- Plan resolution -----------------------------------------------------
// Active Scholar wins.
assert.strictEqual(
  resolvePlanFromRows({ plan: "scholar", status: "active" }, []),
  "scholar"
);
// Scholar beats a school membership.
assert.strictEqual(
  resolvePlanFromRows(
    { plan: "scholar", status: "active" },
    [{ schoolSubscriptionStatus: "active" }]
  ),
  "scholar"
);
// Cancelled / past_due Scholar is NOT Scholar.
assert.strictEqual(
  resolvePlanFromRows({ plan: "scholar", status: "cancelled" }, []),
  "free"
);
assert.strictEqual(
  resolvePlanFromRows({ plan: "scholar", status: "past_due" }, []),
  "free"
);
// An active SCHOOL-plan subscription row (granted by the webhook
// after a school license payment) resolves to school — this is how
// the paying account itself gets unlimited access, even before any
// school_memberships row exists for them.
assert.strictEqual(
  resolvePlanFromRows({ plan: "school", status: "active" }, []),
  "school"
);
// A cancelled school subscription reverts cleanly to free (the
// webhook's customer.subscription.deleted path) — unless a school
// membership still exempts.
assert.strictEqual(
  resolvePlanFromRows({ plan: "school", status: "cancelled" }, []),
  "free"
);
assert.strictEqual(
  resolvePlanFromRows(
    { plan: "school", status: "cancelled" },
    [{ schoolSubscriptionStatus: "active" }]
  ),
  "school"
);
// A trialing school subscription is still school (it is paying).
assert.strictEqual(
  resolvePlanFromRows({ plan: "school", status: "trialing" }, []),
  "school"
);
// School membership exempts — active AND pilot both count.
assert.strictEqual(
  resolvePlanFromRows(null, [{ schoolSubscriptionStatus: "active" }]),
  "school"
);
assert.strictEqual(
  resolvePlanFromRows(null, [{ schoolSubscriptionStatus: "pilot" }]),
  "school"
);
// A past_due or cancelled school does NOT exempt.
assert.strictEqual(
  resolvePlanFromRows(null, [{ schoolSubscriptionStatus: "past_due" }]),
  "free"
);
assert.strictEqual(
  resolvePlanFromRows(null, [{ schoolSubscriptionStatus: "cancelled" }]),
  "free"
);
// One good membership among bad ones still exempts.
assert.strictEqual(
  resolvePlanFromRows(null, [
    { schoolSubscriptionStatus: "cancelled" },
    { schoolSubscriptionStatus: "active" },
  ]),
  "school"
);
// No rows at all is free.
assert.strictEqual(resolvePlanFromRows(null, []), "free");
// A null school status (unknown) does not exempt.
assert.strictEqual(
  resolvePlanFromRows(null, [{ schoolSubscriptionStatus: null }]),
  "free"
);

// Wave 62 referral week: trialing Scholar honoured until ends_at,
// free the moment it passes.
const w62now = new Date("2026-12-26T12:00:00Z");
assert.strictEqual(
  resolvePlanFromRows(
    { plan: "scholar", status: "trialing", endsAt: "2027-01-02T12:00:00Z" },
    [], w62now
  ),
  "scholar"
);
assert.strictEqual(
  resolvePlanFromRows(
    { plan: "scholar", status: "trialing", endsAt: "2026-12-20T12:00:00Z" },
    [], w62now
  ),
  "free"
);

console.log("planServer.test.ts: all assertions passed");
