"use client";

import { useEffect, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";

/**
 * Focus Sound Mixer (Batch 3, item 5) — inside the floating Pomodoro pill.
 *
 * Rain, Library Ambience, Lo-Fi Beats and Brown Noise, all synthesised
 * live with the Web Audio API — no external audio files, no downloads.
 * The label says so honestly. Each sound is a real generated loop:
 * filtered noise (rain / brown noise), soft noise + a slow swell
 * (library), and a quiet chord pad with a soft bass pulse (lo-fi).
 * One sound at a time; volume slider; stops when the component
 * unmounts.
 */

type SoundId = "rain" | "library" | "lofi" | "brown";

const SOUNDS: Array<{ id: SoundId; label: string; hint: string }> = [
  { id: "rain", label: "🌧 Rain", hint: "Soft filtered noise" },
  { id: "library", label: "📚 Library Ambience", hint: "Quiet room tone" },
  { id: "lofi", label: "🎵 Lo-Fi Beats", hint: "Slow chord pad" },
  { id: "brown", label: "🟤 Brown Noise", hint: "Deep low noise" },
];

export default function FocusSoundMixer() {
  const [active, setActive] = useState<SoundId | null>(null);
  const [volume, setVolume] = useState(0.4);
  const [supported, setSupported] = useState(true);
  const ctxRef = useRef<AudioContext | null>(null);
  const nodesRef = useRef<AudioNode[]>([]);
  const gainRef = useRef<GainNode | null>(null);

  function stop() {
    for (const n of nodesRef.current) {
      try {
        if ("stop" in n && typeof (n as OscillatorNode).stop === "function") (n as OscillatorNode).stop();
        n.disconnect();
      } catch {
        // Already stopped.
      }
    }
    nodesRef.current = [];
    if (gainRef.current) {
      try {
        gainRef.current.disconnect();
      } catch {
        // Already disconnected.
      }
      gainRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      stop();
      if (ctxRef.current) void ctxRef.current.close().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (gainRef.current) gainRef.current.gain.value = volume;
  }, [volume]);

  function noiseBuffer(ctx: AudioContext, seconds = 2): AudioBuffer {
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  /** Brown noise: integrate white noise so low frequencies dominate. */
  function brownBuffer(ctx: AudioContext, seconds = 2): AudioBuffer {
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.5;
    }
    return buffer;
  }

  function play(id: SoundId) {
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) {
        setSupported(false);
        return;
      }
      stop();
      const ctx = ctxRef.current ?? new Ctx();
      ctxRef.current = ctx;
      if (ctx.state === "suspended") void ctx.resume();
      const gain = ctx.createGain();
      gain.gain.value = volume;
      gain.connect(ctx.destination);
      gainRef.current = gain;

      if (id === "rain" || id === "brown") {
        const src = ctx.createBufferSource();
        src.buffer = id === "rain" ? noiseBuffer(ctx) : brownBuffer(ctx);
        src.loop = true;
        const filter = ctx.createBiquadFilter();
        if (id === "rain") {
          filter.type = "bandpass";
          filter.frequency.value = 1200;
          filter.Q.value = 0.4;
        } else {
          filter.type = "lowpass";
          filter.frequency.value = 320;
        }
        src.connect(filter);
        filter.connect(gain);
        src.start();
        nodesRef.current = [src, filter];
      } else if (id === "library") {
        // Quiet room tone: very soft lowpassed noise + a slow breathing swell.
        const src = ctx.createBufferSource();
        src.buffer = noiseBuffer(ctx);
        src.loop = true;
        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = 500;
        const lfo = ctx.createOscillator();
        lfo.frequency.value = 0.07;
        const lfoGain = ctx.createGain();
        lfoGain.gain.value = 0.15;
        lfo.connect(lfoGain);
        lfoGain.connect(filter.frequency);
        const soft = ctx.createGain();
        soft.gain.value = 0.25;
        src.connect(filter);
        filter.connect(soft);
        soft.connect(gain);
        src.start();
        lfo.start();
        nodesRef.current = [src, filter, lfo, soft];
      } else {
        // Lo-fi: a slow Am7 → Fmaj7 pad (two detuned triangle waves per
        // note) plus a soft low sine pulse on the beat.
        const chords: number[][] = [
          [220.0, 261.63, 329.63],
          [174.61, 220.0, 261.63],
        ];
        const oscs: OscillatorNode[] = [];
        chords.forEach((chord, ci) => {
          chord.forEach((freq) => {
            const o = ctx.createOscillator();
            o.type = "triangle";
            o.frequency.value = freq;
            const g = ctx.createGain();
            // Alternate chords every 4 seconds by fading gains.
            g.gain.value = 0;
            const t = ctx.currentTime;
            const period = 8;
            const on = ci === 0;
            g.gain.setValueAtTime(on ? 0.06 : 0, t);
            for (let k = 0; k < 6; k++) {
              const start = t + k * period + (on ? 0 : 4);
              g.gain.linearRampToValueAtTime(0.06, start + 0.8);
              g.gain.linearRampToValueAtTime(0.0001, start + 4.6);
              g.gain.linearRampToValueAtTime(0.0001, start + 4.7);
            }
            o.connect(g);
            g.connect(gain);
            o.start();
            o.stop(t + 48);
            oscs.push(o);
          });
        });
        const bass = ctx.createOscillator();
        bass.type = "sine";
        bass.frequency.value = 55;
        const bassGain = ctx.createGain();
        bassGain.gain.value = 0.08;
        bass.connect(bassGain);
        bassGain.connect(gain);
        bass.start();
        nodesRef.current = [...oscs, bass];
      }
      setActive(id);
    } catch {
      setSupported(false);
    }
  }

  if (!supported) {
    return (
      <p className="mt-3 text-xs font-medium text-ink-400">
        Sound mixer is not supported in this browser.
      </p>
    );
  }

  return (
    <div className="mt-3 rounded-xl border border-ink-200 bg-white/70 p-3 dark:border-ink-700 dark:bg-ink-800/60">
      <p className="flex items-center gap-1.5 text-xs font-bold text-ink-900">
        <Volume2 className="h-4 w-4" /> Focus sounds — synthesised, no audio files
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {SOUNDS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => (active === s.id ? (stop(), setActive(null)) : play(s.id))}
            title={s.hint}
            className={`rounded-full px-3 py-1.5 text-xs font-bold ring-1 ring-inset transition ${
              active === s.id
                ? "bg-brand-600 text-white ring-brand-600"
                : "bg-white text-ink-700 ring-ink-200 hover:ring-brand-300"
            }`}
          >
            {s.label}
          </button>
        ))}
        {active && (
          <button
            type="button"
            onClick={() => {
              stop();
              setActive(null);
            }}
            className="rounded-full bg-ink-100 px-3 py-1.5 text-xs font-bold text-ink-700"
          >
            <VolumeX className="inline h-3.5 w-3.5" /> Stop
          </button>
        )}
      </div>
      {active && (
        <label className="mt-2 flex items-center gap-2 text-xs font-semibold text-ink-500">
          Volume
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            className="w-32"
            aria-label="Sound volume"
          />
        </label>
      )}
    </div>
  );
}
