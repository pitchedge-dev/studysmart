import assert from "node:assert";
import {
  canViewProfile, publicDisplayName, sanitizeProfileText, levelForXp,
  toggleFollowState, weeklyBars, parsePublicProfile, coverGradient,
} from "./publicProfile";

// Privacy matrix
assert.equal(canViewProfile({ visibility: "public", isSelf: false, isFriend: false, blocked: false }), true);
assert.equal(canViewProfile({ visibility: "friends", isSelf: false, isFriend: false, blocked: false }), false);
assert.equal(canViewProfile({ visibility: "friends", isSelf: false, isFriend: true, blocked: false }), true);
assert.equal(canViewProfile({ visibility: "private", isSelf: false, isFriend: true, blocked: false }), false);
assert.equal(canViewProfile({ visibility: "private", isSelf: true, isFriend: false, blocked: false }), true);
assert.equal(canViewProfile({ visibility: "public", isSelf: false, isFriend: true, blocked: true }), false);

// First-name default
assert.equal(publicDisplayName("Aarav Khanna", "admin_boss"), "Aarav");
assert.equal(publicDisplayName("", "admin_boss"), "admin_boss");

// Sanitizer strips contact info, flags removal
const s = sanitizeProfileText("Hi! mail me a@b.com or https://x.y or 555-123-4567 ok", 160);
assert.ok(!s.text.includes("@") && !s.text.includes("http") && !s.text.includes("555"));
assert.equal(s.removed, true);
assert.equal(sanitizeProfileText("I love biology", 160).removed, false);

// Levels
assert.deepEqual(levelForXp(0).level, 1);
assert.equal(levelForXp(100).level, 2);
assert.equal(levelForXp(399).level, 2);
assert.equal(levelForXp(400).level, 3);
assert.ok(levelForXp(250).fraction > 0 && levelForXp(250).fraction < 1);

// Follow toggle
assert.deepEqual(toggleFollowState({ following: false, followers: 3 }, false), { following: true, followers: 4 });
assert.deepEqual(toggleFollowState({ following: true, followers: 0 }, false), { following: false, followers: 0 });
assert.deepEqual(toggleFollowState({ following: false, followers: 3 }, true), { following: false, followers: 3 });

// Weekly bars honest zeros
const bars = weeklyBars([
  { date: "2026-12-21", xp: 0, questions: 0 },
  { date: "2026-12-22", xp: 50, questions: 5 },
]);
assert.equal(bars[0].heightPct, 4);
assert.equal(bars[1].heightPct, 100);

// Parse defensive
assert.equal(parsePublicProfile(null), null);
assert.equal(parsePublicProfile({}), null);
const p = parsePublicProfile({ username: "x", followers: -5, stats: { xp: 120 }, visibility: "bogus" });
assert.equal(p?.followers, 0);
assert.equal(p?.stats.xp, 120);
assert.equal(p?.visibility, "public");
assert.ok(coverGradient("nope").includes("gradient"));

console.log("publicProfile.test.ts: all assertions passed");
