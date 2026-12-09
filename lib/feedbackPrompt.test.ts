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
  FEEDBACK_LAST_PROMPT_DAY_KEY,
  FEEDBACK_PROMPTED_GUIDES_KEY,
  FEEDBACK_SUBMITTED_KEY,
  dayStringFor,
  decideAutomaticPrompt,
  feedbackLastPromptDayKey,
  hasPromptedToday,
  hasSubmittedFeedback,
  markFeedbackSubmitted,
  markGuidePrompted,
  markPromptedToday,
  readLastPromptDay,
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
    promptedToday: false,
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
    promptedToday: false,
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
    promptedToday: false,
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
    promptedToday: false,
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
    promptedToday: false,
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
    promptedToday: false,
  }),
  false,
  "no guide key means no prompt — never on the blank landing page"
);

// --- shouldPromptAfterFocusSession: fires when a session ends --------
assert.equal(
  shouldPromptAfterFocusSession({
    submittedThisSession: false,
    promptOpen: false,
    promptedToday: false,
  }),
  true,
  "a completed focus session prompts"
);
assert.equal(
  shouldPromptAfterFocusSession({
    submittedThisSession: true,
    promptOpen: false,
    promptedToday: false,
  }),
  false,
  "no focus-session prompt after feedback was already submitted"
);
assert.equal(
  shouldPromptAfterFocusSession({
    submittedThisSession: false,
    promptOpen: true,
    promptedToday: false,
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

// --- Once-per-day cap (Wave 18 Job D): the per-guide rule alone
// nagged, because every generation mints a fresh guide key, so
// every generation prompted. At most one automatic prompt per day,
// across BOTH triggers — whether the student submitted or
// dismissed. The manual "Give feedback" button is never capped.
// ---

assert.equal(
  shouldPromptForGuide({
    guideKey: "guide:fresh",
    promptedGuideKeys: [],
    submittedThisSession: false,
    promptOpen: false,
    promptedToday: true,
  }),
  false,
  "no guide prompt when an automatic prompt already fired today"
);
assert.equal(
  shouldPromptAfterFocusSession({
    submittedThisSession: false,
    promptOpen: false,
    promptedToday: true,
  }),
  false,
  "no focus-session prompt when an automatic prompt already fired today"
);
assert.equal(
  shouldPromptForGuide({
    guideKey: "guide:fresh",
    promptedGuideKeys: [],
    submittedThisSession: false,
    promptOpen: false,
    promptedToday: false,
  }),
  true,
  "a fresh guide still prompts when nothing fired today"
);

// The day cap is a local calendar day, stored as YYYY-MM-DD.
assert.equal(dayStringFor(new Date(2026, 11, 8, 9, 30)), "2026-12-08");
assert.equal(dayStringFor(new Date(2026, 0, 5, 23, 59)), "2026-01-05");

const dayStorage = new FakeStorage();
const morning = new Date(2026, 11, 8, 9, 0);
const evening = new Date(2026, 11, 8, 21, 0);
const nextDay = new Date(2026, 11, 9, 9, 0);
assert.equal(
  hasPromptedToday(dayStorage, morning),
  false,
  "nothing prompted yet today"
);
assert.equal(readLastPromptDay(dayStorage), null, "no day recorded yet");
markPromptedToday(dayStorage, morning);
assert.equal(
  dayStorage.getItem(FEEDBACK_LAST_PROMPT_DAY_KEY),
  "2026-12-08",
  "the prompted day persists as YYYY-MM-DD under the documented key"
);
assert.equal(
  hasPromptedToday(dayStorage, evening),
  true,
  "a prompt this morning still counts this evening — one per day"
);
assert.equal(
  hasPromptedToday(dayStorage, nextDay),
  false,
  "tomorrow is a new day — the cap resets"
);
assert.equal(
  readLastPromptDay(dayStorage),
  "2026-12-08",
  "the recorded day reads back"
);
// A foreign or corrupt value never counts as "prompted today".
const foreignDay = new FakeStorage();
foreignDay.setItem(FEEDBACK_LAST_PROMPT_DAY_KEY, "yesterday-ish");
assert.equal(
  hasPromptedToday(foreignDay, morning),
  false,
  "a malformed day value does not block prompts"
);
assert.equal(readLastPromptDay(foreignDay), null, "malformed day reads as null");
assert.equal(hasPromptedToday(null, morning), false, "no storage: not prompted");
assert.equal(
  hasPromptedToday(new ThrowingStorage(), morning),
  false,
  "throwing storage reads as not prompted"
);
markPromptedToday(null, morning);
markPromptedToday(new ThrowingStorage(), morning);

// --- Wave 21 Job C: the day cap is PER ACCOUNT -----------------------
// One student getting the prompt must not consume the day for every
// other student on the same browser (the Dec 8 re-test: a fresh
// account in the same profile never saw the toast because account
// B had already generated guides that day).
assert.equal(
  feedbackLastPromptDayKey(null),
  FEEDBACK_LAST_PROMPT_DAY_KEY,
  "a signed-out guest uses the un-suffixed key, exactly as before"
);
assert.equal(
  feedbackLastPromptDayKey(""),
  FEEDBACK_LAST_PROMPT_DAY_KEY,
  "a blank id falls back to the guest key"
);
assert.equal(
  feedbackLastPromptDayKey("user-a"),
  `${FEEDBACK_LAST_PROMPT_DAY_KEY}:user-a`,
  "a signed-in account gets its own suffixed key"
);
assert.notEqual(
  feedbackLastPromptDayKey("user-a"),
  feedbackLastPromptDayKey("user-b"),
  "two accounts get different keys"
);

const sharedProfile = new FakeStorage();
const studentA = "user-aaaa-1111";
const studentB = "user-bbbb-2222";
// Account A is prompted in the morning: A is capped, B and the
// guest are not — B's first guide of the day still prompts.
markPromptedToday(sharedProfile, morning, studentA);
assert.equal(
  sharedProfile.getItem(FEEDBACK_LAST_PROMPT_DAY_KEY),
  null,
  "marking for an account does not write the shared guest key"
);
assert.equal(
  sharedProfile.getItem(feedbackLastPromptDayKey(studentA)),
  "2026-12-08",
  "account A's stamp lives under A's own key"
);
assert.equal(
  hasPromptedToday(sharedProfile, evening, studentA),
  true,
  "account A is capped for the rest of the day"
);
assert.equal(
  hasPromptedToday(sharedProfile, evening, studentB),
  false,
  "account B is NOT capped by A's prompt — a fresh account in the same profile still gets its toast"
);
assert.equal(
  hasPromptedToday(sharedProfile, evening),
  false,
  "a signed-out guest is NOT capped by A's prompt either"
);
assert.equal(
  readLastPromptDay(sharedProfile, studentB),
  null,
  "account B has no stamp of its own yet"
);
// Account B is prompted too: both are capped, independently, and
// tomorrow both reset.
markPromptedToday(sharedProfile, evening, studentB);
assert.equal(
  hasPromptedToday(sharedProfile, evening, studentB),
  true,
  "account B is capped once B itself is prompted"
);
assert.equal(
  hasPromptedToday(sharedProfile, evening, studentA),
  true,
  "account A stays capped"
);
assert.equal(
  hasPromptedToday(sharedProfile, nextDay, studentA),
  false,
  "account A's cap resets tomorrow"
);
assert.equal(
  hasPromptedToday(sharedProfile, nextDay, studentB),
  false,
  "account B's cap resets tomorrow"
);
// A guest's own stamp still works exactly as before, under the
// base key, and does not touch any account's stamp.
const guestProfile = new FakeStorage();
markPromptedToday(guestProfile, morning);
assert.equal(
  guestProfile.getItem(FEEDBACK_LAST_PROMPT_DAY_KEY),
  "2026-12-08",
  "a guest's stamp still lands on the base key"
);
assert.equal(
  hasPromptedToday(guestProfile, evening),
  true,
  "the guest is capped for the day"
);
assert.equal(
  hasPromptedToday(guestProfile, evening, studentA),
  false,
  "a guest's stamp does not cap a signed-in account"
);

// --- Wave 22 Job C: the caller contract (Dec 9 re-test) -------------
// Account B got the toast TWICE in one day: the first guide's
// prompt fired while the generate handler still saw `user` as
// null (the handler was created at click time, seconds after
// sign-in, before the session read returned), so it stamped the
// GUEST key — and the second guide, with the account id known,
// found the account key empty and prompted again. These
// assertions pin the lib-level fact that makes that possible, so
// the caller contract is explicit: a null id means "confirmed
// signed-out guest", NEVER "auth still loading". The caller
// (app/page.tsx: userIdRef, written by refreshAuth the moment the
// session is read, plus the authSettledRef gate) must pass the
// LIVE settled id, and skip the prompt while auth is unsettled,
// instead of stamping the guest key for a signed-in account.
const unsettledProfile = new FakeStorage();
// First prompt fires with a null id (auth unknown): only the guest
// key is stamped.
markPromptedToday(unsettledProfile, morning, null);
assert.equal(
  hasPromptedToday(unsettledProfile, evening, studentB),
  false,
  "a prompt stamped under a null id does NOT cap the account — the account would prompt again the same day"
);
assert.equal(
  hasPromptedToday(unsettledProfile, evening),
  true,
  "the null-id stamp only caps the guest key"
);
// Once the account itself is prompted (settled id), it is capped.
markPromptedToday(unsettledProfile, evening, studentB);
assert.equal(
  hasPromptedToday(unsettledProfile, evening, studentB),
  true,
  "the account is capped once its own id is stamped"
);

// --- Wave 23 Job D: decideAutomaticPrompt — defer, never drop,
// and never stamp a day for a toast that never opens -----------
const baseGate = {
  promptedGuideKeys: [] as string[],
  submittedThisSession: false,
  promptOpen: false,
  promptedToday: false,
};
assert.equal(
  decideAutomaticPrompt({ ...baseGate, authSettled: true, guideKey: "guide:abc" }),
  "fire",
  "settled auth + open gates fires the guide prompt"
);
assert.equal(
  decideAutomaticPrompt({ ...baseGate, authSettled: true, guideKey: null }),
  "fire",
  "settled auth + open gates fires the focus-session prompt"
);
assert.equal(
  decideAutomaticPrompt({ ...baseGate, authSettled: false, guideKey: "guide:abc" }),
  "defer",
  "unsettled auth defers the guide prompt — never fires under a guessed identity, never drops the event"
);
assert.equal(
  decideAutomaticPrompt({ ...baseGate, authSettled: false, guideKey: null }),
  "defer",
  "unsettled auth defers the focus-session prompt too"
);
assert.equal(
  decideAutomaticPrompt({
    ...baseGate,
    authSettled: false,
    guideKey: "guide:abc",
    promptedToday: true,
  }),
  "defer",
  "defer wins over the gates while unsettled — the retry re-checks them once auth settles"
);
assert.equal(
  decideAutomaticPrompt({
    ...baseGate,
    authSettled: true,
    guideKey: "guide:abc",
    promptedToday: true,
  }),
  "skip",
  "settled auth + already prompted today skips"
);
assert.equal(
  decideAutomaticPrompt({
    ...baseGate,
    authSettled: true,
    guideKey: "guide:abc",
    promptOpen: true,
  }),
  "skip",
  "settled auth + prompt already open skips — so a toast that never opens never stamps the day"
);
assert.equal(
  decideAutomaticPrompt({
    ...baseGate,
    authSettled: true,
    guideKey: "guide:abc",
    promptedGuideKeys: ["guide:abc"],
  }),
  "skip",
  "settled auth + same guide already prompted skips"
);
assert.equal(
  decideAutomaticPrompt({
    ...baseGate,
    authSettled: true,
    guideKey: null,
    submittedThisSession: true,
  }),
  "skip",
  "settled auth + submitted this session skips the focus-session prompt"
);

console.log("feedbackPrompt.test.ts: all assertions passed");
