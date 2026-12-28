/** Wave 95 Friends separate screens. Run: npx tsx lib/friendsHub.test.ts */
import assert from "node:assert";
import {
  FRIENDS_PANELS, friendsPanelFromAnchor, friendsPanelFromHash,
  hashForFriendsPanel, isFriendsPanelId,
} from "./friendsHub";
import { NAV_GROUPS } from "./navGroups";

assert.equal(FRIENDS_PANELS.length, 6);
assert.deepEqual(
  FRIENDS_PANELS.map((p) => p.id),
  [
    "friends-people", "friends-squads", "friends-quests",
    "friends-leaderboard", "friends-invite", "friends-messages",
  ],
);
for (const p of FRIENDS_PANELS) {
  assert.ok(p.label.length > 0 && p.blurb.length > 0 && p.slug.length > 0);
  assert.ok(isFriendsPanelId(p.id));
  // Hash round-trip: every screen is deep-linkable and Back-safe.
  assert.equal(hashForFriendsPanel(p.id), `#friends/${p.slug}`);
  assert.equal(friendsPanelFromHash(hashForFriendsPanel(p.id)), p.id);
  assert.equal(friendsPanelFromHash(`#friends/${p.id}`), p.id);
  assert.equal(friendsPanelFromHash(`#${p.id}`), p.id);
  assert.equal(friendsPanelFromAnchor(p.id), p.id);
  assert.equal(friendsPanelFromAnchor(p.slug), p.id);
}
assert.equal(isFriendsPanelId("friends-nope"), false);
assert.equal(friendsPanelFromHash(""), null);
assert.equal(friendsPanelFromHash(null), null);
assert.equal(friendsPanelFromHash("#your-path"), null);
assert.equal(friendsPanelFromHash("#friends/nope"), null);
assert.equal(friendsPanelFromAnchor("classroom"), null);
assert.equal(friendsPanelFromAnchor(undefined), null);
// Legacy short anchors from older nav entries still route.
assert.equal(friendsPanelFromAnchor("quests"), "friends-quests");
assert.equal(friendsPanelFromAnchor("invite"), "friends-invite");

// Friends is its own top-level nav group (not buried in Tasks),
// with one plain home + one screen deep-link per panel.
const group = NAV_GROUPS.find((g) => g.id === "friends");
assert.ok(group, "top-level Friends nav group exists");
const plain = group.items.filter((i) => i.section === "friends" && !i.anchor);
assert.equal(plain.length, 1, "exactly one plain Friends home");
for (const p of FRIENDS_PANELS) {
  // Wave 115: Quests lives under Study Guides in nav (panel still Friends-hosted).
  const host = p.id === "friends-quests" ? NAV_GROUPS.find((g) => g.id === "learn")! : group;
  assert.ok(
    host.items.some((i) => i.section === "friends" && i.anchor === p.id),
    `nav deep-link for ${p.id}`,
  );
}
const tasks = NAV_GROUPS.find((g) => g.id === "tasks");
assert.ok(tasks && !tasks.items.some((i) => i.section === "friends"),
  "Friends no longer buried in Tasks");

console.log("friendsHub.test.ts PASS");
