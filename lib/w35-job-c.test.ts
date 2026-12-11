/**
 * Tests for Wave 35 Job C — Confessions poll shared totals.
 *
 * The Dec 10 re-test: migration 0056 was live and signup75's vote
 * wrote a class_poll_votes row, yet the poll still said "Votes on
 * this device only", signup76 on the same device was blocked with
 * "You already voted", and totals did not aggregate. These tests
 * pin the pure logic behind the fix in lib/classPoll.ts:
 *  - shared totals parse/aggregate across accounts, empty counts
 *    are a shared success, fallback only on actual failure;
 *  - the device-only copy appears only in the fallback status;
 *  - the voted-flag key is per account (signed in) / per device
 *    (signed out), so a second account is never blocked;
 *  - the vote request body carries no account id (anonymity);
 *  - long periods get a stable key the table accepts instead of
 *    failing every request.
 *
 * Run: npx tsx lib/w35-job-c.test.ts
 * (Plain node:assert.)
 */
import assert from "node:assert";
import {
  cleanPollCounts,
  countsFromRows,
  legacyPollStorageKey,
  mergePollTopics,
  parseSharedPollCounts,
  pollCountFor,
  pollPeriodKey,
  pollStatusCopy,
  pollStorageKey,
  pollVoteRequestBody,
  totalVotes,
  POLL_PERIOD_MAX_LENGTH,
} from "./classPoll";

// --- Shared totals aggregation parsing ------------------------------------

// Two accounts' votes, counted from rows, aggregate into one total.
assert.deepStrictEqual(
  countsFromRows([
    { topic: "Cell Division" }, // signup75
    { topic: "Cell Division" }, // signup76, same device, own account
    { topic: "Photosynthesis" },
  ]),
  { "Cell Division": 2, Photosynthesis: 1 },
);

// A successful GET parses to the aggregated counts.
assert.deepStrictEqual(
  parseSharedPollCounts(true, {
    ok: true,
    counts: { "Cell Division": 2, Photosynthesis: 1 },
  }),
  { "Cell Division": 2, Photosynthesis: 1 },
);

// Empty counts = shared poll nobody voted in yet — NOT a fallback.
assert.deepStrictEqual(parseSharedPollCounts(true, { ok: true, counts: {} }), {});

// Fallback (null) only when the API actually fails or the payload
// carries no counts object.
assert.strictEqual(parseSharedPollCounts(false, { error: "poll_unavailable" }), null);
assert.strictEqual(parseSharedPollCounts(false, { ok: true, counts: { A: 1 } }), null);
assert.strictEqual(parseSharedPollCounts(true, { ok: true, counts: null }), null);
assert.strictEqual(parseSharedPollCounts(true, null), null);
assert.strictEqual(parseSharedPollCounts(true, "nope"), null);
assert.strictEqual(parseSharedPollCounts(true, { counts: [1, 2] }), null);

// Corrupt values never inflate a total; whitespace variants of a
// topic aggregate instead of splitting.
assert.deepStrictEqual(
  cleanPollCounts({
    " Cell  Division ": 1,
    "Cell Division": 2,
    Photosynthesis: -3,
    Mitochondria: Number.NaN,
    Nucleus: "4",
    "": 5,
  }),
  { "Cell Division": 3 },
);
assert.deepStrictEqual(cleanPollCounts(null), {});
assert.deepStrictEqual(cleanPollCounts([1]), {});

// A topic another student added (custom topic) still lists and
// counts on this device, and duplicates collapse after normalising.
{
  const counts = { "Cell Division": 2, "Hardest: Krebs cycle": 1 };
  const topics = mergePollTopics(
    ["Cell Division", " Cell  Division ", "Photosynthesis"],
    counts,
    "Photosynthesis",
  );
  assert.deepStrictEqual(topics, [
    "Cell Division",
    "Photosynthesis",
    "Hardest: Krebs cycle",
  ]);
  assert.strictEqual(totalVotes(counts), 3);
  assert.strictEqual(pollCountFor(counts, " Cell  Division "), 2);
  assert.strictEqual(pollCountFor(counts, "Photosynthesis"), 0);
}

// --- Fallback copy only on failure -----------------------------------------

assert.strictEqual(
  pollStatusCopy("fallback"),
  "Votes on this device only — shared totals aren't set up yet.",
);
assert.ok(!pollStatusCopy("shared").includes("this device only"));
assert.ok(!pollStatusCopy("loading").includes("this device only"));

// --- Per-account voted key --------------------------------------------------

const period = "guide-Cell Division";
const key75 = pollStorageKey(period, "user-signup75");
const key76 = pollStorageKey(period, "user-signup76");
// Same device, second account: a different key, so signup76 is
// not blocked by signup75's remembered vote.
assert.notStrictEqual(key75, key76);
// Same account + period is stable across mounts.
assert.strictEqual(key75, pollStorageKey(period, "user-signup75"));
// Signed out is per device, and distinct from every account key.
const deviceKey = pollStorageKey(period, null);
assert.strictEqual(deviceKey, pollStorageKey(period, undefined));
assert.strictEqual(deviceKey, pollStorageKey(period, "  "));
assert.notStrictEqual(deviceKey, key75);
// A different poll period is a different vote for the same account.
assert.notStrictEqual(key75, pollStorageKey("guide-Photosynthesis", "user-signup75"));
// The legacy device-wide key is never an account's key.
assert.notStrictEqual(legacyPollStorageKey(period), key75);
assert.notStrictEqual(legacyPollStorageKey(period), deviceKey);

// --- Anonymity: nothing identifying is sent with the vote ------------------

assert.deepStrictEqual(pollVoteRequestBody(period, "Cell Division"), {
  period,
  topic: "Cell Division",
});
assert.deepStrictEqual(
  Object.keys(pollVoteRequestBody(period, "Cell Division")).sort(),
  ["period", "topic"],
);

// --- Period keys the table accepts ------------------------------------------

// Normal periods are unchanged (existing rows keep matching),
// whitespace normalised the same way the route normalises.
assert.strictEqual(pollPeriodKey("guide-Cell Division"), "guide-Cell Division");
assert.strictEqual(pollPeriodKey("  Period  2 — Biology "), "Period 2 — Biology");

// A period longer than the table's 200-char check used to 400
// every GET/POST, pinning the poll in fake "not set up" fallback.
// It now gets a stable key within the limit…
const longA = `guide-${"A".repeat(300)}`;
const longB = `guide-${"A".repeat(299)}B`;
assert.ok(pollPeriodKey(longA).length <= POLL_PERIOD_MAX_LENGTH);
assert.strictEqual(pollPeriodKey(longA), pollPeriodKey(longA));
// …and a long period differing only at the end gets a different
// key, so two such guides never share one poll.
assert.notStrictEqual(pollPeriodKey(longA), pollPeriodKey(longB));
// The storage key and the request body agree on the period key.
assert.ok(pollStorageKey(longA, "user-1").includes(pollPeriodKey(longA)));
assert.strictEqual(
  pollVoteRequestBody(longA, "Cell Division").period,
  pollPeriodKey(longA),
);

console.log("w35-job-c: all assertions passed");
