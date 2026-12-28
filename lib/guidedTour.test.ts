/**
 * Wave 69 guided tour logic.
 * Run: npx tsx lib/guidedTour.test.ts
 */
import assert from "node:assert";
import {
  TOUR_STOPS,
  availableStops,
  hasDoneTour,
  markTourDone,
  shouldAutoStartTour,
  tooltipPosition,
  tooltipSide,
  tourDoneKey,
} from "./guidedTour";

// Stops: short, unique, real selectors, plain copy
assert.ok(TOUR_STOPS.length >= 7 && TOUR_STOPS.length <= 9, "7-9 stops");
assert.equal(new Set(TOUR_STOPS.map((s) => s.id)).size, TOUR_STOPS.length);
for (const s of TOUR_STOPS) {
  assert.ok(s.selector.length > 2 && s.section, s.id); // Wave 117 navigates pages
  assert.ok(s.title.length > 3 && s.body.length > 30, s.id);
  assert.ok(s.body.length < 220, `${s.id} body short`);
}

// Auto-start: brand-new only, once, home, nothing open
const now = new Date("2026-12-26T12:00:00Z");
const base = {
  userId: "u1",
  accountCreatedAt: "2026-12-26T11:00:00Z",
  now,
  done: false,
  alreadyWalkedThrough: false,
  onHome: true,
  dialogOpen: false,
  targetsPresent: true,
};
assert.equal(shouldAutoStartTour(base), true, "brand-new starts");
assert.equal(shouldAutoStartTour({ ...base, userId: null }), false, "signed-out no");
assert.equal(shouldAutoStartTour({ ...base, done: true }), false, "once only");
assert.equal(
  shouldAutoStartTour({ ...base, alreadyWalkedThrough: true }),
  false,
  "old welcome completers not re-walked",
);
assert.equal(
  shouldAutoStartTour({ ...base, accountCreatedAt: "2026-11-01T00:00:00Z" }),
  false,
  "current accounts never forced",
);
assert.equal(shouldAutoStartTour({ ...base, dialogOpen: true }), false, "waits for dialogs");
assert.equal(shouldAutoStartTour({ ...base, onHome: false }), false);
assert.equal(shouldAutoStartTour({ ...base, targetsPresent: false }), false);
assert.equal(shouldAutoStartTour({ ...base, accountCreatedAt: null }), false);
assert.equal(shouldAutoStartTour({ ...base, accountCreatedAt: "junk" }), false);

// Missing elements are skipped, order kept
const present = new Set(['#make-guide', '[data-tour="account"]']);
const avail = availableStops(TOUR_STOPS, (sel) => present.has(sel));
assert.deepEqual(avail.map((s) => s.id), ["make-guide", "account"]);

// Done state per account
const map = new Map<string, string>();
const storage = {
  getItem: (k: string) => map.get(k) ?? null,
  setItem: (k: string, v: string) => void map.set(k, v),
};
assert.equal(hasDoneTour(storage, "u1"), false);
markTourDone(storage, "u1");
assert.equal(hasDoneTour(storage, "u1"), true);
assert.equal(hasDoneTour(storage, "u2"), false, "per-account");
assert.equal(tourDoneKey(null), "studysmart:guided-tour-done:guest");

// Tooltip placement: below when room, above near bottom, clamped on phone
assert.equal(tooltipSide({ top: 100, left: 0, width: 100, height: 50 }, 800, 200), "below");
assert.equal(tooltipSide({ top: 650, left: 0, width: 100, height: 50 }, 800, 200), "above");
const phone = tooltipPosition({
  rect: { top: 300, left: 300, width: 80, height: 60 },
  viewportWidth: 390,
  viewportHeight: 700,
  tooltipWidth: 340,
  tooltipHeight: 210,
});
assert.ok(phone.left >= 12 && phone.left + 340 <= 390 - 12 + 1, "fits phone width");
assert.ok(phone.arrowLeft >= 18 && phone.arrowLeft <= 340 - 18, "arrow on card");
const bottom = tooltipPosition({
  rect: { top: 620, left: 20, width: 350, height: 60 },
  viewportWidth: 390,
  viewportHeight: 700,
  tooltipWidth: 340,
  tooltipHeight: 210,
});
assert.equal(bottom.side, "above");
assert.ok(bottom.top >= 12 && bottom.top + 210 <= 700, "fits phone height");

console.log("guidedTour.test.ts PASS");
