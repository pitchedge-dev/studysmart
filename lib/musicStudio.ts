/**
 * Music Studio — pure scoring / pitch / parsing helpers.
 *
 * Pure functions only in the top half (no network, no keys, no
 * browser APIs) so the logic test can pin every rule without a
 * browser. The storage helpers at the bottom are browser-only
 * (localStorage) and follow the same per-account key pattern as
 * lib/activity.ts / lib/achievements.ts.
 *
 * HONESTY RULES (the same as the rest of the site):
 * - A score category with no measured data is `null` — "not
 *   measured" — never a fabricated number. The overall score is a
 *   weighted mean over the categories that WERE measured only, and
 *   is `null` when nothing was measured at all.
 * - Nothing here invents a piece, a note, or a result: notes come
 *   only from the /api/music-part route (AI breakdown of what the
 *   student actually supplied), and scores come only from the
 *   pitch test / performance measurements.
 */

// ---------------------------------------------------------------------------
// Instruments + parts (the dropdowns — nothing is pre-selected in the UI)
// ---------------------------------------------------------------------------

export const MUSIC_INSTRUMENTS = [
  "Piano",
  "Guitar",
  "Violin",
  "Flute",
  "Clarinet",
  "Trumpet",
  "Saxophone",
  "Vocals/Choir",
  "Drums/Percussion",
] as const;
export type MusicInstrument = (typeof MUSIC_INSTRUMENTS)[number];

export const MUSIC_PARTS = [
  "Melody",
  "Harmony",
  "Soprano",
  "Alto",
  "Tenor",
  "Bass",
  "Lead",
  "Rhythm",
  "First Chair",
] as const;
export type MusicPart = (typeof MUSIC_PARTS)[number];

export function isMusicInstrument(value: unknown): value is MusicInstrument {
  return (
    typeof value === "string" &&
    (MUSIC_INSTRUMENTS as readonly string[]).includes(value)
  );
}

export function isMusicPart(value: unknown): value is MusicPart {
  return (
    typeof value === "string" &&
    (MUSIC_PARTS as readonly string[]).includes(value)
  );
}

// ---------------------------------------------------------------------------
// Notes + frequencies
// ---------------------------------------------------------------------------

/** One note of the student's part, as returned by /api/music-part. */
export interface MusicNote {
  /** Scientific pitch notation, e.g. "C4", "F#3", "Bb4". */
  note: string;
  /** Letter name, e.g. "C", "F sharp", "B flat". */
  letter: string;
  /** Length in beats at the chosen tempo. */
  durationBeats: number;
  /** Fingering / position hint for this note. */
  fingeringHint: string;
}

const SEMITONE_OFFSETS: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const NOTE_NAMES_SHARP = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

/**
 * Frequency (Hz) of a note name, or null when it cannot be parsed.
 * Accepts "C4", "F#3", "Bb4", a bare letter ("A" = A4), and
 * "Middle C" (= C4). Octave -1..9 is accepted; anything else is null.
 */
