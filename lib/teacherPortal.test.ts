/**
 * Logic tests for the Dec 5 teacher-portal gap closure (job 3):
 * tracker name lookup, Study Kit bundles, bulk VIP codes, pact
 * member merge / code round-trip, snap-mistake → Autopsy mapping,
 * tracker → gradebook CSV rows.
 * Run: npx tsc lib/teacherPortal.test.ts --outDir /tmp/teacher-portal-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/teacher-portal-test/teacherPortal.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  bulkVipCodes,
  parseVipCode,
  resolveStudentDisplayName,
  studyKitBundleForGuide,
} from "./school";
import {
  mergePactMembers,
  normalizePactCode,
  partnerEntry,
} from "./studyGroups";
import { autopsy, snapMistakesToAttempts } from "./autopsy";
import { buildGradebookCsv, trackerRowsToGradebookRows } from "./gradebook";

// --- Tracker name lookup: truncated id ONLY when no profile exists. ---
const profiles = new Map([
  ["user-aaa", { displayName: "Maya Chen", username: "maya" }],
  ["user-bbb", { displayName: null, username: "jdoe" }],
  ["user-ccc", { displayName: "   ", username: null }],
]);
assert.strictEqual(resolveStudentDisplayName("user-aaa", profiles), "Maya Chen");
assert.strictEqual(resolveStudentDisplayName("user-bbb", profiles), "jdoe");
assert.strictEqual(
  resolveStudentDisplayName("user-ccc", profiles),
  "user-ccc".slice(0, 8) + "…",
  "blank display name falls back to the truncated id"
);
assert.strictEqual(
  resolveStudentDisplayName("user-zzz-12345678", profiles),
  "user-zzz…",
  "no profile at all falls back to the truncated id"
);
assert.strictEqual(
  resolveStudentDisplayName("user-zzz-12345678", new Map()),
  "user-zzz…"
);
assert.strictEqual(
  resolveStudentDisplayName("user-aaa", { "user-aaa": { displayName: "Maya Chen" } }),
  "Maya Chen",
  "plain-record profiles work too"
);

// --- Bulk VIP codes: distinct, redeemable format, capped. ---
const bulk = bulkVipCodes("MENLO", 3);
assert.deepStrictEqual(bulk, ["MENLO01-VIP30", "MENLO02-VIP30", "MENLO03-VIP30"]);
for (const code of bulk) {
  assert.ok(parseVipCode(code), `${code} must parse as a redeemable VIP code`);
}
assert.strictEqual(new Set(bulk).size, bulk.length, "bulk codes are distinct");
assert.strictEqual(bulkVipCodes("MENLO", 0).length, 0);
assert.strictEqual(bulkVipCodes("MENLO", 150).length, 99, "bulk count caps at 99");
assert.strictEqual(
  bulkVipCodes("RIVERSIDE-SCHOOL", 2)[0],
  "RIVERSIDES01-VIP30",
  "prefix is stripped to alphanumerics and truncated to fit the format"
);
const longPrefix = bulkVipCodes("RIVERSIDESCHOOL", 1);
assert.strictEqual(longPrefix.length, 1);
assert.ok(parseVipCode(longPrefix[0]), "long school prefix is truncated to fit the format");

// --- Study Kit bundle: guide + flashcards + quiz, or null with a reason. ---
const goodGuide = {
  id: "g1",
  topic: "Photosynthesis",
  guide: { keyConcepts: [{ term: "ATP" }, { term: "NADPH" }], modules: [{ title: "M1" }] },
  quiz: { questions: [{ question: "Q1" }, { question: "Q2" }] },
};
const good = studyKitBundleForGuide(goodGuide);
assert.ok(good.bundle, "a complete guide builds a bundle");
assert.strictEqual(good.bundle?.guideId, "g1");
assert.strictEqual(good.bundle?.flashcardCount, 2);
assert.strictEqual(good.bundle?.quizQuestionCount, 2);
assert.strictEqual(good.bundle?.taskTitle, "Study Kit: Photosynthesis");
assert.strictEqual(good.missingReason, null);
assert.strictEqual(
  studyKitBundleForGuide({ ...goodGuide, quiz: { questions: [] } }).bundle,
  null,
  "a guide with no quiz cannot claim a practice quiz"
);
assert.strictEqual(
  studyKitBundleForGuide({ ...goodGuide, quiz: { questions: [] } }).missingReason,
  "no practice quiz saved on this guide"
);
assert.strictEqual(
  studyKitBundleForGuide({ ...goodGuide, guide: { modules: [{ title: "M1" }] } }).bundle,
  null,
  "a guide with no key concepts cannot claim flashcards"
);
assert.strictEqual(
  studyKitBundleForGuide({ id: "g2", topic: "Empty", guide: null, quiz: null }).bundle,
  null,
  "a guide with no saved content is not pushable"
);

// --- Pact code round-trip: normalize, merge, partner lookup. ---
assert.strictEqual(normalizePactCode(" ab-12 "), "AB12");
assert.strictEqual(normalizePactCode("k7x2pq"), "K7X2PQ");
const merged = mergePactMembers(
  [{ name: "Sam", doneDates: ["2026-12-04"] }],
  [
    { name: "sam", doneDates: ["2026-12-05"] },
    { name: "Alex", doneDates: ["2026-12-05"] },
  ]
);
assert.strictEqual(merged.length, 2, "same name (any case) merges into one member");
const sam = merged.find((m) => m.name === "Sam");
assert.deepStrictEqual(sam?.doneDates, ["2026-12-04", "2026-12-05"]);
assert.deepStrictEqual(mergePactMembers(merged, merged), merged, "merge is idempotent");
assert.strictEqual(partnerEntry(merged, "Alex")?.name, "Sam");
assert.strictEqual(partnerEntry(merged, "Nobody")?.name, merged[0].name);

// --- Snap mistakes feed Autopsy as wrong attempts (no invented timing). ---
const attempts = snapMistakesToAttempts([
  {
    questionRef: "Q3",
    whatWentWrong: "Used the wrong formula",
    misconception: "Confused area with perimeter",
    confidence: "high",
    detectedAt: "2026-12-05T00:00:00.000Z",
  },
  {
    questionRef: "Q5",
    whatWentWrong: "Sign error",
    misconception: "Dropped the negative",
    confidence: "low",
    detectedAt: "2026-12-05T00:00:00.000Z",
  },
]);
assert.strictEqual(attempts.length, 2);
assert.ok(attempts.every((a) => a.correct === false));
assert.strictEqual(attempts[0].question, "Q3");
const result = autopsy(attempts);
assert.strictEqual(result.totalWrong, 2);
assert.strictEqual(result.topTrap, "none", "two untimed snap mistakes name no trap");

// --- Tracker rows → gradebook CSV: names resolved, music filled, the
// rest blank (never 0 or guessed). ---
const trackerRows = [
  { user_id: "user-aaa-12345678" },
  { user_id: "user-zzz-12345678" },
];
const names = new Map([["user-aaa-12345678", "Maya Chen"]]);
const music = new Map<string, number | null>([["user-aaa-12345678", 87]]);
const brainDump = new Map<string, number | null>([["user-aaa-12345678", 82]]);
const tabLock = new Map<string, number | null>([["user-aaa-12345678", 5]]);
const gradeRows = trackerRowsToGradebookRows(trackerRows, names, music, brainDump, tabLock);
assert.strictEqual(gradeRows[0].studentName, "Maya Chen");
assert.strictEqual(gradeRows[0].musicStudioScore, 87);
assert.strictEqual(gradeRows[0].brainDumpScore, 82);
assert.strictEqual(gradeRows[0].tabLockStreak, 5);
assert.strictEqual(gradeRows[0].finalTestScore, null);
assert.strictEqual(gradeRows[0].arenaGamesPlayed, null);
assert.strictEqual(gradeRows[1].studentName, "user-zzz…", "missing name falls back");
assert.strictEqual(gradeRows[1].musicStudioScore, null, "missing music stays blank");
assert.strictEqual(gradeRows[1].brainDumpScore, null, "missing Brain Dump stays blank");
assert.strictEqual(gradeRows[1].tabLockStreak, null, "missing Tab-Lock streak stays blank");
const csv = buildGradebookCsv(gradeRows);
assert.ok(csv.startsWith("Student,Final Test Score (%)"), "CSV header intact");
assert.ok(
  csv.includes("Brain Dump Grade (/100),Tab-Lock Streak (days)"),
  "new columns sit after Music Studio"
);
assert.ok(csv.includes("Maya Chen,,87,82,5,,"), "brain dump + tab-lock land in their columns, blanks stay blank");
assert.ok(csv.includes("user-zzz…,,,,,,"), "missing Brain Dump / Tab-Lock render as blank cells, not 0");
assert.ok(!csv.includes("user-aaa"), "raw user ids never leak into the CSV");

console.log("teacherPortal.test.ts: all assertions passed");
