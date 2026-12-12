/**
 * Arena FPS guard (Wave 43 Job T — stability hardening, no new features).
 *
 * Pure quality governor for the 3D Arena: feed it one frame duration per
 * rendered frame and it decides when the scene must get cheaper so a weak
 * device (the 4GB Chromebook target) stays playable, and when it may get
 * prettier again. Presentation only — it never touches game state, question
 * timers, scores, or multiplayer sync, so stepping quality up or down can
 * never desync a game (Job D/S contract: apply the returned settings to the
 * renderer/scene assembler only).
 *
 * Step-down order is fixed and cheapest-visual-loss first:
 *   shadows (smaller map, then off) -> particles (fewer, then fewest)
 *   -> pixel ratio (1.25 cap, then 1) -> effects off.
 * Step-up reverses the same ladder one rung at a time.
 *
 * Hysteresis, so quality does not flap:
 *   - Step down only when the rolling average is below `lowFps` (30) for a
 *     sustained window, never on a single hitch.
 *   - Step up only when the rolling average is above `highFps` (50) for a
 *     much longer sustained window AND a cooldown since the last change has
 *     passed. The 30/50 gap is the hysteresis band: a device sitting at
 *     ~40fps keeps whatever level it has.
 *   - Frame gaps over `gapMs` (tab switch, GC pause, breakpoint) are
 *     discarded and the window resets — a hidden tab must not read as a
 *     slow device. The first `warmupFrames` after creation/reset are also
 *     ignored (shader compile / first paint is not steady state).
 *
 * Pure, no DOM, no Three.js — the clock is injected via `nowMs` so tests
 * drive it deterministically.
 */

export type ArenaQualitySettings = {
  /** Ladder rung, 0 = full quality. */
  level: number;
  shadowsEnabled: boolean;
  /** Shadow map edge in px; 0 when shadows are off. */
  shadowMapSize: number;
  /** Fraction of cosmetic particles/coins to show, 0..1. */
  particleScale: number;
  /** Cap for renderer.setPixelRatio (before the device ratio is applied). */
  pixelRatioCap: number;
  /** Cosmetic effects (glow pulses, spin/bounce animation) on or off. */
  effectsEnabled: boolean;
};

/** The ladder, best to cheapest. Index = level. */
export const ARENA_QUALITY_LADDER: readonly Omit<ArenaQualitySettings, "level">[] = [
  { shadowsEnabled: true, shadowMapSize: 1024, particleScale: 1, pixelRatioCap: 2, effectsEnabled: true },
  // 1: shadows get cheaper first — a smaller map is barely visible.
  { shadowsEnabled: true, shadowMapSize: 512, particleScale: 1, pixelRatioCap: 2, effectsEnabled: true },
  // 2: shadows off.
  { shadowsEnabled: false, shadowMapSize: 0, particleScale: 1, pixelRatioCap: 2, effectsEnabled: true },
  // 3-4: particles thin out.
  { shadowsEnabled: false, shadowMapSize: 0, particleScale: 0.5, pixelRatioCap: 2, effectsEnabled: true },
  { shadowsEnabled: false, shadowMapSize: 0, particleScale: 0.25, pixelRatioCap: 2, effectsEnabled: true },
  // 5-6: pixel ratio caps — the biggest fill-rate lever, saved for later
  // because it softens the whole image.
  { shadowsEnabled: false, shadowMapSize: 0, particleScale: 0.25, pixelRatioCap: 1.25, effectsEnabled: true },
  { shadowsEnabled: false, shadowMapSize: 0, particleScale: 0.25, pixelRatioCap: 1, effectsEnabled: true },
  // 7: cosmetic effects off. Gameplay visuals (tiles, avatars, orbs) stay.
  { shadowsEnabled: false, shadowMapSize: 0, particleScale: 0.25, pixelRatioCap: 1, effectsEnabled: false },
];

export const ARENA_MAX_QUALITY_LEVEL = ARENA_QUALITY_LADDER.length - 1;

export function arenaQualitySettings(level: number): ArenaQualitySettings {
  const clamped = Math.max(0, Math.min(ARENA_MAX_QUALITY_LEVEL, Math.floor(level) || 0));
  return { level: clamped, ...ARENA_QUALITY_LADDER[clamped] };
}

/** Effective pixel ratio for a device: never above the cap, never below 1
 *  unless the device itself reports less. */
export function effectivePixelRatio(level: number, devicePixelRatio: number): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(dpr, arenaQualitySettings(level).pixelRatioCap);
}

