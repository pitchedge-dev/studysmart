/**
 * Logic tests for the Dec 5 gap-closure helpers in lib/musicStudio.ts:
 * the sight-reading challenge's real play window (the "60-Second"
 * label was wrong — no part of the challenge lasts 60s) and the
 * shareable-recording helpers (file naming, storage paths, and the
 * bucket-missing classifier). The upload itself is NOT tested here
 * — it needs Supabase Storage over the network; the pure helpers
 * around it are pinned instead.
 *
 * Run: npx tsc -p /tmp/musicstudio-tsconfig.json \
 *        && NODE_PATH="$PWD/node_modules" node /tmp/musicstudio-test/musicStudio.test.js
 * where /tmp/musicstudio-tsconfig.json extends the project tsconfig
 * (for the @/ path alias lib/supabase.ts uses) with module commonjs,
 * target es2020, outDir /tmp/musicstudio-test, and types ["node"].
 * The plain repo-pattern single-file compile cannot resolve the @/
 * alias inside lib/supabase.ts, so the tsconfig route is the one
 * that works for this file.
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  isBucketMissingError,
  MUSIC_RECORDINGS_BUCKET,
  RECORDING_SHARE_UNAVAILABLE_MESSAGE,
  recordingShareFileName,
  recordingStoragePath,
  SIGHT_READING_CHALLENGE_TITLE,
  SIGHT_READING_SCAN_SECONDS,
  sightReadingChallengeBlurb,
  sightReadingPlaySeconds,
  sightReadingTotalSeconds,
} from "./musicStudio";

// ---------------------------------------------------------------------------
// Sight-reading label — REGRESSION (audit 2026-12-05): the challenge
// was titled "Daily 60-Second Sight-Reading", but the exercise in
// lib/sightReading.ts is 16 notes at 1 beat (beginner, 60 BPM),
// 16 notes at 0.5 beats (intermediate, 80 BPM) or 24 notes at 0.5
// beats (advanced, 100 BPM), after a 15-second scan and a 4-beat
// count-in. The play window is 16s / 6s / 7.2s and the whole
// challenge is ~35s / ~24s / ~25s — never 60s. The title drops
// "60-Second" and these helpers pin the real window from the same
// generator the challenge runs, so the label can never drift from
// the exercise again.
// ---------------------------------------------------------------------------

assert.strictEqual(
  SIGHT_READING_CHALLENGE_TITLE,
  "Daily Sight-Reading Challenge",
  "the honest title has no 60-Second claim in it"
);
assert.ok(
  !SIGHT_READING_CHALLENGE_TITLE.includes("60"),
  "the title contains no 60-second claim at all"
);
assert.strictEqual(
  SIGHT_READING_SCAN_SECONDS,
  15,
  "the scan window is 15 seconds"
);

// Play window: beginner 16 notes × 1 beat at 60 BPM = 16s.
assert.strictEqual(
  sightReadingPlaySeconds("beginner"),
  16,
  "beginner plays for 16 seconds (16 beats at 60 BPM)"
);
// Intermediate: 16 notes × 0.5 beats = 8 beats at 80 BPM = 6s.
assert.strictEqual(
  sightReadingPlaySeconds("intermediate"),
  6,
  "intermediate plays for 6 seconds (8 beats at 80 BPM)"
);
// Advanced: 24 notes × 0.5 beats = 12 beats at 100 BPM = 7.2s.
assert.ok(
  Math.abs(sightReadingPlaySeconds("advanced") - 7.2) < 1e-9,
  "advanced plays for 7.2 seconds (12 beats at 100 BPM)"
);

// Whole challenge: scan + 4-beat count-in + play window.
assert.strictEqual(
  sightReadingTotalSeconds("beginner"),
  35,
  "beginner challenge is 15s scan + 4s count-in + 16s playing = 35s"
);
assert.strictEqual(
  sightReadingTotalSeconds("intermediate"),
  24,
  "intermediate challenge is 15s scan + 3s count-in + 6s playing = 24s"
);
assert.ok(
  Math.abs(sightReadingTotalSeconds("advanced") - 24.6) < 1e-9,
  "advanced challenge is 15s scan + 2.4s count-in + 7.2s playing = 24.6s"
);
for (const level of ["beginner", "intermediate", "advanced"] as const) {
  assert.ok(
    sightReadingTotalSeconds(level) < 60,
    `${level} challenge is well under 60 seconds in total`
  );
}

// The blurb states the real timing — never 60 seconds.
assert.strictEqual(
  sightReadingChallengeBlurb("beginner"),
  "15 seconds to scan, a 4-beat count-in, then about 16 seconds of playing.",
  "the beginner blurb states the real timing"
);
assert.ok(
  !sightReadingChallengeBlurb("advanced").includes("60"),
  "the advanced blurb never mentions 60 seconds"
);

// ---------------------------------------------------------------------------
// Shareable recording links — the pure helpers around the upload.
// ---------------------------------------------------------------------------

assert.strictEqual(
  MUSIC_RECORDINGS_BUCKET,
  "recordings",
  "recordings go to the public bucket named 'recordings'"
);
assert.strictEqual(
  RECORDING_SHARE_UNAVAILABLE_MESSAGE,
  "Sharing needs the recordings bucket — download works now",
  "the one honest line for unavailable sharing is exact"
);

// File names: timestamp + slug of the piece title, .webm, nothing
// the student typed reaching the path unescaped.
assert.strictEqual(
  recordingShareFileName("Ode to Joy", "2026-12-05T14:30:00.000Z"),
  "20261205143000-ode-to-joy.webm",
  "a normal title slugs cleanly after the timestamp"
);
assert.strictEqual(
  recordingShareFileName("  ", "2026-12-05T14:30:00.000Z"),
  "20261205143000-untitled-piece.webm",
  "a blank title becomes 'untitled-piece'"
);
assert.strictEqual(
  recordingShareFileName("My Piece! (v2) / take #3", "2026-12-05T14:30:00.000Z"),
  "20261205143000-my-piece-v2-take-3.webm",
  "punctuation and spaces in a title are slugged away"
);
assert.ok(
  recordingShareFileName("A".repeat(200), "2026-12-05T14:30:00.000Z").length <=
    14 + 1 + 60 + 5,
  "a very long title is cut to 60 slug characters"
);

// Storage paths: one folder per account, "anonymous" signed out.
assert.strictEqual(
  recordingStoragePath("user-123_ABC", "20261205143000-ode-to-joy.webm"),
  "user-123_ABC/20261205143000-ode-to-joy.webm",
  "a signed-in user's recordings live under their own id"
);
assert.strictEqual(
  recordingStoragePath(null, "20261205143000-ode-to-joy.webm"),
  "anonymous/20261205143000-ode-to-joy.webm",
  "a signed-out recording lives under 'anonymous'"
);
assert.strictEqual(
  recordingStoragePath("user/../../etc", "file.webm"),
  "useretc/file.webm",
  "path separators in a user id are stripped, never a traversal"
);

// Bucket-missing classifier: Storage answers "Bucket not found"
// with a 404 — either signal counts.
assert.strictEqual(
  isBucketMissingError({ message: "Bucket not found", statusCode: "404" }),
  true,
  "the textbook bucket-missing error is recognised"
);
assert.strictEqual(
  isBucketMissingError({ message: "bucket not found" }),
  true,
  "the message alone is enough, case-insensitively"
);
assert.strictEqual(
  isBucketMissingError({ statusCode: 404 }),
  true,
  "a bare 404 status counts as bucket-missing"
);
assert.strictEqual(
  isBucketMissingError({ message: "Bucket not found", statusCode: 404 }),
  true,
  "message + numeric 404 both signal bucket-missing"
);
assert.strictEqual(
  isBucketMissingError({ message: "Row level security violation", statusCode: "42501" }),
  false,
  "an RLS failure is an upload failure, not a missing bucket"
);
assert.strictEqual(
  isBucketMissingError({ message: "Network error", statusCode: "500" }),
  false,
  "a network/server error is not bucket-missing"
);
assert.strictEqual(isBucketMissingError(null), false, "null is not bucket-missing");
assert.strictEqual(isBucketMissingError(undefined), false, "undefined is not bucket-missing");
assert.strictEqual(isBucketMissingError("Bucket not found"), false, "a bare string is not bucket-missing");

console.log("musicStudio.test.ts: all assertions passed");
