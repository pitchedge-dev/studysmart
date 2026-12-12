"use client";

import { useEffect, useRef, useState } from "react";
import {
  Guitar,
  Loader2,
  Mic,
  Music,
  Pause,
  Play,
  Square,
  Timer,
  Volume2,
} from "lucide-react";
import {
  detectPitch,
  frequencyToNearestNote,
  noteNameToFrequency,
  PITCH_MIN_CONFIDENCE,
  SIGHT_READING_CHALLENGE_TITLE,
  type MusicNote,
} from "@/lib/musicStudio";
import {
  accompanimentChords,
  detectKey,
  hardestIntervals,
  measureDifficulty,
  measuresFromNotes,
  noteNameToMidi,
  warmupNotes,
} from "@/lib/musicExtras";
import MusicCalibration from "@/components/MusicCalibration";
import {
  getOrCreateAudioCtx,
  scheduleClickAt,
  scheduleToneAt,
  useLookaheadMetronome,
  useRampPlayer,
} from "@/components/musicAudio";
import {
  calibrationCaveat,
  type CalibrationResult,
} from "@/lib/musicCalibration";
import {
  buildRampSchedule,
  cursorAt,
  type ScheduledEvent,
} from "@/lib/musicScheduler";
import {
  generateSightReading,
  hzToMidi,
  scoreSightReading,
  type SightReadingScore,
} from "@/lib/sightReading";

/* ---------------- shared audio + mic helpers ---------------- */

function useAudioCtx() {
  const ctxRef = useRef<AudioContext | null>(null);
  function getCtx(): AudioContext | null {
    return getOrCreateAudioCtx(ctxRef);
  }
  /** Tone at an offset from now. For anything that must stay in sync
   *  (loop, backing, count-in) use playToneAt with ONE anchor read
   *  from the audio clock — re-reading currentTime per note is how
   *  drift creeps in. */
  function playTone(freq: number, startAtSec: number, durationSec: number, volume = 0.18, type: OscillatorType = "triangle"): OscillatorNode | null {
    const ctx = getCtx();
    if (!ctx) return null;
    return scheduleToneAt(ctx, freq, ctx.currentTime + startAtSec, durationSec, volume, type);
  }
  function playToneAt(freq: number, atSec: number, durationSec: number, volume = 0.18, type: OscillatorType = "triangle"): OscillatorNode | null {
    const ctx = getCtx();
    if (!ctx) return null;
    return scheduleToneAt(ctx, freq, atSec, durationSec, volume, type);
  }
  function playClickAt(atSec: number, high = false): OscillatorNode | null {
    const ctx = getCtx();
    if (!ctx) return null;
    return scheduleClickAt(ctx, atSec, high);
  }
  return { getCtx, playTone, playToneAt, playClickAt };
}

function cancelOscillators(nodes: OscillatorNode[]): void {
  for (const n of nodes) {
    try { n.stop(); } catch { /* already finished */ }
    try { n.disconnect(); } catch { /* already disconnected */ }
  }
}

type MicHandle = { analyser: AnalyserNode; stream: MediaStream; sampleRate: number };

async function startMic(): Promise<MicHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: false },
  });
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctor();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 4096;
  source.connect(analyser);
  return { analyser, stream, sampleRate: ctx.sampleRate };
}

function stopMic(handle: MicHandle | null): void {
  if (!handle) return;
  handle.stream.getTracks().forEach((t) => t.stop());
}

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="card p-4 sm:p-5">
      <h3 className="flex items-center gap-2 text-base font-bold">{icon} {title}</h3>
      <div className="mt-3 space-y-3 text-sm leading-relaxed">{children}</div>
    </div>
  );
}

/* ---------------- Smart Tuner & Metronome Bar ---------------- */

