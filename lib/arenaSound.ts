/**
 * Tiny Web Audio sound effects for Battle Arena — no audio files to
 * download, no external assets. Everything is synthesized with oscillators
 * on first use (created lazily, so no AudioContext exists before a user
 * gesture). Sound is decoration: every call is guarded so a failure can
 * never break the game.
 */

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!audioCtx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor();
    }
    if (audioCtx.state === "suspended") void audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
}

function tone(
  ctx: AudioContext,
  freq: number,
  startAt: number,
  duration: number,
  type: OscillatorType,
  volume: number
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startAt);
  gain.gain.setValueAtTime(0.0001, ctx.currentTime + startAt);
  gain.gain.exponentialRampToValueAtTime(volume, ctx.currentTime + startAt + 0.02);
  gain.gain.exponentialRampToValueAtTime(
    0.0001,
    ctx.currentTime + startAt + duration
  );
  osc.connect(gain).connect(ctx.destination);
  osc.start(ctx.currentTime + startAt);
  osc.stop(ctx.currentTime + startAt + duration + 0.05);
}

export type ArenaSound =
  | "correct"
  | "wrong"
  | "tick"
  | "win"
  | "match"
  | "click"
  | RealmSound;

/**
 * Wave 43 Job D2 — Realm Ideas SFX, all synthesized like the rest:
 * Crystal Vault Heist (gem sparkle, vault crack, steal slide,
 * shield hum), Dragon's Keep Boss Raid (hit thud, roar, defeated
 * fanfare), Cyber Factory Tycoon (purchase coin, generator hum
 * tick), Magma Climb (recovery boost sweep, slip slide, summit
 * arpeggio). Realm reducers emit these names in their effects;
 * the UI plays them through playArenaSound with the same mute.
 */
export type RealmSound =
  | "vault-gem"
  | "vault-crack"
  | "vault-steal"
  | "vault-shield"
  | "boss-hit"
  | "boss-roar"
  | "boss-defeated"
  | "factory-purchase"
  | "factory-hum"
  | "race-boost"
  | "race-slip"
  | "race-finish";

export const REALM_SOUND_NAMES: readonly RealmSound[] = [
  "vault-gem",
  "vault-crack",
  "vault-steal",
  "vault-shield",
  "boss-hit",
  "boss-roar",
  "boss-defeated",
  "factory-purchase",
  "factory-hum",
  "race-boost",
  "race-slip",
  "race-finish",
];

export function playArenaSound(name: ArenaSound, muted: boolean) {
  if (muted) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    switch (name) {
      case "correct":
        // Bright ascending chime.
        tone(ctx, 523.25, 0, 0.18, "sine", 0.18);
        tone(ctx, 783.99, 0.09, 0.25, "sine", 0.18);
        break;
      case "wrong":
        // Low buzz.
        tone(ctx, 180, 0, 0.3, "sawtooth", 0.07);
        tone(ctx, 120, 0.08, 0.3, "sawtooth", 0.07);
        break;
      case "tick":
        // Short blip for the last seconds of the timer.
        tone(ctx, 1050, 0, 0.06, "square", 0.04);
        break;
      case "win":
        // Little fanfare arpeggio.
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
          tone(ctx, f, i * 0.13, 0.3, "triangle", 0.2)
        );
        break;
      case "match":
        tone(ctx, 659.25, 0, 0.15, "sine", 0.15);
        tone(ctx, 880, 0.07, 0.2, "sine", 0.15);
        break;
      case "click":
        tone(ctx, 700, 0, 0.05, "sine", 0.08);
        break;
      // --- Crystal Vault Heist ---
      case "vault-gem":
        // High crystalline sparkle.
        tone(ctx, 1568, 0, 0.12, "sine", 0.12);
        tone(ctx, 2093, 0.06, 0.18, "sine", 0.1);
        break;
      case "vault-crack":
        // Heavy descending crack, then coins spilling up.
        tone(ctx, 220, 0, 0.25, "square", 0.12);
        tone(ctx, 110, 0.08, 0.3, "square", 0.12);
        [1046.5, 1318.5, 1568].forEach((f, i) =>
          tone(ctx, f, 0.18 + i * 0.07, 0.16, "triangle", 0.14)
        );
        break;
      case "vault-steal":
        // Sneaky upward slide.
        [440, 554, 659, 880].forEach((f, i) =>
          tone(ctx, f, i * 0.05, 0.12, "sine", 0.1)
        );
        break;
      case "vault-shield":
        // Warm protective hum chord.
        tone(ctx, 392, 0, 0.35, "triangle", 0.12);
        tone(ctx, 587.33, 0.02, 0.35, "triangle", 0.1);
        break;
      // --- Dragon's Keep Boss Raid ---
      case "boss-hit":
        // Low thud with a metallic edge.
        tone(ctx, 90, 0, 0.25, "sawtooth", 0.16);
        tone(ctx, 320, 0, 0.1, "square", 0.06);
        break;
      case "boss-roar":
        // Descending growl.
        [196, 174.6, 155.6, 130.8].forEach((f, i) =>
          tone(ctx, f, i * 0.11, 0.28, "sawtooth", 0.13)
        );
        break;
      case "boss-defeated":
        // Low-to-high victory fanfare.
        [261.6, 329.6, 392, 523.25, 783.99].forEach((f, i) =>
          tone(ctx, f, i * 0.14, 0.35, "triangle", 0.18)
        );
        break;
      // --- Cyber Factory Tycoon ---
      case "factory-purchase":
        // Two-tone coin register.
        tone(ctx, 987.77, 0, 0.1, "square", 0.07);
        tone(ctx, 1318.5, 0.09, 0.22, "square", 0.07);
        break;
      case "factory-hum":
        // Soft machine hum tick for generator payouts.
        tone(ctx, 130.8, 0, 0.18, "triangle", 0.08);
        tone(ctx, 261.6, 0.04, 0.14, "sine", 0.05);
        break;
      // --- Magma Climb ---
      case "race-boost":
        // Rising launch sweep.
        [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) =>
          tone(ctx, f, i * 0.05, 0.16, "sine", 0.13)
        );
        break;
      case "race-slip":
        // Falling slide.
        [880, 659.25, 493.88, 349.23].forEach((f, i) =>
          tone(ctx, f, i * 0.07, 0.18, "sine", 0.11)
        );
        break;
      case "race-finish":
        // Summit arpeggio.
        [659.25, 783.99, 1046.5, 1318.5].forEach((f, i) =>
          tone(ctx, f, i * 0.12, 0.3, "triangle", 0.17)
        );
        break;
    }
  } catch {
    // Sound is decoration — never break the game.
  }
}