export function noteNameToFrequency(note: string): number | null {
  if (typeof note !== "string") return null;
  const cleaned = note.trim().replace(/^middle\s+/i, "");
  const match = /^([A-Ga-g])([#b]?)(-?\d)?$/.exec(cleaned);
  if (!match) return null;
  const letter = match[1].toUpperCase();
  const accidental = match[2] ?? "";
  const octave = match[3] !== undefined ? Number(match[3]) : 4;
  if (!Number.isInteger(octave) || octave < -1 || octave > 9) return null;
  let semitone = SEMITONE_OFFSETS[letter];
  if (accidental === "#") semitone += 1;
  else if (accidental === "b") semitone -= 1;
  const midi = (octave + 1) * 12 + semitone;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Nearest note name + cents deviation for a frequency in Hz. */
export function frequencyToNearestNote(frequencyHz: number): {
  note: string;
  centsOff: number;
} | null {
  if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) return null;
  const midiFloat = 69 + 12 * Math.log2(frequencyHz / 440);
  const midi = Math.round(midiFloat);
  const centsOff = Math.round((midiFloat - midi) * 100);
  const name = NOTE_NAMES_SHARP[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return { note: `${name}${octave}`, centsOff };
}

/** Signed cents between a detected pitch and its target (+ = sharp). */
export function centsBetween(
  detectedHz: number,
  targetHz: number
): number | null {
  if (
    !Number.isFinite(detectedHz) ||
    !Number.isFinite(targetHz) ||
    detectedHz <= 0 ||
    targetHz <= 0
  ) {
    return null;
  }
  return 1200 * Math.log2(detectedHz / targetHz);
}

/** "sharp" / "flat" / "in tune" for a cents deviation. In tune is
 *  within ±10 cents — the same threshold the pitch score uses. */
export function centsToDirection(cents: number): "sharp" | "flat" | "in tune" {
  if (cents > 10) return "sharp";
  if (cents < -10) return "flat";
  return "in tune";
}

// ---------------------------------------------------------------------------
// Pitch detection — autocorrelation over raw samples
// ---------------------------------------------------------------------------

export interface DetectedPitch {
  frequencyHz: number;
  /** Normalised autocorrelation peak, 0..1. Clean tones are ~1;
   *  noisy or multi-note input is lower. */
  confidence: number;
}

/** Minimum RMS below which the input counts as silence (no pitch). */
export const PITCH_SILENCE_RMS = 0.01;
/** Lowest / highest pitch the detector looks for (50–2000 Hz covers
 *  every instrument in the dropdowns and the singing voice). */
export const PITCH_MIN_HZ = 50;
export const PITCH_MAX_HZ = 2000;
/** A reading below this confidence is shown as "listening…" rather
 *  than a pitch — the detector is not sure what it heard. */
export const PITCH_MIN_CONFIDENCE = 0.8;

/**
 * Detect the dominant pitch of a mono sample buffer by normalised
 * autocorrelation. Returns null for silence / an empty buffer.
 * The buffer is capped at 4096 samples so the O(n · lags) scan
 * stays cheap on every animation frame.
 */
export function detectPitch(
  samples: Float32Array | number[],
  sampleRate: number
): DetectedPitch | null {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return null;
  const n = Math.min(samples.length, 4096);
  if (n < 512) return null;
  // Mean-removed copy (DC offset would otherwise dominate).
  let mean = 0;
  for (let i = 0; i < n; i++) mean += samples[i];
  mean /= n;
  const x = new Float32Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    x[i] = samples[i] - mean;
    energy += x[i] * x[i];
  }
  const rms = Math.sqrt(energy / n);
  if (rms < PITCH_SILENCE_RMS) return null;
  const minLag = Math.max(1, Math.floor(sampleRate / PITCH_MAX_HZ));
  const maxLag = Math.min(
    Math.floor(sampleRate / PITCH_MIN_HZ),
    Math.floor(n / 2)
  );
  if (maxLag <= minLag) return null;
  // Normalised autocorrelation per lag. Each lag is divided by
  // its own overlap (n - lag), not by n — dividing by n would
  // bias small lags upward (more overlapping samples) and a low
  // note would be misread as a high harmonic of itself.
  const corr = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < n - lag; i++) sum += x[i] * x[i + lag];
    corr[lag] = sum / (n - lag) / (energy / n);
  }
  // Find the first strong peak AFTER the first trough. For a
  // periodic signal the autocorrelation starts high at tiny lags
  // (the signal barely changes over a few samples — that is what
  // misread 110 Hz as ~2000 Hz), dips to a trough, then peaks at
  // the true period. The first local maximum after the trough is
  // the fundamental; later peaks are its multiples. Fall back to
  // the global maximum when no such peak is found.
  let globalMax = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (corr[lag] > globalMax) globalMax = corr[lag];
  }
  if (globalMax <= 0) return null;
  // First trough: walk down while the curve is falling.
  let trough = minLag;
  while (trough + 1 <= maxLag && corr[trough + 1] < corr[trough]) {
    trough++;
  }
  let lag = -1;
  for (let l = Math.max(trough + 1, minLag + 1); l < maxLag; l++) {
    if (
      corr[l] >= corr[l - 1] &&
      corr[l] >= corr[l + 1] &&
      corr[l] >= globalMax * 0.5
    ) {
      lag = l;
      break;
    }
  }
  if (lag < 0) {
    lag = minLag;
    for (let l = minLag; l <= maxLag; l++) {
      if (corr[l] > corr[lag]) lag = l;
    }
  }
  const bestCorr = corr[lag];
  // Parabolic interpolation around the peak for sub-sample accuracy.
  let refinedLag = lag;
  if (lag > minLag && lag < maxLag) {
    const a = corr[lag - 1];
    const b = corr[lag];
    const c = corr[lag + 1];
    const denom = a - 2 * b + c;
    if (denom !== 0) {
      const shift = (0.5 * (a - c)) / denom;
      if (Number.isFinite(shift) && Math.abs(shift) <= 1) {
        refinedLag = lag + shift;
      }
    }
  }
  return {
    frequencyHz: sampleRate / refinedLag,
    confidence: Math.min(1, Math.max(0, bestCorr)),
  };
}

