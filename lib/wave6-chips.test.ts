/**
 * Wave 6 (Dec 5) — source chips on the INLINE Study Hub guide view.
 *
 * ROOT CAUSE (Wave 4 live failure, Dec 5 ~19:41-19:52 EST): test account B
 * uploaded water-cycle.txt and generated "The Water Cycle Study Guide" —
 * the Sources section proved givenResources arrived, yet NO concept card
 * showed "Source:" and NONE showed "Not traced to a file". The chain
 * (prompt demands sourceRef -> schema keeps it -> salvage keeps it ->
 * sanitizeGuide never touches it -> JSONB save/load keeps the whole
 * object) was intact — but the chips only ever existed in
 * components/GuideView.tsx, which mounts solely for /guide/[id]. The
 * live test reads the INLINE guide view in app/page.tsx, which renders
 * its own concept cards with NO chip code at all (no citationCoverage
 * import, no sourceRef read, no ternary). No chip could ever appear
 * there, whatever the JSON carried. The fix adds the same ternary to
 * the inline cards; this file pins it:
 *  (1) the real-path data flow — a saved-guide-shaped result survives
 *      the JSONB round-trip + sanitizeGuide and yields the exact chip
 *      decisions both views read;
 *  (2) the wiring — the inline card render in app/page.tsx contains
 *      the chip ternary and gates it on inlineCoverage.hasUploadedSources;
 *  (3) the typed-guide regression — no uploads still shows neither chip.
 * Run: npx tsx lib/wave6-chips.test.ts
 * (Plain node:assert, no network, no DB, no DOM.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { citationCoverage, conceptSourceRef } from "./sourceGrounding";
import { sanitizeGuide } from "./guideQuality";

// --- (1) Real-path data flow: the Water Cycle live case ----------------
// Saved-guide-shaped result, as /api/generate returns it and as the
// study_guides JSONB column stores it: 3 modules, 6 concepts, one
// uploaded file; some concepts cited, some not (the model does not
// always cite every concept — the amber chip is the honest flag).
const savedGuideShape = {
  guideTitle: "The Water Cycle Study Guide",
  studyGuide: "# The Water Cycle\nWater evaporates, condenses, and falls as rain.",
  summary: "How water moves through evaporation, condensation, and precipitation.",
  keyTerms: [{ term: "Evaporation", definition: "Liquid water becomes vapour." }],
  keyConcepts: ["Evaporation", "Condensation", "Precipitation"],
  modules: [
    {
      moduleNumber: 1,
      title: "Evaporation",
      intro: "Water leaves surfaces as vapour.",
      format: "mixed",
      concepts: [
        {
          kind: "definition",
          label: "Core",
          title: "Evaporation",
          formulaOrDefinition: "Liquid water becomes water vapour.",
          example: "A puddle dries in the sun.",
          explanation: "Heat gives water molecules energy to escape as vapour.",
          sourceRef: "water-cycle.txt",
        },
        {
          kind: "definition",
          label: "Core",
          title: "Transpiration",
          formulaOrDefinition: "Plants release water vapour from leaves.",
          example: "A tree loses water on a hot day.",
          explanation: "Plants move water from roots to leaves, where it escapes.",
          // No sourceRef: the model stated this from topic knowledge.
        },
      ],
      practice: [],
    },
    {
      moduleNumber: 2,
      title: "Condensation",
      intro: "Vapour cools and becomes liquid again.",
      format: "mixed",
      concepts: [
        {
          kind: "definition",
          label: "Core",
          title: "Condensation",
          formulaOrDefinition: "Water vapour cools into liquid droplets.",
          example: "Clouds form as vapour cools high up.",
          explanation: "Cooling slows molecules until they cling together.",
          sourceRef: "water-cycle.txt",
        },
      ],
      practice: [],
    },
    {
      moduleNumber: 3,
      title: "Precipitation",
      intro: "Water falls back to Earth.",
      format: "mixed",
      concepts: [
        {
          kind: "definition",
          label: "Core",
          title: "Precipitation",
          formulaOrDefinition: "Water falls as rain, snow, or hail.",
          example: "Rain fills a river.",
          explanation: "Droplets grow heavy and fall.",
          sourceRef: "water-cycle.txt",
        },
        {
          kind: "definition",
          label: "Core",
          title: "Collection",
          formulaOrDefinition: "Water gathers in rivers, lakes, and oceans.",
          example: "Rain runs into a stream.",
          explanation: "Gravity pulls water downhill to the lowest point.",
          sourceRef: "water-cycle.txt",
        },
        {
          kind: "definition",
          label: "Core",
          title: "Runoff",
          formulaOrDefinition: "Water flows over land into waterways.",
          example: "Rain on a hill runs into a ditch.",
          explanation: "Water that cannot soak in flows across the surface.",
          // No sourceRef.
        },
      ],
      practice: [],
    },
  ],
  givenResources: [{ name: "water-cycle.txt", kind: "text", chars: 985 }],
};

// The JSONB round-trip: what Supabase stores and /guide/[id] (and any
// re-load) hands back — a plain JSON clone, nothing more.
const loaded = JSON.parse(JSON.stringify(savedGuideShape)) as typeof savedGuideShape;
assert.strictEqual(loaded.givenResources[0].name, "water-cycle.txt", "givenResources survives the JSONB round-trip");
assert.strictEqual(loaded.modules[0].concepts[0].sourceRef, "water-cycle.txt", "sourceRef survives the JSONB round-trip");
assert.strictEqual(loaded.modules[0].concepts[1].sourceRef, undefined, "an uncited concept stays uncited after the round-trip");

// sanitizeGuide runs on every generated guide before it is returned.
const sanitized = sanitizeGuide(JSON.parse(JSON.stringify(savedGuideShape)) as never) as typeof savedGuideShape;
assert.strictEqual(
  sanitized.modules[0].concepts[0].sourceRef,
  "water-cycle.txt",
  "sourceRef survives sanitizeGuide"
);
assert.strictEqual(sanitized.givenResources[0].name, "water-cycle.txt", "givenResources survives sanitizeGuide");

// The exact chip decision both views read — the GuideView ternary at
// components/GuideView.tsx:1480-1495, mirrored in app/page.tsx.
function chipFor(
  concept: { sourceRef?: string },
  coverage: ReturnType<typeof citationCoverage>
): string | null {
  const ref = conceptSourceRef(concept);
  if (ref) return `Source: ${ref}`;
  if (coverage.hasUploadedSources) return "Not traced to a file";
  return null;
}
const coverage = citationCoverage({
  modules: loaded.modules.map((m) => ({
    concepts: m.concepts.map((c) => ({ title: c.title, sourceRef: c.sourceRef })),
  })),
  givenResources: loaded.givenResources,
});
assert.strictEqual(coverage.hasUploadedSources, true, "the uploaded file gates the chips on");
assert.strictEqual(coverage.total, 6);
assert.strictEqual(coverage.cited, 4);
assert.strictEqual(coverage.uncited, 2);
assert.strictEqual(chipFor(loaded.modules[0].concepts[0], coverage), "Source: water-cycle.txt");
assert.strictEqual(chipFor(loaded.modules[0].concepts[1], coverage), "Not traced to a file");
assert.strictEqual(chipFor(loaded.modules[2].concepts[2], coverage), "Not traced to a file");
assert.ok((coverage.note ?? "").includes("2 of 6 concepts"));

// --- (2) Wiring: the INLINE view must render the chips ------------------
// The Wave 4 failure was not the data — it was the render path: the
// inline Study Hub view in app/page.tsx had no chip code at all. This
// guard reads the actual render source and pins the ternary to the
// view the live test mounts. (A source-level guard, not a DOM test:
// the inline view is a full client page; the logic above proves the
// decisions, this proves they reach the mounted cards.)
const pageSource = readFileSync(join(process.cwd(), "app/page.tsx"), "utf8");
assert.ok(
  pageSource.includes('from "@/lib/sourceGrounding"'),
  "app/page.tsx imports the source-grounding helpers"
);
assert.ok(
  pageSource.includes("citationCoverage("),
  "app/page.tsx computes citation coverage for the inline view"
);
assert.ok(
  pageSource.includes("inlineCoverage.hasUploadedSources"),
  "the inline chip ternary is gated on the inline view's own coverage"
);
assert.ok(
  pageSource.includes("Source: {sourceRef}"),
  "the inline concept cards render the Source: chip"
);
assert.ok(
  pageSource.includes("Not traced to a file"),
  "the inline concept cards render the amber Not-traced chip"
);
// The chips must live in the INLINE card render (the mod.concepts.map
// block), not only somewhere else in the file: the ternary follows
// the inline card's title heading.
const inlineCardsAt = pageSource.indexOf("mod.concepts.map((concept)");
assert.ok(inlineCardsAt >= 0, "the inline concept-card render exists");
const inlineChipAt = pageSource.indexOf("Source: {sourceRef}", inlineCardsAt);
assert.ok(inlineChipAt > inlineCardsAt, "the Source: chip is inside the inline concept-card render");
// GuideView keeps its own chips (parity — the /guide/[id] path).
const guideViewSource = readFileSync(join(process.cwd(), "components/GuideView.tsx"), "utf8");
assert.ok(guideViewSource.includes("Source: {sourceRef}"), "GuideView keeps its Source: chip");
assert.ok(guideViewSource.includes("Not traced to a file"), "GuideView keeps its Not-traced chip");
assert.ok(guideViewSource.includes("coverage.hasUploadedSources"), "GuideView keeps its coverage gate");

// --- (3) Typed-guide regression: neither chip, by design ----------------
const typedGuide = {
  guideTitle: "The Water Cycle Study Guide",
  studyGuide: "# The Water Cycle\nTyped notes only.",
  summary: "Typed notes only.",
  keyTerms: [],
  keyConcepts: ["Evaporation"],
  modules: [
    {
      moduleNumber: 1,
      title: "Evaporation",
      intro: "Water leaves surfaces as vapour.",
      format: "mixed",
      concepts: [
        {
          kind: "definition",
          label: "Core",
          title: "Evaporation",
          formulaOrDefinition: "Liquid water becomes water vapour.",
          example: "A puddle dries in the sun.",
          explanation: "Heat gives water molecules energy to escape as vapour.",
        },
      ],
      practice: [],
    },
  ],
  givenResources: [],
};
const typedCoverage = citationCoverage({
  modules: typedGuide.modules.map((m) => ({
    concepts: m.concepts.map((c) => ({ title: c.title, sourceRef: undefined })),
  })),
  givenResources: typedGuide.givenResources,
});
assert.strictEqual(typedCoverage.hasUploadedSources, false);
assert.strictEqual(typedCoverage.note, null);
assert.strictEqual(chipFor(typedGuide.modules[0].concepts[0] as { sourceRef?: string }, typedCoverage), null, "typed guide: neither chip");

console.log("Wave 6 source-chip tests: all passed.");
