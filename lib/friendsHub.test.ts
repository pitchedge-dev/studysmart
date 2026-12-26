/** Wave 74 Friends hub panels. Run: npx tsx lib/friendsHub.test.ts */
import assert from "node:assert";
import { FRIENDS_PANELS, isFriendsPanelId } from "./friendsHub";
import { NAV_GROUPS } from "./navGroups";

assert.equal(FRIENDS_PANELS.length, 4);
assert.deepEqual(
  FRIENDS_PANELS.map((p) => p.id),
  ["friends-people", "friends-squads", "friends-quests", "friends-invite"],
);
for (const p of FRIENDS_PANELS) {
  assert.ok(p.label.length > 0 && p.blurb.length > 0);
  assert.ok(isFriendsPanelId(p.id));
}
assert.equal(isFriendsPanelId("friends-nope"), false);

// Friends is its own top-level nav group (not buried in Tasks),
// with one plain home + one anchor deep-link per panel.
const group = NAV_GROUPS.find((g) => g.id === "friends");
assert.ok(group, "top-level Friends nav group exists");
const plain = group.items.filter((i) => i.section === "friends" && !i.anchor);
assert.equal(plain.length, 1, "exactly one plain Friends home");
for (const p of FRIENDS_PANELS) {
  assert.ok(
    group.items.some((i) => i.section === "friends" && i.anchor === p.id),
    `nav deep-link for ${p.id}`,
  );
}
const tasks = NAV_GROUPS.find((g) => g.id === "tasks");
assert.ok(tasks && !tasks.items.some((i) => i.section === "friends"),
  "Friends no longer buried in Tasks");

console.log("friendsHub.test.ts PASS");