function TunerBar({ tempoBpm }: { tempoBpm: number }) {
  const audio = useAudioCtx();
  const [tunerOn, setTunerOn] = useState(false);
  const [tunerError, setTunerError] = useState<string | null>(null);
  const [reading, setReading] = useState<{ note: string; cents: number; freq: number } | null>(null);
  const micRef = useRef<MicHandle | null>(null);
  const rafRef = useRef<number | null>(null);

  const [metroOn, setMetroOn] = useState(false);
  const [bpm, setBpm] = useState(tempoBpm);
  const [beat, setBeat] = useState(0);
  const [taps, setTaps] = useState<number[]>([]);
  // Lookahead metronome on the audio clock (Wave 43 Job G): beat n
  // sounds at anchor + n × seconds-per-beat exactly. The old
  // setInterval click accumulated every tick's lateness as drift.
  const metronome = useLookaheadMetronome(audio.getCtx);
  const metroRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (metroRafRef.current !== null) cancelAnimationFrame(metroRafRef.current);
      stopMic(micRef.current);
    };
  }, []);

  async function toggleTuner() {
    if (tunerOn) {
      setTunerOn(false);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      stopMic(micRef.current);
      micRef.current = null;
      setReading(null);
      return;
    }
    setTunerError(null);
    try {
      const handle = await startMic();
      micRef.current = handle;
      setTunerOn(true);
      const buffer = new Float32Array(handle.analyser.fftSize);
      const loop = () => {
        if (!micRef.current) return;
        handle.analyser.getFloatTimeDomainData(buffer);
        const pitch = detectPitch(buffer, handle.sampleRate);
        if (pitch && pitch.confidence >= PITCH_MIN_CONFIDENCE) {
          const nearest = frequencyToNearestNote(pitch.frequencyHz);
          if (nearest) {
            setReading({ note: nearest.note, cents: nearest.centsOff, freq: pitch.frequencyHz });
          }
        } else {
          setReading(null);
        }
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch {
      setTunerError("Microphone unavailable — check the browser permission and try again.");
    }
  }

  function toggleMetronome() {
    if (metroOn) {
      setMetroOn(false);
      metronome.stop();
      if (metroRafRef.current !== null) cancelAnimationFrame(metroRafRef.current);
      setBeat(0);
      return;
    }
    const anchor = metronome.start({ tempoBpm: bpm });
    if (anchor === null) return;
    setMetroOn(true);
    // Visual beat read from the same audio clock as the clicks.
    const draw = () => {
      const pos = metronome.beatPosition();
      if (pos >= 0) setBeat(Math.floor(pos) % 4 + 1);
      metroRafRef.current = requestAnimationFrame(draw);
    };
    metroRafRef.current = requestAnimationFrame(draw);
  }

  function tapTempo() {
    const now = Date.now();
    const next = [...taps, now].slice(-6);
    setTaps(next);
    if (next.length >= 2) {
      const intervals = next.slice(1).map((t, i) => t - next[i]);
      const median = intervals.sort((a, b) => a - b)[Math.floor(intervals.length / 2)];
      if (median > 200 && median < 2000) setBpm(Math.round(60000 / median));
    }
  }

  const needle = reading ? Math.max(-50, Math.min(50, reading.cents)) : 0;

  return (
    <Section title="Smart Tuner & Metronome" icon={<Volume2 className="h-5 w-5 text-brand-600" />}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="font-bold">Chromatic tuner (microphone)</p>
          <p className="text-xs text-ink-500">Real-time pitch from your mic — the note you play and how many cents sharp or flat it is. Needs mic permission; works in Chrome and Edge.</p>
          <button type="button" onClick={toggleTuner} className="btn-primary btn-sm mt-2">
            <Mic className="h-4 w-4" /> {tunerOn ? "Stop tuner" : "Start tuner"}
          </button>
          {tunerError && <p className="mt-2 font-medium text-red-600">{tunerError}</p>}
          {tunerOn && (
            <div className="mt-3 rounded-xl bg-ink-50 p-3 text-center dark:bg-ink-800">
              {reading ? (
                <>
                  <p className="text-3xl font-extrabold">{reading.note}</p>
                  <p className="text-sm text-ink-500">{reading.freq.toFixed(1)} Hz · {reading.cents === 0 ? "in tune" : reading.cents > 0 ? `${reading.cents} cents sharp` : `${Math.abs(reading.cents)} cents flat`}</p>
                  <div className="relative mx-auto mt-2 h-2 w-full max-w-56 rounded-full bg-ink-200">
                    <span className="absolute left-1/2 top-0 h-2 w-0.5 -translate-x-1/2 bg-ink-500" />
                    <span className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-600" style={{ left: `${50 + needle}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-ink-400">← flat · in tune · sharp →</p>
                </>
              ) : (
                <p className="text-ink-500">Listening… play a note.</p>
              )}
            </div>
          )}
        </div>
        <div>
          <p className="font-bold">Metronome</p>
          <p className="text-xs text-ink-500">Tap the tempo, or set it by hand. The beat flashes and clicks.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" onClick={toggleMetronome} className="btn-primary btn-sm">
              {metroOn ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />} {metroOn ? "Stop" : "Start"}
            </button>
            <button type="button" onClick={tapTempo} className="btn-secondary btn-sm">
              <Timer className="h-4 w-4" /> Tap tempo
            </button>
            <label className="flex items-center gap-1.5 text-sm">
              <input
                type="number" min={40} max={240} value={bpm}
                onChange={(e) => setBpm(Math.max(40, Math.min(240, Number(e.target.value) || 80)))}
                className="w-16 rounded-xl border border-ink-200 px-2 py-1.5 text-sm"
                aria-label="Metronome BPM"
              /> BPM
            </label>
          </div>
          <div className="mt-3 flex gap-2">
            {[1, 2, 3, 4].map((b) => (
              <span
                key={b}
                className={`h-4 w-4 rounded-full ${metroOn && beat === b ? "bg-brand-600" : "bg-ink-200"}`}
                aria-label={`Beat ${b}`}
              />
            ))}
          </div>
          <p className="mt-1 text-xs text-ink-400">Piece tempo: {tempoBpm} BPM · metronome set to {bpm} BPM.</p>
        </div>
      </div>
    </Section>
  );
}

/* ---------------- Daily 60-Second Sight-Reading Challenge ---------------- */

type SightReadingInstrument = "piano" | "violin" | "guitar" | "voice" | "flute";

function SightReadingChallenge({ instrument }: { instrument: string }) {
  const audio = useAudioCtx();
  const [level, setLevel] = useState<"beginner" | "intermediate" | "advanced">("beginner");
  const [phase, setPhase] = useState<"idle" | "calibrating" | "scan" | "countin" | "playing" | "done">("idle");
  // Wave 43 Job G — 3s mic/camera calibration gates this /100 run.
  const [calibration, setCalibration] = useState<CalibrationResult | null>(null);
  const [scanLeft, setScanLeft] = useState(15);
  const [countIn, setCountIn] = useState(4);
  const [result, setResult] = useState<SightReadingScore | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const micRef = useRef<MicHandle | null>(null);

  const today = new Date();
  const seed = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
  const inst: SightReadingInstrument = (["piano", "violin", "guitar", "voice", "flute"] as const).includes(instrument as SightReadingInstrument)
    ? (instrument as SightReadingInstrument)
    : "piano";
  const exercise = generateSightReading(inst, level, seed);
  const totalBeats = exercise.notes.reduce((n, t) => Math.max(n, t.beat + t.beats), 0);
  const playSeconds = (totalBeats / exercise.bpm) * 60;

  useEffect(() => {
    return () => { stopMic(micRef.current); };
  }, []);

  useEffect(() => {
    if (phase !== "scan") return;
    if (scanLeft <= 0) { void startCountIn(); return; }
    const id = window.setTimeout(() => setScanLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, scanLeft]);

  async function startCountIn() {
    // Mic first (permission), then all four count-in clicks are
    // scheduled on the ONE audio clock — beat n at anchor + n ×
    // seconds-per-beat. The old setTimeout loop drifted by each
    // timer's lateness, and rhythm scoring is measured against this
    // grid, so the grid has to be exact.
    setMicError(null);
    let handle: MicHandle | null = null;
    try {
      handle = await startMic();
      micRef.current = handle;
    } catch {
      setMicError("Microphone unavailable — the challenge needs the mic to hear what you play. Check the browser permission.");
      setPhase("idle");
      return;
    }
    const ctx = audio.getCtx();
    if (!ctx) {
      stopMic(micRef.current);
      micRef.current = null;
      setMicError("Audio isn't available in this browser.");
      setPhase("idle");
      return;
    }
    setPhase("countin");
    const spb = 60 / exercise.bpm;
    const anchor = ctx.currentTime + 0.1;
    for (let i = 0; i < 4; i++) {
      audio.playClickAt(anchor + i * spb, i === 0);
    }
    const playStartCtx = anchor + 4 * spb;
    // Map the audio-clock start onto performance.now() so played-note
    // timestamps are measured from the exact grid start.
    const startedAt = performance.now() + (playStartCtx - ctx.currentTime) * 1000;
    for (let i = 0; i < 4; i++) {
      window.setTimeout(() => setCountIn(4 - i), Math.max(0, (anchor + i * spb - ctx.currentTime) * 1000));
    }
    window.setTimeout(() => {
      if (micRef.current) startPlaying(handle as MicHandle, startedAt);
    }, Math.max(0, (playStartCtx - ctx.currentTime) * 1000));
  }

  function startPlaying(handle: MicHandle, startedAt: number) {
    setPhase("playing");
    const played: Array<{ midi: number; startSec: number; durationSec: number }> = [];
    let currentNote: { midi: number; startSec: number } | null = null;
    const buffer = new Float32Array(handle.analyser.fftSize);
    const sample = () => {
      handle?.analyser.getFloatTimeDomainData(buffer);
      const pitch = handle ? detectPitch(buffer, handle.sampleRate) : null;
      const nowSec = (performance.now() - startedAt) / 1000;
      if (pitch && pitch.confidence >= PITCH_MIN_CONFIDENCE) {
        const midi = hzToMidi(pitch.frequencyHz);
        if (!currentNote) {
          currentNote = { midi, startSec: nowSec };
        } else if (currentNote.midi !== midi) {
          played.push({ midi: currentNote.midi, startSec: currentNote.startSec, durationSec: nowSec - currentNote.startSec });
          currentNote = { midi, startSec: nowSec };
        }
      } else if (currentNote && nowSec - currentNote.startSec > 0.15) {
        played.push({ midi: currentNote.midi, startSec: currentNote.startSec, durationSec: nowSec - currentNote.startSec });
        currentNote = null;
      }
    };
    const interval = window.setInterval(sample, 100);
    window.setTimeout(() => {
      window.clearInterval(interval);
      if (currentNote) {
        played.push({ midi: currentNote.midi, startSec: currentNote.startSec, durationSec: (performance.now() - startedAt) / 1000 - currentNote.startSec });
      }
      stopMic(micRef.current);
      micRef.current = null;
      setResult(scoreSightReading(exercise.notes, played, exercise.bpm));
      setPhase("done");
    }, playSeconds * 1000 + 500);
  }

  function startChallenge() {
    setResult(null);
    setPhase("calibrating");
  }

  const measures: Array<Array<{ midi: number; beat: number }>> = [[], [], [], []];
  for (const n of exercise.notes) {
    const m = Math.min(3, Math.floor(n.beat / 4));
    measures[m].push(n);
  }

  return (
    <Section title={SIGHT_READING_CHALLENGE_TITLE} icon={<Music className="h-5 w-5 text-brand-600" />}>
      <p className="text-ink-600">
        Four measures for {inst} ({level}), in {exercise.key} at {exercise.bpm} BPM — the same challenge all day, so you can retry it. 15 seconds to scan, a count-in, then play it while the mic listens. Scored from real pitch and rhythm accuracy.
      </p>
      <div className="flex flex-wrap gap-2">
        {(["beginner", "intermediate", "advanced"] as const).map((l) => (
          <button key={l} type="button" onClick={() => setLevel(l)} disabled={phase !== "idle" && phase !== "done"} className={level === l ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>{l}</button>
        ))}
        <button type="button" onClick={startChallenge} disabled={phase === "calibrating" || phase === "scan" || phase === "countin" || phase === "playing"} className="btn-primary btn-sm">
          {phase === "done" ? "Try again" : "Start the challenge"}
        </button>
      </div>
      {micError && <p className="font-medium text-red-600">{micError}</p>}
      {phase === "calibrating" && (
        <MusicCalibration
          purpose="the sight-reading challenge"
          existing={calibration}
          onDone={(result) => {
            setCalibration(result);
            setScanLeft(15);
            setPhase("scan");
          }}
          onCancel={() => setPhase("idle")}
        />
      )}
      {(phase === "scan" || phase === "countin" || phase === "playing") && (
        <div className="rounded-xl border border-ink-200 p-3">
          <p className="text-center font-bold">
            {phase === "scan" && `Scan the music — ${scanLeft}s left`}
            {phase === "countin" && `Count-in… ${countIn}`}
            {phase === "playing" && "Playing — the mic is listening…"}
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {measures.map((m, i) => (
              <div key={i} className="rounded-lg bg-ink-50 px-2 py-2 text-center font-mono text-sm dark:bg-ink-800">
                <span className="block text-[10px] font-bold uppercase text-ink-400">Measure {i + 1}</span>
                {m.map((n, j) => <span key={j}>{["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][n.midi % 12]}{Math.floor(n.midi / 12) - 1} </span>)}
              </div>
            ))}
          </div>
        </div>
      )}
      {phase === "done" && result && (
        <div className="rounded-xl bg-brand-50/70 p-3 ring-1 ring-inset ring-brand-100 dark:bg-brand-950/40">
          <p className="text-lg font-extrabold">Score: {result.score} / 100</p>
          {calibration && <p className="text-xs text-ink-500">{calibrationCaveat(calibration)}</p>}
          <p className="text-ink-600">
            Pitch accuracy {Math.round(result.pitchAccuracy * 100)}% ({result.correctNotes}/{result.totalNotes} notes right) · Rhythm accuracy {Math.round(result.rhythmAccuracy * 100)}%.
          </p>
          <ul className="mt-2 space-y-1 text-xs">
            {result.notes.map((n, i) => (
              <li key={i} className={n.pitchCorrect && n.rhythmCorrect ? "text-emerald-700" : "text-ink-600"}>
                Note {i + 1}: {n.pitchCorrect ? "✓ pitch" : "✗ pitch"} · {n.rhythmCorrect ? "✓ rhythm" : "✗ rhythm"}
                {n.played ? ` (you played MIDI ${n.played.midi})` : " (not heard)"}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

/* ---------------- Custom Warmup & Scale Builder ---------------- */

function WarmupBuilder({ notes, tempoBpm }: { notes: MusicNote[] | null; tempoBpm: number }) {
  const audio = useAudioCtx();
  const [playing, setPlaying] = useState(false);
  const detected = notes ? detectKey(notes.map((n) => ({ note: n.note, durationBeats: n.durationBeats }))) : null;
  const leaps = notes ? hardestIntervals(notes.map((n) => ({ note: n.note, durationBeats: n.durationBeats }))) : [];
  const warm = detected ? warmupNotes(detected.key) : null;
  const beatSec = 60 / Math.max(40, tempoBpm);

  function playSequence(midis: number[], stepBeats: number) {
    const ctx = audio.getCtx();
    if (!ctx) return;
    setPlaying(true);
    // One anchor on the audio clock; every note offset from it.
    const anchor = ctx.currentTime + 0.08;
    midis.forEach((m, i) => {
      const freq = 440 * Math.pow(2, (m - 69) / 12);
      audio.playToneAt(freq, anchor + i * stepBeats * beatSec, stepBeats * beatSec * 0.9);
    });
    window.setTimeout(() => setPlaying(false), (midis.length * stepBeats * beatSec + 0.1) * 1000);
  }

  if (!notes || notes.length === 0) {
    return (
      <Section title="Custom Warmup & Scale Builder" icon={<Guitar className="h-5 w-5 text-brand-600" />}>
        <p className="text-ink-500">Isolate a part first — the warmup is built from your piece&apos;s key, tempo, and hardest intervals.</p>
      </Section>
    );
  }

  return (
    <Section title="Custom Warmup & Scale Builder" icon={<Guitar className="h-5 w-5 text-brand-600" />}>
      <p className="text-ink-600">
        Built from your piece: {detected ? <>detected key <strong>{detected.key} major</strong> (best guess from the notes — {Math.round(detected.confidence * 100)}% of them fit that scale)</> : "not enough notes to detect a key"} · tempo {tempoBpm} BPM.
      </p>
      {leaps.length > 0 && (
        <p className="text-ink-600">
          Hardest intervals in your piece: {leaps.map((l) => `${l.from} → ${l.to} (${l.semitones} semitones)`).join(", ")} — the drill below works on them.
        </p>
      )}
      {warm && (
        <div className="space-y-2">
          <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-800">
            <p className="font-bold">60-second warmup — {detected?.key} major scale (up and down)</p>
            <p className="mt-1 font-mono text-sm">{warm.scale.join(" · ")}</p>
            <button type="button" onClick={() => playSequence(warm.scale.map((n) => noteNameToMidi(n) ?? 60), 0.5)} disabled={playing} className="btn-primary btn-sm mt-2">
              <Play className="h-4 w-4" /> {playing ? "Playing…" : "Play scale"}
            </button>
          </div>
          <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-800">
            <p className="font-bold">Arpeggio (I chord)</p>
            <p className="mt-1 font-mono text-sm">{warm.arpeggio.join(" · ")}</p>
            <button type="button" onClick={() => playSequence(warm.arpeggio.map((n) => noteNameToMidi(n) ?? 60), 0.5)} disabled={playing} className="btn-primary btn-sm mt-2">
              <Play className="h-4 w-4" /> {playing ? "Playing…" : "Play arpeggio"}
            </button>
          </div>
          {leaps.length > 0 && (
            <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-800">
              <p className="font-bold">Hardest-interval drill — play each leap slowly, then at tempo</p>
              <p className="mt-1 font-mono text-sm">{leaps.map((l) => `${l.from} → ${l.to}`).join(" · ")}</p>
              <button
                type="button"
                onClick={() => {
                  const seq = leaps.flatMap((l) => [noteNameToMidi(l.from) ?? 60, noteNameToMidi(l.to) ?? 60]);
                  playSequence(seq, 1);
                }}
                disabled={playing}
                className="btn-primary btn-sm mt-2"
              >
                <Play className="h-4 w-4" /> {playing ? "Playing…" : "Play the leaps"}
              </button>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

/* ---------------- Tricky Measure Loop & Tempo Ramp ---------------- */

/**
 * Wave 43 Job G — the loop actually loops now, ramping 60% → 100%
 * (5% per pass) with metronome + backing chords + a visual note
 * cursor, all locked to ONE Web Audio clock via the lookahead
 * scheduler in components/musicAudio.ts + lib/musicScheduler.ts.
 * Previously it played the measures once per tap with no backing,
 * no cursor, and a manual "+5%" button.
 */
function TrickyLoop({ notes, tempoBpm }: { notes: MusicNote[] | null; tempoBpm: number }) {
  const audio = useAudioCtx();
  const player = useRampPlayer(audio.getCtx);
  const [selected, setSelected] = useState<number[]>([]);
  const [startPct, setStartPct] = useState(60);
  const [metronomeOn, setMetronomeOn] = useState(true);
  const [backingOn, setBackingOn] = useState(true);
  const [cleans, setCleans] = useState(0);
  const [cursor, setCursor] = useState<{ speedPct: number; noteIndex: number | null; loopIndex: number; progress: number } | null>(null);
  const rafRef = useRef<number | null>(null);
  const scheduleRef = useRef<ReturnType<typeof buildRampSchedule> | null>(null);
  const loopNotesRef = useRef<Array<{ note: string; durationBeats: number }>>([]);

  const measures = notes ? measuresFromNotes(notes.map((n) => ({ note: n.note, durationBeats: n.durationBeats }))) : [];
  const ranked = [...measures].sort((a, b) => measureDifficulty(b) - measureDifficulty(a));
  const suggested = ranked.slice(0, 3).map((m) => m.index);
  const loopNotes = measures.filter((m) => selected.includes(m.index)).flatMap((m) => m.notes);
  const detected = notes ? detectKey(notes.map((n) => ({ note: n.note, durationBeats: n.durationBeats }))) : null;
  // Backing chords in the piece's detected key (C major fallback,
  // labelled in the UI when the key couldn't be detected).
  const backingChords = accompanimentChords(detected?.key ?? "C", 4);

  const playing = player.status === "playing";
  const paused = player.status === "paused";
  const active = playing || paused;

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  function drawCursor() {
    const schedule = scheduleRef.current;
    if (schedule) {
      const state = cursorAt(schedule, loopNotesRef.current, player.positionSec());
      if (state) {
        setCursor({
          speedPct: state.speedPct,
          noteIndex: state.noteIndex,
          loopIndex: state.loopIndex,
          progress: state.progressOverall,
        });
      }
    }
    rafRef.current = requestAnimationFrame(drawCursor);
  }

  function playRamp() {
    if (loopNotes.length === 0) return;
    const schedule = buildRampSchedule({
      notes: loopNotes,
      tempoBpm,
      startPct,
      stepPct: 5,
      endPct: 100,
      beatsPerMeasure: 4,
    });
    scheduleRef.current = schedule;
    loopNotesRef.current = loopNotes;
    const ctx = audio.getCtx();
    if (!ctx) return;
    const renderEvent = (event: ScheduledEvent, atSec: number): OscillatorNode[] => {
      if (event.kind === "note") {
        const note = loopNotesRef.current[event.noteIndex];
        const freq = note ? noteNameToFrequency(note.note) : null;
        if (!freq) return [];
        const node = audio.playToneAt(freq, atSec, event.durationSec * 0.9, 0.18, "triangle");
        return node ? [node] : [];
      }
      if (event.kind === "beat") {
        if (!metronomeOn) return [];
        const node = audio.playClickAt(atSec, event.accent);
        return node ? [node] : [];
      }
      // Backing chord for this measure, from the same clock.
      if (!backingOn) return [];
      const chord = backingChords[event.measureGlobal % backingChords.length];
      const nodes: OscillatorNode[] = [];
      for (const midi of chord.tones) {
        const freq = 440 * Math.pow(2, (midi - 69) / 12);
        const node = audio.playToneAt(freq, atSec, event.durationSec * 0.95, 0.07, "sine");
        if (node) nodes.push(node);
      }
      const rootFreq = 440 * Math.pow(2, (chord.root - 69) / 12);
      const root = audio.playToneAt(rootFreq, atSec, event.durationSec * 0.9, 0.1, "sine");
      if (root) nodes.push(root);
      return nodes;
    };
    const started = player.start(schedule, renderEvent, () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    });
    if (started) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(drawCursor);
    }
  }

  function stopRamp() {
    player.stop();
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    setCursor(null);
  }

  if (!notes || notes.length === 0) {
    return (
      <Section title="Tricky Measure Loop & Tempo Ramp" icon={<Timer className="h-5 w-5 text-brand-600" />}>
        <p className="text-ink-500">Isolate a part first — the trickiest measures are found from the notes themselves.</p>
      </Section>
    );
  }

  return (
    <Section title="Tricky Measure Loop & Tempo Ramp" icon={<Timer className="h-5 w-5 text-brand-600" />}>
      <p className="text-ink-600">
        The trickiest measures are the ones with the biggest leaps and fastest notes. Pick up to 4 and the loop ramps from {startPct}% to 100% speed, 5% faster each pass, with {backingOn ? "backing chords" : "no backing"}{metronomeOn ? " and a metronome" : ""} locked to the notes — follow the highlighted note. Backing is in {detected ? `${detected.key} major (detected key)` : "C major (key couldn't be detected from these notes)"}.
      </p>
      <div className="flex flex-wrap gap-2">
        {measures.map((m) => {
          const isSuggested = suggested.includes(m.index);
          const isSelected = selected.includes(m.index);
          return (
            <button
              key={m.index}
              type="button"
              disabled={active}
              onClick={() => setSelected((prev) => isSelected ? prev.filter((i) => i !== m.index) : [...prev, m.index].slice(-4))}
              className={`rounded-xl border px-3 py-2 text-sm font-semibold ${isSelected ? "border-brand-500 bg-brand-50 text-brand-700" : "border-ink-200"}`}
              title={isSuggested ? "Suggested — one of the trickiest measures" : `Measure ${m.index + 1}`}
            >
              M{m.index + 1}{isSuggested ? " ★" : ""} · {m.notes.map((n) => n.note).join(" ")}
            </button>
          );
        })}
      </div>

      {loopNotes.length > 0 && (
        <div className="rounded-xl bg-ink-50 p-3 dark:bg-ink-800" aria-label="Loop notes with playback cursor">
          <div className="flex flex-wrap gap-1.5">
            {loopNotes.map((n, i) => (
              <span
                key={i}
                className={`rounded-lg px-2 py-1 font-mono text-sm font-semibold ${
                  active && cursor?.noteIndex === i
                    ? "bg-brand-600 text-white"
                    : "bg-white text-ink-600 dark:bg-ink-900 dark:text-ink-300"
                }`}
              >
                {n.note}
              </span>
            ))}
          </div>
          {(active || player.status === "finished") && cursor && (
            <>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-ink-200 dark:bg-ink-700">
                <div className="h-full bg-brand-500" style={{ width: `${Math.round(cursor.progress * 100)}%` }} />
              </div>
              <p className="mt-1 text-xs text-ink-500">
                {player.status === "finished"
                  ? "Ramp finished — you reached 100% speed."
                  : `Pass ${cursor.loopIndex + 1} at ${cursor.speedPct}% speed${paused ? " (paused)" : ""}.`}
              </p>
            </>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {!active ? (
          <button type="button" onClick={playRamp} disabled={selected.length === 0} className="btn-primary btn-sm">
            <Play className="h-4 w-4" /> {player.status === "finished" ? "Ramp again" : `Play ramp ${startPct}% → 100%`}
          </button>
        ) : (
          <>
            {playing ? (
              <button type="button" onClick={() => player.pause()} className="btn-primary btn-sm">
                <Pause className="h-4 w-4" /> Pause
              </button>
            ) : (
              <button type="button" onClick={() => player.resume()} className="btn-primary btn-sm">
                <Play className="h-4 w-4" /> Resume
              </button>
            )}
            <button type="button" onClick={stopRamp} className="btn-secondary btn-sm">
              <Square className="h-4 w-4" /> Stop
            </button>
          </>
        )}
        <label className="flex items-center gap-1.5 text-sm">
          Start at
          <select
            value={startPct}
            disabled={active}
            onChange={(e) => setStartPct(Number(e.target.value))}
            className="rounded-xl border border-ink-200 px-2 py-1.5 text-sm"
            aria-label="Ramp start speed"
          >
            {[60, 65, 70, 75, 80, 85, 90, 95].map((p) => (
              <option key={p} value={p}>{p}%</option>
            ))}
          </select>
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 text-sm">
          <input type="checkbox" checked={metronomeOn} disabled={active} onChange={(e) => setMetronomeOn(e.target.checked)} className="accent-brand-600" />
          Metronome
        </label>
        <label className="flex cursor-pointer items-center gap-1.5 text-sm">
          <input type="checkbox" checked={backingOn} disabled={active} onChange={(e) => setBackingOn(e.target.checked)} className="accent-brand-600" />
          Backing track
        </label>
        <button
          type="button"
          onClick={() => setCleans((c) => c + 1)}
          disabled={selected.length === 0}
          className="btn-secondary btn-sm"
        >
          That pass felt clean
        </button>
        <span className="text-xs text-ink-500">{cleans} clean pass{cleans === 1 ? "" : "es"} (your judgement — the app can&apos;t hear whether it was clean)</span>
      </div>
      <p className="text-xs text-ink-400">Up to 4 measures at a time. Notes, clicks, backing and the highlighted cursor all run on one audio clock, so they can&apos;t drift apart.</p>
    </Section>
  );
}

/* ---------------- Duet / Ensemble Accompaniment Generator ---------------- */

function Accompaniment({ notes, tempoBpm, part }: { notes: MusicNote[] | null; tempoBpm: number; part: string }) {
  const audio = useAudioCtx();
  const [mode, setMode] = useState<"piano" | "band">("piano");
  const [withPart, setWithPart] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentMeasure, setCurrentMeasure] = useState(-1);
  const nodesRef = useRef<OscillatorNode[]>([]);
  const rafRef = useRef<number | null>(null);
  const detected = notes ? detectKey(notes.map((n) => ({ note: n.note, durationBeats: n.durationBeats }))) : null;
  const measures = notes ? measuresFromNotes(notes.map((n) => ({ note: n.note, durationBeats: n.durationBeats }))) : [];
  const chords = detected ? accompanimentChords(detected.key, Math.max(1, measures.length)) : [];
  const beatSec = 60 / Math.max(40, tempoBpm);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      cancelOscillators(nodesRef.current);
    };
  }, []);

  function stop() {
    cancelOscillators(nodesRef.current);
    nodesRef.current = [];
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    setPlaying(false);
    setCurrentMeasure(-1);
  }

  function play() {
    if (!notes || chords.length === 0) return;
    const ctx = audio.getCtx();
    if (!ctx) return;
    stop();
    setPlaying(true);
    // ONE anchor on the audio clock (Wave 43 Job G): chords, bass,
    // harmony, your part and the measure cursor are all offsets
    // from it, so nothing can drift apart. Previously each tone
    // re-read ctx.currentTime as it was scheduled.
    const anchor = ctx.currentTime + 0.08;
    const nodes: OscillatorNode[] = [];
    const tone = (freq: number, offsetSec: number, dur: number, vol: number, type: OscillatorType) => {
      const node = audio.playToneAt(freq, anchor + offsetSec, dur, vol, type);
      if (node) nodes.push(node);
    };
    // One chord per measure, in the detected key (I–V–vi–IV).
    chords.forEach((chord, mi) => {
      const start = mi * 4 * beatSec;
      chord.tones.forEach((midi) => {
        const freq = 440 * Math.pow(2, (midi - 69) / 12);
        tone(freq, start, 4 * beatSec * 0.95, mode === "piano" ? 0.12 : 0.08, "triangle");
      });
      // Bass root on beats 1 and 3.
      const rootFreq = 440 * Math.pow(2, (chord.root - 69) / 12);
      tone(rootFreq, start, beatSec * 0.9, 0.14, "sine");
      tone(rootFreq, start + 2 * beatSec, beatSec * 0.9, 0.12, "sine");
      if (mode === "band") {
        // Harmony line: a third above the part's notes in that measure.
        const mNotes = measures[mi]?.notes ?? [];
        let t = start;
        for (const n of mNotes) {
          const midi = noteNameToMidi(n.note);
          if (midi !== null) {
            const harmFreq = 440 * Math.pow(2, (midi + 4 - 69) / 12);
            tone(harmFreq, t, n.durationBeats * beatSec * 0.85, 0.07, "sine");
          }
          t += n.durationBeats * beatSec;
        }
      }
    });
    if (withPart) {
      let t = 0;
      for (const n of notes) {
        const freq = noteNameToFrequency(n.note);
        if (freq) tone(freq, t, n.durationBeats * beatSec * 0.9, 0.16, "triangle");
        t += n.durationBeats * beatSec;
      }
    }
    nodesRef.current = nodes;
    const total = Math.max(measures.length * 4 * beatSec, 4 * beatSec);
    const draw = () => {
      const pos = ctx.currentTime - anchor;
      if (pos >= total) {
        setPlaying(false);
        setCurrentMeasure(-1);
        return;
      }
      setCurrentMeasure(Math.max(0, Math.floor(pos / (4 * beatSec))));
      rafRef.current = requestAnimationFrame(draw);
    };
    rafRef.current = requestAnimationFrame(draw);
  }

  if (!notes || notes.length === 0) {
    return (
      <Section title="Duet / Ensemble Accompaniment" icon={<Music className="h-5 w-5 text-brand-600" />}>
        <p className="text-ink-500">Isolate a part first — the backing track is built from your part&apos;s key and measures.</p>
      </Section>
    );
  }

  return (
    <Section title="Duet / Ensemble Accompaniment" icon={<Music className="h-5 w-5 text-brand-600" />}>
      <p className="text-ink-600">
        A playable backing track of the <em>other</em> parts, generated from your isolated {part || "part"} — piano chords (I–V–vi–IV in {detected ? `${detected.key} major` : "the detected key"}) plus a bass line. &ldquo;Rest of the band&rdquo; adds a harmony line a third above your part. Everything is synthesised live with Web Audio — no recording, no fake audio file.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setMode("piano")} disabled={playing} className={mode === "piano" ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>Piano accompaniment</button>
        <button type="button" onClick={() => setMode("band")} disabled={playing} className={mode === "band" ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>Rest of the band / choir</button>
        <label className="flex cursor-pointer items-center gap-1.5 text-sm">
          <input type="checkbox" checked={withPart} disabled={playing} onChange={(e) => setWithPart(e.target.checked)} className="accent-brand-600" />
          Play my part along with it
        </label>
        {!playing ? (
          <button type="button" onClick={play} className="btn-primary btn-sm">
            <Play className="h-4 w-4" /> Play backing track
          </button>
        ) : (
          <button type="button" onClick={stop} className="btn-primary btn-sm">
            <Square className="h-4 w-4" /> Stop
          </button>
        )}
      </div>
      {chords.length > 0 && (
        <p className="font-mono text-xs text-ink-500">
          Chords: {chords.map((c, i) => (
            <span key={i} className={playing && currentMeasure === i ? "rounded bg-brand-100 px-1 font-bold text-brand-700 dark:bg-brand-900" : undefined}>
              {c.label}{i < chords.length - 1 ? " · " : ""}
            </span>
          ))}
        </p>
      )}
    </Section>
  );
}

/**
 * Music Studio extras (Batch 4, B4) — tuner + metronome bar,
 * sight-reading challenge, warmup builder, tricky-measure loop, and
 * accompaniment generator. All scores come from real measured values;
 * all audio is synthesised live from the part's own notes.
 */
export default function MusicStudioExtras({
  notes,
  tempoBpm,
  instrument,
  part,
}: {
  notes: MusicNote[] | null;
  tempoBpm: number;
  instrument: string;
  part: string;
}) {
  return (
    <div className="space-y-4">
      <div id="music-tuner">
        <TunerBar tempoBpm={tempoBpm} />
      </div>
      <div id="music-sight-reading">
        <SightReadingChallenge instrument={instrument} />
      </div>
      <div id="music-warmup">
        <WarmupBuilder notes={notes} tempoBpm={tempoBpm} />
      </div>
      <div id="music-tricky-loop">
        <TrickyLoop notes={notes} tempoBpm={tempoBpm} />
      </div>
      <div id="music-duet">
        <Accompaniment notes={notes} tempoBpm={tempoBpm} part={part} />
      </div>
    </div>
  );
}
