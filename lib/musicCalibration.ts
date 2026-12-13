/**
 * Music Studio mic & camera calibration — pure logic (Wave 43 Job G).
 *
 * Before any scored run (note-by-note pitch test, /100 performance,
 * sight-reading challenge) the student runs a 3-second calibration:
 * the mic measures the room's ambient noise floor and the camera
 * framing is checked. Scoring in a loud room is unfair — background
 * noise alone can trip the pitch detector and the onset detector —
 * so a too-loud room warns plainly and the student chooses to retry
 * or continue with the warning attached to the score. Nothing here
 * ever fakes a pass.
 *
 * Thresholds are grounded in the detectors already in the app:
 * - detectPitch ignores anything below PITCH_SILENCE_RMS = 0.01
 *   (≈ −40 dBFS) in lib/musicStudio.ts.
 * - The performance onset detector fires above RMS 0.02
 *   (≈ −34 dBFS) in components/MusicStudio.tsx.
 * So: quiet ≤ −48 dBFS (ambient well under both gates), classroom
 * −48…−34 dBFS (audible room noise; pitch detection still works but
 * soft notes may be masked), too-loud > −34 dBFS (the room by itself
 * can trigger note onsets — scores would not be trustworthy).
 *
 * dBFS is relative to the microphone's own gain, not a calibrated
 * sound-pressure level — the UI says "relative to your mic", never
 * a fake dB SPL figure.
 *
 * Camera: there is no hand/instrument recognition model in the app,
 * and this module does not pretend otherwise. The only real checks
 * are (a) the picture is not too dark / blank-or-covered, measured
 * from actual frame pixels, and (b) the student's own confirmation
 * that they can see their instrument and hands in the mirror view
 * with the alignment guides (the existing camera-coach framing).
 * Anything else is reported as "can't verify".
 */

export const CALIBRATION_MS = 3000;

/** Ambient noise bands, by noise-floor level in dBFS. */
export type NoiseBand = "quiet" | "classroom" | "too-loud";

export const NOISE_QUIET_MAX_DBFS = -48;
export const NOISE_TOO_LOUD_MIN_DBFS = -34;
/** A band change needs the level to cross the boundary by this much
 *  when coming from the neighbouring band, so a room hovering right
 *  on a boundary doesn't flap between verdicts on re-checks. */
export const NOISE_HYSTERESIS_DB = 3;

/** RMS (0..1 full scale) → dBFS, clamped to a displayable range. */
export function rmsToDbfs(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) return -100;
  return Math.max(-100, Math.min(0, 20 * Math.log10(rms)));
}

