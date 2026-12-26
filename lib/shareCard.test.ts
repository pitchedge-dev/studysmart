import assert from "node:assert";
import {
  SHARE_CARD_SIZES,
  normalizeShareCardData,
  shareCardFilename,
  shareCardText,
  wrapLines,
} from "./shareCard";

// Real data passes through, cleaned.
const ok = normalizeShareCardData({
  kind: "test", headline: " 94% ", topic: "  Photosynthesis   basics ",
  detail: "18 of 20 correct", streak: 7.9, grade: "A",
});
assert.ok(ok);
assert.strictEqual(ok.headline, "94%");
assert.strictEqual(ok.topic, "Photosynthesis basics");
assert.strictEqual(ok.streak, 7);

// No real result → no card (never invent a score).
assert.strictEqual(normalizeShareCardData({ kind: "test", headline: "", topic: "X" }), null);
assert.strictEqual(normalizeShareCardData({ kind: "arena", headline: "10 pts", topic: " " }), null);

// Streak of 1 is not a streak; junk streaks are dropped.
assert.strictEqual(
  normalizeShareCardData({ kind: "arena", headline: "10 pts", topic: "X", streak: 1 })?.streak,
  undefined,
);
assert.strictEqual(
  normalizeShareCardData({ kind: "arena", headline: "10 pts", topic: "X", streak: NaN })?.streak,
  undefined,
);

// Share text carries the real numbers + site link, nothing private.
const text = shareCardText(ok);
assert.ok(text.includes("94%"));
assert.ok(text.includes("Photosynthesis basics"));
assert.ok(text.includes("18 of 20 correct"));
assert.ok(text.includes("studysmart-tau.vercel.app"));

// Filenames are safe slugs per format.
assert.strictEqual(
  shareCardFilename(ok, "square"),
  "studysmart-test-photosynthesis-basics-square.png",
);
assert.ok(shareCardFilename({ kind: "arena", headline: "1 pts", topic: "!!!" }, "story")
  .startsWith("studysmart-arena-result-story"));

// Sizes are the promised social formats.
assert.deepStrictEqual(SHARE_CARD_SIZES.square, { width: 1080, height: 1080 });
assert.deepStrictEqual(SHARE_CARD_SIZES.story, { width: 1080, height: 1920 });

// Wrapping respects width and line cap, ellipsising overflow.
const measure = (s: string) => s.length * 10;
assert.deepStrictEqual(wrapLines(measure, "one two three", 70, 3), ["one two", "three"]);
const capped = wrapLines(measure, "aa bb cc dd ee ff gg", 50, 2);
assert.strictEqual(capped.length, 2);
assert.ok(capped[1].endsWith("…"));

console.log("shareCard.test.ts PASS");
