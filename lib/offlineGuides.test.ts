/** Wave 84 offline cache manifest logic. Run: npx tsx lib/offlineGuides.test.ts */
import assert from "node:assert";
import {
  buildOfflineEntry,
  estimateBytes,
  extractFlashcards,
  extractQuiz,
  formatOfflineBytes,
  guideMarkdown,
  isOfflineGuideEntry,
  offlineManifest,
  pruneRecentIds,
  sortOfflineEntries,
  RECENT_CAP,
} from "./offlineGuides";

const guide = {
  guideTitle: "Cells",
  studyGuide: "# Cells\nMitochondria make energy.",
  keyTerms: [
    { term: "Mitochondria", definition: "Makes energy" },
    { term: 42, definition: "bad" },
    "junk",
  ],
  quiz: [
    { question: "What makes energy?", correctAnswer: "Mitochondria", explanation: "ATP" },
    { question: "No answer" },
  ],
};

const a = buildOfflineEntry({ id: "a", title: "Cells", topic: "Cells", guide, source: "explicit", now: 1000 });
assert.equal(a.source, "explicit");
assert.equal(a.savedAt, 1000);
assert.ok(a.bytes > 0);
assert.ok(isOfflineGuideEntry(a));
assert.equal(isOfflineGuideEntry({ id: "x" }), false);
assert.equal(isOfflineGuideEntry(null), false);

// Explicit save is never downgraded by a later auto-cache open.
const reopened = buildOfflineEntry({ id: "a", title: "Cells", topic: "Cells", guide, source: "recent", now: 2000, existing: a });
assert.equal(reopened.source, "explicit");
assert.equal(reopened.savedAt, 1000);
assert.equal(reopened.lastOpenedAt, 2000);

assert.equal(estimateBytes({ x: "abc" }) > 0, true);
assert.equal(formatOfflineBytes(0), "0 B");
assert.equal(formatOfflineBytes(512), "512 B");
assert.equal(formatOfflineBytes(2048), "2.0 KB");
assert.equal(formatOfflineBytes(3 * 1024 * 1024), "3.0 MB");

const manifest = offlineManifest([a, { ...a, id: "b", source: "recent" as const }]);
assert.deepEqual(
  { count: manifest.count, explicit: manifest.explicitCount, recent: manifest.recentCount },
  { count: 2, explicit: 1, recent: 1 },
);
assert.equal(manifest.totalBytes, a.bytes * 2);
assert.equal(offlineManifest([]).totalBytes, 0);

// Pruning: only newest RECENT_CAP recents stay, explicit untouched.
const many = Array.from({ length: RECENT_CAP + 5 }, (_, i) =>
  buildOfflineEntry({ id: `r${i}`, title: `T${i}`, topic: `T${i}`, guide, source: "recent", now: i }),
);
const evict = pruneRecentIds([a, ...many]);
assert.equal(evict.length, 5);
assert.ok(!evict.includes("a"));
assert.ok(evict.includes("r0") && evict.includes("r4"));
assert.equal(pruneRecentIds([a]), [].length);

assert.equal(sortOfflineEntries([a, reopened])[0].id, "a");
assert.deepEqual(extractFlashcards(guide), [{ term: "Mitochondria", definition: "Makes energy" }]);
assert.deepEqual(extractFlashcards({}), []);
assert.equal(extractQuiz({ guide, quiz: null }).length, 1);
assert.equal(extractQuiz({ guide: {}, quiz: [{ question: "Q", correctAnswer: "A" }] })[0].explanation, "");
assert.deepEqual(extractQuiz({ guide: {}, quiz: null }), []);
assert.equal(guideMarkdown(guide).startsWith("# Cells"), true);
assert.equal(guideMarkdown({}), "");

console.log("offlineGuides: all assertions passed");
