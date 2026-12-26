/**
 * Wave 72 guide feedback timing: prompt only after 4 minutes of
 * visible use of THIS guide, reset per guide, once per guide.
 * Run: npx tsx lib/guideFeedback.test.ts
 */
import assert from "node:assert";
import {
  EMPTY_GUIDE_VIEW_TIME,
  GUIDE_FEEDBACK_PROMPT_AFTER_MS,
  accumulateGuideViewTime,
  markGuideFeedbackPrompted,
  shouldPromptGuideFeedback,
} from "./guideFeedback";

let s = EMPTY_GUIDE_VIEW_TIME;
// Fresh guide: no prompt, however long the page has been open.
assert.equal(shouldPromptGuideFeedback(s), false);

// 3m59s of visible use: still no prompt (the old bug prompted
// seconds after generation).
s = accumulateGuideViewTime(s, {
  guideKey: "g1", deltaMs: GUIDE_FEEDBACK_PROMPT_AFTER_MS - 1000, visible: true,
});
assert.equal(shouldPromptGuideFeedback(s), false);

// Hidden-tab time does not count.
s = accumulateGuideViewTime(s, {
  guideKey: "g1", deltaMs: 10 * 60_000, visible: false,
});
assert.equal(shouldPromptGuideFeedback(s), false);

// Suppressed time (quiz/test/generating) does not count.
s = accumulateGuideViewTime(s, {
  guideKey: "g1", deltaMs: 10 * 60_000, visible: true, suppressed: true,
});
assert.equal(shouldPromptGuideFeedback(s), false);

// Crossing 4 visible minutes: prompt may fire.
s = accumulateGuideViewTime(s, {
  guideKey: "g1", deltaMs: 1000, visible: true,
});
assert.equal(shouldPromptGuideFeedback(s), true);

// Once per guide: after firing, never again for this guide.
s = markGuideFeedbackPrompted(s);
s = accumulateGuideViewTime(s, {
  guideKey: "g1", deltaMs: 10 * 60_000, visible: true,
});
assert.equal(shouldPromptGuideFeedback(s), false);

// A different guide resets the clock and gets its own 4 minutes.
s = accumulateGuideViewTime(s, {
  guideKey: "g2", deltaMs: 60_000, visible: true,
});
assert.equal(s.visibleMs, 60_000);
assert.equal(shouldPromptGuideFeedback(s), false);
s = accumulateGuideViewTime(s, {
  guideKey: "g2", deltaMs: 3 * 60_000, visible: true,
});
assert.equal(shouldPromptGuideFeedback(s), true);

// Returning to the first guide also resets (per-guide, not global).
s = accumulateGuideViewTime(s, {
  guideKey: "g1", deltaMs: 1000, visible: true,
});
assert.equal(s.visibleMs, 1000);
assert.equal(shouldPromptGuideFeedback(s), false);

console.log("guideFeedback.test.ts PASS");
