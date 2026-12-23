import assert from "node:assert";
import { MUSIC_INSTRUMENTS } from "./musicStudio";
import { INSTRUMENT_PROFILES, profileFor, exercisesFor, practicePlan, noteToMidi, midiToNote } from "./musicInstrumentCoach";

assert.equal(INSTRUMENT_PROFILES.length, MUSIC_INSTRUMENTS.length);
for (const inst of MUSIC_INSTRUMENTS) {
  const p = profileFor(inst);
  assert.equal(p.instrument, inst);
  assert.ok(p.technique.length >= 4 && p.fixes.length >= 4 && p.partAdvice.length >= 3, inst);
  for (const level of [1, 2, 3] as const) {
    const ex = exercisesFor(inst, level);
    assert.equal(ex.length, 6);
    for (const e of ex) {
      assert.ok(e.notes.length >= 10, `${inst} ${e.id}`);
      for (const n of e.notes) assert.ok(/^[A-G]#?-?\d$/.test(n.note), n.note);
    }
  }
  const plan = practicePlan(inst, 20);
  assert.equal(plan.length, 7);
  assert.ok(plan.every((d) => d.blocks.length === 3));
}
assert.equal(midiToNote(noteToMidi("F#3")), "F#3");
assert.equal(noteToMidi("C4"), 60);
console.log("musicInstrumentCoach PASS");
