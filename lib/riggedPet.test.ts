/**
 * Wave 105 rigged-pet tests: registry integrity + phase-locked gait
 * math (feet match ground: phase advance × stride = distance).
 * Run: npx tsx lib/riggedPet.test.ts
 */
import assert from "node:assert";
import {
  RIGGED_PETS, riggedPetFor, gaitStride, advancePhase, riggedScale, sceneWalkSpeed,
} from "./riggedPet";
import { PET_SPECIES } from "./petSpecies";

// Every rigged species is a real choosable species (one-pet identity:
// no stand-in animals), with a /pets/ GLB and measured speeds.
const speciesIds = new Set(PET_SPECIES.map((s) => s.id));
for (const [id, spec] of Object.entries(RIGGED_PETS)) {
  assert.ok(speciesIds.has(id), `${id} is a real species`);
  assert.ok(spec.url.startsWith("/pets/") && spec.url.endsWith(".glb"), `${id} url`);
  assert.ok(spec.nativeWalkSpeed > 0 && spec.nativeRunSpeed > spec.nativeWalkSpeed, `${id} speeds`);
  assert.ok(spec.nativeLength > 0 && spec.targetLength > 0, `${id} lengths`);
  for (const role of ["idle", "walk", "run", "eat", "rest", "play", "sniff"] as const) {
    assert.ok(spec.clips[role].length > 0, `${id} has ${role} clip candidates`);
  }
}
assert.equal(riggedPetFor("dog")?.url, "/pets/dog.glb");
assert.equal(riggedPetFor("robot"), null, "no rigged robot — procedural, honestly");

// Phase-lock: travelling exactly one stride advances exactly one cycle;
// half a stride = half a cycle, at any scale/speed.
for (const [id, spec] of Object.entries(RIGGED_PETS)) {
  for (const stageScale of [0.68, 0.9, 1.15, 1.32]) {
    const scale = riggedScale(spec, stageScale);
    const stride = gaitStride(spec.nativeWalkSpeed, scale, 0.667);
    assert.ok(Math.abs(advancePhase(0, stride, stride) - 1) < 1e-9, `${id} full stride = 1 cycle`);
    assert.ok(Math.abs(advancePhase(0, stride / 2, stride) - 0.5) < 1e-9, `${id} half stride`);
    // Scene walk speed is the clip's natural speed at scene scale:
    // stride / clip duration must equal it (no foot sliding by design).
    assert.ok(Math.abs(stride / 0.667 - sceneWalkSpeed(spec, stageScale)) < 1e-9, `${id} stride/speed`);
    // Bigger stage = bigger pet = longer stride, same cadence.
    assert.ok(sceneWalkSpeed(spec, 1.32) > sceneWalkSpeed(spec, 0.68), `${id} grows`);
  }
}

console.log("riggedPet.test: all assertions passed");
