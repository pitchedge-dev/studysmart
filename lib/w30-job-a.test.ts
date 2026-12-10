/**
 * Wave 30 Job A — friend requests pop up BIG and BOLD.
 *
 * User (Dec 9): "when you send a friend request to someone it should
 * pop up big and bold."
 *
 * Pins the wiring (no test renderer in this repo, so — like
 * lib/friends.test.ts — the test reads components/Friends.tsx):
 *  (1) Sending still goes through the SAME checked send function
 *      (sendFriendRequestChecked → /api/friends/request, school rule
 *      enforced server-side), and on success the popup state is set
 *      with the recipient's profile — not a small notice.
 *  (2) The popup is a large, bold modal: role="dialog", the
 *      recipient's avatar + display name + @username in large bold
 *      type, and a clear dismiss button that clears the state.
 *  (3) An incoming request is a large, bold card at the TOP of the
 *      Friends page (above the search), with a big avatar, the
 *      sender's name in large bold type, and big Accept / Decline
 *      buttons wired to the SAME respond function
 *      (respondToFriendRequestChecked).
 *  (4) School-only friending enforcement is untouched: the checked
 *      send/respond wrappers are still the only paths, and the old
 *      plain "Friend requests for you" list is gone.
 *
 * Run: npx tsx lib/w30-job-a.test.ts
 * (Plain node:assert, no network, no DB, no DOM. The live behaviour
 * — the popup appearing on send, the recipient seeing the big card —
 * is verified by the preview re-test, not here.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const friendsSource = readFileSync(
  join(process.cwd(), "components", "Friends.tsx"),
  "utf8"
);

// --- (1) Send path: same checked function, popup state set ----------

assert.ok(
  friendsSource.includes("sendFriendRequestChecked(user.id, profile.user_id)"),
  "sending must still call sendFriendRequestChecked with caller + recipient"
);
assert.ok(
  friendsSource.includes(
    "const [sentPopup, setSentPopup] = useState<Profile | null>(null)"
  ),
  "Friends.tsx must hold the sent-request popup state (recipient profile or null)"
);
const addFriendBody = friendsSource.slice(
  friendsSource.indexOf("async function addFriend"),
  friendsSource.indexOf("async function runSearch")
);
assert.ok(
  addFriendBody.includes("setSentPopup(profile)"),
  "on a successful send the popup state must be set with the recipient's profile"
);
assert.ok(
  !friendsSource.includes("Friend request sent to @"),
  "the old small notice for a sent request is gone — the popup replaces it"
);
assert.ok(
  addFriendBody.includes("sendFriendRequestChecked"),
  "addFriend must send through the checked wrapper (server-enforced school rule)"
);
assert.ok(
  !friendsSource.includes("sendFriendRequest(user.id"),
  "Friends.tsx must not call the direct (unenforced) sendFriendRequest"
);

// --- (2) The popup is a LARGE, BOLD modal ---------------------------

const popupBody = friendsSource.slice(
  friendsSource.indexOf('role="dialog"'),
  friendsSource.indexOf('role="dialog"') + 3000
);
assert.ok(
  friendsSource.includes('role="dialog"'),
  "the sent-request popup must be a dialog"
);
assert.ok(
  friendsSource.includes('aria-modal="true"'),
  "the popup must be a modal dialog"
);
assert.ok(
  popupBody.includes("Friend request sent!"),
  "the popup must say the request was sent, big and bold"
);
assert.ok(
  popupBody.includes("text-2xl font-extrabold"),
  "the popup heading must be large and bold (text-2xl font-extrabold)"
);
assert.ok(
  popupBody.includes("sentPopup.display_name"),
  "the popup must show the recipient's display name"
);
assert.ok(
  popupBody.includes("sentPopup.username"),
  "the popup must show the recipient's @username"
);
assert.ok(
  popupBody.includes("size={72}"),
  "the popup must show the recipient's avatar large (size 72)"
);
assert.ok(
  popupBody.includes("text-xl font-extrabold"),
  "the recipient's name in the popup must be large and bold"
);
assert.ok(
  popupBody.includes("Got it"),
  "the popup must have a clear dismiss button"
);
assert.ok(
  popupBody.includes("onClick={() => setSentPopup(null)}"),
  "dismissing the popup must clear the popup state"
);
assert.ok(
  friendsSource.includes("fixed inset-0 z-50"),
  "the popup must be a full-screen overlay modal, not an inline notice"
);

// --- (3) Incoming requests: prominent card, top of the page ---------

assert.ok(
  friendsSource.includes("New friend request!"),
  "incoming requests must get a prominent 'New friend request!' heading"
);
const incomingIdx = friendsSource.indexOf("New friend request!");
const searchIdx = friendsSource.indexOf('placeholder="Search by username…"');
assert.ok(
  incomingIdx !== -1 && searchIdx !== -1 && incomingIdx < searchIdx,
  "the incoming-request card must sit above the search box, at the top of the Friends page"
);
const incomingBody = friendsSource.slice(
  friendsSource.indexOf('role="alert"'),
  friendsSource.indexOf("{outgoing.length > 0")
);
assert.ok(
  incomingBody.includes("text-xl font-extrabold"),
  "the incoming heading must be large and bold"
);
assert.ok(
  incomingBody.includes("border-2 border-brand-500"),
  "the incoming card must stand out with a thick brand border"
);
assert.ok(
  incomingBody.includes("size={56}"),
  "the incoming card must show the sender's avatar large (size 56)"
);
assert.ok(
  incomingBody.includes("text-lg font-extrabold"),
  "the sender's name must be large and bold"
);
assert.ok(
  incomingBody.includes("px-5 py-3 text-base font-bold"),
  "Accept / Decline must be big buttons, not small ones"
);
assert.ok(
  incomingBody.includes("respondToFriendRequestChecked(\n"),
  "incoming Accept/Decline must go through the checked respond wrapper"
);
assert.ok(
  /respondToFriendRequestChecked\(\s*row\.id,\s*true/.test(incomingBody),
  "Accept must call respondToFriendRequestChecked(row.id, true)"
);
assert.ok(
  /respondToFriendRequestChecked\(\s*row\.id,\s*false/.test(incomingBody),
  "Decline must call respondToFriendRequestChecked(row.id, false)"
);
assert.ok(
  incomingBody.includes('role="alert"'),
  "the incoming card must be marked as an alert so it cannot be missed"
);

// --- (4) School-only enforcement untouched; old list gone -----------

assert.ok(
  !friendsSource.includes("Friend requests for you"),
  "the old plain 'Friend requests for you' list is gone — replaced by the prominent card"
);
assert.ok(
  friendsSource.includes("respondToFriendRequestChecked"),
  "Friends.tsx must still answer requests via the checked wrapper"
);
const requestRoute = readFileSync(
  join(process.cwd(), "app", "api", "friends", "request", "route.ts"),
  "utf8"
);
assert.ok(
  requestRoute.includes("checkFriendshipAllowed"),
  "request route must still run the server-side school check"
);
const respondRoute = readFileSync(
  join(process.cwd(), "app", "api", "friends", "respond", "route.ts"),
  "utf8"
);
assert.ok(
  respondRoute.includes("checkFriendshipAllowed"),
  "respond route must still re-check the school rule before accepting"
);

console.log("w30-job-a (big bold friend requests) tests: all passed.");
