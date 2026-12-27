import assert from "node:assert";
import {
  claimableFreezes,
  freezeProgress,
  parentEmailReadiness,
  quickAssignUrl,
  weakSpotOfDay,
} from "./wave108Ideas";

// Earned freeze: 1 per 5 real study days.
assert.equal(freezeProgress(0).earnedTotal, 0);
assert.equal(freezeProgress(4).earnedTotal, 0);
assert.equal(freezeProgress(4).daysToNext, 1);
assert.equal(freezeProgress(5).earnedTotal, 1);
assert.equal(freezeProgress(12).earnedTotal, 2);
assert.equal(claimableFreezes({ studyDays: 12, alreadyClaimed: 0, shieldsOwned: 0 }), 2);
assert.equal(claimableFreezes({ studyDays: 12, alreadyClaimed: 2, shieldsOwned: 0 }), 0);
assert.equal(claimableFreezes({ studyDays: 30, alreadyClaimed: 0, shieldsOwned: 2 }), 0); // bank cap
assert.equal(claimableFreezes({ studyDays: 30, alreadyClaimed: 0, shieldsOwned: 1 }), 1);

// Weak spot: real misses only, deterministic per day.
const recs = [
  { concept_title: "Fractions", misses: 4, correct_streak: 0, total_attempts: 6 },
  { concept_title: "Photosynthesis", misses: 2, correct_streak: 1, total_attempts: 3 },
  { concept_title: "Mastered thing", misses: 5, correct_streak: 2, total_attempts: 7 },
  { concept_title: "Never missed", misses: 0, correct_streak: 0, total_attempts: 2 },
];
const pick = weakSpotOfDay(recs, "2026-12-27");
assert.ok(pick && ["Fractions", "Photosynthesis"].includes(pick.concept_title));
assert.equal(weakSpotOfDay(recs, "2026-12-27")?.concept_title, pick?.concept_title);
assert.equal(weakSpotOfDay([], "2026-12-27"), null);

// Quick assign link.
assert.equal(
  quickAssignUrl("https://studysmart-tau.vercel.app/", "Cell division"),
  "https://studysmart-tau.vercel.app/?section=generate&topic=Cell+division"
);
assert.ok(quickAssignUrl("https://x.app", "Fractions", "MATH-101")?.includes("classCode=MATH-101"));
assert.equal(quickAssignUrl("https://x.app", "  "), null);

// Parent email readiness honest until sender configured.
assert.equal(parentEmailReadiness({}).ready, false);
assert.equal(parentEmailReadiness({ RESEND_API_KEY: "k" }).ready, false);
assert.equal(
  parentEmailReadiness({ RESEND_API_KEY: "k", PARENT_REPORT_FROM_EMAIL: "a@b.c" }).ready,
  true
);

console.log("wave108Ideas.test: all assertions passed");
