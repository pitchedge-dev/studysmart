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
  brainSaverDue,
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
