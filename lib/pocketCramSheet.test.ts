/**
 * Logic tests for the Brain Dump Pocket Cram Sheet
 * (lib/pocketCramSheet.ts, Wave 43 Job M): compilation selection —
 * ONLY the yellow missed blind spots (never covered points or
 * misconceptions), top 3 pinned formulas in pin order resolved
 * against the guide's own concepts (fewer shown as-is, never
 * padded/invented), and the empty states (nothing missed, no pins).
 * Plus the text/print rendering and the per-guide save/load path.
 *
 * Run: npx tsx lib/pocketCramSheet.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  compilePocketCramSheet,
  loadPinnedTitles,
  loadPocketCramSheetFromGuide,
  MAX_PINNED_FORMULAS,
  pinnedTitlesStorageKey,
  pocketCramSheetPrintHtml,
  pocketCramSheetStorageKey,
  pocketCramSheetToText,
  savePocketCramSheetToGuide,
} from "./pocketCramSheet";

const concepts = [
  { title: "Stomata", definition: "Pores that let CO2 in." },
  { title: "Light reactions", definition: "Light energy splits water and makes ATP." },
  { title: "Carbon fixation", definition: "CO2 is fixed into sugar." },
  { title: "Chlorophyll", definition: "The pigment that captures light energy." },
  { title: "Title only concept" },
];

// --- Only missed blind spots -------------------------------------------
const sheet = compilePocketCramSheet({
  guideTitle: "Photosynthesis",
  missingPoints: ["Stomata", "  Carbon fixation: where the sugar is made  ", ""],
  keyPointsCovered: ["Chlorophyll captures light"],
  concepts,
  pinnedTitles: [],
});
assert.deepEqual(
  sheet.blindSpots.map((s) => s.text),
  ["Stomata", "Carbon fixation: where the sugar is made"],
  "blind spots are exactly the missed points, trimmed, blanks dropped"
);
assert.equal(sheet.blindSpots[0].detail, "Pores that let CO2 in.", "exact concept match attaches the guide's own definition");
assert.equal(sheet.blindSpots[1].detail, "CO2 is fixed into sugar.", "title-prefixed missed point attaches the guide's own definition");
assert.equal(sheet.nothingMissed, false);
assert.ok(
  !JSON.stringify(sheet).includes("Chlorophyll captures light"),
  "covered points never appear on the sheet"
);

// A point listed as both covered and missing was not missed.
const contradiction = compilePocketCramSheet({
  missingPoints: ["Stomata", "Light reactions"],
  keyPointsCovered: [" stomata "],
  concepts,
});
assert.deepEqual(contradiction.blindSpots.map((s) => s.text), ["Light reactions"]);

// Deduped case-insensitively; a missed point naming no concept gets
// no invented detail.
const deduped = compilePocketCramSheet({
  missingPoints: ["Stomata", "STOMATA", "Why leaves look green"],
  concepts,
});
assert.deepEqual(deduped.blindSpots.map((s) => s.text), ["Stomata", "Why leaves look green"]);
assert.equal(deduped.blindSpots[1].detail, undefined, "no concept match = no detail, never invented");

// --- Top 3 pinned formulas, pin order -----------------------------------
const pinned = compilePocketCramSheet({
  missingPoints: ["Stomata"],
  concepts,
  pinnedTitles: ["Carbon fixation", "Stomata", "Light reactions", "Chlorophyll"],
});
assert.equal(MAX_PINNED_FORMULAS, 3);
assert.deepEqual(
  pinned.pinnedFormulas.map((p) => p.title),
  ["Carbon fixation", "Stomata", "Light reactions"],
  "first 3 pins only, in the order the student pinned them"
);
assert.deepEqual(
  pinned.pinnedFormulas.map((p) => p.formula),
  ["CO2 is fixed into sugar.", "Pores that let CO2 in.", "Light energy splits water and makes ATP."],
  "formulas are the guide concepts' own formulaOrDefinition text"
);

// Fewer than 3 pinned: shown as-is, never padded with unpinned concepts.
const twoPins = compilePocketCramSheet({
  missingPoints: [],
  concepts,
  pinnedTitles: ["Stomata", "Chlorophyll"],
});
assert.equal(twoPins.pinnedFormulas.length, 2, "2 pins stay 2 — no padding");

// A pin whose concept has no formula text, and a pin naming no
// concept in this guide: title-only, never an invented formula.
const titleOnly = compilePocketCramSheet({
  missingPoints: [],
  concepts,
  pinnedTitles: ["Title only concept", "Not in this guide"],
});
assert.deepEqual(titleOnly.pinnedFormulas, [
  { title: "Title only concept" },
  { title: "Not in this guide" },
]);

// Duplicate pins collapse before the top-3 cut.
const dupPins = compilePocketCramSheet({
  missingPoints: [],
  concepts,
  pinnedTitles: ["Stomata", "stomata", "Chlorophyll", "Light reactions", "Carbon fixation"],
});
assert.deepEqual(
  dupPins.pinnedFormulas.map((p) => p.title),
  ["Stomata", "Chlorophyll", "Light reactions"]
);

// --- Empty states ---------------------------------------------------------
const nothingMissed = compilePocketCramSheet({
  guideTitle: "Photosynthesis",
  missingPoints: [],
  keyPointsCovered: ["Stomata", "Chlorophyll"],
  concepts,
  pinnedTitles: ["Stomata"],
});
assert.equal(nothingMissed.nothingMissed, true, "no missed points = nothing-missed card state");
assert.deepEqual(nothingMissed.blindSpots, []);
assert.equal(nothingMissed.pinnedFormulas.length, 1, "pinned formulas still compile when nothing was missed");

const empty = compilePocketCramSheet({});
assert.equal(empty.nothingMissed, true);
assert.deepEqual(empty.pinnedFormulas, []);
assert.equal(empty.guideTitle, "Study guide");
assert.equal(compilePocketCramSheet({ missingPoints: null, pinnedTitles: null, concepts: null }).nothingMissed, true);

// --- Text + print rendering ------------------------------------------------
const text = pocketCramSheetToText(pinned);
assert.ok(text.includes("# Pocket Cram Sheet — Study guide"));
assert.ok(text.includes("- Stomata\n  Pores that let CO2 in."));
assert.ok(text.includes("- Carbon fixation: CO2 is fixed into sugar."));
assert.ok(!text.includes("Chlorophyll"), "the 4th pin is not in the download either");

const emptyText = pocketCramSheetToText(empty);
assert.ok(emptyText.includes("Nothing missed"), "empty sheet says nothing missed in plain words");
assert.ok(emptyText.includes("No pinned formulas yet"), "empty sheet says no pins in plain words");

const html = pocketCramSheetPrintHtml(
  compilePocketCramSheet({
    guideTitle: "Cells <script>alert(1)</script>",
    missingPoints: ["Stomata & pores"],
    concepts,
    pinnedTitles: ["Stomata"],
  })
);
assert.ok(html.includes("pocket-cram-sheet"), "print doc carries the scoped sheet class");
assert.ok(html.includes("break-inside:avoid"), "print CSS never splits an item across pages");
assert.ok(html.includes("font-size:19px"), "large type in print");
assert.ok(!html.includes("<script>alert(1)</script>"), "guide title is escaped in the print doc");
assert.ok(html.includes("Stomata &amp; pores"), "blind spot text is escaped");
assert.ok(pocketCramSheetPrintHtml(empty).includes("Nothing missed"));

// --- Storage: real pin store + save-to-guide path ---------------------------
const store = new Map<string, string>();
const fakeStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
};

assert.equal(pinnedTitlesStorageKey("g1"), "studysmart-pins:g1", "reads GuideSlots' real pin store key");
store.set("studysmart-pins:g1", JSON.stringify(["Stomata", "Chlorophyll", 42, ""]));
assert.deepEqual(loadPinnedTitles("g1", fakeStorage), ["Stomata", "Chlorophyll"]);
assert.deepEqual(loadPinnedTitles("nope", fakeStorage), []);
store.set("studysmart-pins:bad", "{not json");
assert.deepEqual(loadPinnedTitles("bad", fakeStorage), []);

assert.equal(
  pocketCramSheetStorageKey("g1"),
  "studysmart-guide-extras:g1:pocket-cram-sheet",
  "saves into the existing per-guide extras slot family"
);
const saved = savePocketCramSheetToGuide("g1", pinned, fakeStorage, new Date("2026-12-12T12:00:00Z"));
assert.equal(saved?.savedAt, "2026-12-12T12:00:00.000Z");
assert.deepEqual(loadPocketCramSheetFromGuide("g1", fakeStorage)?.sheet, pinned);
assert.equal(loadPocketCramSheetFromGuide("other-guide", fakeStorage), null);
store.set(pocketCramSheetStorageKey("bad"), "{not json");
assert.equal(loadPocketCramSheetFromGuide("bad", fakeStorage), null);

// --- Wiring (source-pinned, same precedent as other jobs) -------------------
const guideSlots = readFileSync(new URL("../components/GuideSlots.tsx", import.meta.url), "utf8");
assert.ok(guideSlots.includes('import { PocketCramSheetButton } from "./PocketCramSheet";'));
assert.ok(
  guideSlots.includes("missingPoints={gradeResult.missingPoints}"),
  "the Brain Dump results screen feeds the grade's missed points to the sheet"
);
const component = readFileSync(new URL("../components/PocketCramSheet.tsx", import.meta.url), "utf8");
assert.ok(component.includes("Build My Pocket Cram Sheet"));
assert.ok(component.includes("Nothing missed"), "honest nothing-missed card in the UI");
assert.ok(component.includes("break-inside:avoid"), "scoped print CSS in the component");
assert.ok(
  component.includes("There is no direct Notability upload"),
  "Notability export labelled honestly"
);

console.log("pocketCramSheet.test.ts: all assertions passed");
