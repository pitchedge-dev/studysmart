/**
 * School-only friending (Dec 6, Wave 9 item 1; user: "for schools you
 * can only friend people within your school").
 *
 * Pins the rule and its wiring:
 *  (1) canFriend — the pure decision: a school student cannot send /
 *      accept a request to someone outside their school; same-school
 *      works; an individual account is unaffected (may friend anyone,
 *      and may be friended by a school account).
 *  (2) The sharing surfaces — search scope, suggestions, group-chat
 *      picks, send-to-friend chips — only ever offer same-school
 *      people to a school account (filterShareableFriends /
 *      filterProfilesToSchoolMembers).
 *  (3) Grandfathering — nothing in this module deletes or declines
 *      anything: no remove/delete export exists here, and the rule
 *      helpers are pure (inputs unmutated). Existing friendships are
 *      never touched by the school rule; it only gates NEW requests.
 *  (4) Wiring — Friends.tsx sends / accepts through the /api/friends
 *      routes (server-side enforcement), and GroupChats.tsx refuses
 *      picks outside the offered (same-school) list.
 *
 * Run: npx tsx lib/friends.test.ts
 * (Plain node:assert, no network, no DB, no DOM. The routes
 * themselves are verified by the preview re-test, not here: they
 * need a live Supabase + service-role key.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CROSS_SCHOOL_FRIEND_MESSAGE,
  canFriend,
  filterProfilesToSchoolMembers,
  filterShareableFriends,
  friendSearchEmptyMessage,
  isSchoolRestricted,
} from "./friends";
import * as friendsModule from "./friends";
import type { Profile } from "./supabase";

const SCHOOL_A = "school-a-id";
const SCHOOL_B = "school-b-id";
const SCHOOL_C = "school-c-id";

// --- (1) canFriend: the pure school rule -------------------------------

// Individual accounts are unaffected: no school on either side.
assert.equal(canFriend([], []), true, "individual ↔ individual allowed");
assert.equal(
  canFriend([SCHOOL_A], []),
  true,
  "school student → individual allowed (either side individual)"
);
assert.equal(
  canFriend([], [SCHOOL_B]),
  true,
  "individual → school student allowed (either side individual)"
);

// Same school works — including the A/B/C test accounts, who are all
// members of Test School.
assert.equal(
  canFriend([SCHOOL_A], [SCHOOL_A]),
  true,
  "same-school request allowed"
);
assert.equal(
  canFriend([SCHOOL_A, SCHOOL_B], [SCHOOL_B, SCHOOL_C]),
  true,
  "multi-school users sharing one school allowed"
);

// A school student cannot friend someone outside their school.
assert.equal(
  canFriend([SCHOOL_A], [SCHOOL_B]),
  false,
  "different schools blocked"
);
assert.equal(
  canFriend([SCHOOL_A], [SCHOOL_B, SCHOOL_C]),
  false,
  "different schools blocked (multi-school, no overlap)"
);
assert.equal(
  canFriend([SCHOOL_A, SCHOOL_B], [SCHOOL_C]),
  false,
  "different schools blocked (multi-school actor, no overlap)"
);

// Purity: the rule never mutates its inputs.
{
  const actor = [SCHOOL_A];
  const other = [SCHOOL_B];
  canFriend(actor, other);
  assert.deepEqual(actor, [SCHOOL_A], "canFriend must not mutate actor ids");
  assert.deepEqual(other, [SCHOOL_B], "canFriend must not mutate other ids");
}

assert.equal(isSchoolRestricted([]), false, "no school → unrestricted");
assert.equal(
  isSchoolRestricted([SCHOOL_A]),
  true,
  "approved school → restricted"
);

assert.equal(
  typeof CROSS_SCHOOL_FRIEND_MESSAGE,
  "string",
  "block message is a string"
);
assert.ok(
  CROSS_SCHOOL_FRIEND_MESSAGE.length > 0,
  "block message is non-empty"
);
assert.match(
  CROSS_SCHOOL_FRIEND_MESSAGE,
  /own school/i,
  "block message says what the rule is"
);

// --- (2) Sharing surfaces only offer same-school people --------------

function profile(userId: string, username: string): Profile {
  return { user_id: userId, username, display_name: username };
}

const sameSchool = new Set(["user-a", "user-b"]);
const mixed: Profile[] = [
  profile("user-a", "alice"),
  profile("user-out", "outsider"),
  profile("user-b", "bob"),
];

// Individual account: everything passes through untouched.
assert.deepEqual(
  filterProfilesToSchoolMembers(mixed, null),
  mixed,
  "individual search/suggestions unfiltered"
);
// School account: only same-school profiles survive.
assert.deepEqual(
  filterProfilesToSchoolMembers(mixed, sameSchool).map((p) => p.user_id),
  ["user-a", "user-b"],
  "school search/suggestions keep same-school only"
);
assert.deepEqual(
  filterProfilesToSchoolMembers(mixed, new Set()),
  [],
  "empty school set matches nobody"
);

type Entry = { friendshipId: string; profile: Profile | null };
const entries: Entry[] = [
  { friendshipId: "f1", profile: profile("user-a", "alice") },
  { friendshipId: "f2", profile: profile("user-out", "outsider") },
  { friendshipId: "f3", profile: null },
];

// Individual account: all entries shareable, including the one whose
// profile failed to load.
assert.deepEqual(
  filterShareableFriends(entries, null),
  entries,
  "individual shares with all accepted friends"
);
// School account: same-school only, and a null profile fails closed
// (its school cannot be verified, so it is not offered).
assert.deepEqual(
  filterShareableFriends(entries, sameSchool).map((e) => e.friendshipId),
  ["f1"],
  "school shares only with same-school friends; null profile excluded"
);

// Purity again: the filters return new arrays and leave inputs alone.
{
  const before = [...entries];
  filterShareableFriends(entries, sameSchool);
  assert.deepEqual(entries, before, "filter must not mutate entries");
}

// --- (3) Grandfathering: no deletion logic in this module ------------
//
// The school rule gates NEW requests only. This module must not gain
// a way to delete a friendship: there is no remove/delete export,
// and the only Supabase writes reachable from here are the
// request/respond API calls (insert pending / accept / explicit
// decline by the addressee). An existing accepted row is never
// touched by any of these helpers.
assert.equal(
  "removeFriend" in friendsModule,
  false,
  "no removeFriend export — this module cannot delete friendships"
);
assert.equal(
  "deleteFriendship" in friendsModule,
  false,
  "no deleteFriendship export — this module cannot delete friendships"
);
assert.equal(
  "removeFriendship" in friendsModule,
  false,
  "no removeFriendship export — this module cannot delete friendships"
);
// Same-school pairs stay allowed, so the A/B/C test accounts' existing
// friendships keep working through the rule unchanged.
assert.equal(
  canFriend([SCHOOL_A], [SCHOOL_A]),
  true,
  "grandfathered same-school friendships still pass the rule"
);

// --- (4) Wiring: the UI goes through the server-side routes -----------

const friendsSource = readFileSync(
  join(process.cwd(), "components", "Friends.tsx"),
  "utf8"
);
assert.ok(
  friendsSource.includes("sendFriendRequestChecked"),
  "Friends.tsx must send requests via the checked (API-route) wrapper"
);
assert.ok(
  friendsSource.includes("respondToFriendRequestChecked"),
  "Friends.tsx must accept/decline via the checked (API-route) wrapper"
);
assert.ok(
  !friendsSource.includes("sendFriendRequest(user.id"),
  "Friends.tsx must not call the direct (unenforced) sendFriendRequest"
);
assert.ok(
  friendsSource.includes("filterShareableFriends"),
  "Friends.tsx must filter what it hands to the sharing surfaces"
);
assert.ok(
  friendsSource.includes("listSameSchoolUserIds"),
  "Friends.tsx must load the caller's school scope"
);
assert.ok(
  friendsSource.includes("schoolOnly"),
  "Friends.tsx must tell GroupChats when the caller is school-only"
);

const groupChatsSource = readFileSync(
  join(process.cwd(), "components", "GroupChats.tsx"),
  "utf8"
);
assert.ok(
  groupChatsSource.includes("schoolOnly"),
  "GroupChats.tsx must accept the schoolOnly flag"
);
assert.ok(
  groupChatsSource.includes("Only friends in your school can join a group."),
  "GroupChats.tsx must refuse out-of-school picks with the school message"
);

const requestRoute = readFileSync(
  join(process.cwd(), "app", "api", "friends", "request", "route.ts"),
  "utf8"
);
assert.ok(
  requestRoute.includes("checkFriendshipAllowed"),
  "request route must run the server-side school check"
);
assert.ok(
  requestRoute.includes("CROSS_SCHOOL_FRIEND_MESSAGE"),
  "request route must reject cross-school with the school message"
);
assert.ok(
  requestRoute.includes("getSupabaseServiceRole"),
  "request route must prefer the service-role client for membership reads"
);

const respondRoute = readFileSync(
  join(process.cwd(), "app", "api", "friends", "respond", "route.ts"),
  "utf8"
);
assert.ok(
  respondRoute.includes("checkFriendshipAllowed"),
  "respond route must re-check the school rule before accepting"
);
assert.ok(
  respondRoute.includes("Row stays pending on purpose"),
  "respond route must leave a blocked accept pending, not delete it"
);

// --- (5) Wave 29 Job E: an empty friend search says so -------------
//
// The Wave 27 re-test: searching for a user who cannot be found
// (e.g. an outside-school account) returned no result and no Add
// button, but no "not found" feedback either — the user was left
// guessing whether the search ran. Both search paths (live partial
// search while typing, exact Search-button lookup) now share one
// plain empty state, and a stale search resolving late cannot
// clobber a newer search's results/message.

assert.match(
  friendSearchEmptyMessage("outsider", false),
  /No results found/,
  "empty search says no results found"
);
assert.ok(
  friendSearchEmptyMessage("outsider", false).includes('"outsider"'),
  "empty message names the searched username"
);
assert.match(
  friendSearchEmptyMessage("outsider", false),
  /Try a different name or username/,
  "empty message hints at trying another name"
);
assert.ok(
  !friendSearchEmptyMessage("outsider", false).includes("school"),
  "unrestricted search does not mention school"
);
assert.match(
  friendSearchEmptyMessage("outsider", true),
  /Only people in your school can be found here/,
  "school-restricted search explains the school scope"
);
// The message must not claim the account does not exist: a
// school-scoped search hides outside-school accounts that do exist.
for (const restricted of [false, true]) {
  const msg = friendSearchEmptyMessage("outsider", restricted);
  assert.ok(
    !/does not exist|No account found/i.test(msg),
    "empty message never claims the account does not exist"
  );
}

// Wiring: both search paths build the empty state with the one
// helper — the old two wordings are gone.
assert.ok(
  friendsSource.includes("friendSearchEmptyMessage"),
  "Friends.tsx must use friendSearchEmptyMessage for the empty state"
);
assert.ok(
  !friendsSource.includes("No usernames matching"),
  "old live-search wording replaced by the shared empty message"
);
assert.ok(
  !friendsSource.includes("No account found for"),
  "old exact-search wording replaced by the shared empty message"
);
const runSearchBody = friendsSource.slice(
  friendsSource.indexOf("async function runSearch"),
  friendsSource.indexOf("async function doSearch")
);
assert.ok(
  runSearchBody.includes("friendSearchEmptyMessage"),
  "live search must use the shared empty message"
);
assert.ok(
  runSearchBody.includes("setSearchMessage(null)"),
  "live search must clear the old empty message when a new search starts"
);
const doSearchBody = friendsSource.slice(
  friendsSource.indexOf("async function doSearch"),
  friendsSource.indexOf("return (", friendsSource.indexOf("async function doSearch"))
);
assert.ok(
  doSearchBody.includes("friendSearchEmptyMessage"),
  "exact search must use the shared empty message"
);
// Generation guard: only the latest search may write state, so a
// stale live search resolving after the exact lookup cannot wipe
// its results/message and leave an empty search with no feedback.
assert.ok(
  friendsSource.includes("searchSeqRef"),
  "Friends.tsx must guard concurrent searches with a sequence ref"
);
assert.ok(
  friendsSource.includes("searchSeqRef.current !== seq"),
  "stale searches must bail out instead of writing state"
);
assert.ok(
  runSearchBody.includes("searchSeqRef.current !== seq"),
  "live search must bail out when a newer search started"
);
assert.ok(
  doSearchBody.includes("searchSeqRef.current !== seq"),
  "exact search must bail out when a newer search started"
);

console.log("friends (school-only) tests: all passed.");
