import assert from "node:assert";
import {
  decideInviteAuto, inviteProgress, inviteShareLinks, parseInviteState,
  recordInviteAutoShown, snoozeInvite, EMPTY_INVITE_STATE,
  INVITE_SNOOZE_MS,
} from "./invitePopup";

const NOW = 1_800_000_000_000;
const base = { signedIn: true, suppressed: false, milestoneKey: "guide:1", state: { ...EMPTY_INVITE_STATE }, now: NOW };

assert.equal(decideInviteAuto(base).show, true);
assert.deepEqual(decideInviteAuto({ ...base, signedIn: false }), { show: false, reason: "signed-out" });
assert.deepEqual(decideInviteAuto({ ...base, suppressed: true }), { show: false, reason: "suppressed" });

// Snooze 7d after dismiss.
const snoozed = snoozeInvite({ ...EMPTY_INVITE_STATE }, NOW);
assert.equal(snoozed.snoozedUntil, NOW + INVITE_SNOOZE_MS);
assert.equal(decideInviteAuto({ ...base, state: snoozed, now: NOW + 1000 }).show, false);
assert.equal(decideInviteAuto({ ...base, state: snoozed, now: NOW + INVITE_SNOOZE_MS + 1 }).show, true);

// Same milestone never twice; min 7d gap; cap 2/30d.
const shown = recordInviteAutoShown({ ...EMPTY_INVITE_STATE }, "guide:1", NOW);
assert.deepEqual(decideInviteAuto({ ...base, state: shown, now: NOW + 8 * 864e5 }), { show: false, reason: "duplicate" });
assert.deepEqual(decideInviteAuto({ ...base, milestoneKey: "arena:1", state: shown, now: NOW + 864e5 }), { show: false, reason: "too-soon" });
const two = recordInviteAutoShown(shown, "arena:1", NOW - 8 * 864e5);
assert.deepEqual(decideInviteAuto({ ...base, milestoneKey: "streak:7", state: two, now: NOW + 8 * 864e5 }), { show: false, reason: "cap" });
assert.equal(decideInviteAuto({ ...base, milestoneKey: "streak:7", state: two, now: NOW + 31 * 864e5 }).show, true);

// Share links carry message + link, encoded.
const links = inviteShareLinks("https://studysmart-tau.vercel.app/?ref=REF-ABC234");
assert.ok(links.whatsapp.startsWith("https://wa.me/?text="));
assert.ok(decodeURIComponent(links.whatsapp).includes("REF-ABC234"));
assert.ok(links.imessage.startsWith("sms:&body="));
assert.ok(links.email.startsWith("mailto:?subject="));

// Progress from real rows.
assert.deepEqual(
  inviteProgress({ invites: [{ status: "rewarded" }, { status: "joined" }], rewardedLast30Days: 1, monthlyCap: 4 }),
  { joined: 2, rewarded: 1, remainingThisMonth: 3, cap: 4 },
);
assert.equal(inviteProgress({ invites: [], rewardedLast30Days: 9, monthlyCap: 4 }).remainingThisMonth, 0);

// Corrupt state parses safe.
assert.deepEqual(parseInviteState("nope"), EMPTY_INVITE_STATE);
assert.deepEqual(parseInviteState(null), EMPTY_INVITE_STATE);
console.log("invitePopup.test.ts: all assertions passed");
