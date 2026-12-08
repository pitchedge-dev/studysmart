/**
 * Tests for the Brain-Saver drip in lib/review.ts (Dec 5, job 5):
 *  - brainSaverDue derives due reviews from the student's own
 *    struggling concepts (missed, not yet mastered, review date due).
 *  - Opted-out students see none — even with due concepts waiting.
 *  - The drip is capped at BRAIN_SAVER_MAX_REVIEWS (≈5 minutes).
 *  - Mastered concepts (2 correct in a row) and not-yet-due concepts
 *    never appear.
 * Run: npx tsc lib/review.test.ts --outDir /tmp/review-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/review-test/review.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  BRAIN_SAVER_MAX_REVIEWS,
  BRAIN_SAVER_OPT_IN_KEY,
  brainSaverDue,
  brainSaverOptInKeyForUser,
  clearGuestBrainSaverOptIn,
  loadBrainSaverOptIn,
  saveBrainSaverOptIn,
  todayDateKey,
  addDays,
} from "./review";
import type { GuideErrorRecord } from "./errorTracking";

function record(overrides: Partial<GuideErrorRecord>): GuideErrorRecord {
  return {
    conceptTitle: "Concept",
    moduleTitle: "Module 1",
    misses: 1,
    correctStreak: 0,
    totalAttempts: 1,
    ...overrides,
  };
}

const today = todayDateKey();
const yesterday = addDays(today, -1);
const tomorrow = addDays(today, 1);

// --- opted-out students see none, even with due concepts -----------
{
  const entries = [
    { guideKey: "guide:1", record: record({ conceptTitle: "Fractions", nextReviewAt: yesterday }) },
    { guideKey: "guide:1", record: record({ conceptTitle: "Photosynthesis" }) },
  ];
  assert.deepEqual(brainSaverDue(entries, false), []);
}

// --- opted-in: due struggling concepts appear, most overdue first --
{
  const entries = [
    { guideKey: "guide:1", record: record({ conceptTitle: "Fractions", misses: 2, nextReviewAt: yesterday }) },
    { guideKey: "guide:1", record: record({ conceptTitle: "Photosynthesis", nextReviewAt: today }) },
    { guideKey: "guide:2", record: record({ conceptTitle: "Mitosis" }) }, // no date = due now
  ];
  const due = brainSaverDue(entries, true);
  assert.equal(due.length, 3);
  assert.equal(due[0].record.conceptTitle, "Fractions"); // most overdue first
  assert.equal(due[0].overdueDays, 1);
  assert.equal(due[1].record.conceptTitle, "Photosynthesis");
  assert.equal(due[2].record.conceptTitle, "Mitosis");
}

// --- mastered and not-yet-due concepts never appear ------------------
{
  const entries = [
    { guideKey: "guide:1", record: record({ conceptTitle: "Mastered one", misses: 1, correctStreak: 2, nextReviewAt: yesterday }) },
    { guideKey: "guide:1", record: record({ conceptTitle: "Not due yet", misses: 3, nextReviewAt: tomorrow }) },
    { guideKey: "guide:1", record: record({ conceptTitle: "Never missed", misses: 0, nextReviewAt: yesterday }) },
  ];
  assert.deepEqual(brainSaverDue(entries, true), []);
}

// --- the drip is capped at ~5 minutes -------------------------------
{
  const entries = Array.from({ length: 8 }, (_, i) => ({
    guideKey: "guide:1",
    record: record({ conceptTitle: `Concept ${i + 1}`, misses: 1, nextReviewAt: yesterday }),
  }));
  const due = brainSaverDue(entries, true);
  assert.equal(due.length, BRAIN_SAVER_MAX_REVIEWS);
  assert.equal(BRAIN_SAVER_MAX_REVIEWS, 5);
  // A bigger cap still respects the caller's limit.
  assert.equal(brainSaverDue(entries, true, 3).length, 3);
  assert.equal(brainSaverDue(entries, true, 0).length, 0);
}

console.log("review.test.ts: all Brain-Saver drip tests passed");

// ---------------------------------------------------------------------------
// Wave 19 Job C — the opt-in is per account, not one shared key.
// The old global key showed one account's opt-in as checked for the
// next account, and stayed checked on the signed-out home after
// sign-out (the BrainSaverDrip component never remounts on sign-out
// and read the key only on mount). The bare key is now the guest
// bucket only; signed-in accounts get their own key, and sign-out
// clears the guest bucket.
// ---------------------------------------------------------------------------
function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
  };
}

{
  const globalWithWindow = globalThis as { window?: unknown };
  const storage = fakeStorage();
  globalWithWindow.window = { localStorage: storage };

  // Key shape: per-user keys differ per account; null/undefined
  // fall back to the shared guest key.
  assert.equal(
    brainSaverOptInKeyForUser("user-a"),
    `${BRAIN_SAVER_OPT_IN_KEY}:user-a`,
  );
  assert.equal(
    brainSaverOptInKeyForUser("user-b"),
    `${BRAIN_SAVER_OPT_IN_KEY}:user-b`,
  );
  assert.notEqual(
    brainSaverOptInKeyForUser("user-a"),
    brainSaverOptInKeyForUser("user-b"),
  );
  assert.equal(brainSaverOptInKeyForUser(null), BRAIN_SAVER_OPT_IN_KEY);
  assert.equal(brainSaverOptInKeyForUser(undefined), BRAIN_SAVER_OPT_IN_KEY);
  assert.equal(brainSaverOptInKeyForUser(""), BRAIN_SAVER_OPT_IN_KEY);
  // Unsafe characters are stripped so a user id can never escape
  // its own key.
  assert.equal(
    brainSaverOptInKeyForUser("user/a:b"),
    `${BRAIN_SAVER_OPT_IN_KEY}:userab`,
  );

  // One account opting in never checks the box for another account
  // or for the signed-out guest.
  saveBrainSaverOptIn(true, "user-a");
  assert.equal(loadBrainSaverOptIn("user-a"), true);
  assert.equal(loadBrainSaverOptIn("user-b"), false);
  assert.equal(loadBrainSaverOptIn(null), false);
  assert.equal(loadBrainSaverOptIn(), false);

  // A guest opting in writes only the guest bucket.
  saveBrainSaverOptIn(true, null);
  assert.equal(loadBrainSaverOptIn(null), true);
  assert.equal(loadBrainSaverOptIn("user-a"), true);
  assert.equal(loadBrainSaverOptIn("user-b"), false);

  // Opting out writes "false", never deletes another account's key.
  saveBrainSaverOptIn(false, "user-a");
  assert.equal(loadBrainSaverOptIn("user-a"), false);
  assert.equal(loadBrainSaverOptIn(null), true);

  // Sign-out clears the guest bucket only — signed-in accounts keep
  // their own opt-in for their next sign-in.
  clearGuestBrainSaverOptIn();
  assert.equal(loadBrainSaverOptIn(null), false);
  saveBrainSaverOptIn(true, "user-b");
  clearGuestBrainSaverOptIn();
  assert.equal(loadBrainSaverOptIn("user-b"), true);

  delete globalWithWindow.window;
}

console.log("review.test.ts: all Brain-Saver opt-in tests passed");
