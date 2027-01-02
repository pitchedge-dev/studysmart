/** Wave 119 — searchable instrument catalogue. Every entry gets its
 * own in-depth page (fingerings/positions, mouth, hands, practice)
 * tailored by level. Family templates carry the shared technique;
 * per-instrument notes carry what is specific. Core maps to the
 * 9 studio instruments that drive generated exercises. */
export type MusicLevel = "beginner" | "intermediate" | "advanced" | "expert";
export const MUSIC_LEVELS: { id: MusicLevel; label: string }[] = [
  { id: "beginner", label: "Beginner" }, { id: "intermediate", label: "Intermediate" },
  { id: "advanced", label: "Advanced" }, { id: "expert", label: "Expert" },
];
export interface CatalogInstrument {
  name: string; family: string; emoji: string; aliases: string[];
  core: string; note: string;
}
type Row = [string, string, string, string, string]; // name family emoji core note
const R = (rows: Row[]): CatalogInstrument[] => rows.map(([name, family, emoji, core, note]) => ({
  name, family, emoji, core, note,
  aliases: [name.toLowerCase(), family.toLowerCase()],
}));
export const INSTRUMENT_CATALOG: CatalogInstrument[] = R([
  ["Piano","Keyboard","🎹","Piano","Grand staff; both hands independent."],
  ["Keyboard","Keyboard","🎹","Piano","Electronic keyboard; touch and pedal differ from acoustic."],
  ["Organ","Keyboard","🎹","Piano","Sustained wind tone; feet play pedals."],
  ["Harpsichord","Keyboard","🎹","Piano","Plucked strings; dynamics from registration, not touch."],
  ["Accordion","Keyboard","🪗","Piano","Bellows drive dynamics; left-hand bass buttons."],
  ["Guitar","Strings (fretted)","🎸","Guitar","Six strings, standard tuning E A D G B e."],
  ["Electric Guitar","Strings (fretted)","🎸","Guitar","Pickups + amp; muting and gain control matter."],
  ["Bass Guitar","Strings (fretted)","🎸","Guitar","Four strings E A D G; groove and muting first."],
  ["Ukulele","Strings (fretted)","🎸","Guitar","Four nylon strings G C E A; light strum."],
  ["Banjo","Strings (fretted)","🪕","Guitar","Five strings; rolls and fingerpicks."],
  ["Mandolin","Strings (fretted)","🎸","Guitar","Paired strings; tremolo picking."],
  ["Harp","Strings (plucked)","🎵","Piano","Pedals set sharps/flats; fingertips pluck."],
  ["Violin","Strings (bowed)","🎻","Violin","G D A E; chin/shoulder rest setup."],
  ["Viola","Strings (bowed)","🎻","Violin","C G D A; alto clef most of the time."],
  ["Cello","Strings (bowed)","🎻","Violin","C G D A; endpin height sets arm angle."],
  ["Double Bass","Strings (bowed)","🎻","Violin","E A D G; German or French bow hold."],
  ["Flute","Woodwind","🪈","Flute","Transverse; air across embouchure hole."],
  ["Piccolo","Woodwind","🪈","Flute","Sounds octave above written; small embouchure."],
  ["Recorder","Woodwind","🪈","Flute","Fipple mouthpiece; thumb hole half-holing."],
  ["Oboe","Woodwind","🎼","Clarinet","Double reed; firm, focused embouchure."],
  ["English Horn","Woodwind","🎼","Clarinet","Alto oboe in F; darker, covered tone."],
  ["Bassoon","Woodwind","🎼","Clarinet","Double reed on crook; thumb keys galore."],
  ["Clarinet","Woodwind","🎼","Clarinet","Single reed; register break at throat tones."],
  ["Bass Clarinet","Woodwind","🎼","Clarinet","Sounds octave below soprano clarinet."],
  ["Alto Saxophone","Woodwind","🎷","Saxophone","Eb instrument; neck strap takes weight."],
  ["Tenor Saxophone","Woodwind","🎷","Saxophone","Bb instrument; looser embouchure than alto."],
  ["Soprano Saxophone","Woodwind","🎷","Saxophone","Bb, straight body; intonation is sensitive."],
  ["Baritone Saxophone","Woodwind","🎷","Saxophone","Eb, low and heavy; harness helps."],
  ["Trumpet","Brass","🎺","Trumpet","Three valves; Bb most common."],
  ["Cornet","Brass","🎺","Trumpet","Compact wrap, mellower than trumpet."],
  ["French Horn","Brass","📯","Trumpet","F/Bb double horn; right hand in bell."],
  ["Trombone","Brass","🎺","Trumpet","Slide positions 1–7; no valves on tenor."],
  ["Bass Trombone","Brass","🎺","Trumpet","Extra triggers for low register."],
  ["Euphonium","Brass","🎺","Trumpet","Conical bore; singing tenor voice of band."],
  ["Baritone Horn","Brass","🎺","Trumpet","Smaller bore than euphonium."],
  ["Tuba","Brass","🎺","Trumpet","Largest brass; slow, wide air."],
  ["Vocals/Choir","Voice","🎤","Vocals/Choir","Your body is the instrument."],
  ["Solo Singing","Voice","🎤","Vocals/Choir","Breath, resonance, diction."],
  ["Drums/Percussion","Percussion","🥁","Drums/Percussion","Kit + tuned percussion."],
  ["Snare Drum","Percussion","🥁","Drums/Percussion","Rudiments and rebound control."],
  ["Timpani","Percussion","🥁","Drums/Percussion","Tuned kettles; pedal tuning by ear."],
  ["Xylophone","Percussion (tuned)","🎵","Drums/Percussion","Hard mallets, bright and short."],
  ["Marimba","Percussion (tuned)","🎵","Drums/Percussion","Yarn mallets, warm resonance."],
  ["Vibraphone","Percussion (tuned)","🎵","Drums/Percussion","Motor + pedal sustain."],
  ["Glockenspiel","Percussion (tuned)","🎵","Drums/Percussion","Steel bars; sounds two octaves up."],
  ["Cymbals","Percussion","🥁","Drums/Percussion","Crash technique: glance, don't chop."],
  ["Harmonica","Free reed","🎵","Vocals/Choir","Draw/blow holes; tongue blocking."],
  ["Melodica","Free reed","🎹","Piano","Blow while playing keys."],
  ["Sitar","World strings","🎵","Guitar","Sympathetic strings; meend bends."],
  ["Tabla","World percussion","🥁","Drums/Percussion","Finger strokes name the bols."],
  ["Djembe","World percussion","🥁","Drums/Percussion","Bass, tone, slap hand positions."],
  ["Steelpan","World percussion","🥁","Drums/Percussion","Note areas hammered into drum head."],
  ["Bagpipes","World wind","🎵","Clarinet","Bag pressure steady; gracenotes."],
  ["Didgeridoo","World wind","🎵","Trumpet","Circular breathing; lip buzz drone."],
  ["Kalimba","World plucked","🎵","Piano","Thumbs pluck metal tines."],
  ["Erhu","World bowed","🎻","Violin","Two strings, bow between them."],
  ["Koto","World strings","🎵","Guitar","Movable bridges; finger picks."],
  ["Shakuhachi","World wind","🪈","Flute","Bamboo flute; head angle bends pitch."],
  ["Oud","World strings","🎸","Guitar","Fretless, double courses; risha pick."],
  ["Charango","World strings","🎸","Guitar","Small Andean lute, paired strings."],
  ["Fiddle","Strings (bowed)","🎻","Violin","Same instrument as violin, folk style: drones, shuffles."],
  ["Classical Guitar","Strings (fretted)","🎸","Guitar","Nylon strings; nails + flesh tone."],
  ["Acoustic Guitar","Strings (fretted)","🎸","Guitar","Steel strings; strum and fingerstyle."],
  ["12-String Guitar","Strings (fretted)","🎸","Guitar","Paired courses; chorus-like shimmer."],
  ["Synthesizer","Electronic","🎹","Piano","Sound design: oscillators, filters, envelopes."],
  ["DJ Turntables","Electronic","🎧","Drums/Percussion","Beatmatching, cueing, scratching."],
  ["Beatboxing","Voice","🎤","Vocals/Choir","Percussion with mouth and breath."],
]);

