"use client";

import { useEffect, useRef, useState } from "react";
import {
  Guitar,
  Loader2,
  Mic,
  Music,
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
    try {
      if (!ctxRef.current) {
        const Ctor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return null;
        ctxRef.current = new Ctor();
      }
      if (ctxRef.current.state === "suspended") void ctxRef.current.resume();
      return ctxRef.current;
    } catch {
      return null;
    }
  }
  function playTone(freq: number, startAtSec: number, durationSec: number, volume = 0.18, type: OscillatorType = "triangle"): void {
    const ctx = getCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, ctx.currentTime + startAtSec);
    gain.gain.linearRampToValueAtTime(volume, ctx.currentTime + startAtSec + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startAtSec + Math.max(durationSec, 0.05));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + startAtSec);
    osc.stop(ctx.currentTime + startAtSec + Math.max(durationSec, 0.05) + 0.05);
  }
  function playClick(atSec = 0, high = false): void {
    const ctx = getCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = high ? 1200 : 800;
    gain.gain.setValueAtTime(0.15, ctx.currentTime + atSec);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + atSec + 0.06);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + atSec);
    osc.stop(ctx.currentTime + atSec + 0.08);
  }
  return { getCtx, playTone, playClick };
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
  const metroRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (metroRef.current !== null) window.clearInterval(metroRef.current);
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
      if (metroRef.current !== null) window.clearInterval(metroRef.current);
      setBeat(0);
      return;
    }
    setMetroOn(true);
    let b = 0;
    audio.playClick(0, true);
    setBeat(1);
    metroRef.current = window.setInterval(() => {
      b = (b + 1) % 4;
      setBeat(b + 1);
      audio.playClick(0, b === 0);
    }, 60000 / bpm);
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
  const [phase, setPhase] = useState<"idle" | "scan" | "countin" | "playing" | "done">("idle");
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
    setPhase("countin");
    setCountIn(4);
    for (let i = 4; i >= 1; i--) {
      audio.playClick(0, i === 4);
      setCountIn(i);
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => window.setTimeout(r, 60000 / exercise.bpm));
    }
    await startPlaying();
  }

  async function startPlaying() {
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
    setPhase("playing");
    const startedAt = Date.now();
    const played: Array<{ midi: number; startSec: number; durationSec: number }> = [];
    let currentNote: { midi: number; startSec: number } | null = null;
    const buffer = new Float32Array(handle.analyser.fftSize);
    const sample = () => {
      handle?.analyser.getFloatTimeDomainData(buffer);
      const pitch = handle ? detectPitch(buffer, handle.sampleRate) : null;
      const nowSec = (Date.now() - startedAt) / 1000;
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
        played.push({ midi: currentNote.midi, startSec: currentNote.startSec, durationSec: (Date.now() - startedAt) / 1000 - currentNote.startSec });
      }
      stopMic(micRef.current);
      micRef.current = null;
      setResult(scoreSightReading(exercise.notes, played, exercise.bpm));
      setPhase("done");
    }, playSeconds * 1000 + 500);
  }

  function startChallenge() {
    setResult(null);
    setScanLeft(15);
    setPhase("scan");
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
        <button type="button" onClick={startChallenge} disabled={phase === "scan" || phase === "countin" || phase === "playing"} className="btn-primary btn-sm">
          {phase === "done" ? "Try again" : "Start the challenge"}
        </button>
      </div>
      {micError && <p className="font-medium text-red-600">{micError}</p>}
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
    setPlaying(true);
    midis.forEach((m, i) => {
      const freq = 440 * Math.pow(2, (m - 69) / 12);
      audio.playTone(freq, i * stepBeats * beatSec, stepBeats * beatSec * 0.9);
    });
    window.setTimeout(() => setPlaying(false), midis.length * stepBeats * beatSec * 1000);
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

function TrickyLoop({ notes, tempoBpm }: { notes: MusicNote[] | null; tempoBpm: number }) {
  const audio = useAudioCtx();
  const [selected, setSelected] = useState<number[]>([]);
  const [speedPct, setSpeedPct] = useState(60);
  const [playing, setPlaying] = useState(false);
  const [cleans, setCleans] = useState(0);
  const measures = notes ? measuresFromNotes(notes.map((n) => ({ note: n.note, durationBeats: n.durationBeats }))) : [];
  const ranked = [...measures].sort((a, b) => measureDifficulty(b) - measureDifficulty(a));
  const suggested = ranked.slice(0, 3).map((m) => m.index);

  const loopNotes = measures.filter((m) => selected.includes(m.index)).flatMap((m) => m.notes);
  const beatSec = 60 / Math.max(40, tempoBpm);
  const speedFactor = speedPct / 100;

  function playLoop() {
    if (loopNotes.length === 0) return;
    setPlaying(true);
    let t = 0;
    for (const n of loopNotes) {
      const freq = noteNameToFrequency(n.note);
      if (freq) audio.playTone(freq, t, n.durationBeats * beatSec / speedFactor * 0.9);
      t += (n.durationBeats * beatSec) / speedFactor;
    }
    window.setTimeout(() => setPlaying(false), t * 1000 + 200);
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
        The trickiest measures are the ones with the biggest leaps and fastest notes. Loop them from 60% speed; every clean play (you judge it yourself — the app can&apos;t hear whether it was clean) adds 5%, up to 100%.
      </p>
      <div className="flex flex-wrap gap-2">
        {measures.map((m) => {
          const isSuggested = suggested.includes(m.index);
          const isSelected = selected.includes(m.index);
          return (
            <button
              key={m.index}
              type="button"
              onClick={() => setSelected((prev) => isSelected ? prev.filter((i) => i !== m.index) : [...prev, m.index].slice(-4))}
              className={`rounded-xl border px-3 py-2 text-sm font-semibold ${isSelected ? "border-brand-500 bg-brand-50 text-brand-700" : "border-ink-200"}`}
              title={isSuggested ? "Suggested — one of the trickiest measures" : `Measure ${m.index + 1}`}
            >
              M{m.index + 1}{isSuggested ? " ★" : ""} · {m.notes.map((n) => n.note).join(" ")}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={playLoop} disabled={playing || selected.length === 0} className="btn-primary btn-sm">
          <Play className="h-4 w-4" /> {playing ? "Looping…" : `Play loop at ${speedPct}% speed`}
        </button>
        <button
          type="button"
          onClick={() => {
            setCleans((c) => c + 1);
            setSpeedPct((p) => Math.min(100, p + 5));
          }}
          disabled={selected.length === 0}
          className="btn-secondary btn-sm"
        >
          Clean play — +5% (now {Math.min(100, speedPct + 5)}%)
        </button>
        <button type="button" onClick={() => setSpeedPct(60)} className="btn-secondary btn-sm">Back to 60%</button>
        <span className="text-xs text-ink-500">{cleans} clean play{cleans === 1 ? "" : "s"} · current speed {speedPct}%</span>
      </div>
      <p className="text-xs text-ink-400">Up to 4 measures at a time. &ldquo;Clean&rdquo; is your own judgement — tap it only when the loop felt clean.</p>
    </Section>
  );
}

/* ---------------- Duet / Ensemble Accompaniment Generator ---------------- */

function Accompaniment({ notes, tempoBpm, part }: { notes: MusicNote[] | null; tempoBpm: number; part: string }) {
  const audio = useAudioCtx();
  const [mode, setMode] = useState<"piano" | "band">("piano");
  const [withPart, setWithPart] = useState(false);
  const [playing, setPlaying] = useState(false);
  const detected = notes ? detectKey(notes.map((n) => ({ note: n.note, durationBeats: n.durationBeats }))) : null;
  const measures = notes ? measuresFromNotes(notes.map((n) => ({ note: n.note, durationBeats: n.durationBeats }))) : [];
  const chords = detected ? accompanimentChords(detected.key, Math.max(1, measures.length)) : [];
  const beatSec = 60 / Math.max(40, tempoBpm);

  function play() {
    if (!notes || chords.length === 0) return;
    setPlaying(true);
    // One chord per measure, in the detected key (I–V–vi–IV).
    chords.forEach((chord, mi) => {
      const start = mi * 4 * beatSec;
      chord.tones.forEach((midi) => {
        const freq = 440 * Math.pow(2, (midi - 69) / 12);
        audio.playTone(freq, start, 4 * beatSec * 0.95, mode === "piano" ? 0.12 : 0.08, "triangle");
      });
      // Bass root on beats 1 and 3.
      const rootFreq = 440 * Math.pow(2, (chord.root - 69) / 12);
      audio.playTone(rootFreq, start, beatSec * 0.9, 0.14, "sine");
      audio.playTone(rootFreq, start + 2 * beatSec, beatSec * 0.9, 0.12, "sine");
      if (mode === "band") {
        // Harmony line: a third above the part's notes in that measure.
        const mNotes = measures[mi]?.notes ?? [];
        let t = start;
        for (const n of mNotes) {
          const midi = noteNameToMidi(n.note);
          if (midi !== null) {
            const harmFreq = 440 * Math.pow(2, (midi + 4 - 69) / 12);
            audio.playTone(harmFreq, t, n.durationBeats * beatSec * 0.85, 0.07, "sine");
          }
          t += n.durationBeats * beatSec;
        }
      }
    });
    if (withPart) {
      let t = 0;
      for (const n of notes) {
        const freq = noteNameToFrequency(n.note);
        if (freq) audio.playTone(freq, t, n.durationBeats * beatSec * 0.9, 0.16, "triangle");
        t += n.durationBeats * beatSec;
      }
    }
    const total = Math.max(measures.length * 4 * beatSec, 4 * beatSec);
    window.setTimeout(() => setPlaying(false), total * 1000 + 200);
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
        <button type="button" onClick={() => setMode("piano")} className={mode === "piano" ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>Piano accompaniment</button>
        <button type="button" onClick={() => setMode("band")} className={mode === "band" ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>Rest of the band / choir</button>
        <label className="flex cursor-pointer items-center gap-1.5 text-sm">
          <input type="checkbox" checked={withPart} onChange={(e) => setWithPart(e.target.checked)} className="accent-brand-600" />
          Play my part along with it
        </label>
        <button type="button" onClick={play} disabled={playing} className="btn-primary btn-sm">
          <Play className="h-4 w-4" /> {playing ? "Playing…" : "Play backing track"}
        </button>
      </div>
      {chords.length > 0 && (
        <p className="font-mono text-xs text-ink-500">
          Chords: {chords.map((c) => c.label).join(" · ")}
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
