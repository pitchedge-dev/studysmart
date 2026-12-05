/**
 * Sight-reading scoring (Batch 4, B4) + unit conversion & dimensional
 * analysis (Batch 4, B2) — pure logic.
 *
 * Sight-reading: the score is computed ONLY from real measured
 * values — the notes the student actually played (pitch in Hz,
 * converted to MIDI) against the target notes, and the timing of
 * each note against the beat grid. No mic input, no score.
 *
 * Unit conversion: a factor table plus dimensional-analysis steps
 * that cancel units line by line (the visualiser shows each crossed-out
 * unit). Only conversions the table actually covers are offered —
 * nothing is guessed.
 */

/* ---------------- Sight-reading scoring ---------------- */

export type PlayedNote = {
  /** MIDI number of the note actually played (from measured pitch). */
  midi: number;
  /** Seconds from the count-in end when the note started. */
  startSec: number;
  /** Seconds the note lasted. */
  durationSec: number;
};

export type TargetNote = {
  midi: number;
  /** Beat position (0-based, in beats from the first note). */
  beat: number;
  /** Length in beats. */
  beats: number;
};

/** Hz → nearest MIDI note number (A4 = 440 Hz = MIDI 69). */
export function hzToMidi(hz: number): number {
  if (hz <= 0) return 0;
  return Math.round(69 + 12 * Math.log2(hz / 440));
}

/** Cents sharp/flat of a measured frequency against a target MIDI note. */
export function centsOff(hz: number, targetMidi: number): number {
  if (hz <= 0) return 0;
  const targetHz = 440 * Math.pow(2, (targetMidi - 69) / 12);
  return Math.round(1200 * Math.log2(hz / targetHz));
}

export type SightReadingScore = {
  /** 0–100. */
  score: number;
  pitchAccuracy: number; // 0–1
  rhythmAccuracy: number; // 0–1
  correctNotes: number;
  totalNotes: number;
  /** Per-note verdicts, for the review list. */
  notes: Array<{
    target: TargetNote;
    played: PlayedNote | null;
    pitchCorrect: boolean;
    rhythmCorrect: boolean;
  }>;
};

/**
 * Score a sight-reading attempt. Pitch is right when the played MIDI
 * matches the target exactly. Rhythm is right when the note starts
 * within 0.25 beats of its target start (at the given tempo) and its
 * length is within 0.35 beats. Score = 60% pitch + 40% rhythm.
 * A missing note counts wrong on both.
 */
export function scoreSightReading(
  targets: TargetNote[],
  played: PlayedNote[],
  bpm: number
): SightReadingScore {
  const secPerBeat = 60 / Math.max(1, bpm);
  const notes = targets.map((target, i) => {
    const p = played[i] ?? null;
    const pitchCorrect = p !== null && p.midi === target.midi;
    let rhythmCorrect = false;
    if (p !== null) {
      const targetStart = target.beat * secPerBeat;
      const targetLen = target.beats * secPerBeat;
      const startOffBeats = Math.abs(p.startSec - targetStart) / secPerBeat;
      const lenOffBeats = Math.abs(p.durationSec - targetLen) / secPerBeat;
      rhythmCorrect = startOffBeats <= 0.25 && lenOffBeats <= 0.35;
    }
    return { target, played: p, pitchCorrect, rhythmCorrect };
  });
  const total = targets.length;
  const correctNotes = notes.filter((n) => n.pitchCorrect).length;
  const rhythmRight = notes.filter((n) => n.rhythmCorrect).length;
  const pitchAccuracy = total === 0 ? 0 : correctNotes / total;
  const rhythmAccuracy = total === 0 ? 0 : rhythmRight / total;
  const score = total === 0 ? 0 : Math.round(pitchAccuracy * 60 + rhythmAccuracy * 40);
  return { score, pitchAccuracy, rhythmAccuracy, correctNotes, totalNotes: total, notes };
}

/** Generate a sight-reading exercise: 4 measures of notes in a key,
 *  tailored to instrument range and level. Notes are REAL pitches
 *  (MIDI) chosen from the key's scale — the exercise is generated,
 *  never a canned melody. Deterministic from a seed so a re-render
 *  does not reshuffle the notes mid-attempt. */
