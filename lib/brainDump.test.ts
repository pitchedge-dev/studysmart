/**
 * Logic tests for the Brain Dump grade store (lib/brainDump.ts):
 * entry validation (integer score 0–100), per-guide replacement,
 * capping, latest-pick, and the storage wrappers against a fake
 * in-memory store.
 *
 * Run: npx tsc lib/brainDump.test.ts --outDir /tmp/braindump-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/braindump-test/brainDump.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  appendBrainDumpGrade,
  brainDumpStorageKeyFor,
  isBrainDumpGradeEntry,
  latestBrainDumpGrade,
  loadBrainDumpGrades,
  MAX_BRAIN_DUMP_ENTRIES,
  saveBrainDumpGrade,
  standaloneBrainDumpKey,
  type BrainDumpGradeEntry,
} from "./brainDump";

function entry(
  guideKey: string,
  score: number,
  recordedAt: string,
  guideTitle?: string
): BrainDumpGradeEntry {
  return guideTitle === undefined
    ? { guideKey, score, recordedAt }
    : { guideKey, guideTitle, score, recordedAt };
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
assert.equal(isBrainDumpGradeEntry(entry("g1", 78, "2026-12-05T10:00:00Z", "Photosynthesis")), true);
assert.equal(isBrainDumpGradeEntry(entry("g1", 0, "2026-12-05T10:00:00Z")), true);
assert.equal(isBrainDumpGradeEntry(entry("g1", 100, "2026-12-05T10:00:00Z")), true);
assert.equal(isBrainDumpGradeEntry(entry("g1", 101, "2026-12-05T10:00:00Z")), false);
assert.equal(isBrainDumpGradeEntry(entry("g1", -1, "2026-12-05T10:00:00Z")), false);
assert.equal(isBrainDumpGradeEntry(entry("g1", 78.5, "2026-12-05T10:00:00Z")), false, "non-integer scores are rejected");
assert.equal(isBrainDumpGradeEntry(entry("g1", Number.NaN, "2026-12-05T10:00:00Z")), false);
assert.equal(isBrainDumpGradeEntry(entry("", 78, "2026-12-05T10:00:00Z")), false);
assert.equal(isBrainDumpGradeEntry(entry("  ", 78, "2026-12-05T10:00:00Z")), false);
assert.equal(isBrainDumpGradeEntry(entry("g1", 78, "2026-12-05T10:00:00Z", 42 as unknown as string)), false, "guideTitle must be a string when present");
assert.equal(isBrainDumpGradeEntry({ guideKey: "g1", score: 78 }), false);
assert.equal(isBrainDumpGradeEntry(null), false);
assert.equal(isBrainDumpGradeEntry("nope"), false);

// --- append: newest first, one entry per guide -------------------------
const first = appendBrainDumpGrade([], entry("guide-a", 60, "2026-12-05T10:00:00Z"));
assert.equal(first.length, 1);
const regraded = appendBrainDumpGrade(
  first,
  entry("guide-a", 85, "2026-12-05T11:00:00Z")
);
assert.equal(regraded.length, 1, "re-grade replaces the older score for the same guide");
assert.equal(regraded[0].score, 85);
const two = appendBrainDumpGrade(
  regraded,
  entry("guide-b", 70, "2026-12-05T12:00:00Z")
);
assert.equal(two.length, 2);
assert.equal(two[0].guideKey, "guide-b", "newest first");
assert.equal(two[1].guideKey, "guide-a");

// Invalid entries never enter the list.
assert.deepEqual(
  appendBrainDumpGrade(two, entry("guide-c", 142, "2026-12-05T12:00:00Z")),
  two
);
assert.deepEqual(
  appendBrainDumpGrade(two, entry("guide-c", 55.5, "2026-12-05T12:00:00Z")),
  two,
  "a non-integer score never enters the list"
);

// --- cap ----------------------------------------------------------------
let many: BrainDumpGradeEntry[] = [];
for (let i = 0; i < MAX_BRAIN_DUMP_ENTRIES + 10; i++) {
  many = appendBrainDumpGrade(many, entry(`guide-${i}`, 50, `2026-12-05T${String(i % 24).padStart(2, "0")}:00:00Z`));
}
assert.equal(many.length, MAX_BRAIN_DUMP_ENTRIES);
assert.equal(many[0].guideKey, `guide-${MAX_BRAIN_DUMP_ENTRIES + 9}`);

// --- latest -------------------------------------------------------------
assert.equal(latestBrainDumpGrade([]), null);
assert.equal(
  latestBrainDumpGrade([entry("g1", 40, "2026-12-05T09:00:00Z"), entry("g2", 90, "2026-12-05T10:00:00Z")])?.guideKey,
  "g2"
);
assert.equal(
  latestBrainDumpGrade([
    entry("g1", 40, "2026-12-05T09:00:00Z"),
    { guideKey: "bogus", score: 999, recordedAt: "2026-12-05T23:00:00Z" },
  ])?.guideKey,
  "g1",
  "invalid entries are ignored when picking the latest"
);

// --- storage key --------------------------------------------------------
assert.equal(brainDumpStorageKeyFor("user-123"), "studysmart-brain-dump:v1:user-123");
assert.equal(brainDumpStorageKeyFor(null), "studysmart-brain-dump:v1:anon");
assert.equal(
  brainDumpStorageKeyFor("weird/id?x=1"),
  "studysmart-brain-dump:v1:weirdidx1",
  "unsafe characters are stripped from the key"
);

// --- storage wrappers (fake store) --------------------------------------
const store = fakeStorage();
assert.deepEqual(loadBrainDumpGrades("u1", store), []);
const saved = saveBrainDumpGrade("u1", entry("guide-a", 80, "2026-12-05T10:00:00Z"), store);
assert.equal(saved.length, 1);
assert.deepEqual(loadBrainDumpGrades("u1", store), saved);
saveBrainDumpGrade("u1", entry("guide-a", 92, "2026-12-05T11:00:00Z"), store);
assert.equal(loadBrainDumpGrades("u1", store).length, 1);
assert.equal(loadBrainDumpGrades("u1", store)[0].score, 92);
// Another account's store is separate.
assert.deepEqual(loadBrainDumpGrades("u2", store), []);
// Corrupt JSON degrades to an empty list, never throws.
store.setItem(brainDumpStorageKeyFor("u1"), "{not json");
assert.deepEqual(loadBrainDumpGrades("u1", store), []);

// --- standalone topic key (Wave 112) ------------------------------------
assert.equal(standaloneBrainDumpKey("Cell Biology"), "standalone:cell-biology");
assert.equal(standaloneBrainDumpKey("  Causes of World War I!  "), "standalone:causes-of-world-war-i");
assert.equal(standaloneBrainDumpKey(""), "standalone");
assert.equal(standaloneBrainDumpKey("   "), "standalone");
assert.equal(standaloneBrainDumpKey("!!!"), "standalone");
// Same topic, different typing, same key — earlier dumps are found again.
assert.equal(standaloneBrainDumpKey("cell  biology"), standaloneBrainDumpKey("Cell Biology"));
// Never collides with a real guide key of the same name.
assert.ok(standaloneBrainDumpKey("Photosynthesis").startsWith("standalone:"));

console.log("brainDump.test.ts: all assertions passed");
