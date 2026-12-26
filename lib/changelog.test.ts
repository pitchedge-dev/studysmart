import assert from "node:assert";
import {
  CHANGELOG_ENTRIES,
  isAnnouncementLive,
  pickAnnouncement,
  shouldShowWhatsNewCard,
  unseenEntries,
  validateAnnouncementInput,
  type Announcement,
  type ChangelogEntry,
} from "./changelog";

// Seeded entries are real, dated, linked, and newest-first authored.
assert.ok(CHANGELOG_ENTRIES.length >= 6);
for (const e of CHANGELOG_ENTRIES) {
  assert.match(e.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(e.title.length > 5 && e.body.length > 40, e.id);
  assert.ok(e.href.startsWith("/") || e.href.startsWith("https://"), e.id);
}
assert.strictEqual(
  new Set(CHANGELOG_ENTRIES.map((e) => e.id)).size,
  CHANGELOG_ENTRIES.length,
  "ids unique",
);

const entries: ChangelogEntry[] = [
  { id: "a", date: "2026-12-26", tag: "New feature", title: "A", body: "x", href: "/", linkLabel: "Go" },
  { id: "b", date: "2026-12-20", tag: "Improved", title: "B", body: "x", href: "/", linkLabel: "Go" },
  { id: "c", date: "2026-12-01", tag: "Fixed", title: "C", body: "x", href: "/", linkLabel: "Go" },
];

// Long-standing account, nothing seen: newest first, capped.
assert.deepStrictEqual(
  unseenEntries({ entries, seenIds: [], accountCreatedAt: "2026-11-01T00:00:00Z" }).map((e) => e.id),
  ["a", "b", "c"],
);
assert.deepStrictEqual(
  unseenEntries({ entries, seenIds: [], accountCreatedAt: null, limit: 2 }).map((e) => e.id),
  ["a", "b"],
);
// Seen ids are excluded.
assert.deepStrictEqual(
  unseenEntries({ entries, seenIds: ["a", "c"], accountCreatedAt: null }).map((e) => e.id),
  ["b"],
);
// Brand-new account: no old news from before it existed.
assert.deepStrictEqual(
  unseenEntries({ entries, seenIds: [], accountCreatedAt: "2026-12-26T10:00:00Z" }).map((e) => e.id),
  ["a"],
);
assert.deepStrictEqual(
  unseenEntries({ entries, seenIds: [], accountCreatedAt: "2026-12-27T10:00:00Z" }),
  [],
);

// Card gating: signed-in only, unseen only, never tests, never stacked.
const base = { signedIn: true, unseenCount: 2, pathname: "/", anotherPopupOpen: false };
assert.strictEqual(shouldShowWhatsNewCard(base), true);
assert.strictEqual(shouldShowWhatsNewCard({ ...base, signedIn: false }), false);
assert.strictEqual(shouldShowWhatsNewCard({ ...base, unseenCount: 0 }), false);
assert.strictEqual(shouldShowWhatsNewCard({ ...base, anotherPopupOpen: true }), false);
assert.strictEqual(shouldShowWhatsNewCard({ ...base, pathname: "/final-test/abc" }), false);
assert.strictEqual(shouldShowWhatsNewCard({ ...base, pathname: "/guide/x/test" }), false);

const ann = (over: Partial<Announcement>): Announcement => ({
  id: "1",
  message: "Hello",
  linkUrl: null,
  linkLabel: null,
  priority: 0,
  startsAt: null,
  endsAt: null,
  isActive: true,
  createdAt: "2026-12-26T00:00:00Z",
  ...over,
});
const now = new Date("2026-12-26T12:00:00Z");

// Expiry / scheduling / inactive.
assert.strictEqual(isAnnouncementLive(ann({}), now), true);
assert.strictEqual(isAnnouncementLive(ann({ isActive: false }), now), false);
assert.strictEqual(isAnnouncementLive(ann({ endsAt: "2026-12-26T12:00:00Z" }), now), false, "ends at expiry");
assert.strictEqual(isAnnouncementLive(ann({ endsAt: "2026-12-27T00:00:00Z" }), now), true);
assert.strictEqual(isAnnouncementLive(ann({ startsAt: "2026-12-27T00:00:00Z" }), now), false);

// Pick: priority first, dismissed skipped, expired skipped, none = null.
assert.strictEqual(pickAnnouncement([], [], now), null);
assert.strictEqual(
  pickAnnouncement(
    [ann({ id: "low", priority: 1 }), ann({ id: "high", priority: 5 })],
    [],
    now,
  )?.id,
  "high",
);
assert.strictEqual(
  pickAnnouncement(
    [ann({ id: "low", priority: 1 }), ann({ id: "high", priority: 5 })],
    ["high"],
    now,
  )?.id,
  "low",
  "dismissing the top reveals the next queued",
);
assert.strictEqual(
  pickAnnouncement([ann({ id: "gone", endsAt: "2026-12-25T00:00:00Z" })], [], now),
  null,
);

// Admin input validation.
assert.strictEqual(validateAnnouncementInput({ message: "" }).ok, false);
assert.strictEqual(validateAnnouncementInput({ message: "x".repeat(181) }).ok, false);
assert.strictEqual(
  validateAnnouncementInput({ message: "Hi", linkUrl: "javascript:alert(1)" }).ok,
  false,
);
assert.strictEqual(
  validateAnnouncementInput({ message: "Hi", linkUrl: "//evil.example" }).ok,
  false,
);
assert.strictEqual(
  validateAnnouncementInput({ message: "Hi", linkUrl: "http://example.com" }).ok,
  false,
  "https only externally",
);
const good = validateAnnouncementInput({
  message: "  New: Arena coins!  ",
  linkUrl: "/whats-new",
  linkLabel: "See what's new",
  priority: 3.6,
  endsAt: "2027-01-02T00:00:00Z",
});
assert.ok(good.ok);
if (good.ok) {
  assert.strictEqual(good.value.message, "New: Arena coins!");
  assert.strictEqual(good.value.priority, 4);
  assert.strictEqual(good.value.startsAt, null);
}
assert.strictEqual(
  validateAnnouncementInput({
    message: "Hi",
    startsAt: "2027-01-02T00:00:00Z",
    endsAt: "2027-01-01T00:00:00Z",
  }).ok,
  false,
);

console.log("changelog.test.ts PASS");
