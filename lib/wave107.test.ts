import assert from "node:assert";
import { normalizeToast } from "./toast";
import { relativeTime } from "./relativeTime";

// Toast normalization: blank dropped, long truncated, kind kept.
assert.equal(normalizeToast("   "), null);
assert.equal(normalizeToast(" Copied ")?.message, "Copied");
assert.equal(normalizeToast("x".repeat(300))?.message.length, 160);
assert.equal(normalizeToast("Oops", "error")?.kind, "error");
assert.equal(
  normalizeToast("New version", "info", { label: "Reload", event: "r" })
    ?.actionLabel,
  "Reload",
);

// Relative time buckets.
const now = new Date("2026-12-27T12:00:00Z");
assert.equal(relativeTime("2026-12-27T11:59:40Z", now), "just now");
assert.equal(relativeTime("2026-12-27T11:30:00Z", now), "30m ago");
assert.equal(relativeTime("2026-12-27T09:00:00Z", now), "3h ago");
assert.equal(relativeTime("2026-12-26T12:00:00Z", now), "yesterday");
assert.equal(relativeTime("2026-12-24T12:00:00Z", now), "3d ago");
assert.equal(relativeTime("2026-12-13T12:00:00Z", now), "2w ago");
assert.equal(relativeTime("not-a-date", now), "");
assert.equal(relativeTime("2026-12-27T14:00:00Z", now), "in 2h");

console.log("wave107.test: all assertions passed");
