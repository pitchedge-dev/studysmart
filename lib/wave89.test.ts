/**
 * Wave 89 — ONE pet everywhere: species ids are the single identity
 * (egg = pet = 3D habitat = logo), legacy avatar picks reconcile
 * onto the egg, and portraits only render for real species.
 * Run: npx tsx lib/wave89.test.ts
 */
import assert from "node:assert";
import { AVATAR_IDS } from "./avatar";
import { PET_SPECIES } from "./petSpecies";
import {
  applyPetEggDailyCheck,
  choosePetSpecies,
  createPetEgg,
  reconcilePetSpecies,
  canonicalPetSpecies,
} from "./petEgg";
import { cachedPetPortrait, petPortrait } from "./petPortrait";

// One species list: chooser, habitat model and logo share ids 1:1.
assert.deepStrictEqual(
  PET_SPECIES.map((s) => s.id),
  [...AVATAR_IDS],
  "pet species ids === avatar/logo ids"
);
assert.strictEqual(PET_SPECIES.length, 25, "25 species, each with a 3D model");

// Legacy avatar pick becomes the pet species on the egg.
const fresh = createPetEgg("egg-89", "2026-12-27");
const reconciled = reconcilePetSpecies(fresh, "koala");
assert.strictEqual(reconciled.petSpeciesId, "koala");
assert.strictEqual(reconciled.hatched, true, "already had the logo = hatched");
assert.strictEqual(reconciled.eggId, fresh.eggId, "same egg, same pet");

// Invalid / missing profile values change nothing (same object).
assert.strictEqual(reconcilePetSpecies(fresh, null), fresh);
assert.strictEqual(reconcilePetSpecies(fresh, "dragon"), fresh);
assert.strictEqual(reconcilePetSpecies(fresh, "Koala"), fresh);

// An already-chosen pet is never overwritten by the profile value.
let egg = applyPetEggDailyCheck(createPetEgg("egg-89b", "2026-12-27"), {
  streak: 1,
  today: "2026-12-27",
});
egg = choosePetSpecies(egg, "fox")!;
assert.strictEqual(reconcilePetSpecies(egg, "koala"), egg);
assert.strictEqual(egg.petSpeciesId, "fox");

// Portraits: invalid species and non-browser render nothing.
assert.strictEqual(cachedPetPortrait("fox"), null);
void petPortrait("dragon").then((u) => assert.strictEqual(u, null));
void petPortrait("fox").then((u) =>
  assert.strictEqual(u, null, "no window in node -> null, never a fake image")
);

// Regression (Dec 27 screenshot): choose DOG -> every surface dog,
// even when a stale profile value says another animal.
let dogEgg = applyPetEggDailyCheck(createPetEgg("egg-dog", "2026-12-27"), {
  streak: 1,
  today: "2026-12-27",
});
dogEgg = choosePetSpecies(dogEgg, "dog")!;
assert.strictEqual(dogEgg.petSpeciesId, "dog", "picker writes dog");
assert.strictEqual(canonicalPetSpecies(dogEgg, "koala"), "dog", "header/logo dog");
assert.strictEqual(canonicalPetSpecies(dogEgg, "lion"), "dog", "dock dog");
assert.strictEqual(canonicalPetSpecies(dogEgg, null), "dog", "card/habitat dog");
assert.strictEqual(reconcilePetSpecies(dogEgg, "koala"), dogEgg, "never overwritten");
// New device, egg not chosen yet: profile species is the pet.
const blank = createPetEgg("egg-blank", "2026-12-27");
assert.strictEqual(canonicalPetSpecies(blank, "dog"), "dog");
assert.strictEqual(canonicalPetSpecies(null, "dog"), "dog");
assert.strictEqual(canonicalPetSpecies(null, "dragon"), null);
assert.strictEqual(canonicalPetSpecies(null, null), null);

console.log("wave89.test.ts: all assertions passed");
