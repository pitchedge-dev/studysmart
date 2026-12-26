import type { MusicInstrument } from "./musicStudio";

/** Instrument-first coaching data + generated sheet-music exercises.
 * Exercises are generated patterns (scales/arpeggios/rhythm), honestly
 * labelled — never presented as published/copyrighted sheet music. */
export interface InstrumentProfile {
  instrument: MusicInstrument;
  emoji: string;
  gradient: string; // tailwind classes
  family: string;
  clef: string;
  writtenRange: string;
  transposition: string;
  startNote: string; // midi-ish name for exercises
  posture: string;
  technique: { title: string; how: string }[];
  fixes: { problem: string; cause: string; fix: string; drill: string }[];
  partAdvice: { part: string; advice: string }[];
  dailyWarmup: string[];
}
const P = (
  instrument: MusicInstrument, emoji: string, gradient: string, family: string,
  clef: string, writtenRange: string, transposition: string, startNote: string,
  posture: string,
  technique: [string, string][], fixes: [string, string, string, string][],
  partAdvice: [string, string][], dailyWarmup: string[]
): InstrumentProfile => ({
  instrument, emoji, gradient, family, clef, writtenRange, transposition,
  startNote, posture,
  technique: technique.map(([title, how]) => ({ title, how })),
  fixes: fixes.map(([problem, cause, fix, drill]) => ({ problem, cause, fix, drill })),
  partAdvice: partAdvice.map(([part, advice]) => ({ part, advice })),
  dailyWarmup,
});

