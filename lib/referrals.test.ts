/**
 * Wave 62 tests: referral reward/abuse rules + streak nudge
 * eligibility. Run: npx sucrase-node lib/referrals.test.ts
 */
import assert from "node:assert";
import {
  decideClaim,
  decideGrant,
  decideReward,
  inviteeDisplayName,
  normalizeReferralCode,
  referralLink,
  rewardedInWindow,
  REFERRAL_MONTHLY_CAP,
} from "./referrals";
import {
  buildComebackEmailDraft,
  decideNudge,
  EMPTY_NUDGE_STATE,
  markNudgeShown,
  type NudgeDay,
} from "./streakNudge";

// --- Code format ---------------------------------------------------
assert.equal(normalizeReferralCode("ref-abc234"), "REF-ABC234");
assert.equal(normalizeReferralCode(" ABC234 "), "REF-ABC234");
assert.equal(normalizeReferralCode("REF-ABC10O"), null); // 1/0/O excluded
assert.equal(normalizeReferralCode("REF-ABC23"), null);
assert.equal(normalizeReferralCode(""), null);
assert.equal(normalizeReferralCode(null), null);
assert.equal(
  referralLink("https://studysmart-tau.vercel.app/", "REF-ABC234"),
  "https://studysmart-tau.vercel.app/?ref=REF-ABC234"
);

// --- Privacy: first name only --------------------------------------
assert.equal(inviteeDisplayName("Maya Patel"), "Maya");
assert.equal(inviteeDisplayName("maya@example.com"), "A friend");
assert.equal(inviteeDisplayName(null), "A friend");
assert.equal(inviteeDisplayName("  "), "A friend");

// --- Claim anti-abuse ----------------------------------------------
assert.deepEqual(
  decideClaim({ inviterId: "a", inviteeId: "a", inviteeAlreadyReferred: false }),
  { ok: false, reason: "self-referral" }
);
assert.deepEqual(
  decideClaim({ inviterId: "a", inviteeId: "b", inviteeAlreadyReferred: true }),
  { ok: false, reason: "already-referred" }
);
assert.deepEqual(
  decideClaim({ inviterId: null, inviteeId: "b", inviteeAlreadyReferred: false }),
  { ok: false, reason: "unknown-code" }
);
assert.deepEqual(
  decideClaim({ inviterId: "a", inviteeId: "b", inviteeAlreadyReferred: false }),
  { ok: true }
);

// --- Reward: only after a real action, once, inviter capped --------
assert.equal(
  decideReward({ status: "joined", hasRealAction: false, inviterRewardedLast30Days: 0 }).reason,
  "no-real-action"
);
assert.equal(
  decideReward({ status: "rewarded", hasRealAction: true, inviterRewardedLast30Days: 0 }).reason,
  "already-rewarded"
);
const both = decideReward({ status: "joined", hasRealAction: true, inviterRewardedLast30Days: 0 });
assert.ok(both.inviteeReward && both.inviterReward);
const capped = decideReward({
  status: "joined",
  hasRealAction: true,
  inviterRewardedLast30Days: REFERRAL_MONTHLY_CAP,
});
assert.ok(capped.inviteeReward && !capped.inviterReward);
assert.equal(capped.reason, "inviter-cap-reached");

const now = new Date("2026-12-26T12:00:00Z");
assert.equal(
  rewardedInWindow(
    [
      { rewardedAt: "2026-12-20T12:00:00Z" },
      { rewardedAt: "2026-11-01T12:00:00Z" }, // outside 30d
      { rewardedAt: null },
    ],
    now
  ),
  1
);

