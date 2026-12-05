/**
 * Music Studio extras — pure logic (Batch 4, B4).
 *
 * Key detection, measure grouping, and note↔MIDI conversion for the
 * Warmup Builder, Tricky Measure Loop, and Accompaniment Generator.
 * Key detection is a best guess from the notes actually present
 * (labelled as such in the UI) — it never claims certainty, and a
 * part with too few notes reports "not enough notes to tell".
 */

export type SimpleNote = { note: string; durationBeats: number };

const SEMITONES: Record<string, number> = {
  C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5,
  "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11,
};

export const NOTE_NAMES_SHARP = [
  "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
] as const;

/** "C#4" → 61, "Bb3" → 58, "A4" → 69. Null when unparseable. */
export function noteNameToMidi(note: string): number | null {
  const m = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(note.trim());
  if (!m) return null;
  const letter = m[1].toUpperCase();
  const acc = m[2];
  const octave = Number(m[3]);
  const key = letter + acc;
  const semi = SEMITONES[key];
  if (semi === undefined || octave < -1 || octave > 9) return null;
  return 12 * (octave + 1) + semi;
}

/** MIDI → note name, e.g. 61 → "C#4". */
export function midiToNoteName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES_SHARP[pc]}${octave}`;
}

/** Major-key pitch-class sets, for key detection. */
export const MAJOR_KEYS: Array<{ name: string; pcs: number[] }> = [
  { name: "C", pcs: [0, 2, 4, 5, 7, 9, 11] },
  { name: "G", pcs: [0, 2, 4, 6, 7, 9, 11] },
  { name: "D", pcs: [1, 2, 4, 6, 7, 9, 11] },
  { name: "A", pcs: [1, 2, 4, 6, 8, 9, 11] },
  { name: "E", pcs: [1, 3, 4, 6, 8, 9, 11] },
  { name: "B", pcs: [1, 3, 4, 6, 8, 10, 11] },
  { name: "F", pcs: [0, 2, 4, 5, 7, 9, 10] },
  { name: "Bb", pcs: [0, 2, 3, 5, 7, 9, 10] },
  { name: "Eb", pcs: [0, 2, 3, 5, 7, 8, 10] },
  { name: "Ab", pcs: [0, 1, 3, 5, 7, 8, 10] },
];

/** Best-guess major key from the notes present: the key whose scale
 *  covers the most notes, weighted by note count. Returns null when
 *  fewer than 4 notes are present (not enough evidence). */
export function detectKey(notes: SimpleNote[]): { key: string; confidence: number } | null {
  const midis = notes.map((n) => noteNameToMidi(n.note)).filter((m): m is number => m !== null);
  if (midis.length < 4) return null;
  const counts = new Map<number, number>();
  for (const m of midis) counts.set(((m % 12) + 12) % 12, (counts.get(((m % 12) + 12) % 12) ?? 0) + 1);
  let best: { key: string; confidence: number } | null = null;
  for (const k of MAJOR_KEYS) {
    let covered = 0;
    for (const [pc, count] of counts) if (k.pcs.includes(pc)) covered += count;
    const confidence = covered / midis.length;
    if (!best || confidence > best.confidence) best = { key: k.name, confidence };
  }
  return best;
}

/** Group notes into measures of `beatsPerMeasure` beats (default 4).
 *  A note that straddles a barline starts the next measure. */
export function measuresFromNotes(
  notes: SimpleNote[],
  beatsPerMeasure = 4
): Array<{ index: number; notes: SimpleNote[]; beats: number }> {
  const measures: Array<{ index: number; notes: SimpleNote[]; beats: number }> = [];
  let current: SimpleNote[] = [];
  let used = 0;
  let index = 0;
  for (const n of notes) {
    if (used >= beatsPerMeasure && current.length > 0) {
      measures.push({ index, notes: current, beats: used });
      index += 1;
      current = [];
      used = 0;
    }
    current.push(n);
    used += n.durationBeats;
  }
  if (current.length > 0) measures.push({ index, notes: current, beats: used });
  return measures;
}

/** Difficulty of one measure: total leap size + fast-note count.
 *  The Tricky Measure Loop picks the highest-scoring measures. */
export function measureDifficulty(measure: { notes: SimpleNote[] }): number {
  let score = 0;
  const midis = measure.notes.map((n) => noteNameToMidi(n.note));
  for (let i = 1; i < midis.length; i++) {
    if (midis[i] !== null && midis[i - 1] !== null) {
      score += Math.abs(midis[i] as number - (midis[i - 1] as number));
    }
  }
  for (const n of measure.notes) {
    if (n.durationBeats <= 0.5) score += 2; // fast notes are harder
  }
  return score;
}

/** The hardest intervals in a part (for the warmup drill): the
 *  largest leaps between consecutive notes, largest first. */
export function hardestIntervals(
  notes: SimpleNote[],
  limit = 3
): Array<{ from: string; to: string; semitones: number }> {
  const out: Array<{ from: string; to: string; semitones: number }> = [];
  for (let i = 1; i < notes.length; i++) {
    const a = noteNameToMidi(notes[i - 1].note);
    const b = noteNameToMidi(notes[i].note);
    if (a === null || b === null) continue;
    const semis = Math.abs(b - a);
    if (semis >= 4) out.push({ from: notes[i - 1].note, to: notes[i].note, semitones: semis });
  }
  return out.sort((x, y) => y.semitones - x.semitones).slice(0, limit);
}

/** Scale + arpeggio warmup notes for a key, one octave, in the
 *  middle register (C4 area for the key's tonic). */
export function warmupNotes(keyName: string): { scale: string[]; arpeggio: string[] } {
  const key = MAJOR_KEYS.find((k) => k.name === keyName) ?? MAJOR_KEYS[0];
  const tonicPc = key.pcs[0];
  // Start the scale on the tonic nearest C4 (MIDI 60).
  let tonic = 60 + ((tonicPc - 0 + 12) % 12);
  if (tonic > 65) tonic -= 12;
  const scale: string[] = [];
  let midi = tonic;
  const steps = [0, 2, 4, 5, 7, 9, 11, 12];
  for (const step of steps) scale.push(midiToNoteName(midi + step));
  for (let i = steps.length - 2; i >= 0; i--) scale.push(midiToNoteName(midi + steps[i]));
  const chordTones = [0, 4, 7, 12];
  const arpeggio = [...chordTones.map((s) => midiToNoteName(midi + s)), midiToNoteName(midi + 7), midiToNoteName(midi + 4), midiToNoteName(midi)];
  return { scale, arpeggio };
}

/** I–V–vi–IV chord progression (MIDI roots + chord tones) for an
 *  accompaniment in the given key, one chord per measure. */
export function accompanimentChords(
  keyName: string,
  measures: number
): Array<{ root: number; tones: number[]; label: string }> {
  const key = MAJOR_KEYS.find((k) => k.name === keyName) ?? MAJOR_KEYS[0];
  const tonicPc = key.pcs[0];
  let tonic = 48 + ((tonicPc - 0 + 12) % 12); // bass register
  if (tonic > 53) tonic -= 12;
  // Degrees: I (0), V (7 semitones up), vi (9 up, minor), IV (5 up).
  const degrees = [
    { semis: 0, minor: false, label: "I" },
    { semis: 7, minor: false, label: "V" },
    { semis: 9, minor: true, label: "vi" },
    { semis: 5, minor: false, label: "IV" },
  ];
  const out: Array<{ root: number; tones: number[]; label: string }> = [];
  for (let i = 0; i < measures; i++) {
    const d = degrees[i % degrees.length];
    const root = tonic + d.semis;
    const third = d.minor ? 3 : 4;
    out.push({
      root,
      tones: [root + 12, root + 12 + third, root + 12 + 7],
      label: `${d.label} (${midiToNoteName(root)} major${d.minor ? " (minor)" : ""})`,
    });
  }
  return out;
}
