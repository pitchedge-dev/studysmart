/**
 * Tests for lib/marketingEngine.ts + lib/shareWatermark.ts (Wave 46).
 * Run: npx tsx lib/w46-marketing.test.ts (plain node:assert).
 */
import assert from "node:assert";
import {
  AUDIENCE_FORMATS,
  MARKETING_SERIES,
  WEEKLY_CALENDAR,
  buildMarketingWeekQueue,
  canTransitionMarketingStatus,
  formatById,
  isAudienceFormatId,
  isMarketingStatus,
  isWeekKey,
  nextMarketingStatuses,
  weekKeyForDate,
} from "./marketingEngine";
import {
  SHARE_WATERMARK_TEXT,
  arenaInviteShareText,
  withShareWatermark,
} from "./shareWatermark";

// --- 3 original series, spec names verbatim ---
assert.strictEqual(MARKETING_SERIES.length, 3);
assert.deepStrictEqual(
  MARKETING_SERIES.map((s) => s.name),
  [
    "Can an 8th Grader's AI Beat [Topic] in 60 Seconds?",
    "The Big Red Button Test",
    "Juggling Subscriptions vs. 1 App",
  ]
);

// --- 5 audience formats A–E, spec durations/aspect ---
assert.strictEqual(AUDIENCE_FORMATS.length, 5);
assert.deepStrictEqual(
  AUDIENCE_FORMATS.map((f) => f.id),
  ["A", "B", "C", "D", "E"]
);
const a = formatById("A");
assert.strictEqual(a.audience, "Students");
assert.strictEqual(a.aspectRatio, "9:16");
assert.strictEqual(a.minSeconds, 12);
assert.strictEqual(a.maxSeconds, 20);
const b = formatById("B");
assert.strictEqual(b.audience, "Band/Choir");
assert.strictEqual(b.minSeconds, 15);
assert.strictEqual(b.maxSeconds, 25);
const c = formatById("C");
assert.strictEqual(c.audience, "Teachers");
assert.strictEqual(c.minSeconds, 25);
assert.strictEqual(c.maxSeconds, 45);
const d = formatById("D");
assert.strictEqual(d.audience, "Parents");
assert.strictEqual(d.minSeconds, 25);
assert.strictEqual(d.maxSeconds, 40);
const e = formatById("E");
assert.strictEqual(e.audience, "Principals/Tech");
assert.strictEqual(e.aspectRatio, "16:9 + carousels");
assert.deepStrictEqual(e.platforms, ["LinkedIn", "X"]);
assert.ok(isAudienceFormatId("E"));
assert.ok(!isAudienceFormatId("F"));
assert.ok(!isAudienceFormatId(1));

// --- 7-day calendar exact (Mon 4:15pm A … Sun 6:30pm A&D, EST) ---
assert.strictEqual(WEEKLY_CALENDAR.length, 7);
assert.deepStrictEqual(
  WEEKLY_CALENDAR.map((s) => [s.day, s.timeEst24h, s.timeLabel, s.audienceFormats.join("&")]),
  [
    ["Monday", "16:15", "4:15 PM EST", "A"],
    ["Tuesday", "07:15", "7:15 AM EST", "C"],
    ["Wednesday", "16:30", "4:30 PM EST", "B"],
    ["Thursday", "19:30", "7:30 PM EST", "D"],
    ["Friday", "15:45", "3:45 PM EST", "A"],
    ["Saturday", "11:00", "11:00 AM EST", "E"],
    ["Sunday", "18:30", "6:30 PM EST", "A&D"],
  ]
);
assert.strictEqual(WEEKLY_CALENDAR[4].focus, "Arena");