export type FpsGuardOptions = {
  /** Rolling average below this (sustained) steps quality down. Default 30. */
  lowFps?: number;
  /** Rolling average above this (sustained longer) steps quality up. Default 50. */
  highFps?: number;
  /** Rolling window length. Default 2000ms. */
  windowMs?: number;
  /** How long the average must stay low before stepping down. Default 1500ms. */
  sustainDownMs?: number;
  /** How long the average must stay high before stepping up. Default 4000ms. */
  sustainUpMs?: number;
  /** Minimum time between any two level changes. Default 2500ms. */
  cooldownMs?: number;
  /** Frames ignored after creation/reset (compile/first paint). Default 30. */
  warmupFrames?: number;
  /** A single frame longer than this is a gap (tab switch), not slowness. Default 250ms. */
  gapMs?: number;
  /** Starting rung. Default 0 (full). A known-weak device may start higher. */
  startLevel?: number;
};

export type FpsGuardSample = {
  level: number;
  /** True only on the sample that changed the level. */
  changed: boolean;
  direction: "down" | "up" | null;
  /** Rolling average fps, or null while warming up / window too small. */
  fps: number | null;
  settings: ArenaQualitySettings;
};

export type FpsGuard = {
  sample: (frameMs: number, nowMs: number) => FpsGuardSample;
  level: () => number;
  settings: () => ArenaQualitySettings;
  reset: (level?: number) => void;
};

export function createFpsGuard(opts: FpsGuardOptions = {}): FpsGuard {
  const lowFps = opts.lowFps ?? 30;
  const highFps = opts.highFps ?? 50;
  const windowMs = opts.windowMs ?? 2000;
  const sustainDownMs = opts.sustainDownMs ?? 1500;
  const sustainUpMs = opts.sustainUpMs ?? 4000;
  const cooldownMs = opts.cooldownMs ?? 2500;
  const warmupFrames = opts.warmupFrames ?? 30;
  const gapMs = opts.gapMs ?? 250;

  let level = arenaQualitySettings(opts.startLevel ?? 0).level;
  let frames: { at: number; ms: number }[] = [];
  let warmupLeft = warmupFrames;
  let lowSince: number | null = null;
  let highSince: number | null = null;
  let lastChangeAt = -Infinity;

  function result(changed: boolean, direction: "down" | "up" | null, fps: number | null): FpsGuardSample {
    return { level, changed, direction, fps, settings: arenaQualitySettings(level) };
  }

  return {
    sample(frameMs, nowMs) {
      if (!Number.isFinite(frameMs) || frameMs <= 0 || !Number.isFinite(nowMs)) {
        return result(false, null, null);
      }
      // A huge gap is the tab coming back, not a slow device: forget the
      // window and re-warm-up instead of punishing quality for it.
      if (frameMs > gapMs) {
        frames = [];
        warmupLeft = Math.min(warmupFrames, 10);
        lowSince = null;
        highSince = null;
        return result(false, null, null);
      }
      if (warmupLeft > 0) {
        warmupLeft--;
        return result(false, null, null);
      }
      frames.push({ at: nowMs, ms: frameMs });
      const cutoff = nowMs - windowMs;
      while (frames.length > 0 && frames[0].at < cutoff) frames.shift();
      // Need a meaningful span before trusting the average.
      const span = frames.length > 1 ? nowMs - frames[0].at : 0;
      if (frames.length < 10 || span < Math.min(500, windowMs / 2)) {
        return result(false, null, null);
      }
      const totalMs = frames.reduce((sum, f) => sum + f.ms, 0);
      const fps = (frames.length / totalMs) * 1000;

      if (fps < lowFps) {
        if (lowSince === null) lowSince = nowMs;
        highSince = null;
      } else if (fps > highFps) {
        if (highSince === null) highSince = nowMs;
        lowSince = null;
      } else {
        // Inside the hysteresis band: hold the current level.
        lowSince = null;
        highSince = null;
      }

      const cooledDown = nowMs - lastChangeAt >= cooldownMs;
      if (
        cooledDown &&
        lowSince !== null &&
        nowMs - lowSince >= sustainDownMs &&
        level < ARENA_MAX_QUALITY_LEVEL
      ) {
        level++;
        lastChangeAt = nowMs;
        lowSince = null;
        highSince = null;
        frames = [];
        return result(true, "down", fps);
      }
      if (
        cooledDown &&
        highSince !== null &&
        nowMs - highSince >= sustainUpMs &&
        level > 0
      ) {
        level--;
        lastChangeAt = nowMs;
        lowSince = null;
        highSince = null;
        frames = [];
        return result(true, "up", fps);
      }
      return result(false, null, fps);
    },
    level: () => level,
    settings: () => arenaQualitySettings(level),
    reset(nextLevel) {
      level = arenaQualitySettings(nextLevel ?? 0).level;
      frames = [];
      warmupLeft = warmupFrames;
      lowSince = null;
      highSince = null;
      lastChangeAt = -Infinity;
    },
  };
}
