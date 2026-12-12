/**
 * Music Studio tempo-ramp scheduler — pure math (Wave 43 Job G).
 *
 * The Tricky Measure Loop ramps 60% → 100% with a metronome, a
 * backing track, and a visual note cursor. All three are locked to
 * ONE Web Audio clock: every event time in a schedule is an exact
 * offset from a single anchor (AudioContext.currentTime at start),
 * computed here as pure arithmetic. The component's lookahead timer
 * only decides *when to hand events to the audio clock* — its jitter
 * can never move an event, so drift over a full ramp set is zero by
 * construction, unlike the old setInterval metronome/backing where
 * each tick's lateness accumulated.
 *
 * Pause/resume: pausing freezes the position (seconds into the
 * schedule); resuming re-anchors so position continues exactly where
 * it stopped. Events already handed to the audio clock inside the
 * lookahead horizon are cancelled by the component on pause.
 */

export interface LoopNote {
  durationBeats: number;
}

/** Exact ramp steps, e.g. rampPercents(60, 5, 100) →
 *  [60, 65, 70, 75, 80, 85, 90, 95, 100]. */
export function rampPercents(
  startPct = 60,
  stepPct = 5,
  endPct = 100
): number[] {
  const start = Math.max(10, Math.min(200, Math.round(startPct)));
  const end = Math.max(start, Math.min(200, Math.round(endPct)));
  const step = Math.max(1, Math.round(stepPct));
  const out: number[] = [];
  for (let p = start; p < end; p += step) out.push(p);
  out.push(end);
  return out;
}

/** Seconds per beat at a tempo scaled by a ramp percentage. */
export function beatSeconds(tempoBpm: number, speedPct: number): number {
  const bpm = Math.max(20, Math.min(300, tempoBpm));
  const pct = Math.max(10, Math.min(200, speedPct));
  return 60 / (bpm * (pct / 100));
}

export interface ScheduledNoteEvent {
  kind: "note";
  /** Seconds from the schedule anchor. */
  timeSec: number;
  durationSec: number;
  loopIndex: number;
  speedPct: number;
  noteIndex: number;
  beatInLoop: number;
}

export interface ScheduledBeatEvent {
  kind: "beat";
  timeSec: number;
  loopIndex: number;
  speedPct: number;
  /** Beat number within the loop (0-based, may be fractional only
   *  if the loop's total beats are). */
  beatInLoop: number;
  accent: boolean;
}

export interface ScheduledChordEvent {
  kind: "chord";
  timeSec: number;
  durationSec: number;
  loopIndex: number;
  speedPct: number;
  /** Measure within the loop (0-based). */
  measureInLoop: number;
  /** Global measure count from the start — picks the chord in the
   *  I–V–vi–IV cycle so the backing keeps progressing across loops. */
  measureGlobal: number;
}

export type ScheduledEvent =
  | ScheduledNoteEvent
  | ScheduledBeatEvent
  | ScheduledChordEvent;

export interface LoopPass {
  loopIndex: number;
  speedPct: number;
  startSec: number;
  durationSec: number;
  totalBeats: number;
}

export interface RampSchedule {
  events: ScheduledEvent[]; // sorted by timeSec
  passes: LoopPass[];
  totalDurationSec: number;
  beatsPerMeasure: number;
}

/**
 * Build the full ramp set: the loop notes played once per ramp step
 * (60%, 65%, …, 100%), each pass with a metronome beat on every
 * beat and one backing chord per measure. Every time is derived
 * from cumulative beat counts — no wall-clock input at all.
 */
export function buildRampSchedule(args: {
  notes: LoopNote[];
  tempoBpm: number;
  startPct?: number;
  stepPct?: number;
  endPct?: number;
  beatsPerMeasure?: number;
  /** Passes at each speed before stepping up (default 1). */
  passesPerStep?: number;
}): RampSchedule {
  const beatsPerMeasure = Math.max(1, Math.round(args.beatsPerMeasure ?? 4));
  const passesPerStep = Math.max(1, Math.round(args.passesPerStep ?? 1));
  const notes = args.notes.filter(
    (n) => Number.isFinite(n.durationBeats) && n.durationBeats > 0
  );
  const totalBeats = notes.reduce((s, n) => s + n.durationBeats, 0);
  const events: ScheduledEvent[] = [];
  const passes: LoopPass[] = [];
  if (notes.length === 0 || totalBeats <= 0) {
    return { events, passes, totalDurationSec: 0, beatsPerMeasure };
  }
  const measuresPerPass = Math.max(1, Math.ceil(totalBeats / beatsPerMeasure));
  let cursorSec = 0;
  let loopIndex = 0;
  let measureGlobal = 0;
  for (const pct of rampPercents(args.startPct, args.stepPct, args.endPct)) {
    const spb = beatSeconds(args.tempoBpm, pct);
    for (let p = 0; p < passesPerStep; p++) {
      const passStart = cursorSec;
      const passDuration = totalBeats * spb;
      passes.push({
        loopIndex,
        speedPct: pct,
        startSec: passStart,
        durationSec: passDuration,
        totalBeats,
      });
      // Notes.
      let beat = 0;
      notes.forEach((n, noteIndex) => {
        events.push({
          kind: "note",
          timeSec: passStart + beat * spb,
          durationSec: n.durationBeats * spb,
          loopIndex,
          speedPct: pct,
          noteIndex,
          beatInLoop: beat,
        });
        beat += n.durationBeats;
      });
      // Metronome: one click per whole beat inside the pass, accent
      // on each measure's first beat.
      for (let b = 0; b < totalBeats; b++) {
        events.push({
          kind: "beat",
          timeSec: passStart + b * spb,
          loopIndex,
          speedPct: pct,
          beatInLoop: b,
          accent: b % beatsPerMeasure === 0,
        });
      }
      // Backing: one chord per measure, held for the measure (the
      // last measure may be short if the loop isn't a whole number
      // of measures — the chord ends with the pass, never overruns
      // into the next speed).
      for (let m = 0; m < measuresPerPass; m++) {
        const measureStartBeat = m * beatsPerMeasure;
        const measureBeats = Math.min(
          beatsPerMeasure,
          totalBeats - measureStartBeat
        );
        if (measureBeats <= 0) break;
        events.push({
          kind: "chord",
          timeSec: passStart + measureStartBeat * spb,
          durationSec: measureBeats * spb,
          loopIndex,
          speedPct: pct,
          measureInLoop: m,
          measureGlobal: measureGlobal++,
        });
      }
      cursorSec = passStart + passDuration;
      loopIndex += 1;
    }
  }
  events.sort((a, b) => a.timeSec - b.timeSec);
  return { events, passes, totalDurationSec: cursorSec, beatsPerMeasure };
}

