/**
 * Wave 4 (Dec 5) logic tests — Brain Dump AI grade, live failures:
 * (a) the grade button never appeared: both BrainDump mounts built
 *     their concepts ONLY from result.modules[].concepts[], but a
 *     stored guide can render its "Key concepts" chips from
 *     result.keyConcepts while carrying no module concepts — the
 *     button then silently vanished. brainDumpConceptsForGuide falls
 *     back to keyConcepts, and only returns [] when the guide has
 *     no concepts anywhere (then the UI says so in plain words).
 * (b) dumps did not persist across reload: the inline guide passed
 *     guideKey `${title}::${studyGuide.length}` while the saved-guide
 *     page passes `guide:${id}` — two keys for one guide, so a
 *     reload (Continue → /guide/[id]) read an empty list. Both
 *     mounts now use the stable per-guide identity (currentGuideId,
 *     else localGuideKey content hash) — pinned here for the hash
 *     half of that identity.
 *
 * Run: npx tsx lib/wave4.test.ts
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  brainDumpConceptsForGuide,
  type BrainDumpGuideLike,
} from "./brainDump";
import { localGuideKey } from "./errorTracking";

// --- (a) module concepts first ------------------------------------------
const guide: BrainDumpGuideLike = {
  modules: [
    {
      concepts: [
        { title: "Photosynthesis", formulaOrDefinition: "6CO2 + 6H2O → C6H12O6 + 6O2" },
        { title: "  Chlorophyll  ", formulaOrDefinition: "  The green pigment. " },
        { title: "   ", formulaOrDefinition: "blank titles are not concepts" },
        { title: "Stomata" },
      ],
    },
    { concepts: [{ title: "Calvin cycle", formulaOrDefinition: "Carbon fixation." }] },
  ],
  keyConcepts: ["Photosynthesis", "Something else entirely"],
};
const concepts = brainDumpConceptsForGuide(guide);
assert.strictEqual(concepts.length, 4, "module concepts win; blank title dropped");
assert.strictEqual(concepts[0]?.title, "Photosynthesis");
assert.strictEqual(
  concepts[0]?.definition,
  "6CO2 + 6H2O → C6H12O6 + 6O2",
  "definition kept from the module concept"
);
assert.strictEqual(concepts[1]?.title, "Chlorophyll", "titles are trimmed");
assert.strictEqual(concepts[1]?.definition, "The green pigment.");
assert.strictEqual(concepts[2]?.title, "Stomata");
assert.strictEqual(concepts[2]?.definition, undefined, "no definition is fine — title-only still grades");
assert.strictEqual(concepts[3]?.title, "Calvin cycle");
assert.ok(
  !concepts.some((c) => c.title === "Something else entirely"),
  "keyConcepts ignored while module concepts exist"
);

// Module concepts cap at 12 — the grade route caps the same way.
const manyModules: BrainDumpGuideLike = {
  modules: [
    {
      concepts: Array.from({ length: 15 }, (_, i) => ({
        title: `Concept ${i + 1}`,
      })),
    },
  ],
};
assert.strictEqual(
  brainDumpConceptsForGuide(manyModules).length,
  12,
  "module concepts capped at 12"
);

// --- (a) keyConcepts fallback -------------------------------------------
const noModuleConcepts: BrainDumpGuideLike = {
  modules: [{ concepts: [] }, {}],
  keyConcepts: ["Photosynthesis", "  Cellular respiration ", "photosynthesis", "", "  "],
};
const fallback = brainDumpConceptsForGuide(noModuleConcepts);
assert.deepStrictEqual(
  fallback.map((c) => c.title),
  ["Photosynthesis", "Cellular respiration"],
  "falls back to keyConcepts: trimmed, deduped case-insensitively, blanks dropped"
);

const noModulesAtAll: BrainDumpGuideLike = {
  keyConcepts: ["Water cycle", "Evaporation"],
};
assert.deepStrictEqual(
  brainDumpConceptsForGuide(noModulesAtAll).map((c) => c.title),
  ["Water cycle", "Evaporation"],
  "missing modules array falls back the same way"
);

const manyKeyConcepts: BrainDumpGuideLike = {
  modules: [],
  keyConcepts: Array.from({ length: 20 }, (_, i) => `Key concept ${i + 1}`),
};
assert.strictEqual(
  brainDumpConceptsForGuide(manyKeyConcepts).length,
  12,
  "keyConcepts fallback capped at 12"
);

// --- (a) genuinely no concepts anywhere ---------------------------------
assert.deepStrictEqual(brainDumpConceptsForGuide({ modules: [], keyConcepts: [] }), []);
assert.deepStrictEqual(brainDumpConceptsForGuide({}), []);
assert.deepStrictEqual(brainDumpConceptsForGuide(null), []);
assert.deepStrictEqual(brainDumpConceptsForGuide(undefined), []);

// --- (b) stable guide identity (localGuideKey half) ----------------------
const keyA = localGuideKey("Photosynthesis Study Guide", "a".repeat(3000));
const keyA2 = localGuideKey("Photosynthesis Study Guide", "a".repeat(3000));
assert.strictEqual(keyA, keyA2, "same guide content → same key across renders/reloads");
assert.ok(keyA.startsWith("local:"), "unsaved-guide key is namespaced");
assert.notStrictEqual(
  keyA,
  localGuideKey("Photosynthesis Study Guide", "b".repeat(3000)),
  "different guide text → different key (dumps stay per-guide)"
);
assert.notStrictEqual(
  keyA,
  localGuideKey("Water Cycle Study Guide", "a".repeat(3000)),
  "different title → different key"
);
// The old inline key was title::length — the SAME guide text edited
// by one character kept the same length and collided; the hash does
// not have that failure mode for any content change in the first
// 2000 chars.
assert.notStrictEqual(
  localGuideKey("Photosynthesis Study Guide", "x" + "a".repeat(2999)),
  localGuideKey("Photosynthesis Study Guide", "y" + "a".repeat(2999)),
  "a one-character content change changes the key"
);

console.log("wave4.test.ts: all assertions passed");
