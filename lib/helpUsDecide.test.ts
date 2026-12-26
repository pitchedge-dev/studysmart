import assert from "node:assert";
import {
  ANSWERED_GAP_MS,
  AUTO_INVITE_GAP_MS,
  DECIDE_CHOICES,
  decideNoteText,
  isDecideChoiceId,
  shouldAutoInvite,
} from "./helpUsDecide";

const now = 1_800_000_000_000;

// Never auto-invite when the moment isn't safe (tests/arena).
assert.strictEqual(
  shouldAutoInvite({ now, lastSeenAt: null, lastAnsweredAt: null, allowAuto: false }),
  false,
);
// First time, safe moment → invite.
assert.strictEqual(
  shouldAutoInvite({ now, lastSeenAt: null, lastAnsweredAt: null, allowAuto: true }),
  true,
);
// Seen yesterday → capped.
assert.strictEqual(
  shouldAutoInvite({ now, lastSeenAt: now - 24 * 3600 * 1000, lastAnsweredAt: null, allowAuto: true }),
  false,
);
// Seen just past the gap → invite again.
assert.strictEqual(
  shouldAutoInvite({ now, lastSeenAt: now - AUTO_INVITE_GAP_MS - 1, lastAnsweredAt: null, allowAuto: true }),
  true,
);
// Answered recently → long quiet period even if invite gap passed.
assert.strictEqual(
  shouldAutoInvite({
    now,
    lastSeenAt: now - AUTO_INVITE_GAP_MS - 1,
    lastAnsweredAt: now - ANSWERED_GAP_MS + 1000,
    allowAuto: true,
  }),
  false,
);

// Choices are real, unique, and validated.
assert.ok(DECIDE_CHOICES.length >= 4);
assert.strictEqual(new Set(DECIDE_CHOICES.map((c) => c.id)).size, DECIDE_CHOICES.length);
assert.ok(isDecideChoiceId(DECIDE_CHOICES[0].id));
assert.ok(!isDecideChoiceId("rig-the-vote"));

// Note text is honest and bounded — a note, not a ballot.
assert.strictEqual(
  decideNoteText("more-games", "  Boss   rush please "),
  "[Help us decide] I'd like: More games. Boss rush please",
);
assert.strictEqual(decideNoteText("music", ""), "[Help us decide] I'd like: Music studio.");
assert.ok(decideNoteText("something-else", "x".repeat(900)).length < 560);

console.log("helpUsDecide.test.ts PASS");