/** RMS of one analyser frame. */
export function frameRms(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (Number.isFinite(v)) sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

export interface NoiseFloorSummary {
  sampleCount: number;
  /** Median RMS — the steady ambient floor, robust to one cough. */
  medianRms: number;
  p90Rms: number;
  peakRms: number;
  /** Noise floor in dBFS (from the median). */
  noiseFloorDbfs: number;
  p90Dbfs: number;
  peakDbfs: number;
  /** A loud transient (door, voice, a played note) during the 3 s:
   *  the top of the distribution sits far above the floor. The
   *  median floor is still usable, but the student is told. */
  transientDetected: boolean;
}

/** Summarise RMS samples gathered over the calibration window.
 *  Null when there is nothing usable — never invent a floor. */
export function summarizeNoiseFloor(
  rmsSamples: number[]
): NoiseFloorSummary | null {
  const clean = rmsSamples.filter((r) => Number.isFinite(r) && r >= 0);
  if (clean.length < 10 || Math.max(...clean) <= 0) return null; // digital silence = muted mic, never a quiet pass
  const sorted = [...clean].sort((a, b) => a - b);
  const at = (q: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const medianRms = at(0.5);
  const p90Rms = at(0.9);
  const peakRms = sorted[sorted.length - 1];
  const noiseFloorDbfs = rmsToDbfs(medianRms);
  const p90Dbfs = rmsToDbfs(p90Rms);
  return {
    sampleCount: clean.length,
    medianRms,
    p90Rms,
    peakRms,
    noiseFloorDbfs,
    p90Dbfs,
    peakDbfs: rmsToDbfs(peakRms),
    transientDetected: p90Dbfs - noiseFloorDbfs > 18 && p90Dbfs > NOISE_TOO_LOUD_MIN_DBFS,
  };
}

/**
 * Classify a noise floor, with hysteresis around both boundaries
 * when the previous band is known (live meter / re-checks).
 */
export function classifyNoise(
  noiseFloorDbfs: number,
  previous?: NoiseBand | null
): NoiseBand {
  const db = noiseFloorDbfs;
  if (previous === "quiet") {
    if (db > NOISE_TOO_LOUD_MIN_DBFS + NOISE_HYSTERESIS_DB) return "too-loud";
    if (db > NOISE_QUIET_MAX_DBFS + NOISE_HYSTERESIS_DB) return "classroom";
    return "quiet";
  }
  if (previous === "too-loud") {
    if (db < NOISE_QUIET_MAX_DBFS - NOISE_HYSTERESIS_DB) return "quiet";
    if (db < NOISE_TOO_LOUD_MIN_DBFS - NOISE_HYSTERESIS_DB) return "classroom";
    return "too-loud";
  }
  if (previous === "classroom") {
    if (db > NOISE_TOO_LOUD_MIN_DBFS + NOISE_HYSTERESIS_DB) return "too-loud";
    if (db < NOISE_QUIET_MAX_DBFS - NOISE_HYSTERESIS_DB) return "quiet";
    return "classroom";
  }
  if (db <= NOISE_QUIET_MAX_DBFS) return "quiet";
  if (db <= NOISE_TOO_LOUD_MIN_DBFS) return "classroom";
  return "too-loud";
}

export const NOISE_BAND_LABELS: Record<NoiseBand, string> = {
  quiet: "Quiet room",
  classroom: "Classroom noise",
  "too-loud": "Too loud for reliable scoring",
};

export function noiseGuidance(band: NoiseBand): string[] {
  if (band === "quiet") {
    return ["Your room is quiet enough for the mic to hear your notes clearly."];
  }
  if (band === "classroom") {
    return [
      "There's background noise in the room. Pitch detection should still work, but very soft notes might be missed.",
      "If you can, close the door, move away from other players, or bring the mic closer to your instrument.",
    ];
  }
  return [
    "The room is too loud for reliable pitch detection — background noise alone can trigger the note detector, so a score now could be unfairly low.",
    "Move somewhere quieter, ask others to pause, or bring the mic much closer to your instrument, then check again.",
    "You can still continue — the warning will be shown next to your score so it isn't read as a clean result.",
  ];
}

/* ---------------- camera framing (honest limits) ---------------- */

/** What the camera check can actually say. There is no instrument
 *  or hand recognition in the app, so "verified-in-frame" does not
 *  exist as a state — only the student's own confirmation. */
export type FramingStatus =
  | "self-confirmed" // student saw instrument/hands in the mirror + guides and confirmed
  | "cant-verify" // camera picture unusable or student unsure — said plainly
  | "camera-off" // student chose not to use the camera
  | "no-permission"; // camera couldn't be opened

export type FramePicture = "usable-image" | "too-dark" | "blank-or-covered";

/**
 * Classify one sampled camera frame from its real pixels.
 * This only says the picture isn't dark/blank — it says nothing
 * about whether an instrument or hands are in it.
 */
export function classifyFramePicture(
  meanLuma: number,
  lumaStdDev: number
): FramePicture {
  if (!Number.isFinite(meanLuma) || !Number.isFinite(lumaStdDev)) {
    return "blank-or-covered";
  }
  if (meanLuma < 25) return "too-dark";
  if (lumaStdDev < 6) return "blank-or-covered";
  return "usable-image";
}

/** Mean + standard deviation of luma (0..255) from RGBA pixels. */
export function frameLumaStats(rgba: ArrayLike<number>): {
  meanLuma: number;
  lumaStdDev: number;
} {
  const pixels = Math.floor(rgba.length / 4);
  if (pixels === 0) return { meanLuma: 0, lumaStdDev: 0 };
  let sum = 0;
  const lumas = new Float32Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const l =
      0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    lumas[i] = l;
    sum += l;
  }
  const mean = sum / pixels;
  let varSum = 0;
  for (let i = 0; i < pixels; i++) varSum += (lumas[i] - mean) ** 2;
  return { meanLuma: mean, lumaStdDev: Math.sqrt(varSum / pixels) };
}

export function framingGuidance(
  status: FramingStatus,
  picture: FramePicture | null
): string {
  if (status === "self-confirmed") {
    return "You confirmed you can see your instrument and hands in the frame. The app can't verify that itself — the camera is a mirror, not a judge.";
  }
  if (status === "camera-off") {
    return "Camera off — framing can't be checked. That's fine for scoring (the mic does the measuring), but posture stays a self-check.";
  }
  if (status === "no-permission") {
    return "The camera couldn't be opened, so framing can't be checked. Scoring uses the mic; check the browser permission if you want the mirror view.";
  }
  if (picture === "too-dark") {
    return "The camera picture is too dark to check framing — turn on a light or face a window, then check again. The app can't verify your instrument or hands are in frame.";
  }
  if (picture === "blank-or-covered") {
    return "The camera picture looks blank or covered, so framing can't be verified. Uncover the lens and check again.";
  }
  return "Framing can't be verified automatically — use the mirror and guides to line up your instrument and hands, then confirm yourself.";
}

/* ---------------- calibration result + scoring gate ---------------- */

export interface CalibrationResult {
  noise: NoiseFloorSummary;
  band: NoiseBand;
  framing: FramingStatus;
  framePicture: FramePicture | null;
  /** Student explicitly chose to continue despite a too-loud room. */
  acknowledgedWarning: boolean;
  completedAtMs: number;
}

/** How long a calibration stays usable for the next scored run in
 *  the same room/session before it must be redone. */
export const CALIBRATION_FRESH_MS = 10 * 60 * 1000;

export function calibrationIsFresh(
  result: CalibrationResult | null,
  nowMs: number
): boolean {
  return (
    result !== null &&
    nowMs - result.completedAtMs >= 0 &&
    nowMs - result.completedAtMs <= CALIBRATION_FRESH_MS
  );
}

export type ScoringGate =
  | "needs-calibration"
  | "warn-first" // too loud and not yet acknowledged
  | "proceed"
  | "proceed-with-warning";

/** The fair gate: no silent unfair low scores. Too-loud never
 *  proceeds silently — retry, or acknowledge and carry the caveat. */
export function scoringGate(
  result: CalibrationResult | null,
  nowMs: number
): ScoringGate {
  if (!calibrationIsFresh(result, nowMs) || !result) {
    return "needs-calibration";
  }
  if (result.band === "too-loud") {
    return result.acknowledgedWarning ? "proceed-with-warning" : "warn-first";
  }
  if (result.band === "classroom" || result.noise.transientDetected) {
    return "proceed-with-warning";
  }
  return "proceed";
}

/** Plain caveat attached to every score display after calibration. */
export function calibrationCaveat(result: CalibrationResult): string {
  const db = Math.round(result.noise.noiseFloorDbfs);
  const base = `Mic calibration before this run: ${NOISE_BAND_LABELS[result.band].toLowerCase()} (noise floor about ${db} dB relative to your mic).`;
  if (result.band === "too-loud") {
    return `${base} The room was too loud for reliable pitch detection and you chose to continue — treat this score as rough, not a clean result.`;
  }
  if (result.band === "classroom") {
    return `${base} Background noise may have masked very soft notes.`;
  }
  if (result.noise.transientDetected) {
    return `${base} A loud sound was heard during calibration, but the steady noise floor was quiet.`;
  }
  return base;
}
