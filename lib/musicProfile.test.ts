import assert from "node:assert";
import {
  parseMusicProfile, levelMeta, techniqueDepth, musicTeacherGuidance,
} from "./musicProfile";
import { exercisesFor, practicePlan, noteToMidi } from "./musicInstrumentCoach";

// Validation: good profile round-trips, junk rejected, defaults filled.
const good = parseMusicProfile({
  instrument: "Violin", level: "intermediate",
  goal: "school-ensemble", minutesPerDay: 30, updatedAt: "2026-12-26",
});
assert.equal(good?.instrument, "Violin");
assert.equal(good?.minutesPerDay, 30);
assert.equal(parseMusicProfile(null), null);
assert.equal(parseMusicProfile({ instrument: "Banjo", level: "beginner" }), null);
assert.equal(parseMusicProfile({ instrument: "Piano", level: "pro" }), null);
assert.equal(parseMusicProfile({
  instrument: "Piano", level: "beginner", goal: "nope", minutesPerDay: 9999,
})?.goal, "just-for-fun");

// Experience maps to exercise level + technique depth.
assert.equal(levelMeta("just-starting").exerciseLevel, 1);
assert.equal(levelMeta("advanced").exerciseLevel, 3);
assert.ok(techniqueDepth("just-starting").cards <
  techniqueDepth("advanced").cards);
assert.equal(techniqueDepth("beginner").showPartAdvice, false);
assert.equal(techniqueDepth("intermediate").showPartAdvice, true);

// Exercise range widens with level (five-finger vs two octaves).
const span = (level: 1 | 2 | 3) => {
  const notes = exercisesFor("Violin", level)
    .find((e) => e.id === "scale-major")!.notes.map((n) => noteToMidi(n.note));
  return Math.max(...notes) - Math.min(...notes);
};
assert.ok(span(1) <= 7, `L1 span ${span(1)}`);
assert.ok(span(3) >= 24, `L3 span ${span(3)}`);

// Practice plan content differs by level.
const p1 = practicePlan("Piano", 20, 1)[0].blocks.join(" ");
const p3 = practicePlan("Piano", 20, 3)[0].blocks.join(" ");
assert.notEqual(p1, p3);

// Teacher guidance is level/goal specific.
assert.ok(musicTeacherGuidance("Flute", "just-starting", "just-for-fun")
  .includes("first weeks"));
assert.ok(musicTeacherGuidance("Flute", "advanced", "audition")
  .includes("audition"));
assert.ok(!musicTeacherGuidance("Flute", "advanced", "just-for-fun")
  .includes("first weeks"));

console.log("musicProfile PASS");
