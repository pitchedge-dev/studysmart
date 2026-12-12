"use client";

/**
 * Shared Web Audio scheduling for Music Studio (Wave 43 Job G).
 *
 * Everything musical is scheduled against ONE AudioContext clock:
 * event times are exact offsets from an anchor (ctx.currentTime at
 * start), handed to the clock by a lookahead timer (25 ms tick,
 * 150 ms horizon — the standard pattern). The timer's jitter cannot
 * move a note, click, or chord, so metronome + backing + notes +
 * visual cursor stay locked with zero accumulated drift. This
 * replaces the old setInterval metronome/backing, where every tick's
 * lateness pushed the next beat later.
 */

import { useEffect, useRef, useState } from "react";
import {
  anchorForPosition,
  eventsDue,
  positionAtTime,
  resumeAnchor,
  type RampSchedule,
  type ScheduledEvent,
} from "@/lib/musicScheduler";

export function getOrCreateAudioCtx(
  ref: React.MutableRefObject<AudioContext | null>
): AudioContext | null {
  try {
    if (!ref.current) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctor) return null;
      ref.current = new Ctor();
    }
    if (ref.current.state === "suspended") void ref.current.resume();
    return ref.current;
  } catch {
    return null;
  }
}

/** Schedule one tone at an absolute audio-clock time. Returns the
 *  node so callers can cancel it (pause/stop). */
