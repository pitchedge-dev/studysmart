/**
 * Tests for the plan matrix (Wave 14 Job 1, Dec 7 2026):
 *  - lib/plans.ts — the Free / Scholar / School matrix pins the
 *    existing limits (2 guides/week, 4 homework/day, 10 arena/week;
 *    Scholar + School unlimited), the Scholar benefits list, and
 *    every gating decision (metered caps, School-only features,
 *    unmetered features on all plans).
 * Run: npx tsx lib/plans.test.ts
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  FREE_PLAN_FEATURES,
  PLAN_IDS,
  PLAN_MATRIX,
  SCHOLAR_BENEFITS,
  SCHOOL_PLAN_FEATURES,
  canAccessFeature,
  gateFeature,
  meteredUpgradeMessage,
} from "./plans";
import { freshUsage } from "./pricing";

// --- The matrix pins the existing limits ----------------------------------
assert.deepStrictEqual(PLAN_IDS, ["free", "scholar", "family", "school"]);
assert.strictEqual(PLAN_MATRIX.free.priceLabel, "$0");
assert.strictEqual(PLAN_MATRIX.scholar.priceLabel, "$5.99/month");
assert.deepStrictEqual(PLAN_MATRIX.free.limits, {
  guidesPerWeek: 2,
  homeworkPerDay: 4,
  arenasPerWeek: 10,
  videoPreviews: 1,
  musicPreviews: 1,
});
assert.deepStrictEqual(PLAN_MATRIX.scholar.limits, {
  guidesPerWeek: null,
  homeworkPerDay: null,
  arenasPerWeek: null,
  videoPreviews: null,
  musicPreviews: null,
});
assert.deepStrictEqual(PLAN_MATRIX.school.limits, {
  guidesPerWeek: null,
  homeworkPerDay: null,
  arenasPerWeek: null,
  videoPreviews: null,
  musicPreviews: null,
});
assert.deepStrictEqual(PLAN_MATRIX.family.limits, PLAN_MATRIX.scholar.limits);

// --- Scholar benefits: the unlimited trio + everything in Free ------------
assert.ok(
  SCHOLAR_BENEFITS.some((b) => b.startsWith("Unlimited study guides")),
);
assert.ok(
  SCHOLAR_BENEFITS.some((b) => b.startsWith("Unlimited Homework Helper")),
);
assert.ok(
  SCHOLAR_BENEFITS.some((b) => b.startsWith("Unlimited Battle Arena")),
);
for (const freeFeature of [
  "Flashcards + review queue",
  "Focus mode + study-time tracking",
  "Printable worksheets with an answer key",
  "Video Studio + video explainers",
]) {
  assert.ok(
    SCHOLAR_BENEFITS.includes(freeFeature),
    `Scholar must include Free feature: ${freeFeature}`,
  );
  assert.ok(
    FREE_PLAN_FEATURES.includes(freeFeature),
    `Free must list its own feature: ${freeFeature}`,
  );
}
assert.ok(SCHOOL_PLAN_FEATURES.includes("Everything in Scholar"));
assert.ok(SCHOOL_PLAN_FEATURES.includes("Teacher + classroom tools"));
assert.ok(SCHOOL_PLAN_FEATURES.includes("School admin portal"));

// --- Metered gating: Free caps, Scholar/School unlimited ------------------
const empty = freshUsage(new Date("2026-12-07T12:00:00Z"));
assert.deepStrictEqual(gateFeature("free", "study-guides", empty), {
  allowed: true,
  remaining: 2,
  message: null,
  upgradeAvailable: false,
});
assert.deepStrictEqual(gateFeature("free", "homework-helper", empty), {
  allowed: true,
  remaining: 4,
  message: null,
  upgradeAvailable: false,
});
assert.deepStrictEqual(gateFeature("free", "battle-arena", empty), {
  allowed: true,
  remaining: 10,
  message: null,
  upgradeAvailable: false,
});
for (const plan of ["scholar", "school"] as const) {
  for (const feature of [
    "study-guides",
    "homework-helper",
    "battle-arena",
  ] as const) {
    const gate = gateFeature(plan, feature, empty);
    assert.strictEqual(gate.allowed, true, `${plan} ${feature}`);
    assert.strictEqual(gate.remaining, null, `${plan} ${feature}`);
  }
}
// At the cap, Free is locked with an honest upgrade prompt.
// `now` is pinned to the record's own date so the weekly/daily
// roll never resets the counts when this file runs on another day.
const usedUp = { ...empty, guides: 2, homework: 4, arenas: 10 };
const capNow = new Date("2026-12-07T12:00:00Z");
const guideGate = gateFeature("free", "study-guides", usedUp, capNow);
assert.strictEqual(guideGate.allowed, false);
assert.strictEqual(guideGate.remaining, 0);
assert.strictEqual(guideGate.upgradeAvailable, true);
assert.ok(guideGate.message?.includes("2 free study guides"));
assert.ok(guideGate.message?.includes("Upgrade to Scholar ($5.99/month)"));
const hwGate = gateFeature("free", "homework-helper", usedUp, capNow);
assert.strictEqual(hwGate.allowed, false);
assert.ok(hwGate.message?.includes("4 free homework problems"));
assert.ok(hwGate.message?.includes("today"));
const arenaGate = gateFeature("free", "battle-arena", usedUp, capNow);
assert.strictEqual(arenaGate.allowed, false);
assert.ok(arenaGate.message?.includes("10 free arena games"));
// The upgrade message matches the server's 429 message word for
// word (same builder inputs) — client and server never disagree.
assert.strictEqual(
  meteredUpgradeMessage("guide", 2),
  gateFeature("free", "study-guides", usedUp, capNow).message,
);
// No usage record: never block on a count the client does not know.
assert.strictEqual(gateFeature("free", "study-guides", null).allowed, true);

// --- School-only features ---------------------------------------------------
for (const plan of ["free", "scholar"] as const) {
  const teacherGate = gateFeature(plan, "teacher-tools");
  assert.strictEqual(teacherGate.allowed, false, `${plan} teacher-tools`);
  assert.strictEqual(teacherGate.upgradeAvailable, true);
  assert.ok(teacherGate.message?.includes("School plan"));
  const adminGate = gateFeature(plan, "school-admin-portal");
  assert.strictEqual(adminGate.allowed, false, `${plan} admin portal`);
  assert.ok(adminGate.message?.includes("School plan"));
}
assert.strictEqual(gateFeature("school", "teacher-tools").allowed, true);
assert.strictEqual(gateFeature("school", "school-admin-portal").allowed, true);

// --- Unmetered features are on every plan ----------------------------------
for (const plan of ["free", "scholar", "school"] as const) {
  for (const feature of [
    "flashcards",
    "focus-mode",
    "printable-worksheet",
    "video-studio",
  ] as const) {
    assert.strictEqual(
      canAccessFeature(plan, feature),
      true,
      `${plan} ${feature}`,
    );
  }
}
assert.strictEqual(canAccessFeature("free", "teacher-tools"), false);
assert.strictEqual(canAccessFeature("school", "teacher-tools"), true);

console.log("plans.test.ts: all assertions passed");
