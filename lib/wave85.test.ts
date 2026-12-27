import assert from "node:assert/strict";
import { normalizeRelevelLevel, relevelPrompt } from "./relevel";
import { isPassAndPlay, livesApply, nextPlayerIndex, passPrompt, turnsEach } from "./passAndPlay";
// Slider levels are distinct prompts, ELI5 keeps facts, professor = 1.2x.
assert.equal(normalizeRelevelLevel("eli5"), "eli5");
assert.equal(normalizeRelevelLevel("bogus"), "professor");
assert.match(relevelPrompt("eli5"), /simple everyday words/);
assert.match(relevelPrompt("eli5"), /keep every fact/);
assert.match(relevelPrompt("professor"), /1\.2x above-test/);
assert.notEqual(relevelPrompt("eli5"), relevelPrompt("professor"));
// Pass-and-play alternates, prompts the pass, lives don't cut turns.
assert.equal(isPassAndPlay("2 Player Local"), true);
assert.equal(livesApply("2 Player Local"), false);
assert.equal(livesApply("1 Player"), true);
assert.equal(nextPlayerIndex(0, 2), 1);
assert.equal(nextPlayerIndex(1, 2), 0);
assert.match(passPrompt(0, 2), /Player 2/);
assert.deepEqual(turnsEach(10), [5, 5]);
console.log("wave85 tests passed");
