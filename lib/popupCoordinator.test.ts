/**
 * Wave 72 popup pacing: 5-minute spacing between ANY auto
 * popups, 5-minute signup grace, priority queue, test block,
 * user-invoked exemption.
 * Run: npx tsx lib/popupCoordinator.test.ts
 */
import assert from "node:assert";
import {
  EMPTY_POPUP_STATE,
  POPUP_SIGNUP_GRACE_MS,
  POPUP_SPACING_MS,
  decidePopupClaim,
  readPopupState,
  writePopupState,
  type PopupCoordinatorState,
} from "./popupCoordinator";

const now = 1_800_000_000_000;
const state = (patch: Partial<PopupCoordinatorState>): PopupCoordinatorState => ({
  ...EMPTY_POPUP_STATE,
  accountCreatedAt: {},
  ...patch,
});
const claim = (patch: Parameters<typeof decidePopupClaim>[0]) =>
  decidePopupClaim(patch);

// Nothing shown yet: first popup grants.
assert.equal(
  claim({ id: "newsletter", now, state: state({}), openPopupId: null, freshIntents: [] }).granted,
  true,
);

// Spacing: another popup 1 minute after the last closed is denied,
// with the remaining wait reported; at 5 minutes it grants.
const closed1mAgo = state({
  lastPopupId: "welcome",
  lastShownAt: now - 3 * 60_000,
  lastClosedAt: now - 60_000,
});
const denied = claim({
  id: "newsletter", now, state: closed1mAgo, openPopupId: null, freshIntents: [],
});
assert.equal(denied.granted, false);
if (!denied.granted) {
  assert.equal(denied.reason, "spacing");
  assert.equal(denied.retryAfterMs, POPUP_SPACING_MS - 60_000);
}
assert.equal(
  claim({
    id: "newsletter",
    now: now - 60_000 + POPUP_SPACING_MS,
    state: closed1mAgo,
    openPopupId: null,
    freshIntents: [],
  }).granted,
  true,
  "grants once 5 minutes passed since close",
);

// Spacing also runs from shown-at when close was never reported.
const shown2mAgo = state({
  lastPopupId: "feedback", lastShownAt: now - 120_000, lastClosedAt: null,
});
assert.equal(
  claim({ id: "help-us-decide", now, state: shown2mAgo, openPopupId: null, freshIntents: [] }).granted,
  false,
);

// Dismissed popup does not block others beyond spacing: after the
// gap, a different popup grants even though the last was dismissed.
assert.equal(
  claim({
    id: "personalization-quiz",
    now: now + POPUP_SPACING_MS,
    state: closed1mAgo,
    openPopupId: null,
    freshIntents: [],
  }).granted,
  true,
);

// Signup grace: no auto popup in the first 5 minutes of an account.
const grace = claim({
  id: "free-welcome",
  now,
  state: state({}),
  openPopupId: null,
  freshIntents: [],
  accountCreatedAt: now - 60_000,
});
assert.equal(grace.granted, false);
if (!grace.granted) {
  assert.equal(grace.reason, "signup-grace");
  assert.equal(grace.retryAfterMs, POPUP_SIGNUP_GRACE_MS - 60_000);
}
assert.equal(
  claim({
    id: "free-welcome", now, state: state({}), openPopupId: null,
    freshIntents: [], accountCreatedAt: now - POPUP_SIGNUP_GRACE_MS,
  }).granted,
  true,
  "grace ends at 5 minutes",
);
// Tour is onboarding: exempt from grace, still spacing-bound.
assert.equal(
  claim({
    id: "spotlight-tour", now, state: state({}), openPopupId: null,
    freshIntents: [], accountCreatedAt: now - 10_000,
    exemptFromSignupGrace: true,
  }).granted,
  true,
);
// Signed-out / unknown account age: no grace.
assert.equal(
  claim({
    id: "newsletter", now, state: state({}), openPopupId: null,
    freshIntents: [], accountCreatedAt: null,
  }).granted,
  true,
);

// Test/generating suppression always denies auto popups.
const suppressed = claim({
  id: "newsletter", now, state: state({}), openPopupId: null,
  freshIntents: [], suppressed: true,
});
assert.equal(suppressed.granted, false);
if (!suppressed.granted) assert.equal(suppressed.reason, "suppressed");

