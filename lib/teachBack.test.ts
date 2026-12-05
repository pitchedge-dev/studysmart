/**
 * Logic tests for the Teach-Back score store (lib/teachBack.ts):
 * entry validation, per-concept replacement, capping, latest-pick,
 * and the storage wrappers against a fake in-memory store.
 *
 * Run: npx tsc lib/teachBack.test.ts --outDir /tmp/teachback-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/teachback-test/teachBack.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  appendTeachBackScore,
  isTeachBackScoreEntry,
  latestTeachBackScore,
  loadTeachBackScores,
  MAX_TEACH_BACK_ENTRIES,
  saveTeachBackScore,
  teachBackStorageKeyFor,
  type TeachBackScoreEntry,
} from "./teachBack";

function entry(
  conceptTitle: string,
  score: number,
  recordedAt: string
): TeachBackScoreEntry {
  return { conceptTitle, score, recordedAt };
}

function fakeStorage(): Pick<Storage, "getItem" | "setItem"> & {
  data: Record<string, string>;
} {
  const data: Record<string, string> = {};
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

// --- validation ---------------------------------------------------------
assert.equal(isTeachBackScoreEntry(entry("Photosynthesis", 8, "2026-12-05T10:00:00Z")), true);
assert.equal(isTeachBackScoreEntry(entry("Photosynthesis", 0, "2026-12-05T10:00:00Z")), true);
assert.equal(isTeachBackScoreEntry(entry("Photosynthesis", 10, "2026-12-05T10:00:00Z")), true);
assert.equal(isTeachBackScoreEntry(entry("Photosynthesis", 11, "2026-12-05T10:00:00Z")), false);
assert.equal(isTeachBackScoreEntry(entry("Photosynthesis", -1, "2026-12-05T10:00:00Z")), false);
assert.equal(isTeachBackScoreEntry(entry("Photosynthesis", Number.NaN, "2026-12-05T10:00:00Z")), false);
assert.equal(isTeachBackScoreEntry(entry("", 8, "2026-12-05T10:00:00Z")), false);
assert.equal(isTeachBackScoreEntry(entry("  ", 8, "2026-12-05T10:00:00Z")), false);
assert.equal(isTeachBackScoreEntry({ conceptTitle: "X", score: 8 }), false);
assert.equal(isTeachBackScoreEntry(null), false);
assert.equal(isTeachBackScoreEntry("nope"), false);

// --- append: newest first, one entry per concept -----------------------
const first = appendTeachBackScore([], entry("Mitosis", 6, "2026-12-05T10:00:00Z"));
assert.equal(first.length, 1);
const regraded = appendTeachBackScore(
  first,
  entry("mitosis", 9, "2026-12-05T11:00:00Z")
);
assert.equal(regraded.length, 1, "re-grade replaces the older score for the same concept");
assert.equal(regraded[0].score, 9);
const two = appendTeachBackScore(
  regraded,
  entry("Photosynthesis", 7, "2026-12-05T12:00:00Z")
);
assert.equal(two.length, 2);
assert.equal(two[0].conceptTitle, "Photosynthesis", "newest first");
assert.equal(two[1].conceptTitle, "mitosis");

// Invalid entries never enter the list.
assert.deepEqual(
  appendTeachBackScore(two, entry("Bad", 42, "2026-12-05T12:00:00Z")),
  two
);

// --- cap ----------------------------------------------------------------
let many: TeachBackScoreEntry[] = [];
for (let i = 0; i < MAX_TEACH_BACK_ENTRIES + 10; i++) {
  many = appendTeachBackScore(many, entry(`Concept ${i}`, 5, `2026-12-05T${String(i % 24).padStart(2, "0")}:00:00Z`));
}
assert.equal(many.length, MAX_TEACH_BACK_ENTRIES);
assert.equal(many[0].conceptTitle, `Concept ${MAX_TEACH_BACK_ENTRIES + 9}`);

// --- latest -------------------------------------------------------------
assert.equal(latestTeachBackScore([]), null);
assert.equal(
  latestTeachBackScore([entry("A", 4, "2026-12-05T09:00:00Z"), entry("B", 9, "2026-12-05T10:00:00Z")])?.conceptTitle,
  "B"
);
assert.equal(
  latestTeachBackScore([
    entry("A", 4, "2026-12-05T09:00:00Z"),
    { conceptTitle: "Bogus", score: 99, recordedAt: "2026-12-05T23:00:00Z" },
  ])?.conceptTitle,
  "A",
  "invalid entries are ignored when picking the latest"
);

// --- storage key --------------------------------------------------------
assert.equal(teachBackStorageKeyFor("user-123"), "studysmart-teach-back:v1:user-123");
assert.equal(teachBackStorageKeyFor(null), "studysmart-teach-back:v1:anon");
assert.equal(
  teachBackStorageKeyFor("weird/id?x=1"),
  "studysmart-teach-back:v1:weirdidx1",
  "unsafe characters are stripped from the key"
);

// --- storage wrappers (fake store) --------------------------------------
const store = fakeStorage();
assert.deepEqual(loadTeachBackScores("u1", store), []);
const saved = saveTeachBackScore("u1", entry("Mitosis", 8, "2026-12-05T10:00:00Z"), store);
assert.equal(saved.length, 1);
assert.deepEqual(loadTeachBackScores("u1", store), saved);
saveTeachBackScore("u1", entry("Mitosis", 9, "2026-12-05T11:00:00Z"), store);
assert.equal(loadTeachBackScores("u1", store).length, 1);
assert.equal(loadTeachBackScores("u1", store)[0].score, 9);
// Another account's store is separate.
assert.deepEqual(loadTeachBackScores("u2", store), []);
// Corrupt JSON degrades to an empty list, never throws.
store.setItem(teachBackStorageKeyFor("u1"), "{not json");
assert.deepEqual(loadTeachBackScores("u1", store), []);

console.log("teachBack.test.ts: all assertions passed");
