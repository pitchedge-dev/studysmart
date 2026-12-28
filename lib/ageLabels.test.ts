/**
 * Logic tests for lib/ageLabels.ts (Dec 5 gap closure):
 * every tier returns a complete label set, and K–2 labels are
 * simpler/shorter than 9–12.
 * Run: npx tsc lib/ageLabels.test.ts --outDir /tmp/ageLabels-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/ageLabels-test/ageLabels.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import { AGE_LABELS, ageLabelsFor, type AgeLabels } from "./ageLabels";
import { AGE_TIERS } from "./ageTier";

const NAV_KEYS = [
  "generate",
  "flashcards",
  "homework",
  "arena",
  "music",
  "video-studio",
  "more",
  "my-guides",
  "browse",
  "review",
  "video-hub",
  "friends",
  "progress",
  "achievements",
  "pricing",
  "tasks",
] as const;

const GUIDE_KEYS = [
  "testReadiness",
  "readingLevel",
  "highlight",
  "brainDump",
  "spotTheLie",
  "career",
  "dinnerQuiz",
  "whatIf",
  "compare",
  "prereq",
  "hintLadder",
  "brainSaver",
] as const;

function totalLength(labels: AgeLabels): number {
  return (
    Object.values(labels.nav).join("").length +
    Object.values(labels.guide).join("").length
  );
}

/* ---- every tier returns a complete label set ---- */
for (const tier of AGE_TIERS) {
  const labels = ageLabelsFor(tier.id);
  for (const key of NAV_KEYS) {
    assert.equal(
      typeof labels.nav[key],
      "string",
      `${tier.id} nav.${key} missing`
    );
    assert.ok(labels.nav[key].trim().length > 0, `${tier.id} nav.${key} empty`);
  }
  for (const key of GUIDE_KEYS) {
    assert.equal(
      typeof labels.guide[key],
      "string",
      `${tier.id} guide.${key} missing`
    );
    assert.ok(
      labels.guide[key].trim().length > 0,
      `${tier.id} guide.${key} empty`
    );
  }
  // The exported map and the lookup agree.
  assert.deepEqual(labels, AGE_LABELS[tier.id]);
}

/* ---- unknown / missing tier falls back to Middle ---- */
assert.deepEqual(ageLabelsFor("nonsense"), AGE_LABELS.middle);
assert.deepEqual(ageLabelsFor(null), AGE_LABELS.middle);
assert.deepEqual(ageLabelsFor(undefined), AGE_LABELS.middle);

/* ---- K–2 labels are simpler/shorter than 9–12 ---- */
const k2 = ageLabelsFor("early-elementary");
const high = ageLabelsFor("high");
assert.ok(
  totalLength(k2) < totalLength(high),
  `K–2 labels (${totalLength(k2)} chars) should be shorter overall than 9–12 (${totalLength(high)} chars)`
);
// Spot checks on individual labels.
assert.ok(k2.nav["my-guides"].length < high.nav["my-guides"].length);
assert.ok(k2.nav["video-hub"].length < high.nav["video-hub"].length);
assert.ok(k2.guide.whatIf.length < high.guide.whatIf.length);
assert.ok(k2.guide.hintLadder.length < high.guide.hintLadder.length);
assert.ok(k2.guide.dinnerQuiz.length < high.guide.dinnerQuiz.length);

/* ---- 9–12 uses exam terminology, 18+ plain academic labels ---- */
assert.equal(high.guide.testReadiness, "Exam Readiness");
assert.equal(high.nav.review, "Spaced Review");
assert.equal(ageLabelsFor("college-adult").nav.arena, "Practice Arena");
assert.equal(ageLabelsFor("college-adult").guide.spotTheLie, "Spot the Error");

/* ---- middle is the unchanged baseline ---- */
assert.equal(ageLabelsFor("middle").nav.generate, "Study Guides");
assert.equal(ageLabelsFor("middle").guide.brainDump, "60-Second Brain Dump");

console.log("ageLabels: all assertions passed.");