// One open at a time.
const stacked = claim({
  id: "newsletter", now, state: state({}),
  openPopupId: "welcome", freshIntents: [],
});
assert.equal(stacked.granted, false);
if (!stacked.granted) assert.equal(stacked.reason, "already-open");

// Priority queue: lower priority defers to a fresh higher intent;
// higher priority does not defer to a lower one.
const queued = claim({
  id: "upgrade", now, state: state({}), openPopupId: null,
  freshIntents: ["newsletter"],
});
assert.equal(queued.granted, false);
if (!queued.granted) assert.equal(queued.reason, "queued");
assert.equal(
  claim({
    id: "newsletter", now, state: state({}), openPopupId: null,
    freshIntents: ["upgrade", "feedback"],
  }).granted,
  true,
);

// User-invoked always opens, even inside spacing/grace/suppression.
assert.equal(
  claim({
    id: "upgrade", now, state: closed1mAgo, openPopupId: "welcome",
    freshIntents: ["spotlight-tour"], accountCreatedAt: now,
    suppressed: true, userInvoked: true,
  }).granted,
  true,
);

// Storage round-trip + corrupt state tolerance.
const mem = new Map<string, string>();
const storage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
};
writePopupState(storage, {
  lastPopupId: "newsletter",
  lastShownAt: now,
  lastClosedAt: now + 1000,
  accountCreatedAt: { u1: now - 999 },
});
assert.deepEqual(readPopupState(storage), {
  lastPopupId: "newsletter",
  lastShownAt: now,
  lastClosedAt: now + 1000,
  accountCreatedAt: { u1: now - 999 },
});
mem.set("studysmart:popup-coordinator:v1", "{broken");
assert.deepEqual(readPopupState(storage), {
  lastPopupId: null,
  lastShownAt: null,
  lastClosedAt: null,
  accountCreatedAt: {},
});

console.log("popupCoordinator.test.ts PASS");

// ---- Wave 96 signup timeline simulation -------------------------
// t=0 account created. Tour (grace-exempt) runs t=30s..90s.
// Every other auto popup must be denied until BOTH grace (5m
// from creation) and spacing (5m from tour close) pass, and
// popups after that are >=5m apart, same-id included.
{
  const t0 = now;
  let sim = state({});
  const tryClaim = (id: Parameters<typeof decidePopupClaim>[0]["id"], at: number, extra = {}) =>
    decidePopupClaim({
      id, now: at, state: sim, openPopupId: null, freshIntents: [],
      accountCreatedAt: t0, ...extra,
    });
  const record = (id: typeof sim.lastPopupId, shown: number, closed: number) => {
    sim = { ...sim, lastPopupId: id, lastShownAt: shown, lastClosedAt: closed };
  };
  // Tour exempt from grace, granted at 30s.
  assert.equal(tryClaim("spotlight-tour", t0 + 30_000, { exemptFromSignupGrace: true }).granted, true);
  record("spotlight-tour", t0 + 30_000, t0 + 90_000);
  // Nothing else in first 5 minutes, whatever it is.
  for (const id of ["welcome", "personalization-quiz", "free-welcome", "newsletter", "color-choice", "pet-choice", "review", "whats-new"] as const) {
    const d = tryClaim(id, t0 + 120_000);
    assert.equal(d.granted, false, `${id} inside grace`);
    if (!d.granted) assert.equal(d.reason, "signup-grace");
  }
  // Grace over at 5m, but spacing from tour close (90s+5m=390s) binds.
  const atGraceEnd = tryClaim("color-choice", t0 + POPUP_SIGNUP_GRACE_MS);
  assert.equal(atGraceEnd.granted, false);
  if (!atGraceEnd.granted) assert.equal(atGraceEnd.reason, "spacing");
  // At 390s color-choice grants; closes 400s.
  assert.equal(tryClaim("color-choice", t0 + 390_000).granted, true);
  record("color-choice", t0 + 390_000, t0 + 400_000);
  // Next popup AND same popup both wait full spacing.
  assert.equal(tryClaim("newsletter", t0 + 500_000).granted, false);
  assert.equal(tryClaim("color-choice", t0 + 500_000).granted, false, "same-id spacing (Wave 96)");
  assert.equal(tryClaim("newsletter", t0 + 400_000 + POPUP_SPACING_MS).granted, true);
}
console.log("popupCoordinator signup-timeline simulation PASS");
