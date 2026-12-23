import assert from "node:assert/strict";
import { buildYourPath, isOpenableGuideKey, pathNodeStatus } from "./yourPath";
import type { GuideErrorRecord } from "./errorTracking";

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

// status rules
assert.equal(pathNodeStatus(rec({ correctStreak: 2, misses: 3 })), "mastered");
assert.equal(pathNodeStatus(rec({ misses: 1, correctStreak: 1 })), "weak");
assert.equal(pathNodeStatus(rec({ misses: 0, correctStreak: 1 })), "learning");

// empty in, empty out — nothing invented
const empty = buildYourPath([]);
assert.equal(empty.totalNodes, 0);
assert.equal(empty.lanes.length, 0);
assert.equal(empty.nextStep, null);

// lanes from real records, dedupe, next = weakest weak
const path = buildYourPath([
  { guideKey: "g1", record: rec({ conceptTitle: "Quadratic equations factoring", misses: 4, totalAttempts: 6 }) },
  { guideKey: "g2", record: rec({ conceptTitle: "Quadratic equations factoring", misses: 1, totalAttempts: 2 }) },
  { guideKey: "g1", record: rec({ conceptTitle: "Slope of a linear function", misses: 0, correctStreak: 3, totalAttempts: 3 }) },
  { guideKey: "g3", record: rec({ conceptTitle: "Photosynthesis in plant cells", misses: 2, totalAttempts: 5 }) },
  { guideKey: "g3", record: rec({ conceptTitle: "Never attempted", totalAttempts: 0 }) },
]);
assert.equal(path.totalNodes, 3, "dedupe + skip unattempted");
assert.equal(path.totalMastered, 1);
assert.equal(path.totalWeak, 2);
assert.equal(path.nextStep?.conceptTitle, "Quadratic equations factoring");
const math = path.lanes.find((l) => l.subject === "Math");
assert.ok(math, "math lane exists");
assert.equal(math!.nodes[0].status, "mastered", "mastered first on path");
assert.equal(math!.nextNode?.conceptTitle, "Quadratic equations factoring");
assert.ok(math!.nextNode?.isNext);
assert.equal(math!.progress, 0.5);

assert.equal(isOpenableGuideKey("ce19065e-d189-4ede-aa4c-997b86663eb6"), true);
assert.equal(isOpenableGuideKey("local-topic-key"), false);

console.log("yourPath.test PASS");
