/**
 * Logic tests for the automatic feedback prompt rules
 * (lib/feedbackPrompt.ts): when the app asks for feedback on its own
 * after a guide lands or a focus session ends — and when it must not.
 *
 * Run: npx tsx lib/feedbackPrompt.test.ts
 * (Plain node:assert, no network, no DB, no DOM — the storage
 * wrappers take an injected fake instead of sessionStorage.)
 */
import assert from "node:assert";
import {
  FEEDBACK_PROMPTED_GUIDES_KEY,
  FEEDBACK_SUBMITTED_KEY,
  hasSubmittedFeedback,
  markFeedbackSubmitted,
  markGuidePrompted,
  readPromptedGuideKeys,
  shouldPromptAfterFocusSession,
  shouldPromptForGuide,
  type PromptStorage,
} from "./feedbackPrompt";

/** Minimal in-memory stand-in for sessionStorage. */
class FakeStorage implements PromptStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

/** A storage that throws on every access (private mode, quota). */
class ThrowingStorage implements PromptStorage {
  getItem(): string | null {
    throw new Error("denied");
  }
  setItem(): void {
    throw new Error("denied");
  }
}

// --- shouldPromptForGuide: fires after generation, not before ---------
assert.equal(
  shouldPromptForGuide({
    guideKey: "guide:abc",
    promptedGuideKeys: [],
    submittedThisSession: false,
    promptOpen: false,
  }),
  true,
  "a fresh guide prompts"
);
assert.equal(
  shouldPromptForGuide({
    guideKey: "guide:abc",
    promptedGuideKeys: ["guide:xyz"],
    submittedThisSession: false,
    promptOpen: false,
  }),
  true,
  "a different guide already prompted does not block this guide"
);
assert.equal(
  shouldPromptForGuide({
    guideKey: "guide:abc",
    promptedGuideKeys: ["guide:abc"],
    submittedThisSession: false,
    promptOpen: false,
  }),
  false,
  "at most once per guide — the same guide never prompts twice"
);
assert.equal(
  shouldPromptForGuide({
    guideKey: "guide:abc",
    promptedGuideKeys: [],
    submittedThisSession: true,
    promptOpen: false,
  }),
  false,
  "no prompt after the student already submitted feedback this session"
);
assert.equal(
  shouldPromptForGuide({
    guideKey: "guide:abc",
    promptedGuideKeys: [],
    submittedThisSession: false,
    promptOpen: true,
  }),
  false,
  "never prompts while the prompt is already open"
);
assert.equal(
  shouldPromptForGuide({
    guideKey: "",
    promptedGuideKeys: [],
    submittedThisSession: false,
    promptOpen: false,
  }),
  false,
  "no guide key means no prompt — never on the blank landing page"
);

// --- shouldPromptAfterFocusSession: fires when a session ends --------
assert.equal(
  shouldPromptAfterFocusSession({
    submittedThisSession: false,
    promptOpen: false,
  }),
  true,
  "a completed focus session prompts"
);
assert.equal(
  shouldPromptAfterFocusSession({
    submittedThisSession: true,
    promptOpen: false,
  }),
  false,
  "no focus-session prompt after feedback was already submitted"
);
assert.equal(
  shouldPromptAfterFocusSession({
    submittedThisSession: false,
    promptOpen: true,
  }),
  false,
  "no focus-session prompt while the prompt is already open"
);

// --- Storage round-trip: prompted guides ------------------------------
const storage = new FakeStorage();
assert.deepEqual(
  readPromptedGuideKeys(storage),
  [],
  "nothing prompted yet in a fresh session"
);
markGuidePrompted("guide:abc", storage);
assert.deepEqual(
  readPromptedGuideKeys(storage),
  ["guide:abc"],
  "a prompted guide is remembered"
);
markGuidePrompted("guide:abc", storage);
assert.deepEqual(
  readPromptedGuideKeys(storage),
  ["guide:abc"],
  "marking the same guide twice stores it once"
);
markGuidePrompted("guide:def", storage);
assert.deepEqual(
  readPromptedGuideKeys(storage),
  ["guide:abc", "guide:def"],
  "a second guide is added, the first is kept"
);
// The raw value is plain JSON under the documented key.
assert.equal(
  storage.getItem(FEEDBACK_PROMPTED_GUIDES_KEY),
  JSON.stringify(["guide:abc", "guide:def"]),
  "prompted guides persist as a JSON list"
);

// Corrupt or foreign values never crash the prompt rules.
const corrupt = new FakeStorage();
corrupt.setItem(FEEDBACK_PROMPTED_GUIDES_KEY, "{not json");
assert.deepEqual(
  readPromptedGuideKeys(corrupt),
  [],
  "corrupt prompted-guides JSON reads as empty"
);
const foreign = new FakeStorage();
foreign.setItem(FEEDBACK_PROMPTED_GUIDES_KEY, JSON.stringify("not-a-list"));
assert.deepEqual(
  readPromptedGuideKeys(foreign),
  [],
  "a non-list value reads as empty"
);
const mixed = new FakeStorage();
mixed.setItem(
  FEEDBACK_PROMPTED_GUIDES_KEY,
  JSON.stringify(["guide:abc", 42, null])
);
assert.deepEqual(
  readPromptedGuideKeys(mixed),
  ["guide:abc"],
  "non-string entries in the list are ignored"
);

// --- Storage round-trip: submitted flag --------------------------------
assert.equal(
  hasSubmittedFeedback(storage),
  false,
  "no submit recorded yet"
);
markFeedbackSubmitted(storage);
assert.equal(
  hasSubmittedFeedback(storage),
  true,
  "a submit is recorded"
);
assert.equal(
  storage.getItem(FEEDBACK_SUBMITTED_KEY),
  "1",
  "the submitted flag persists under the documented key"
);

// --- No storage at all, and storage that throws ------------------------
assert.deepEqual(readPromptedGuideKeys(null), [], "no storage reads as empty");
assert.deepEqual(
  readPromptedGuideKeys(undefined),
  [],
  "undefined storage reads as empty"
);
assert.equal(hasSubmittedFeedback(null), false, "no storage: not submitted");
assert.equal(
  hasSubmittedFeedback(new ThrowingStorage()),
  false,
  "throwing storage reads as not submitted"
);
assert.deepEqual(
  readPromptedGuideKeys(new ThrowingStorage()),
  [],
  "throwing storage reads as nothing prompted"
);
// None of the writers throw, even when storage is hostile.
markGuidePrompted("guide:abc", null);
markGuidePrompted("guide:abc", new ThrowingStorage());
markGuidePrompted("", storage);
markFeedbackSubmitted(null);
markFeedbackSubmitted(new ThrowingStorage());

console.log("feedbackPrompt.test.ts: all assertions passed");
