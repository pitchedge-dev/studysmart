import assert from "node:assert/strict";
import {
  DEMO_LABEL,
  DEMO_STEPS,
  DEMO_STUDENTS,
  DEMO_TOTAL_SECONDS,
  clampDemoStep,
  demoStepAt,
  isLastDemoStep,
} from "./teacherDemo";

// Honesty: every sample student is labelled, banner says sample.
assert.match(DEMO_LABEL, /sample/i);
for (const s of DEMO_STUDENTS) assert.match(s.name, /\(sample\)/);

// Tour is ~60 seconds, ends on the CTA step.
assert.ok(DEMO_TOTAL_SECONDS >= 50 && DEMO_TOTAL_SECONDS <= 75);
assert.equal(DEMO_STEPS[DEMO_STEPS.length - 1].id, "cta");
for (const id of ["roster", "assign", "progress", "arena", "admin"])
  assert.ok(DEMO_STEPS.some((s) => s.id === id), `missing step ${id}`);

// Gating: indices clamp, never out of range.
assert.equal(clampDemoStep(-5), 0);
assert.equal(clampDemoStep(999), DEMO_STEPS.length - 1);
assert.equal(clampDemoStep(Number.NaN), 0);
assert.equal(demoStepAt(0).id, "roster");
assert.equal(isLastDemoStep(DEMO_STEPS.length - 1), true);
assert.equal(isLastDemoStep(0), false);

console.log("teacherDemo.test PASS");