// ---------------------------------------------------------------------------
// Scoring — every category is a number 0..100, or null = not measured
// ---------------------------------------------------------------------------

export type ScoreCategoryKey =
  | "pitch"
  | "rhythm"
  | "posture"
  | "tone"
  | "fluency";

export const SCORE_CATEGORY_LABELS: Record<ScoreCategoryKey, string> = {
  pitch: "Pitch & Intonation",
  rhythm: "Rhythm & Timing",
  posture: "Posture & Finger Positioning",
  tone: "Tone & Dynamics",
  fluency: "Fluency & Continuity",
};

/**
 * Overall-score weights. Pitch and rhythm carry the most because
 * they are the most directly measured; posture, tone and fluency
 * share the rest. The mean is re-normalised over the categories
 * that were actually measured (see computeOverallScore).
 */
export const SCORE_WEIGHTS: Record<ScoreCategoryKey, number> = {
  pitch: 0.3,
  rhythm: 0.25,
  posture: 0.15,
  tone: 0.15,
  fluency: 0.15,
};

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.min(100, Math.max(0, value)) * 10) / 10;
}

/** Linear falloff: full marks at or below `fullAt`, zero at or
 *  above `zeroAt`. */
function falloff(value: number, fullAt: number, zeroAt: number): number {
  if (value <= fullAt) return 100;
  if (value >= zeroAt) return 0;
  return ((zeroAt - value) / (zeroAt - fullAt)) * 100;
}

/** Pitch score from the mean absolute cents deviation across the
 *  notes the student actually tested. 100 at ≤10¢, 0 at ≥50¢. */
export function pitchScoreFromCents(
  meanAbsCents: number | null | undefined
): number | null {
  if (meanAbsCents === null || meanAbsCents === undefined) return null;
  if (!Number.isFinite(meanAbsCents) || meanAbsCents < 0) return null;
  return clampScore(falloff(meanAbsCents, 10, 50));
}

/** Rhythm score from the mean absolute onset deviation vs the
 *  metronome, in ms. 100 at ≤30 ms, 0 at ≥250 ms. */
export function rhythmScoreFromTiming(
  meanAbsMs: number | null | undefined
): number | null {
  if (meanAbsMs === null || meanAbsMs === undefined) return null;
  if (!Number.isFinite(meanAbsMs) || meanAbsMs < 0) return null;
  return clampScore(falloff(meanAbsMs, 30, 250));
}

/** Posture score from the camera-coach self-checks: the share of
 *  notes the student confirmed. Null when there was nothing to
 *  confirm (coach skipped entirely). */
