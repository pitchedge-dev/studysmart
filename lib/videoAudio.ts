/**
 * Generated music bed + SFX for explainer videos (Wave 41 Job B
 * FUN RULE: "SFX + low music bed").
 *
 * Everything is synthesised live with WebAudio oscillators and
 * filtered noise — an original four-chord pad loop (schedule in
 * lib/videoStyle.ts) kept low under the narration, plus pop /
 * whoosh / ding / boing / confetti punctuation. No audio files,
 * no copyrighted audio, no paid service, nothing to download:
 * it works offline on a Chromebook and costs nothing.
 *
 * Honest limits: this is a simple synth bed, not produced music;
 * and the spoken narration still cannot be captured into the
 * .webm download (speechSynthesis has no recording path) — the
 * download gets this music + SFX and the burned-in captions.
 *
 * Browser-only: every entry point no-ops when WebAudio is
 * unavailable (SSR, old browser), so callers never branch.
 * Create/resume the engine from a user gesture (Play / Download
 * click) or the browser will keep it suspended.
 */
import {
  MUSIC_CHORD_SECONDS,
  musicChordAt,
  type SfxKind,
} from "./videoStyle";

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export class VideoAudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  private musicTimer: number | null = null;
  private musicStartedAt = 0;
  private nextChordAt = 0;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  /** Whether music/SFX also go to the speakers. The download
   *  recorder runs its own engine with speakers off, so recording
   *  never doubles the player's sound. */
  private readonly toSpeakers: boolean;

  constructor(options?: { toSpeakers?: boolean }) {
    this.toSpeakers = options?.toSpeakers ?? true;
  }

  /** True when this browser can make sound at all. */
  get supported(): boolean {
    return audioContextCtor() !== null;
  }

  /** Create (or resume) the context. Call from a user gesture. */
  ensure(): boolean {
    const Ctor = audioContextCtor();
    if (!Ctor) return false;
    if (!this.ctx) {
      try {
        this.ctx = new Ctor();
      } catch {
        return false;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 1;
      if (this.toSpeakers) this.master.connect(this.ctx.destination);
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.16; // low bed, under narration
      this.musicGain.connect(this.master);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.5;
      this.sfxGain.connect(this.master);
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => undefined);
    }
    return true;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.ctx && this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.05);
    }
  }

  get isMuted(): boolean {
    return this.muted;
  }

  /**
   * A MediaStream carrying the music + SFX, for mixing into the
   * .webm download recording. Null when WebAudio is unavailable
   * (the download then stays silent, and the UI says so).
   */
  stream(): MediaStream | null {
    if (!this.ensure() || !this.ctx || !this.master) return null;
    if (!this.streamDest) {
      this.streamDest = this.ctx.createMediaStreamDestination();
      this.master.connect(this.streamDest);
    }
    return this.streamDest.stream;
  }

  /** Start the looping pad bed (idempotent). */
  startMusic() {
    if (!this.ensure() || !this.ctx) return;
    if (this.musicTimer !== null) return;
    this.musicStartedAt = this.ctx.currentTime;
    this.nextChordAt = this.ctx.currentTime;
    const schedule = () => {
      if (!this.ctx) return;
      // Schedule chords up to 1s ahead of the playhead.
      while (this.nextChordAt < this.ctx.currentTime + 1) {
        const at = Math.max(this.nextChordAt, this.ctx.currentTime);
        const chord = musicChordAt(at - this.musicStartedAt);
        this.playChord(chord.frequencies, chord.bass, at, MUSIC_CHORD_SECONDS);
        this.nextChordAt = at + MUSIC_CHORD_SECONDS;
      }
    };
    schedule();
    this.musicTimer = window.setInterval(schedule, 400);
  }

  stopMusic() {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  /** Stop everything and release the context (unmount / finish). */
  dispose() {
    this.stopMusic();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
      this.master = null;
      this.musicGain = null;
      this.sfxGain = null;
      this.streamDest = null;
      this.noiseBuffer = null;
    }
  }

  private playChord(
    frequencies: number[],
    bass: number,
    at: number,
    seconds: number
  ) {
    if (!this.ctx || !this.musicGain) return;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 1200;
    filter.connect(this.musicGain);
    for (const freq of frequencies) {
      const osc = this.ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.value = freq;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.33, at + 0.4);
      gain.gain.setValueAtTime(0.33, at + seconds - 0.4);
      gain.gain.linearRampToValueAtTime(0, at + seconds + 0.2);
      osc.connect(gain).connect(filter);
      osc.start(at);
      osc.stop(at + seconds + 0.3);
    }
    const bassOsc = this.ctx.createOscillator();
    bassOsc.type = "sine";
    bassOsc.frequency.value = bass;
    const bassGain = this.ctx.createGain();
    bassGain.gain.setValueAtTime(0, at);
    bassGain.gain.linearRampToValueAtTime(0.5, at + 0.3);
    bassGain.gain.linearRampToValueAtTime(0, at + seconds + 0.2);
    bassOsc.connect(bassGain).connect(this.musicGain);
    bassOsc.start(at);
    bassOsc.stop(at + seconds + 0.3);
  }

  private noise(): AudioBuffer | null {
    if (!this.ctx) return null;
    if (!this.noiseBuffer) {
      const length = this.ctx.sampleRate;
      this.noiseBuffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    }
    return this.noiseBuffer;
  }

  /** One punctuation sound effect, right now. */
  playSfx(kind: SfxKind) {
    if (!this.ensure() || !this.ctx || !this.sfxGain) return;
    const ctx = this.ctx;
    const out = this.sfxGain;
    const now = ctx.currentTime;

    const tone = (
      type: OscillatorType,
      from: number,
      to: number,
      start: number,
      seconds: number,
      peak: number
    ) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(from, start);
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), start + seconds);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(peak, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + seconds);
      osc.connect(gain).connect(out);
      osc.start(start);
      osc.stop(start + seconds + 0.05);
    };

    const noiseBurst = (
      start: number,
      seconds: number,
      fromFreq: number,
      toFreq: number,
      peak: number
    ) => {
      const buffer = this.noise();
      if (!buffer) return;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = 1.2;
      filter.frequency.setValueAtTime(fromFreq, start);
      filter.frequency.exponentialRampToValueAtTime(toFreq, start + seconds);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(peak, start + seconds * 0.4);
      gain.gain.exponentialRampToValueAtTime(0.001, start + seconds);
      src.connect(filter).connect(gain).connect(out);
      src.start(start);
      src.stop(start + seconds + 0.05);
    };

    switch (kind) {
      case "pop":
        tone("sine", 640, 180, now, 0.14, 0.5);
        break;
      case "whoosh":
        noiseBurst(now, 0.35, 400, 2400, 0.25);
        break;
      case "ding":
        tone("sine", 880, 880, now, 0.5, 0.35);
        tone("sine", 1318, 1318, now + 0.02, 0.45, 0.2);
        break;
      case "boing":
        tone("triangle", 160, 420, now, 0.28, 0.4);
        tone("triangle", 420, 200, now + 0.28, 0.22, 0.3);
        break;
      case "confetti":
        noiseBurst(now, 0.5, 1800, 600, 0.3);
        tone("sine", 784, 784, now + 0.05, 0.4, 0.25);
        tone("sine", 988, 988, now + 0.15, 0.4, 0.25);
        tone("sine", 1175, 1175, now + 0.25, 0.55, 0.3);
        break;
    }
  }
}
