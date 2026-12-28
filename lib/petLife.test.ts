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
  "River is sitting with a book in the library — all on its own.",
);
console.log("petLife.test: all assertions passed");

// Wave 113 subtitle/clip sync: words follow measured visual state.
import { petVisualLine, petVisualState, petClipRole, PET_DOING_CLIP } from "./petLife";
const byId = (id: string) => PET_ACTIVITIES.find((a) => a.id === id)!;
assert.equal(petVisualState("walking", 0, 1), "standing");
assert.equal(petVisualState("walking", 0.5, 1), "walking");
assert.equal(petVisualState("doing", 2, 1), "running");
assert.equal(petVisualState("doing", 0.02, 1), "doing");
assert.match(petVisualLine("Rover", byId("read"), "standing"), /standing still, looking toward the library/);
assert.match(petVisualLine("Rover", byId("read"), "walking"), /walking to the library/);
assert.doesNotMatch(petVisualLine("Rover", byId("read"), "walking"), /sitting|reading/);
assert.match(petVisualLine("Rover", byId("play"), "running"), /running around the meadow/);
assert.match(petVisualLine("Rover", byId("nap"), "doing", "lie-down"), /lying down on its sunny bed/);
assert.match(petVisualLine("Rover", byId("nap"), "doing", "sit"), /sitting on its sunny bed/);
assert.match(petVisualLine("Rover", byId("eat"), "doing"), /eating from its bowl/);
for (const a of PET_ACTIVITIES) {
  assert.equal(petClipRole(a, "doing"), PET_DOING_CLIP[a.id]);
  assert.equal(petClipRole(a, "standing"), "idle");
  assert.equal(petClipRole(a, "walking"), "walk");
}
console.log("petLife wave113 sync assertions passed");
