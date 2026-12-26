import assert from "node:assert";
import {
  orderBrowseSubjectIds, orderByPersonalSubjects, orderHeroTiles,
  parsePersonalization, shouldOfferPersonalization, yourPathEmptyCopy,
  type Personalization,
} from "./personalization";

const p: Personalization = {
  gradeBand: "middle",
  subjects: ["Science", "Math"],
  goal: "test-prep",
  updatedAt: "2026-12-26T00:00:00.000Z",
};

// Validation: good answers round-trip, junk rejected, dupes removed.
assert.deepEqual(parsePersonalization(p), p);
assert.equal(parsePersonalization(null), null);
assert.equal(parsePersonalization({ ...p, gradeBand: "kindergarten" }), null);
assert.equal(parsePersonalization({ ...p, goal: "rich" }), null);
assert.equal(parsePersonalization({ ...p, subjects: [] }), null);
assert.equal(parsePersonalization({ ...p, subjects: ["Alchemy"] }), null);
assert.deepEqual(
  parsePersonalization({ ...p, subjects: ["Math", "Math", "Science"] })?.subjects,
  ["Math", "Science"]);

// Subject ordering: picked subjects first, in picked order, stable.
const items = [
  { id: 1, subject: "Math" as const },
  { id: 2, subject: "Science" as const },
  { id: 3, subject: "English & Literature" as const },
  { id: 4, subject: "Science" as const },
  { id: 5, subject: null },
];
assert.deepEqual(
  orderByPersonalSubjects(items, (i) => i.subject, p.subjects).map((i) => i.id),
  [2, 4, 1, 3, 5]);
assert.deepEqual(
  orderByPersonalSubjects(items, (i) => i.subject, []).map((i) => i.id),
  [1, 2, 3, 4, 5]);

// Hero tiles: goal drives order, subject boosts its tile.
const tiles = [
  "Study Guides", "Battle Arena", "Homework Help", "Music Studio",
  "Calculator", "My Pet", "Talk to the Founder", "For Schools & Families",
].map((label) => ({ label }));
assert.equal(orderHeroTiles(tiles, p)[0].label, "Battle Arena");
assert.equal(
  orderHeroTiles(tiles, { ...p, goal: "homework-help" })[0].label,
  "Homework Help");
assert.equal(
  orderHeroTiles(tiles, { ...p, goal: "better-grades", subjects: ["Music & Arts"] })[0].label,
  "Music Studio");
assert.deepEqual(
  orderHeroTiles(tiles, null).map((t) => t.label),
  tiles.map((t) => t.label));
// No tile lost or duplicated by reordering.
assert.equal(new Set(orderHeroTiles(tiles, p).map((t) => t.label)).size, tiles.length);

// Browse shelves start with their subjects.
const browse = ["math", "science", "history", "english"].map((id) => ({ id }));
assert.deepEqual(
  orderBrowseSubjectIds(browse, p).map((s) => s.id),
  ["science", "math", "history", "english"]);

// Offer gate: current + new accounts, capped at 2 dismissals,
// never while blocked (welcome/newsletter/test), never signed-out.
const base = { signedIn: true, hasAnswers: false, dismissals: 0, blocked: false };
assert.equal(shouldOfferPersonalization(base), true);
assert.equal(shouldOfferPersonalization({ ...base, dismissals: 1 }), true);
assert.equal(shouldOfferPersonalization({ ...base, dismissals: 2 }), false);
assert.equal(shouldOfferPersonalization({ ...base, hasAnswers: true }), false);
assert.equal(shouldOfferPersonalization({ ...base, signedIn: false }), false);
assert.equal(shouldOfferPersonalization({ ...base, blocked: true }), false);

// Your Path empty copy speaks to goal + first subject.
assert.match(yourPathEmptyCopy(p).title, /Science/);
assert.match(yourPathEmptyCopy(p).body, /test/i);
assert.match(yourPathEmptyCopy(null).title, /first answers/);
assert.equal(yourPathEmptyCopy(p).cta, "Make a Science guide");

console.log("personalization.test.ts PASS");
