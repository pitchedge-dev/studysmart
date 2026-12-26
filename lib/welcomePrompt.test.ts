/**
 * Wave 60 welcome frequency + free-welcome re-offer + feedback cap.
 * Run: npx tsx lib/welcomePrompt.test.ts
 */
import assert from "node:assert";
import {
  EMPTY_WELCOME_STATE,
  readWelcomeState,
  shouldAutoShowWelcome,
  writeWelcomeState,
  type WelcomeStorage,
} from "./welcomePrompt";
import {
  freeWelcomeSeenForGate,
  markFreeWelcomePopupSeen,
} from "./freeWelcomePopup";
import {
  feedbackCapReached,
  markPromptedToday,
} from "./feedbackPrompt";

class FakeStorage implements WelcomeStorage {
  private map = new Map<string, string>();
  getItem(k: string) { return this.map.get(k) ?? null; }
  setItem(k: string, v: string) { this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
}
const now = new Date("2026-12-26T12:00:00Z");
const hub = { now, blocked: false, suppressed: false, onHubLanding: true };

// Welcome: first show, completed never, dismissed 30d, max 3, legacy re-offer
assert.equal(shouldAutoShowWelcome({ state: EMPTY_WELCOME_STATE, ...hub }), true);
assert.equal(shouldAutoShowWelcome({ state: { showCount: 1, lastShownAt: null, completed: true }, ...hub }), false);
assert.equal(shouldAutoShowWelcome({ state: { showCount: 1, lastShownAt: "2026-12-20T12:00:00Z", completed: false }, ...hub }), false);
assert.equal(shouldAutoShowWelcome({ state: { showCount: 1, lastShownAt: "2026-11-20T12:00:00Z", completed: false }, ...hub }), true);
assert.equal(shouldAutoShowWelcome({ state: { showCount: 3, lastShownAt: "2026-01-01T12:00:00Z", completed: false }, ...hub }), false);
assert.equal(shouldAutoShowWelcome({ state: EMPTY_WELCOME_STATE, ...hub, blocked: true }), false);
assert.equal(shouldAutoShowWelcome({ state: EMPTY_WELCOME_STATE, ...hub, onHubLanding: false }), false);
const s1 = new FakeStorage();
s1.setItem("studysmart-welcome-seen", "1");
assert.deepEqual(readWelcomeState(s1, "cur-user"), { showCount: 1, lastShownAt: null, completed: false });
assert.equal(shouldAutoShowWelcome({ state: readWelcomeState(s1, "cur-user"), ...hub }), true, "current account re-offer");
writeWelcomeState(s1, "cur-user", { showCount: 2, lastShownAt: now.toISOString(), completed: false });
assert.equal(shouldAutoShowWelcome({ state: readWelcomeState(s1, "cur-user"), ...hub }), false);

// FreeWelcome: legacy re-offer, 30d cooldown, max 3
const s2 = new FakeStorage();
assert.equal(freeWelcomeSeenForGate(s2, "u1", now), false, "never shown");
s2.setItem("studysmart:free-welcome-seen:u1", "1");
assert.equal(freeWelcomeSeenForGate(s2, "u1", now), false, "legacy: re-offer due");
markFreeWelcomePopupSeen(s2, "u1", now);
assert.equal(freeWelcomeSeenForGate(s2, "u1", now), true, "30d cooldown");
assert.equal(freeWelcomeSeenForGate(s2, "u1", new Date("2027-02-01T12:00:00Z")), false, "re-offer after 30d");

// Feedback: 2/day, 4h gap
const s3 = new FakeStorage();
const morning = new Date(2026, 11, 26, 9, 0, 0);
assert.equal(feedbackCapReached(s3, morning, "u1"), false);
markPromptedToday(s3, morning, "u1");
assert.equal(feedbackCapReached(s3, new Date(2026, 11, 26, 10, 0, 0), "u1"), true, "4h gap");
assert.equal(feedbackCapReached(s3, new Date(2026, 11, 26, 14, 0, 0), "u1"), false, "second allowed after 4h");
markPromptedToday(s3, new Date(2026, 11, 26, 14, 0, 0), "u1");
assert.equal(feedbackCapReached(s3, new Date(2026, 11, 26, 20, 0, 0), "u1"), true, "2/day cap");
assert.equal(feedbackCapReached(s3, new Date(2026, 11, 27, 9, 0, 0), "u1"), false, "next day resets");
assert.equal(feedbackCapReached(s3, morning, "u2"), false, "per-account");

console.log("welcomePrompt.test.ts: PASS");
