import assert from "node:assert/strict";
import { INSTRUMENT_CATALOG, MUSIC_LEVELS, instrumentPage, searchInstruments } from "./musicCatalog";
assert.ok(INSTRUMENT_CATALOG.length >= 60, "unlimited-feel catalogue");
assert.equal(new Set(INSTRUMENT_CATALOG.map((i) => i.name)).size, INSTRUMENT_CATALOG.length);
assert.equal(searchInstruments("cello")[0].name, "Cello");
assert.equal(searchInstruments("sax")[0].name.includes("Saxophone"), true);
assert.ok(searchInstruments("brass").length >= 5);
assert.equal(searchInstruments("zzzz").length, 0);
for (const inst of INSTRUMENT_CATALOG) for (const l of MUSIC_LEVELS) {
  const page = instrumentPage(inst, l.id);
  assert.ok(page.fingering && page.mouth && page.hands && page.daily.length >= 3, `${inst.name}/${l.id}`);
}
console.log("musicCatalog ok", INSTRUMENT_CATALOG.length);
