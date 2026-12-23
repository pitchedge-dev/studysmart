/**
 * Pet choice at hatch (Dec 23 2026): 1-day streak hatches, user
 * chooses the pet, choice is permanent and becomes the logo
 * (species ids = avatar ids). Run: npx tsx lib/petChoice.test.ts
 */
import assert from "node:assert";
import {
  applyPetEggDailyCheck,
  choosePetSpecies,
  createPetEgg,
  needsPetChoice,
} from "./petEgg";
import { parsePetEgg } from "./petEggStore";
import { PET_SPECIES, petSpeciesById } from "./petSpecies";
import { AVATAR_IDS } from "./avatar";

let egg = createPetEgg("egg-1", "2026-12-23");
assert.strictEqual(egg.petSpeciesId, null);
assert.strictEqual(needsPetChoice(egg), false, "unhatched: no chooser");
assert.strictEqual(choosePetSpecies(egg, "fox"), null, "cannot choose before hatch");

// 1-day streak hatches → chooser needed.
egg = applyPetEggDailyCheck(egg, { streak: 1, today: "2026-12-23" });
assert.strictEqual(egg.hatched, true);
assert.strictEqual(needsPetChoice(egg), true);

assert.strictEqual(choosePetSpecies(egg, "dragon"), null, "invalid species rejected");
assert.strictEqual(choosePetSpecies(egg, "Fox"), null, "case-sensitive ids");

const chosen = choosePetSpecies(egg, "owl");
assert.ok(chosen);
assert.strictEqual(chosen.petSpeciesId, "owl");
assert.strictEqual(needsPetChoice(chosen), false);
assert.strictEqual(
  choosePetSpecies(chosen, "fox"),
  null,
  "choice is permanent — logo stays"
);

// Dead pet: no choice.
const dead = { ...egg, diedAt: "2026-12-26", petDiedAt: "2026-12-26" };
assert.strictEqual(needsPetChoice(dead), false);
assert.strictEqual(choosePetSpecies(dead, "fox"), null);

// Species list mirrors avatar ids exactly (logo renders everywhere).
assert.deepStrictEqual(PET_SPECIES.map((s) => s.id), [...AVATAR_IDS]);
assert.strictEqual(petSpeciesById("owl")?.label, "Owl");
assert.strictEqual(petSpeciesById("nope"), null);

// Persistence round-trip + repair of bogus stored species.
const round = parsePetEgg(JSON.stringify(chosen));
assert.strictEqual(round?.petSpeciesId, "owl");
const bogus = parsePetEgg(JSON.stringify({ ...chosen, petSpeciesId: "dragon" }));
assert.strictEqual(bogus?.petSpeciesId, null, "bogus species repaired to null");
// Pre-species stored eggs (no field) still parse.
const legacy = { ...chosen } as Record<string, unknown>;
delete legacy.petSpeciesId;
assert.strictEqual(parsePetEgg(JSON.stringify(legacy))?.petSpeciesId, null);

console.log("petChoice.test.ts: all assertions passed");

// Growth + habitat
import { evolutionStageForStreak, nextEvolutionStage, nextHabitatUpgrade, speciesHabitatLabel } from "./petHabitat";
import { upgradeHabitat } from "./petEgg";
assert.strictEqual(evolutionStageForStreak(1).id, "baby");
assert.strictEqual(evolutionStageForStreak(7).id, "young");
assert.strictEqual(evolutionStageForStreak(30).id, "adult");
assert.strictEqual(evolutionStageForStreak(100).id, "legend");
assert.ok(evolutionStageForStreak(100).scale > evolutionStageForStreak(1).scale);
assert.strictEqual(evolutionStageForStreak(30).clothing, "Sweater");
assert.strictEqual(nextEvolutionStage(5)?.daysLeft, 2);
assert.strictEqual(nextEvolutionStage(100), null);
assert.strictEqual(nextHabitatUpgrade(0)?.costXp, 200);
assert.strictEqual(nextHabitatUpgrade(6), null);
let home = chosen!;
for (let i = 0; i < 6; i++) home = upgradeHabitat(home)!;
assert.strictEqual(home.habitatTier, 6);
assert.strictEqual(upgradeHabitat(home), null, "top tier");
assert.strictEqual(parsePetEgg(JSON.stringify(home))?.habitatTier, 6);
console.log("habitat assertions passed");

assert.strictEqual(speciesHabitatLabel("dog", 0), "Small Dog House");
assert.strictEqual(speciesHabitatLabel("dog", 2), "Two-Room House");
assert.strictEqual(speciesHabitatLabel("dog", 3), "Whole House");
assert.strictEqual(speciesHabitatLabel("owl", 0), "Small Cage");
assert.strictEqual(speciesHabitatLabel("owl", 2), "Cage + Feeding Area");
assert.strictEqual(speciesHabitatLabel("owl", 4), "Grand Aviary");
assert.strictEqual(PET_SPECIES.length, 25);
