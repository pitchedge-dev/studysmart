import assert from "node:assert";
import { PET_ACTIVITIES, nextPetActivity, petActivityLine } from "./petLife";

// The pet lives a full life on its own: library, food, nap, play, home.
const ids = PET_ACTIVITIES.map((a) => a.id);
for (const id of ["read", "eat", "nap", "explore", "play", "garden", "home", "drink"]) {
  assert.ok(ids.includes(id as never), `activity ${id} exists`);
}
for (const a of PET_ACTIVITIES) {
  assert.ok(a.seconds >= 5, `${a.id} lingers, not frantic`);
  assert.ok(Math.abs(a.place[0]) < 0.75 && Math.abs(a.place[1]) < 0.75, `${a.id} inside home`);
  assert.ok(a.doing.length > 3 && a.heading.length > 3);
}
// Never repeats itself back-to-back, whatever the dice say.
for (const a of PET_ACTIVITIES) {
  for (const r of [0, 0.25, 0.5, 0.75, 0.999]) {
    assert.notEqual(nextPetActivity(a.id, () => r).id, a.id);
  }
}
assert.equal(
  petActivityLine("River", PET_ACTIVITIES[0], false),
  "River is reading a book in the library — all on its own.",
);
console.log("petLife.test: all assertions passed");