export function postureScoreFromSelfCheck(
  confirmed: number,
  total: number
): number | null {
  if (!Number.isFinite(total) || total <= 0) return null;
  if (!Number.isFinite(confirmed) || confirmed < 0) return null;
  return clampScore((Math.min(confirmed, total) / total) * 100);
}

/** Tone score from the dynamics range the mic actually heard:
 *  the dB spread between the quietest and loudest sounding
 *  moments. 100 at ≥12 dB of range, 0 at ≤2 dB (flat dynamics). */
export function toneScoreFromDynamics(
  rmsMin: number | null | undefined,
  rmsMax: number | null | undefined
): number | null {
  if (
    rmsMin === null ||
    rmsMin === undefined ||
    rmsMax === null ||
    rmsMax === undefined
  ) {
    return null;
  }
  if (
    !Number.isFinite(rmsMin) ||
    !Number.isFinite(rmsMax) ||
    rmsMin <= 0 ||
    rmsMax <= 0 ||
    rmsMax < rmsMin
  ) {
    return null;
  }
  const rangeDb = 20 * Math.log10(rmsMax / rmsMin);
  // Rising scale: 0 at ≤2 dB, 100 at ≥12 dB.
  if (rangeDb <= 2) return 0;
  if (rangeDb >= 12) return 100;
  return clampScore(((rangeDb - 2) / (12 - 2)) * 100);
}

/** Fluency score from the mean silence gap between notes during
 *  the performance, in ms. 100 at ≤150 ms, 0 at ≥1200 ms. */
export function fluencyScoreFromGaps(
  meanGapMs: number | null | undefined
): number | null {
  if (meanGapMs === null || meanGapMs === undefined) return null;
  if (!Number.isFinite(meanGapMs) || meanGapMs < 0) return null;
  return clampScore(falloff(meanGapMs, 150, 1200));
}

export type CategoryScores = Record<ScoreCategoryKey, number | null>;

/** Weighted mean over the measured categories only (weights
 *  re-normalised). Returns null when nothing was measured. */
export function computeOverallScore(categories: CategoryScores): {
  overall: number | null;
  measured: ScoreCategoryKey[];
  unmeasured: ScoreCategoryKey[];
} {
  const keys = Object.keys(SCORE_WEIGHTS) as ScoreCategoryKey[];
  const measured = keys.filter(
    (k) => categories[k] !== null && categories[k] !== undefined
  );
  const unmeasured = keys.filter((k) => !measured.includes(k));
  if (measured.length === 0) {
    return { overall: null, measured, unmeasured };
  }
  const totalWeight = measured.reduce((s, k) => s + SCORE_WEIGHTS[k], 0);
  const weighted = measured.reduce(
    (s, k) => s + (categories[k] as number) * SCORE_WEIGHTS[k],
    0
  );
  return {
    overall: clampScore(weighted / totalWeight),
    measured,
    unmeasured,
  };
}

/** Mean of a list of numbers, or null when the list is empty. */
export function meanOrNull(values: readonly number[]): number | null {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return null;
  return finite.reduce((a, b) => a + b, 0) / finite.length;
}

// ---------------------------------------------------------------------------
// Parsing the /api/music-part response
// ---------------------------------------------------------------------------

/** Validate + normalise the AI's part breakdown. The route only
 *  accepts notes with a parseable note name and a positive beat
 *  length; anything else is a failed attempt, not a guessed part. */
