/**
 * Wave 43 Job G — tempo-ramp scheduler math tests.
 * Run: tsx lib/musicScheduler.test.ts
 */
import assert from "node:assert";
import {
  anchorForPosition,
  beatSeconds,
  buildRampSchedule,
  cursorAt,
  eventsDue,
  positionAtTime,
  rampPercents,
  resumeAnchor,
  type ScheduledBeatEvent,
  type ScheduledChordEvent,
  type ScheduledNoteEvent,
} from "./musicScheduler";

const EPS = 1e-9;

// --- ramp sequence exact: 60% → 100% in 5% steps ---
assert.deepStrictEqual(rampPercents(), [60, 65, 70, 75, 80, 85, 90, 95, 100]);
assert.deepStrictEqual(rampPercents(80), [80, 85, 90, 95, 100]);
assert.deepStrictEqual(rampPercents(60, 10, 100), [60, 70, 80, 90, 100]);
assert.deepStrictEqual(rampPercents(97, 5, 100), [97, 100], "final step lands exactly on 100");
assert.deepStrictEqual(rampPercents(100), [100]);

// --- beat seconds scale inversely with speed ---
assert.ok(Math.abs(beatSeconds(60, 100) - 1) < EPS);
assert.ok(Math.abs(beatSeconds(60, 60) - 1 / 0.6) < EPS);
assert.ok(Math.abs(beatSeconds(120, 50) - 1) < EPS);

// Two measures of quarter notes at 60 BPM: 8 beats per pass.
const notes = Array(8).fill({ durationBeats: 1 });
const schedule = buildRampSchedule({ notes, tempoBpm: 60 });

// 9 passes, speeds exact, passes back-to-back with zero gap/overlap.
assert.strictEqual(schedule.passes.length, 9);
assert.deepStrictEqual(
  schedule.passes.map((p) => p.speedPct),
  [60, 65, 70, 75, 80, 85, 90, 95, 100]
);
for (let i = 1; i < schedule.passes.length; i++) {
  const prev = schedule.passes[i - 1];
  assert.ok(
    Math.abs(schedule.passes[i].startSec - (prev.startSec + prev.durationSec)) < EPS,
    "passes are contiguous — no drift gap at loop wrap"
  );
}
// Total = sum over speeds of 8 beats at that speed. Exact arithmetic.
const expectedTotal = rampPercents().reduce((s, pct) => s + 8 * beatSeconds(60, pct), 0);
assert.ok(Math.abs(schedule.totalDurationSec - expectedTotal) < EPS);

// --- zero drift by construction: every beat/note/chord in a pass is
// an exact multiple of that pass's beat length from the pass start,
// so metronome, backing and notes share one grid. ---
for (const pass of schedule.passes) {
  const spb = beatSeconds(60, pass.speedPct);
  const inPass = schedule.events.filter((e) => e.loopIndex === pass.loopIndex);
  for (const e of inPass) {
    const beatsFromStart = (e.timeSec - pass.startSec) / spb;
    assert.ok(
      Math.abs(beatsFromStart - Math.round(beatsFromStart)) < 1e-9,
      `${e.kind} at ${e.timeSec} off-grid in pass ${pass.loopIndex}`
    );
  }
  const beats = inPass.filter((e): e is ScheduledBeatEvent => e.kind === "beat");
  assert.strictEqual(beats.length, 8);
  assert.deepStrictEqual(
    beats.map((b) => b.accent),
    [true, false, false, false, true, false, false, false]
  );
  const chords = inPass.filter((e): e is ScheduledChordEvent => e.kind === "chord");
  assert.strictEqual(chords.length, 2, "one backing chord per measure");
  assert.ok(Math.abs(chords[0].timeSec - pass.startSec) < EPS);
  assert.ok(Math.abs(chords[1].timeSec - (pass.startSec + 4 * spb)) < EPS);
  assert.ok(Math.abs(chords[0].durationSec - 4 * spb) < EPS);
  const noteEvents = inPass.filter((e): e is ScheduledNoteEvent => e.kind === "note");
  assert.strictEqual(noteEvents.length, 8);
  // Note i starts exactly on beat i — cursor, click and note coincide.
  noteEvents.forEach((n, i) => {
    assert.ok(Math.abs(n.timeSec - beats[i].timeSec) < EPS);
  });
}
// Backing chord cycle keeps progressing across passes (global measure).
const allChords = schedule.events.filter(
  (e): e is ScheduledChordEvent => e.kind === "chord"
);
assert.deepStrictEqual(
  allChords.map((c) => c.measureGlobal),
  allChords.map((_, i) => i)
);
// Events sorted; first event at exactly 0.
assert.strictEqual(schedule.events[0].timeSec, 0);
for (let i = 1; i < schedule.events.length; i++) {
  assert.ok(schedule.events[i].timeSec >= schedule.events[i - 1].timeSec);
}