const FAMILY_TECHNIQUE: Record<string, { fingering: string; mouth: string; hands: string }> = {
  "Keyboard": { fingering: "Finger numbers 1–5 each hand; plan crossings before fast passages, thumbs under smoothly.", mouth: "No mouthpiece — breathe with phrases; sing the melody while playing.", hands: "Curved fingers, floating wrists, forearm level; weight from the arm, not poking." },
  "Strings (fretted)": { fingering: "One finger per fret in position; fingertips just behind fret wire; barre with the side of index.", mouth: "Count aloud while learning changes; hum the bass line.", hands: "Thumb behind neck centre; picking hand loose wrist, alternate strokes." },
  "Strings (plucked)": { fingering: "Fingertips (not nails unless style demands); prepare fingers on strings before plucking.", mouth: "Breathe out on downbeats to stay relaxed.", hands: "Wrists level, shoulders down; both hands share the line." },
  "Strings (bowed)": { fingering: "Left fingers curved, drop from base knuckle; check intonation against open strings/drone.", mouth: "Sing the pitch before shifting; breathe at phrase marks.", hands: "Bow hold: bent thumb, draped fingers; bow speed + weight + contact point = tone." },
  "Woodwind": { fingering: "Finger pads seal holes/keys fully; keep fingers close and curved, move from knuckles.", mouth: "Embouchure: firm corners, chin flat (reed) or small aperture aimed across the hole (flute family); steady low breath.", hands: "Thumbs support, wrists straight; instrument comes to you, never crane your neck." },
  "Brass": { fingering: "Valves/slide decisively and fully; half-pressed valves make fuzzy notes. Know every position combination by feel.", mouth: "Firm corners, supple centre; buzz from air speed, never mouthpiece pressure. Breathe low and wide.", hands: "Fingertips centred on valves; grip supports weight without squeezing." },
  "Voice": { fingering: "No fingerings — mark breaths and vowel shapes in the score instead.", mouth: "Tall vowels, loose jaw, consonants quick and together; sound rides steady breath.", hands: "Posture tall, shoulders relaxed; gesture only if it frees the breath." },
  "Percussion": { fingering: "Stick/mallet grip at balance point; fulcrum thumb+index, back fingers guide rebound.", mouth: "Count subdivisions aloud until internal; breathe through fills.", hands: "Wrists + fingers, loose grip; stick height controls volume." },
  "Percussion (tuned)": { fingering: "Mallet choice sets tone; two/four-mallet grips keep intervals measured by eye + feel.", mouth: "Sing the line; count rests aloud.", hands: "Wrists rotate, mallets rebound off bars; dampen with mallet head." },
  "Free reed": { fingering: "Map holes/keys by feel; small movements, stay centred.", mouth: "Steady air pressure; shape vowels to colour tone.", hands: "Cup hands for vibrato/resonance where style fits." },
  "Electronic": { fingering: "Keyboard/pad technique plus control mapping; practise transitions, not just parts.", mouth: "Cue/count with headphones; talkback discipline live.", hands: "Light touch, assign macros so one hand always free." },
};
function techniqueFor(inst: CatalogInstrument) {
  const key = Object.keys(FAMILY_TECHNIQUE).find((k) => inst.family.startsWith(k.split(" (")[0])) ?? "Keyboard";
  return FAMILY_TECHNIQUE[inst.family] ?? FAMILY_TECHNIQUE[key];
}
const LEVEL_PLAN: Record<MusicLevel, { focus: string; daily: string[]; milestone: string }> = {
  beginner: { focus: "Sound production + first notes cleanly, reading basics, steady pulse.", daily: ["Long tones / first-note routine (5 min)", "One scale or pattern slowly with metronome (5 min)", "Short piece, tiny sections (10 min)"], milestone: "Play a full short piece in time without stopping." },
  intermediate: { focus: "Range, articulation variety, key signatures, ensemble parts.", daily: ["Warm-up + tuning routine (5 min)", "Scales/arpeggios in 2 keys (10 min)", "Piece sections + one weak spot drill (15 min)"], milestone: "Hold your part in an ensemble recording without drifting." },
  advanced: { focus: "Tone colour, phrasing, speed with control, audition repertoire.", daily: ["Tone + flexibility routine (10 min)", "Technical studies at tempo targets (15 min)", "Repertoire: phrase shaping + run-throughs (20 min)"], milestone: "Record a full take you'd send for an audition." },
  expert: { focus: "Interpretation, consistency under pressure, teaching-level mastery.", daily: ["Maintenance routine, weakest register first (15 min)", "Etudes + orchestral excerpts (20 min)", "Performance simulation + review recording (25 min)"], milestone: "Teach the piece to someone else from memory of its traps." },
};
export function instrumentPage(inst: CatalogInstrument, level: MusicLevel) {
  const t = techniqueFor(inst); const plan = LEVEL_PLAN[level];
  return { ...t, ...plan, levelLabel: MUSIC_LEVELS.find((l) => l.id === level)!.label };
}
/** Ranked search: exact > prefix > word-prefix > substring > family. */
export function searchInstruments(query: string, limit = 200): CatalogInstrument[] {
  const q = query.trim().toLowerCase();
  if (!q) return INSTRUMENT_CATALOG.slice(0, limit);
  const scored = INSTRUMENT_CATALOG.map((inst) => {
    const name = inst.name.toLowerCase();
    let score = -1;
    if (name === q) score = 100;
    else if (name.startsWith(q)) score = 80;
    else if (name.split(/[\s/-]+/).some((w) => w.startsWith(q))) score = 60;
    else if (name.includes(q)) score = 40;
    else if (inst.family.toLowerCase().includes(q)) score = 20;
    else if (inst.aliases.some((a) => a.includes(q))) score = 10;
    return { inst, score };
  }).filter((s) => s.score >= 0).sort((a, b) => b.score - a.score || a.inst.name.localeCompare(b.inst.name));
  return scored.slice(0, limit).map((s) => s.inst);
}