export function generateSightReading(
  instrument: "piano" | "violin" | "guitar" | "voice" | "flute",
  level: "beginner" | "intermediate" | "advanced",
  seed: number
): { notes: TargetNote[]; key: string; bpm: number } {
  const ranges: Record<string, [number, number]> = {
    piano: [60, 72],
    violin: [67, 79],
    guitar: [55, 72],
    voice: [60, 72],
    flute: [72, 84],
  };
  const [low, high] = ranges[instrument] ?? [60, 72];
  const majorScales: Record<string, number[]> = {
    C: [0, 2, 4, 5, 7, 9, 11],
    G: [0, 2, 4, 6, 7, 9, 11],
    F: [0, 2, 4, 5, 7, 9, 10],
  };
  const keys = Object.keys(majorScales);
  let s = seed >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const key = keys[Math.floor(rand() * keys.length)];
  const scale = majorScales[key];
  const bpm = level === "beginner" ? 60 : level === "intermediate" ? 80 : 100;
  const beatsPerNote = level === "beginner" ? 1 : level === "intermediate" ? 0.5 : 0.5;
  const noteCount = level === "advanced" ? 24 : 16;
  const notes: TargetNote[] = [];
  let midi = low + Math.floor(rand() * 5);
  for (let i = 0; i < noteCount; i++) {
    // Stepwise motion mostly, occasional leap — like real sight-reading.
    const step = rand() < 0.7
      ? Math.floor(rand() * 3) - 1
      : Math.floor(rand() * 5) - 2;
    let next = midi + step;
    // Snap to the key's scale and stay in range.
    const pc = ((next % 12) + 12) % 12;
    if (!scale.includes(pc)) next += pc < 6 ? 1 : -1;
    next = Math.max(low, Math.min(high, next));
    midi = next;
    notes.push({ midi, beat: i * beatsPerNote, beats: beatsPerNote });
  }
  return { notes, key: `${key} major`, bpm };
}

/* ---------------- Unit conversion ---------------- */

export type UnitCategory = "length" | "mass" | "volume" | "time" | "temperature";

export const UNIT_TABLE: Record<UnitCategory, Record<string, number>> = {
  length: { mm: 0.001, cm: 0.01, m: 1, km: 1000, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344 },
  mass: { mg: 0.000001, g: 0.001, kg: 1, oz: 0.028349523125, lb: 0.45359237, t: 1000 },
  volume: { mL: 0.001, L: 1, "cm³": 0.001, "m³": 1000, tsp: 0.00492892159375, tbsp: 0.01478676478125, "fl oz": 0.0295735295625, cup: 0.2365882365, gal: 3.785411784 },
  time: { ms: 0.001, s: 1, min: 60, h: 3600, day: 86400, week: 604800 },
  temperature: {},
};

export type ConversionStep = {
  /** What is multiplied at this step, e.g. "× (1 km / 1000 m)". */
  text: string;
  /** Unit that gets crossed out at this step. */
  cancels: string;
  /** Running value after this step. */
  value: number;
  unit: string;
};

/** Convert a value between two units of the same category, returning
 *  the dimensional-analysis steps (each step cancels one unit).
 *  Temperature is handled separately (offset, not a factor). */
export function convertUnits(
  value: number,
  from: string,
  to: string,
  category: UnitCategory
): { result: number; steps: ConversionStep[] } | { error: string } {
  if (category === "temperature") {
    return convertTemperature(value, from, to);
  }
  const table = UNIT_TABLE[category];
  if (!(from in table)) return { error: `"${from}" is not a ${category} unit I know.` };
  if (!(to in table)) return { error: `"${to}" is not a ${category} unit I know.` };
  if (from === to) return { result: value, steps: [] };
  const baseValue = value * table[from];
  const result = baseValue / table[to];
  const baseUnit = category === "length" ? "m" : category === "mass" ? "kg" : category === "volume" ? "L" : "s";
  const steps: ConversionStep[] = [
    {
      text: `${value} ${from} × (${table[from]} ${baseUnit} / 1 ${from})`,
      cancels: from,
      value: baseValue,
      unit: baseUnit,
    },
    {
      text: `${baseValue} ${baseUnit} × (1 ${to} / ${table[to]} ${baseUnit})`,
      cancels: baseUnit,
      value: result,
      unit: to,
    },
  ];
  return { result, steps };
}

function convertTemperature(value: number, from: string, to: string): { result: number; steps: ConversionStep[] } | { error: string } {
  const known = ["°C", "°F", "K"];
  if (!known.includes(from) || !known.includes(to)) {
    return { error: `Temperature uses °C, °F, or K — got "${from}" → "${to}".` };
  }
  if (from === to) return { result: value, steps: [] };
  let celsius: number;
  let toCelsius: string;
  if (from === "°C") { celsius = value; toCelsius = `${value} °C`; }
  else if (from === "°F") { celsius = (value - 32) * 5 / 9; toCelsius = `(${value} − 32) × 5/9 °C`; }
  else { celsius = value - 273.15; toCelsius = `${value} − 273.15 °C`; }
  let result: number;
  let fromCelsius: string;
  if (to === "°C") { result = celsius; fromCelsius = `${celsius} °C`; }
  else if (to === "°F") { result = celsius * 9 / 5 + 32; fromCelsius = `${celsius} × 9/5 + 32 °F`; }
  else { result = celsius + 273.15; fromCelsius = `${celsius} + 273.15 K`; }
  return {
    result,
    steps: [
      { text: toCelsius, cancels: from, value: celsius, unit: "°C" },
      { text: fromCelsius, cancels: "°C", value: result, unit: to },
    ],
  };
}