export interface CursorState {
  finished: boolean;
  loopIndex: number;
  speedPct: number;
  /** Note sounding at this position, or null between passes. */
  noteIndex: number | null;
  beatInLoop: number;
  /** 0..1 through the current pass. */
  progressInPass: number;
  /** 0..1 through the whole ramp set. */
  progressOverall: number;
}

/**
 * Where the visual cursor is, purely from the audio-clock position
 * (seconds since the anchor). The component feeds
 * ctx.currentTime − anchor; the cursor therefore cannot drift from
 * the sound. Loop wrap is exact: a position on a pass boundary
 * belongs to the next pass.
 */
export function cursorAt(
  schedule: RampSchedule,
  notes: LoopNote[],
  positionSec: number
): CursorState | null {
  if (schedule.passes.length === 0) return null;
  const total = schedule.totalDurationSec;
  if (positionSec >= total) {
    const last = schedule.passes[schedule.passes.length - 1];
    return {
      finished: true,
      loopIndex: last.loopIndex,
      speedPct: last.speedPct,
      noteIndex: null,
      beatInLoop: last.totalBeats,
      progressInPass: 1,
      progressOverall: 1,
    };
  }
  const pos = Math.max(0, positionSec);
  const pass =
    schedule.passes.find(
      (p) => pos >= p.startSec && pos < p.startSec + p.durationSec
    ) ?? schedule.passes[schedule.passes.length - 1];
  const inPass = pos - pass.startSec;
  const spb = pass.durationSec / pass.totalBeats;
  const beatInLoop = inPass / spb;
  let noteIndex: number | null = null;
  let beat = 0;
  for (let i = 0; i < notes.length; i++) {
    const d = notes[i].durationBeats;
    if (beatInLoop >= beat && beatInLoop < beat + d) {
      noteIndex = i;
      break;
    }
    beat += d;
  }
  return {
    finished: false,
    loopIndex: pass.loopIndex,
    speedPct: pass.speedPct,
    noteIndex,
    beatInLoop,
    progressInPass: pass.durationSec > 0 ? inPass / pass.durationSec : 1,
    progressOverall: total > 0 ? pos / total : 1,
  };
}

/**
 * Events the lookahead timer should hand to the audio clock now:
 * everything at or after `scheduledUpToSec` (exclusive — already
 * handed over) and before now + horizon. Pure selection; the timer
 * interval that calls this does not affect event times.
 */
export function eventsDue(
  events: ScheduledEvent[],
  args: { positionSec: number; horizonSec: number; scheduledUpToSec: number }
): { due: ScheduledEvent[]; scheduledUpToSec: number } {
  const until = args.positionSec + Math.max(0, args.horizonSec);
  const due = events.filter(
    (e) => e.timeSec > args.scheduledUpToSec && e.timeSec <= until
  );
  // Also include events exactly at the start (timeSec 0) on the
  // first call, when scheduledUpToSec is the -Infinity sentinel.
  return {
    due,
    scheduledUpToSec: Math.max(args.scheduledUpToSec, until),
  };
}

/* ---------------- pause / resume offsets ---------------- */

/** Anchor (audio-clock time of schedule position 0) for a start or
 *  resume: position `positionSec` should sound at `nowSec`. */
export function anchorForPosition(nowSec: number, positionSec: number): number {
  return nowSec - Math.max(0, positionSec);
}

/** Schedule position at an audio-clock time, given the anchor. */
export function positionAtTime(anchorSec: number, nowSec: number): number {
  return nowSec - anchorSec;
}

/**
 * After a pause of any length, resuming re-anchors so the frozen
 * position continues — the pause duration never enters the schedule,
 * so beat spacing across the pause is exactly the unpaused spacing.
 */
export function resumeAnchor(args: {
  pausedPositionSec: number;
  resumeNowSec: number;
}): number {
  return anchorForPosition(args.resumeNowSec, args.pausedPositionSec);
}