// --- fractional durations + short last measure: chord never overruns ---
const odd = buildRampSchedule({
  notes: [{ durationBeats: 1.5 }, { durationBeats: 0.5 }, { durationBeats: 3 }],
  tempoBpm: 120,
  startPct: 100,
});
assert.strictEqual(odd.passes.length, 1);
assert.ok(Math.abs(odd.totalDurationSec - 5 * 0.5) < EPS);
const oddChords = odd.events.filter((e): e is ScheduledChordEvent => e.kind === "chord");
assert.strictEqual(oddChords.length, 2);
assert.ok(Math.abs(oddChords[1].durationSec - 1 * 0.5) < EPS, "last chord clipped to pass end");
assert.deepStrictEqual(
  odd.events.filter((e) => e.kind === "beat").map((e) => (e as ScheduledBeatEvent).beatInLoop),
  [0, 1, 2, 3, 4]
);

// --- empty input is an empty schedule, not a crash or fake pass ---
assert.strictEqual(buildRampSchedule({ notes: [], tempoBpm: 80 }).totalDurationSec, 0);
assert.strictEqual(cursorAt(buildRampSchedule({ notes: [], tempoBpm: 80 }), [], 0), null);

// --- cursor from audio-clock position; wrap is exact ---
const pass0 = schedule.passes[0];
const atStart = cursorAt(schedule, notes, 0);
assert.strictEqual(atStart?.noteIndex, 0);
assert.strictEqual(atStart?.speedPct, 60);
const midNote3 = cursorAt(schedule, notes, 3.5 * beatSeconds(60, 60));
assert.strictEqual(midNote3?.noteIndex, 3);
assert.ok(Math.abs((midNote3?.beatInLoop ?? -1) - 3.5) < EPS);
// Exactly on the wrap boundary → next pass, note 0, next speed.
const wrapped = cursorAt(schedule, notes, pass0.startSec + pass0.durationSec);
assert.strictEqual(wrapped?.loopIndex, 1);
assert.strictEqual(wrapped?.speedPct, 65);
assert.strictEqual(wrapped?.noteIndex, 0);
const done = cursorAt(schedule, notes, schedule.totalDurationSec);
assert.strictEqual(done?.finished, true);
assert.strictEqual(done?.speedPct, 100);
assert.strictEqual(cursorAt(schedule, notes, schedule.totalDurationSec + 60)?.finished, true);

// --- lookahead selection: each event handed over exactly once,
// regardless of timer jitter (irregular tick positions) ---
let scheduledUpTo = -Infinity;
const handed: number[] = [];
for (const pos of [0, 0.31, 0.32, 1.7, 1.71, 4.9, 9.3, 20, 55, 500]) {
  const { due, scheduledUpToSec } = eventsDue(schedule.events, {
    positionSec: pos,
    horizonSec: 0.15,
    scheduledUpToSec: scheduledUpTo,
  });
  scheduledUpTo = scheduledUpToSec;
  handed.push(...due.map((e) => e.timeSec));
}
assert.strictEqual(handed.length, schedule.events.length, "every event handed over");
assert.strictEqual(new Set(handed.map((t, i) => `${t}-${i}`)).size, handed.length);
const sortedHanded = [...handed].sort((a, b) => a - b);
assert.deepStrictEqual(
  handed,
  sortedHanded,
  "events handed in time order even with jittery ticks"
);

// --- pause/resume offsets: pause length never enters the schedule ---
const anchor = anchorForPosition(100, 0); // start at ctx time 100
assert.strictEqual(positionAtTime(anchor, 100), 0);
const pausedPosition = positionAtTime(anchor, 112.5); // pause 12.5s in
assert.strictEqual(pausedPosition, 12.5);
// Resume 90 seconds of wall/audio-clock time later.
const newAnchor = resumeAnchor({ pausedPositionSec: pausedPosition, resumeNowSec: 202.5 });
assert.strictEqual(positionAtTime(newAnchor, 202.5), 12.5, "resumes exactly where paused");
// The next beat after resume sounds exactly as far after the resume
// instant as it would have after the pause instant — spacing exact.
const nextBeat = schedule.events.find((e) => e.kind === "beat" && e.timeSec > pausedPosition);
assert.ok(nextBeat);
const gapAfterResume = newAnchor + nextBeat.timeSec - 202.5;
const gapIfUnpaused = anchor + nextBeat.timeSec - 112.5;
assert.ok(Math.abs(gapAfterResume - gapIfUnpaused) < EPS);

console.log("musicScheduler.test.ts: all assertions passed");