// --- Status transitions: founder approval gate, posted terminal ---
assert.deepStrictEqual(nextMarketingStatuses("ready-for-approval"), [
  "approved",
  "rejected",
]);
assert.deepStrictEqual(nextMarketingStatuses("approved"), ["posted", "rejected"]);
assert.deepStrictEqual(nextMarketingStatuses("posted"), []);
assert.deepStrictEqual(nextMarketingStatuses("rejected"), ["ready-for-approval"]);
assert.ok(canTransitionMarketingStatus("ready-for-approval", "approved"));
assert.ok(!canTransitionMarketingStatus("ready-for-approval", "posted"));
assert.ok(!canTransitionMarketingStatus("posted", "approved"));
assert.ok(!canTransitionMarketingStatus("rejected", "posted"));
assert.ok(isMarketingStatus("ready-for-approval"));
assert.ok(!isMarketingStatus("published"));

// --- Week keys ---
assert.ok(isWeekKey("2026-W51"));
assert.ok(!isWeekKey("2026-W54"));
assert.ok(!isWeekKey("2026-51"));
assert.strictEqual(weekKeyForDate(new Date("2026-12-14T12:00:00Z")), "2026-W51");
assert.strictEqual(weekKeyForDate(new Date("2026-01-01T12:00:00Z")), "2026-W01");

// --- Queue builder: 8 rows/week (Sunday A + D), all ready for
// approval, zero trend data, no video, original hooks ---
const queue = buildMarketingWeekQueue("2026-W51");
assert.strictEqual(queue.length, 8);
assert.deepStrictEqual(
  queue.map((r) => [r.day, r.scheduledTimeEst, r.audienceFormat]),
  [
    ["Monday", "4:15 PM EST", "A"],
    ["Tuesday", "7:15 AM EST", "C"],
    ["Wednesday", "4:30 PM EST", "B"],
    ["Thursday", "7:30 PM EST", "D"],
    ["Friday", "3:45 PM EST", "A"],
    ["Saturday", "11:00 AM EST", "E"],
    ["Sunday", "6:30 PM EST", "A"],
    ["Sunday", "6:30 PM EST", "D"],
  ]
);
for (const row of queue) {
  assert.strictEqual(row.weekKey, "2026-W51");
  assert.strictEqual(row.status, "ready-for-approval");
  assert.strictEqual(row.videoUrl, null);
  assert.strictEqual(row.trendNotes, "", "trend fields empty until a real scan");
  assert.ok(row.title.length > 0);
  assert.ok(!row.title.includes("{topic}"), "topic placeholder filled");
  assert.ok(row.script.includes("zero off-topic screens"));
  assert.ok(row.script.includes("burned-in captions"));
  assert.ok(row.caption.includes(row.title));
  assert.ok(row.hashtags.includes("#StudySMART"));
  assert.ok(
    MARKETING_SERIES.some((s) => s.name === row.series),
    "series is one of the 3 originals"
  );
}
// Friday is the Arena slot.
assert.ok(/arena/i.test(queue[4].title + queue[4].script));
// Deterministic per week; a different week rotates hooks/topics.
assert.deepStrictEqual(buildMarketingWeekQueue("2026-W51"), queue);
const nextWeek = buildMarketingWeekQueue("2026-W52");
assert.notDeepStrictEqual(
  nextWeek.map((r) => r.title),
  queue.map((r) => r.title)
);
assert.throws(() => buildMarketingWeekQueue("not-a-week"));

// --- Share watermark ---
assert.strictEqual(SHARE_WATERMARK_TEXT, "Made with StudySMART — Try Free");
assert.strictEqual(
  withShareWatermark("My scorecard"),
  "My scorecard\n\nMade with StudySMART — Try Free"
);
assert.strictEqual(
  withShareWatermark("x\n\nMade with StudySMART — Try Free"),
  "x\n\nMade with StudySMART — Try Free",
  "never doubled"
);
const invite = arenaInviteShareText("ABC234", "https://example.com/?join=ABC234");
assert.ok(invite.includes("ABC234"));
assert.ok(invite.endsWith(SHARE_WATERMARK_TEXT));

console.log("w46-marketing: all assertions passed");
