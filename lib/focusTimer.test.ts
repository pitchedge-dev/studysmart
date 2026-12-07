/**
 * Tests for the FocusTimer pause/resume fix (Wave 14 Job 4, Dec 7
 * 2026): pausing a focus session must keep the remaining time —
 * the old Pause button reset the timer to the full 25 minutes,
 * throwing away the minutes already focused.
 * Run: npx tsx lib/focusTimer.test.ts
 * (Plain node:assert — the storage helpers are pure.)
 */
import assert from "node:assert";
import {
  parseStoredFocusTimer,
  serializeFocusTimer,
} from "../components/FocusTimer";

const NOW = 1_700_000_000_000;

function main() {
  // A paused timer round-trips: 60,000 ms left stays 60,000 ms —
  // never the full 25 minutes.
  {
    const stored = serializeFocusTimer({
      mode: "focus",
      endAt: null,
      rounds: 1,
      pausedMs: 60_000,
    });
    assert.ok(stored);
    const parsed = parseStoredFocusTimer(stored, NOW);
    assert.deepStrictEqual(parsed, {
      mode: "focus",
      endAt: null,
      rounds: 1,
      pausedMs: 60_000,
    });
  }
  // A running timer round-trips with its end time intact.
  {
    const stored = serializeFocusTimer({
      mode: "focus",
      endAt: NOW + 60_000,
      rounds: 0,
      pausedMs: null,
    });
    assert.ok(stored);
    const parsed = parseStoredFocusTimer(stored, NOW);
    assert.deepStrictEqual(parsed, {
      mode: "focus",
      endAt: NOW + 60_000,
      rounds: 0,
      pausedMs: null,
    });
  }
  // Idle (no end, no paused time) serialises to nothing — the key
  // is removed, not stored as a zero timer.
  assert.strictEqual(
    serializeFocusTimer({ mode: "focus", endAt: null, rounds: 0, pausedMs: null }),
    null
  );
  assert.strictEqual(serializeFocusTimer(null), null);
  // An expired running timer does not resume.
  assert.strictEqual(
    parseStoredFocusTimer(
      JSON.stringify({ mode: "focus", endAt: NOW - 1000, rounds: 0, pausedMs: null }),
      NOW
    ),
    null
  );
  // A paused value of 0 (or less) is not a resumable pause.
  assert.strictEqual(
    parseStoredFocusTimer(
      JSON.stringify({ mode: "focus", endAt: null, rounds: 0, pausedMs: 0 }),
      NOW
    ),
    null
  );
  // Garbage and bad modes never resume.
  assert.strictEqual(parseStoredFocusTimer("not json", NOW), null);
  assert.strictEqual(parseStoredFocusTimer(null, NOW), null);
  assert.strictEqual(
    parseStoredFocusTimer(
      JSON.stringify({ mode: "nap", endAt: NOW + 1000, rounds: 0, pausedMs: null }),
      NOW
    ),
    null
  );
  // The old stored shape (no pausedMs field) still parses — a
  // running timer saved before this fix resumes as before.
  {
    const parsed = parseStoredFocusTimer(
      JSON.stringify({ mode: "break", endAt: NOW + 300_000, rounds: 2 }),
      NOW
    );
    assert.deepStrictEqual(parsed, {
      mode: "break",
      endAt: NOW + 300_000,
      rounds: 2,
      pausedMs: null,
    });
  }
  console.log("focusTimer.test.ts: all assertions passed");
}

main();
