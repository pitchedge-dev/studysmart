/** Wave 71 pet section. Run: npx tsx lib/petSection.test.ts */
import assert from "node:assert";
import { createPetEgg } from "./petEgg";
import { companionName, petStage, petStatusLine, PET_LIFECYCLE } from "./petSection";

const egg = createPetEgg("e1", "2026-12-26");
assert.equal(petStage(null, null), "signed-out");
assert.equal(petStage("u1", egg), "egg");
const hatched = { ...egg, hatched: true };
assert.equal(petStage("u1", hatched), "choose");
assert.equal(petStage("u1", { ...hatched, petSpeciesId: "dog" }), "pet");
// One name: egg name carries through hatching, pet name wins when set.
assert.equal(companionName({ ...egg, eggName: "Pip" }), "Pip");
assert.equal(companionName({ ...hatched, eggName: "Pip", petName: "Pip" }), "Pip");
assert.equal(companionName(null), "Your pet");
assert.ok(PET_LIFECYCLE.some((s) => /never dies/i.test(s.title)));
assert.ok(PET_LIFECYCLE[0].body.includes("egg is your pet"));
// Wave 104: no controls — the pet lives on its own; XP improves its life.
assert.ok(PET_LIFECYCLE.some((s) => /no controls/i.test(s.body)));
assert.ok(petStatusLine("egg", "Pip", 0).includes("hatches"));
assert.ok(petStatusLine("pet", "Pip", 0).includes("sleepy"));
console.log("petSection.test.ts PASS");