// --- Grant: stacks, never overwrites paid/school/family ------------
const fresh = decideGrant(null, null, now);
assert.ok(fresh.grant && fresh.endsAt === "2027-01-02T12:00:00.000Z");
const stacked = decideGrant(
  { plan: "scholar", status: "trialing", endsAt: "2026-12-30T12:00:00Z", stripeSubscriptionId: null },
  null,
  now
);
assert.ok(stacked.grant && stacked.endsAt === "2027-01-06T12:00:00.000Z");
const expired = decideGrant(
  { plan: "scholar", status: "trialing", endsAt: "2026-12-01T12:00:00Z", stripeSubscriptionId: null },
  null,
  now
);
assert.ok(expired.grant && expired.endsAt === "2027-01-02T12:00:00.000Z");
assert.equal(
  decideGrant(
    { plan: "scholar", status: "active", endsAt: null, stripeSubscriptionId: "sub_123" },
    null,
    now
  ).grant,
  false
);
assert.equal(
  decideGrant({ plan: "school", status: "active", endsAt: null, stripeSubscriptionId: null }, null, now).grant,
  false
);
assert.equal(decideGrant(null, "family", now).grant, false);

// --- Nudge eligibility ----------------------------------------------
const studyDay: NudgeDay = {
  questionsAnswered: 5, sectionsCompleted: 0, guidesGenerated: 0, focusSessions: 0,
};
const evening = new Date(2026, 11, 26, 19, 0); // Dec 26 19:00 local
const morning = new Date(2026, 11, 26, 9, 0);

// Rescue: studied yesterday, evening, streak alive.
const rescue = decideNudge({
  days: { "2026-12-25": studyDay }, streak: 4,
  state: EMPTY_NUDGE_STATE, inTest: false, now: evening,
});
assert.equal(rescue?.kind, "rescue");
assert.equal(rescue?.streak, 4);
// Not in the morning, not during a test, not twice a day.
assert.equal(decideNudge({
  days: { "2026-12-25": studyDay }, streak: 4,
  state: EMPTY_NUDGE_STATE, inTest: false, now: morning,
}), null);
assert.equal(decideNudge({
  days: { "2026-12-25": studyDay }, streak: 4,
  state: EMPTY_NUDGE_STATE, inTest: true, now: evening,
}), null);
const afterRescue = markNudgeShown(EMPTY_NUDGE_STATE, rescue!, evening);
assert.equal(decideNudge({
  days: { "2026-12-25": studyDay }, streak: 4,
  state: afterRescue, inTest: false, now: evening,
}), null);
// Already studied today / no history at all.
assert.equal(decideNudge({
  days: { "2026-12-26": studyDay, "2026-12-25": studyDay }, streak: 5,
  state: EMPTY_NUDGE_STATE, inTest: false, now: evening,
}), null);
assert.equal(decideNudge({
  days: {}, streak: 0, state: EMPTY_NUDGE_STATE, inTest: false, now: evening,
}), null);

// Comeback: absent 8 days, once per absence.
const comeback = decideNudge({
  days: { "2026-12-18": studyDay }, streak: 0,
  state: EMPTY_NUDGE_STATE, inTest: false, now: morning,
});
assert.equal(comeback?.kind, "comeback");
assert.equal(comeback?.daysAbsent, 8);
const afterComeback = markNudgeShown(EMPTY_NUDGE_STATE, comeback!, morning);
assert.equal(decideNudge({
  days: { "2026-12-18": studyDay }, streak: 0,
  state: afterComeback, inTest: false, now: evening,
}), null);
// Absent 3 days: neither rescue (not yesterday) nor comeback.
assert.equal(decideNudge({
  days: { "2026-12-23": studyDay }, streak: 0,
  state: EMPTY_NUDGE_STATE, inTest: false, now: evening,
}), null);

// Email draft is queued-only, never sent.
const draft = buildComebackEmailDraft({
  firstName: "Maya", decision: comeback!, lastGuideTitle: "Photosynthesis",
});
assert.equal(draft.status, "draft-queued-no-sender");
assert.ok(draft.text.includes("Photosynthesis"));

console.log("referrals.test.ts: ALL PASS");