export const INSTRUMENT_PROFILES: InstrumentProfile[] = [
  P("Piano","🎹","from-violet-500 to-fuchsia-500","Keyboard","Treble + bass (grand staff)","A0–C8","Concert pitch — written = sounding","C4",
    "Bench height so forearms are level; feet flat, wrists floating, fingers curved.",
    [["Finger independence","Play 5-finger patterns hands separately, lifting each finger cleanly; keep unused fingers resting lightly on keys."],
     ["Pedalling","Change pedal with the harmony, not the beat: lift just after the new chord lands so it clears without a gap."],
     ["Reading two staves","Read in chunks: name the bass note first, then the treble shape, then play both slowly together."],
     ["Dynamics","Use arm weight, not finger poking: drop into loud notes, float for quiet ones."]],
    [["Notes blur together","Pedal held through a chord change","Lift and re-press the pedal on each new harmony","Play I–V–I chords, changing pedal exactly on each change"],
     ["Left hand drowns the melody","Both hands same weight","Play melody alone forte, accompaniment alone piano, then combine keeping that balance","Melody-only, then add one bass note per bar"],
     ["Rushing fast passages","Fingers outrun reading","Metronome at half speed, +4 BPM only after 3 clean runs","Rhythm variations: long-short, short-long"],
     ["Tense shoulders/wrists","Bench too low or reaching","Raise bench, sit back, shake arms out between runs","Slow scales watching wrists stay level"]],
    [["Melody","Sing the top line first; voice it above everything else in the right hand."],
     ["Harmony","Keep chords even and quiet; listen for the bass line movement."],
     ["Rhythm","Left-hand pattern is the engine — lock it to the metronome before adding melody."]],
    ["5-finger patterns in C, G, F (2 min)","One-octave scale hands together slowly (3 min)","Chord changes I–V–vi–IV with pedal (2 min)"]),
  P("Guitar","🎸","from-amber-500 to-rose-500","Strings (fretted)","Treble (sounds octave lower)","E2–E6","Written an octave above sounding","E3",
    "Guitar body steady against you, thumb behind neck, fingertips just behind frets.",
    [["Clean fretting","Fingertips perpendicular, just behind the fret wire; press only as hard as needed."],
     ["Strumming","Loose wrist, brush across strings; keep the arm moving even on missed beats."],
     ["Chord changes","Move all fingers together as one shape; practise the change on a metronome click."],
     ["Picking","Alternate down-up strictly; anchor lightly, let the wrist rotate."]],
    [["Buzzing strings","Fingers too far from fret or too flat","Curl fingertips, move closer to fret wire","One-finger chromatic crawl, listening for buzz"],
     ["Muted open strings","Fretting fingers touching neighbours","Arch fingers higher, check each string rings","Strum chord, pluck each string one by one"],
     ["Slow chord changes","Fingers move one at a time","Form the whole shape in the air, land together","1-minute change counter between two chords"],
     ["Sore fingertips","Normal at first; pressing too hard","Shorter sessions, lighter pressure","Find minimum pressure that still rings clean"]],
    [["Lead","Learn the scale shape, then target chord tones on beat 1."],
     ["Rhythm","Your strumming pattern is the groove — consistency beats complexity."],
     ["Melody","Pick near the soundhole for warmth; let notes ring into each other."]],
    ["Chromatic 1-2-3-4 on each string (2 min)","Two-chord change drill (2 min)","Strumming pattern at 3 tempos (3 min)"]),
  P("Violin","🎻","from-rose-500 to-orange-400","Strings (bowed)","Treble","G3–E7","Concert pitch","G3",
    "Violin level on collarbone, chin resting not clamping, left wrist straight.",
    [["Bow hold","Thumb bent, fingers draped; bow hair flat-ish, weight from arm not grip."],
     ["Intonation","Listen for ringing tones on open-string harmonics; adjust by rolling the finger."],
     ["Shifting","Lighten finger pressure, slide along the string, land with the new finger ready."],
     ["Vibrato","Wrist/forearm oscillation from a relaxed hand — never shake from tension."]],
    [["Scratchy tone","Too much pressure, too little bow speed","More bow, less weight; play nearer the fingerboard","Long open-string bows, whole bow, even sound"],
     ["Flat/sharp notes","Finger placement drifting","Check against open strings; use tapes only as a guide","Slow scale with drone note playing"],
     ["Squeaks on string crossings","Bow angle changing mid-stroke","Change arm level from the elbow before the crossing","Open-string crossings, 4 notes per bow"],
     ["Tight left hand","Squeezing the neck","Thumb barely touching; wiggle it while playing","Scales stopping to shake hand loose"]],
    [["Melody","Phrase with bow speed: faster bow = more sound for climaxes."],
     ["Harmony","Blend under the melody; watch the leader's bow for entries."],
     ["First Chair","Your bowings set the section — make them clear and consistent."]],
    ["Open-string long bows (2 min)","One-octave scale with drone (3 min)","String-crossing pattern (2 min)"]),
  P("Flute","🪈","from-sky-400 to-emerald-400","Woodwind","Treble","C4–C7","Concert pitch","C5",
    "Stand tall, flute level, elbows relaxed; blow across the hole, not into it.",
    [["Embouchure","Small aperture, air stream angled down across the embouchure hole; roll out for low notes."],
     ["Breath support","Breathe low and wide; keep air moving through the end of phrases."],
     ["Tonguing","Light 'tu' articulation; tongue touches behind top teeth."],
     ["Finger technique","Fingers curved, close to keys, move from knuckles not wrists."]],
    [["Airy/weak tone","Aperture too big or angle off","Smaller lip opening, aim air more down","Long tones, crescendo–decrescendo each note"],
     ["High notes sharp","Blowing harder to go higher","Faster air, smaller aperture — not more volume","Octave jumps keeping same dynamic"],
     ["Running out of breath","Shallow chest breathing","Plan breath marks; breathe low before phrases","Timed long tones, add seconds weekly"],
     ["Cracked octave jumps","Air speed changes too late","Prepare embouchure before the jump","Slow octave slurs, no tongue"]],
    [["Melody","Shape phrases with air speed; vibrato on long notes only."],
     ["Harmony","Tune thirds slightly low; blend tone colour with melody."],
     ["Lead","Clear tonguing and confident entries set the section."]],
    ["Long tones with tuner (3 min)","Octave slurs (2 min)","Tonguing pattern on one note (2 min)"]),
  P("Clarinet","🎼","from-indigo-500 to-sky-400","Woodwind","Treble","E3–C7 (written)","Bb instrument: written C sounds Bb","E4",
    "Clarinet ~45° from body, chin flat, lower lip over teeth, fingers curved sealing holes.",
    [["Embouchure","Firm corners, flat chin; reed vibrates freely — don't bite."],
     ["Register break","Keep air fast and fingers down through throat tones into clarion."],
     ["Tonguing","Tip of tongue to tip of reed, light 'tee'."],
     ["Finger sealing","Finger pads flat over holes; leaks cause squeaks."]],
    [["Squeaks","Leaking holes or biting","Check finger coverage; relax jaw, more air","Slow scale watching each finger seal"],
     ["Break won't speak","Air slows at throat tones","Faster air, keep embouchure firm","Slur throat-tone to clarion repeatedly"],
     ["Flat low notes","Reed too soft / embouchure loose","Firmer corners, check reed strength with teacher","Long tones with tuner, low register"],
     ["Stuffy tone","Reed too hard or misaligned","Align reed tip with mouthpiece tip","Swap reeds, compare response"]],
    [["Melody","Sing through the break; plan breaths at phrase ends."],
     ["Harmony","Chalumeau register blends — keep tone warm and covered."],
     ["Lead","Articulation clarity carries the section."]],
    ["Long tones low→clarion (3 min)","Break-crossing slurs (2 min)","Tonguing ladder (2 min)"]),
  P("Trumpet","🎺","from-yellow-400 to-orange-500","Brass","Treble","F#3–C6 (written)","Bb instrument: written C sounds Bb","C4",
    "Tall posture, trumpet level, valves pressed straight down with fingertips.",
    [["Embouchure","Firm corners, centre supple; buzz comes from air, not pressure."],
     ["Air support","Big breath, steady stream; think 'warm air' for low, faster for high."],
     ["Valves","Snap valves down and up fully; half-valve = fuzzy notes."],
     ["Tonguing","'Tu' behind teeth; keep air moving between notes."]],
    [["Thin high notes","Mouthpiece pressure substituting for air","Less pressure, faster air, practise soft high notes","Lip slurs slowly expanding range"],
     ["Notes crack","Aperture/air mismatch","Hear the pitch first, sing it, then play","Buzz the melody on mouthpiece alone"],
     ["Fuzzy valve changes","Valves not fully pressed/released","Fingertips centred, decisive motion","Valve pattern drills without blowing"],
     ["Running out of air","Shallow breaths","Breathe through corners, fill low","Long tones counting seconds"]],
    [["Lead","Confident, bright, on top of the beat — section follows you."],
     ["Harmony","Play under lead; tune fifths and thirds carefully."],
     ["Melody","Phrase in breaths; dynamics from air, not pressure."]],
    ["Mouthpiece buzzing sirens (2 min)","Lip slurs (3 min)","Long tones with tuner (2 min)"]),
  P("Saxophone","🎷","from-amber-400 to-yellow-500","Woodwind","Treble","Bb3–F#6 (written)","Eb alto / Bb tenor: check your horn","C5",
    "Neck strap takes weight, mouthpiece comes to you, fingers curved on pearls.",
    [["Embouchure","Lower lip cushion over teeth, firm corners; don't bite the reed."],
     ["Air + voicing","Throat open, tongue position shapes pitch ('ee' high, 'aw' low)."],
     ["Octave key","Thumb rolls on/off without lifting; voicing does most work."],
     ["Articulation","Tongue tip to reed tip, light and quick."]],
    [["Sharp high register","Biting","Relax jaw, voice down with 'aw' throat","Long tones with tuner across registers"],
     ["Low notes honk/fail","Embouchure too tight, air too slow","Loosen, warm air, drop jaw slightly","Low-note long tones, soft entries"],
     ["Squeaks","Reed/mouthpiece mismatch or biting","Check reed alignment and strength","Mouthpiece-only pitch bends"],
     ["Stuffy middle D","Known stuffy note — venting","Add side key colour / adjust voicing","Compare D with/without palm keys"]],
    [["Lead","Tone and time feel lead the section; articulation unified."],
     ["Harmony","Blend, tune thirds, match vibrato width."],
     ["Melody","Bend and scoop sparingly — style serves the phrase."]],
    ["Long tones with tuner (3 min)","Octave slurs (2 min)","Articulation patterns (2 min)"]),
  P("Vocals/Choir","🎤","from-pink-500 to-violet-500","Voice","Treble/bass by part","Varies by voice part","Concert pitch","C4",
    "Tall, shoulders relaxed, breathe low; jaw loose, sound rides the breath.",
    [["Breath support","Inhale low and silent; exhale steady like fogging a mirror."],
     ["Vowel shape","Unified vowels blend a choir: tall 'ah', rounded 'oh'."],
     ["Range","Mix register through the break; never push chest voice up."],
     ["Diction","Consonants quick and together; vowels carry the pitch."]],
    [["Flat on long notes","Breath support fading","Re-energise air, think pitch slightly high","Long tones with piano drone"],
     ["Throat tension","Pushing from throat","Sigh-sing, lip trills, then sing the line","Lip-trill sirens through range"],
     ["Break cracks","Register shift unmixed","Lighten as you ascend, 'ng' hum through break","5-note scales crossing break softly"],
     ["Words unclear","Consonants late/soft","Exaggerate consonants in rehearsal","Speak rhythm, then sing"]],
    [["Soprano","Melody carrier: bright, in tune, phrase endings together."],
     ["Alto","Harmony glue: tune thirds, match soprano vowels."],
     ["Tenor","Bridge part: listen both up and down for tuning."],
     ["Bass","Foundation: rhythmic clarity, tune roots with piano."]],
    ["Lip trills / sirens (2 min)","5-note scales on vowels (3 min)","Long tone tuning with drone (2 min)"]),
  P("Drums/Percussion","🥁","from-red-500 to-amber-500","Percussion","Percussion staff","Kit + tuned percussion","Unpitched (tuned: concert)","C4",
    "Sit centred, sticks at balance point, grip loose; wrists and fingers, not arms.",
    [["Grip","Fulcrum between thumb/index, back fingers guide rebound."],
     ["Rebound","Let the stick bounce; control height = control volume."],
     ["Groove","Subdivide in your head; hi-hat foot keeps time."],
     ["Reading","Count rests aloud; know which limb owns each line."]],
    [["Rushing fills","Excitement + no subdivision","Count subdivisions through the fill, land beat 1 with metronome","Fill one bar, groove three, repeat"],
     ["Uneven singles","Weak hand lower stick height","Mirror heights in a mirror, slow tempo","8 on a hand, then alternating"],
     ["Tense grip","Squeezing sticks","Loosen back fingers; let rebound work","Bounce doubles at low height"],
     ["Groove drags","Hi-hat foot late","Practise foot alone with metronome","Groove at half tempo, all limbs"]],
    [["Rhythm","You are the tempo: steady beats, clear backbeat."],
     ["Lead","Fills cue the band — set up phrases, don't cover vocals."],
     ["Melody","Tuned percussion: sing the line, mallet height = dynamics."]],
    ["Single-stroke ladder (2 min)","Paradiddles slow→fast (3 min)","Groove with metronome (2 min)"]),
];