export function scheduleToneAt(
  ctx: AudioContext,
  frequencyHz: number,
  atSec: number,
  durationSec: number,
  volume = 0.18,
  type: OscillatorType = "triangle"
): OscillatorNode {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const dur = Math.max(durationSec, 0.05);
  osc.type = type;
  osc.frequency.value = frequencyHz;
  gain.gain.setValueAtTime(0, atSec);
  gain.gain.linearRampToValueAtTime(volume, atSec + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, atSec + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(atSec);
  osc.stop(atSec + dur + 0.05);
  return osc;
}

/** Schedule one metronome click at an absolute audio-clock time. */
export function scheduleClickAt(
  ctx: AudioContext,
  atSec: number,
  accent: boolean,
  volume = 0.14
): OscillatorNode {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "square";
  osc.frequency.value = accent ? 1200 : 800;
  gain.gain.setValueAtTime(volume, atSec);
  gain.gain.exponentialRampToValueAtTime(0.001, atSec + 0.06);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(atSec);
  osc.stop(atSec + 0.08);
  return osc;
}

function cancelNodes(nodes: OscillatorNode[]): void {
  for (const n of nodes) {
    try {
      n.stop();
    } catch {
      // Already stopped/finished.
    }
    try {
      n.disconnect();
    } catch {
      // Already disconnected.
    }
  }
}

const TICK_MS = 25;
const HORIZON_SEC = 0.15;
/** Small lead-in so the first events aren't scheduled in the past. */
const LEAD_IN_SEC = 0.08;

export type RampPlayerStatus = "idle" | "playing" | "paused" | "finished";

/**
 * Plays a RampSchedule (Tricky Measure Loop) on the audio clock.
 * `renderEvent` turns a schedule event into oscillator nodes at an
 * absolute time; returning [] mutes that kind (e.g. metronome off).
 */
export function useRampPlayer(getCtx: () => AudioContext | null) {
  const [status, setStatusState] = useState<RampPlayerStatus>("idle");
  // Ref mirror: positionSec is read from rAF loops whose closures
  // would otherwise see a stale status (cursor moving while paused).
  const statusRef = useRef<RampPlayerStatus>("idle");
  function setStatus(next: RampPlayerStatus): void {
    statusRef.current = next;
    setStatusState(next);
  }
  const stateRef = useRef<{
    schedule: RampSchedule;
    renderEvent: (event: ScheduledEvent, atSec: number) => OscillatorNode[];
    anchorSec: number;
    scheduledUpToSec: number;
    nodes: OscillatorNode[];
    tickId: number | null;
    pausedPositionSec: number;
    onFinish?: () => void;
  } | null>(null);

  function clearTick(): void {
    const s = stateRef.current;
    if (s && s.tickId !== null) {
      window.clearInterval(s.tickId);
      s.tickId = null;
    }
  }

  function tick(): void {
    const s = stateRef.current;
    const ctx = getCtx();
    if (!s || !ctx) return;
    const position = positionAtTime(s.anchorSec, ctx.currentTime);
    const { due, scheduledUpToSec } = eventsDue(s.schedule.events, {
      positionSec: position,
      horizonSec: HORIZON_SEC,
      scheduledUpToSec: s.scheduledUpToSec,
    });
    s.scheduledUpToSec = scheduledUpToSec;
    for (const event of due) {
      s.nodes.push(...s.renderEvent(event, s.anchorSec + event.timeSec));
    }
    // Drop finished nodes so the registry doesn't grow unbounded.
    if (s.nodes.length > 512) s.nodes = s.nodes.slice(-256);
    if (position > s.schedule.totalDurationSec + 0.25) {
      clearTick();
      setStatus("finished");
      s.onFinish?.();
    }
  }

  function start(
    schedule: RampSchedule,
    renderEvent: (event: ScheduledEvent, atSec: number) => OscillatorNode[],
    onFinish?: () => void
  ): boolean {
    const ctx = getCtx();
    if (!ctx || schedule.totalDurationSec <= 0) return false;
    stop();
    stateRef.current = {
      schedule,
      renderEvent,
      anchorSec: anchorForPosition(ctx.currentTime + LEAD_IN_SEC, 0),
      scheduledUpToSec: -Infinity,
      nodes: [],
      tickId: null,
      pausedPositionSec: 0,
      onFinish,
    };
    setStatus("playing");
    tick();
    stateRef.current.tickId = window.setInterval(tick, TICK_MS);
    return true;
  }

  function pause(): void {
    const s = stateRef.current;
    const ctx = getCtx();
    if (!s || !ctx || statusRef.current !== "playing") return;
    s.pausedPositionSec = Math.max(
      0,
      positionAtTime(s.anchorSec, ctx.currentTime)
    );
    clearTick();
    cancelNodes(s.nodes);
    s.nodes = [];
    setStatus("paused");
  }

  function resume(): void {
    const s = stateRef.current;
    const ctx = getCtx();
    if (!s || !ctx || statusRef.current !== "paused") return;
    s.anchorSec = resumeAnchor({
      pausedPositionSec: s.pausedPositionSec,
      resumeNowSec: ctx.currentTime + LEAD_IN_SEC,
    });
    // Re-hand events from the frozen position onward (a hair before
    // it, so an event exactly on the pause point replays).
    s.scheduledUpToSec = s.pausedPositionSec - 0.0001;
    setStatus("playing");
    tick();
    s.tickId = window.setInterval(tick, TICK_MS);
  }

  function stop(): void {
    const s = stateRef.current;
    if (s) {
      clearTick();
      cancelNodes(s.nodes);
    }
    stateRef.current = null;
    setStatus("idle");
  }

  /** Current position in seconds into the schedule, read straight
   *  from the audio clock — this drives the visual cursor. */
  function positionSec(): number {
    const s = stateRef.current;
    const ctx = getCtx();
    if (!s || !ctx) return 0;
    if (statusRef.current === "paused") return s.pausedPositionSec;
    if (statusRef.current === "finished") return s.schedule.totalDurationSec;
    return Math.max(0, positionAtTime(s.anchorSec, ctx.currentTime));
  }

  useEffect(() => {
    return () => {
      const s = stateRef.current;
      if (s) {
        if (s.tickId !== null) window.clearInterval(s.tickId);
        cancelNodes(s.nodes);
      }
      stateRef.current = null;
    };
  }, []);

  return { status, start, pause, resume, stop, positionSec };
}

/**
 * Open-ended metronome (+ optional backing chords) on the audio
 * clock, for the tuner bar and the scored performance. Beat n sounds
 * at anchor + n × secondsPerBeat exactly — computed from the beat
 * index each time, never accumulated from timer ticks.
 */
export function useLookaheadMetronome(getCtx: () => AudioContext | null) {
  const stateRef = useRef<{
    anchorSec: number;
    secondsPerBeat: number;
    beatsPerMeasure: number;
    nextBeatIndex: number;
    backingChords: number[][] | null;
    metronomeOn: boolean;
    nodes: OscillatorNode[];
    tickId: number | null;
  } | null>(null);
  const [running, setRunning] = useState(false);

  function tick(): void {
    const s = stateRef.current;
    const ctx = getCtx();
    if (!s || !ctx) return;
    const horizon = ctx.currentTime + HORIZON_SEC;
    while (s.anchorSec + s.nextBeatIndex * s.secondsPerBeat <= horizon) {
      const beatIndex = s.nextBeatIndex;
      const atSec = s.anchorSec + beatIndex * s.secondsPerBeat;
      if (s.metronomeOn) {
        s.nodes.push(
          scheduleClickAt(ctx, atSec, beatIndex % s.beatsPerMeasure === 0)
        );
      }
      if (
        s.backingChords &&
        s.backingChords.length > 0 &&
        beatIndex % s.beatsPerMeasure === 0
      ) {
        const chord =
          s.backingChords[
            Math.floor(beatIndex / s.beatsPerMeasure) % s.backingChords.length
          ];
        for (const freq of chord) {
          s.nodes.push(
            scheduleToneAt(
              ctx,
              freq,
              atSec,
              s.secondsPerBeat * s.beatsPerMeasure * 0.95,
              0.04,
              "sine"
            )
          );
        }
      }
      s.nextBeatIndex += 1;
    }
    if (s.nodes.length > 512) s.nodes = s.nodes.slice(-256);
  }

  /** Starts at ctx.currentTime + lead-in; returns the anchor so the
   *  caller can align its own measurements to beat 0. */
  function start(args: {
    tempoBpm: number;
    beatsPerMeasure?: number;
    metronomeOn?: boolean;
    backingChords?: number[][] | null;
  }): number | null {
    const ctx = getCtx();
    if (!ctx) return null;
    stop();
    const anchorSec = ctx.currentTime + LEAD_IN_SEC;
    stateRef.current = {
      anchorSec,
      secondsPerBeat: 60 / Math.max(20, Math.min(300, args.tempoBpm)),
      beatsPerMeasure: Math.max(1, Math.round(args.beatsPerMeasure ?? 4)),
      nextBeatIndex: 0,
      backingChords: args.backingChords ?? null,
      metronomeOn: args.metronomeOn ?? true,
      nodes: [],
      tickId: null,
    };
    setRunning(true);
    tick();
    stateRef.current.tickId = window.setInterval(tick, TICK_MS);
    return anchorSec;
  }

  function stop(): void {
    const s = stateRef.current;
    if (s) {
      if (s.tickId !== null) window.clearInterval(s.tickId);
      cancelNodes(s.nodes);
    }
    stateRef.current = null;
    setRunning(false);
  }

  /** Beat position (fractional) right now, from the audio clock —
   *  drives the visual beat indicator. -1 when not running. */
  function beatPosition(): number {
    const s = stateRef.current;
    const ctx = getCtx();
    if (!s || !ctx) return -1;
    return (ctx.currentTime - s.anchorSec) / s.secondsPerBeat;
  }

  useEffect(() => {
    return () => {
      const s = stateRef.current;
      if (s) {
        if (s.tickId !== null) window.clearInterval(s.tickId);
        cancelNodes(s.nodes);
      }
      stateRef.current = null;
    };
  }, []);

  return { running, start, stop, beatPosition };
}