export function parseMusicPartJson(text: string): {
  notes: MusicNote[];
  error: string | null;
} {
  if (typeof text !== "string" || text.trim().length === 0) {
    return { notes: [], error: "The breakdown came back empty." };
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return { notes: [], error: "The breakdown was not in the expected format." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { notes: [], error: "The breakdown was not in the expected format." };
  }
  if (typeof parsed !== "object" || parsed === null) {
    return { notes: [], error: "The breakdown was not in the expected format." };
  }
  const rawNotes = (parsed as Record<string, unknown>).notes;
  if (!Array.isArray(rawNotes) || rawNotes.length === 0) {
    return { notes: [], error: "The breakdown had no notes in it." };
  }
  const notes: MusicNote[] = [];
  for (const raw of rawNotes) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as Record<string, unknown>;
    const note = typeof r.note === "string" ? r.note.trim() : "";
    const letter = typeof r.letter === "string" ? r.letter.trim() : note;
    const durationBeats =
      typeof r.durationBeats === "number" && Number.isFinite(r.durationBeats)
        ? r.durationBeats
        : typeof r.duration === "number" && Number.isFinite(r.duration)
          ? (r.duration as number)
          : 1;
    const fingeringHint =
      typeof r.fingeringHint === "string" ? r.fingeringHint.trim() : "";
    if (!note || noteNameToFrequency(note) === null) continue;
    if (durationBeats <= 0) continue;
    notes.push({
      note,
      letter: letter || note,
      durationBeats,
      fingeringHint,
    });
  }
  if (notes.length === 0) {
    return {
      notes: [],
      error: "The breakdown had no notes I could read — try again.",
    };
  }
  return { notes, error: null };
}

// ---------------------------------------------------------------------------
// Scorecard summary (plain text — copied, never a fake link)
// ---------------------------------------------------------------------------

export interface ScorecardInput {
  pieceTitle: string;
  instrument: string;
  part: string;
  categories: CategoryScores;
  overall: number | null;
  notesPlayed: number;
  recordedAt: string;
}

export function buildScorecardSummary(input: ScorecardInput): string {
  const lines: string[] = [
    "Music Studio scorecard — StudySMART",
    `Piece: ${input.pieceTitle || "Untitled piece"}`,
    `Instrument: ${input.instrument} — Part: ${input.part}`,
    `Date: ${input.recordedAt}`,
    `Notes in part: ${input.notesPlayed}`,
    "",
    input.overall === null
      ? "Overall score: not measured"
      : `Overall score: ${input.overall} / 100`,
  ];
  (Object.keys(SCORE_CATEGORY_LABELS) as ScoreCategoryKey[]).forEach((key) => {
    const value = input.categories[key];
    lines.push(
      `${SCORE_CATEGORY_LABELS[key]}: ${
        value === null ? "not measured" : `${value} / 100`
      }`
    );
  });
  lines.push(
    "",
    "Scores come only from measurements taken during the pitch test and performance. Any category with no data shows as not measured."
  );
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Saved scorecards — localStorage only, per account (same pattern as
// lib/activity.ts / lib/achievements.ts). The recording FILE itself
// is never stored here — the student downloads it. Only the
// scorecard numbers are saved, so a scorecard is never shown for a
// performance that did not happen.
// ---------------------------------------------------------------------------

export interface SavedScorecard {
  id: string;
  pieceTitle: string;
  instrument: string;
  part: string;
  overall: number | null;
  categories: CategoryScores;
  notesPlayed: number;
  recordedAt: string;
}

const MUSIC_STORAGE_KEY = "studysmart-music-studio:v1";

export function musicStorageKeyFor(userId: string | null): string {
  if (!userId) return MUSIC_STORAGE_KEY;
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  return `${MUSIC_STORAGE_KEY}:${safe}`;
}

export function loadScorecards(userId: string | null): SavedScorecard[] {
  try {
    const raw = window.localStorage.getItem(musicStorageKeyFor(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedScorecard[];
    return Array.isArray(parsed)
      ? parsed.filter(
          (s) =>
            typeof s?.id === "string" &&
            typeof s?.recordedAt === "string" &&
            s.categories !== null &&
            typeof s.categories === "object"
        )
      : [];
  } catch {
    return [];
  }
}

export function saveScorecard(
  card: SavedScorecard,
  userId: string | null
): SavedScorecard[] {
  const existing = loadScorecards(userId);
  const next = [card, ...existing].slice(0, 20);
  try {
    window.localStorage.setItem(
      musicStorageKeyFor(userId),
      JSON.stringify(next)
    );
  } catch {
    // Storage unavailable — the scorecard stays on screen only.
  }
  return next;
}
