/**
 * Tests for lib/classPoll.ts (Wave 34 Job E).
 *
 * Run: npx tsx lib/classPoll.test.ts
 * (Plain node:assert.)
 */
import assert from "node:assert";
import {
  countsFromRows,
  normalizePollPeriod,
  normalizePollTopic,
  topVotedTopic,
  totalVotes,
} from "./classPoll";

// --- normalizePollPeriod / normalizePollTopic ----------------------------

assert.strictEqual(normalizePollPeriod("  Period 2 — Biology "), "Period 2 — Biology");
assert.strictEqual(normalizePollPeriod("guide-Cell Division"), "guide-Cell Division");
assert.strictEqual(normalizePollPeriod(""), null);
assert.strictEqual(normalizePollPeriod("   "), null);
assert.strictEqual(normalizePollPeriod("x".repeat(201)), null);
assert.strictEqual(normalizePollTopic("  Photosynthesis "), "Photosynthesis");
assert.strictEqual(normalizePollTopic(""), null);
assert.strictEqual(normalizePollTopic("x".repeat(201)), null);

// --- countsFromRows ------------------------------------------------------

assert.deepStrictEqual(
  countsFromRows([
    { topic: "Photosynthesis" },
    { topic: "  Photosynthesis " },
    { topic: "Cell Division" },
  ]),
  { Photosynthesis: 2, "Cell Division": 1 },
);
// Bad rows never count: blank, over-long, non-string, missing.
assert.deepStrictEqual(
  countsFromRows([
    { topic: "" },
    { topic: "   " },
    { topic: "x".repeat(201) },
    { topic: 42 },
    {},
  ]),
  {},
);

// --- totalVotes / topVotedTopic ------------------------------------------

assert.strictEqual(totalVotes({ A: 3, B: 2 }), 5);
assert.strictEqual(totalVotes({}), 0);
assert.strictEqual(
  topVotedTopic({ Photosynthesis: 2, "Cell Division": 5 }, [
    "Photosynthesis",
    "Cell Division",
  ]),
  "Cell Division",
);
// Zero votes: nobody wins.
assert.strictEqual(topVotedTopic({}, ["A", "B"]), null);
assert.strictEqual(topVotedTopic({ A: 0 }, ["A"]), null);
// A stored topic that is no longer on the poll never wins.
assert.strictEqual(
  topVotedTopic({ "Old Topic": 9, A: 1 }, ["A", "B"]),
  "A",
);
// Ties break by topic order (stable, not random).
assert.strictEqual(topVotedTopic({ A: 2, B: 2 }, ["B", "A"]), "B");

console.log("classPoll: all assertions passed");