export function profileFor(inst: MusicInstrument): InstrumentProfile {
  return INSTRUMENT_PROFILES.find((p) => p.instrument === inst) ?? INSTRUMENT_PROFILES[0];
}

export type ExerciseKind = "scale" | "arpeggio" | "rhythm" | "interval" | "sight";
export interface SheetExercise {
  id: string; title: string; kind: ExerciseKind; level: 1 | 2 | 3;
  notes: { note: string; beats: number }[];
  instructions: string; focus: string;
}
const NOTE_NAMES = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
export function noteToMidi(note: string): number {
  const m = /^([A-G]#?)(-?\d)$/.exec(note);
  if (!m) return 60;
  return NOTE_NAMES.indexOf(m[1]) + (Number(m[2]) + 1) * 12;
}
export function midiToNote(midi: number): string {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}
/** Deterministic generated exercises in the instrument's range. */
export function exercisesFor(inst: MusicInstrument, level: 1 | 2 | 3): SheetExercise[] {
  const p = profileFor(inst);
  const root = noteToMidi(p.startNote);
  const mk = (id: string, title: string, kind: ExerciseKind, offsets: number[],
    beats: number[], instructions: string, focus: string): SheetExercise => ({
    id, title, kind, level, instructions, focus,
    notes: offsets.map((o, i) => ({ note: midiToNote(root + o), beats: beats[i % beats.length] })),
  });
  // Wave 59: range grows with experience — level 1 stays inside a
  // five-finger span, level 3 spans two octaves.
  const scaleUp = level === 1 ? [0,2,4,5,7,5,4,2,0,2,4,2,0]
    : level === 3 ? [0,2,4,5,7,9,11,12,14,16,17,19,21,23,24,23,21,19,17,16,14,12,11,9,7,5,4,2,0]
    : [0,2,4,5,7,9,11,12,11,9,7,5,4,2,0];
  const minor = level === 1 ? [0,2,3,5,7,5,3,2,0,2,3,2,0]
    : level === 3 ? [0,2,3,5,7,8,11,12,14,15,17,19,20,23,24,23,20,19,17,15,14,12,11,8,7,5,3,2,0]
    : [0,2,3,5,7,8,10,12,10,8,7,5,3,2,0];
  const arp = level === 1 ? [0,4,7,4,0,4,7,4,0,4,7,4,0]
    : level === 3 ? [0,4,7,12,16,19,24,19,16,12,7,4,0]
    : [0,4,7,12,7,4,0,4,7,12,16,12,7,4,0];
  const intervals = level === 1 ? [0,2,0,4,0,5,0,4,0,2,0]
    : level === 3 ? [0,12,0,11,0,9,0,7,12,16,19,16,12,7,4,0]
    : [0,7,0,5,0,4,0,9,0,12,7,4,2,0];
  const rhythmOff = [0,0,4,4,7,7,4,5,5,4,4,2,2,0];
  const sight = level === 1 ? [0,2,4,2,5,4,2,0,2,4,7,4,2,0]
    : level === 2 ? [0,4,2,7,5,4,9,7,5,4,2,4,0]
    : [12,9,7,11,9,5,7,4,5,2,4,7,12];
  const tempo = level === 1 ? "slowly, 60 BPM" : level === 2 ? "at 84 BPM" : "at 108 BPM";
  return [
    mk("scale-major", `${p.instrument} major scale`, "scale", scaleUp, [1],
      `Play ${tempo}, even tone, up and down. Name each note before you play it.`, "Even tone + note names"),
    mk("scale-minor", `${p.instrument} natural minor scale`, "scale", minor, [1],
      `Play ${tempo}. Listen for the darker 3rd and 6th compared with major.`, "Ear: major vs minor colour"),
    mk("arpeggio", "Arpeggio ladder", "arpeggio", arp, [1],
      "Broken chord up and down; keep fingers/breath ready for the next note.", "Chord shapes + fluency"),
    mk("intervals", "Interval jumps", "interval", intervals, [2,1],
      "Sing/hear each jump before playing it. Land exactly in tune.", "Ear training + accuracy"),
    mk("rhythm", "Rhythm reading", "rhythm", rhythmOff, [1,1,0.5,0.5,1,2],
      "Clap the rhythm first, count aloud, then play with metronome.", "Counting + subdivision"),
    mk("sight", `Sight-reading challenge L${level}`, "sight", sight, [1,0.5,0.5,1],
      "One look-through (10 seconds), then play without stopping — keep going through mistakes.", "Reading ahead, no stopping"),
  ];
}

export interface PracticePlanDay { day: string; minutes: number; blocks: string[] }
export function practicePlan(
  inst: MusicInstrument, minutesPerDay: number,
  level: 1 | 2 | 3 = 2
): PracticePlanDay[] {
  const p = profileFor(inst);
  const warm = Math.max(3, Math.round(minutesPerDay * 0.25));
  const tech = Math.max(4, Math.round(minutesPerDay * 0.3));
  const piece = Math.max(4, minutesPerDay - warm - tech);
  const focus = level === 1
    ? ["Five-finger patterns, slow","Clap rhythms, then play","Note-name game on the staff","Easy sight-reading, no stopping","One tricky bar on loop","Play your favourite bit","Light review + favourite piece"]
    : level === 3
    ? ["Two-octave scales + arpeggios, all keys you know","Odd rhythms + subdivision","Wide interval jumps by ear","Hard sight-reading at tempo","Weak-spot surgery: isolate, slow, rebuild","Full run-through, performance mode","Record yourself + review"]
    : ["Scales + arpeggios","Rhythm reading","Interval jumps","Sight-reading","Weak-spot fixes","Full run-through","Light review + favourite piece"];
  return ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map((day, i) => ({
    day, minutes: minutesPerDay,
    blocks: [
      `Warm-up (${warm} min): ${p.dailyWarmup[i % p.dailyWarmup.length]}`,
      `Technique (${tech} min): ${focus[i]} — ${p.technique[i % p.technique.length].title.toLowerCase()}`,
      `Piece work (${piece} min): hardest 4 bars first, slow, then connect`,
    ],
  }));
}
export const INSTRUMENT_STORAGE_KEY = "studysmart-music-instrument";
