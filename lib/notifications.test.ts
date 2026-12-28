import assert from "node:assert/strict";
import {
  DEFAULT_PREFS,
  NOTIFICATION_CATEGORIES,
  categoryInfo,
  shouldNotify,
} from "./notifications";

// Only the important list exists — exactly these seven.
assert.deepEqual(
  NOTIFICATION_CATEGORIES.map((c) => c.id),
  [
    "friend-message",
    "friend-request",
    "streak-at-risk",
    "assignment-due",
    "guide-ready",
    "pet-milestone",
    "weekly-report",
  ],
);
// Every category has a colorful banner identity.
for (const c of NOTIFICATION_CATEGORIES) {
  assert.ok(c.gradient.includes("from-"), c.id);
  assert.ok(c.emoji.length > 0, c.id);
  assert.equal(categoryInfo(c.id).id, c.id);
}
// Gate: master off blocks everything; category off blocks only it.
assert.equal(shouldNotify("guide-ready", DEFAULT_PREFS, true), true);
assert.equal(shouldNotify("guide-ready", DEFAULT_PREFS, false), false);
assert.equal(
  shouldNotify(
    "guide-ready",
    { ...DEFAULT_PREFS, "guide-ready": false },
    true,
  ),
  false,
);
assert.equal(
  shouldNotify(
    "friend-message",
    { ...DEFAULT_PREFS, "guide-ready": false },
    true,
  ),
  true,
);
console.log("notifications.test.ts passed");
