import assert from "node:assert";
import { prepareForSpeech, splitSpeechChunks, pauseAfterMs } from "./speechText";
assert.equal(prepareForSpeech("**Growth** is 50% vs. last year, e.g. $5 = 2 x 3"), "Growth is 50 percent versus last year, for example, 5 dollars equals 2 times 3");
assert.deepEqual(splitSpeechChunks("Wait — really? Yes! Plants make food. Then they grow."), ["Wait — really?", "Yes!", "Plants make food.", "Then they grow."]);
assert.ok(splitSpeechChunks("One very long sentence, " + "with clause after clause, ".repeat(12) + "that keeps going.").every((c) => c.length <= 200));
assert.ok(pauseAfterMs("Really?") > pauseAfterMs("Done."));
assert.ok(pauseAfterMs("Done.") > pauseAfterMs("and then,"));
assert.deepEqual(splitSpeechChunks(""), []);
console.log("speechText pass");
