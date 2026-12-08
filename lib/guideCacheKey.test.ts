/**
 * Tests for the guide-generation cache keys (Wave 16 Job C).
 * Run: npx tsx lib/guideCacheKey.test.ts
 * (Plain node:assert, no network.)
 */
import assert from "node:assert";
import {
  canonicalCacheText,
  topicFromText,
  topicFromTitle,
} from "./guideCacheKey";

// Same notes re-uploaded under a different filename hash the same:
// the `--- From file: ... ---` wrapper line is stripped.
assert.equal(
  canonicalCacheText(
    "--- From file: notes.txt ---\nThe French Revolution began in 1789."
  ),
  canonicalCacheText(
    "--- From file: given-resources-test.txt ---\nThe French Revolution began in 1789."
  )
);

// Case and whitespace do not change the key.
assert.equal(
  canonicalCacheText("  French   Revolution\nbegan in 1789. "),
  "french revolution began in 1789."
);

// A short retyped topic resolves to its topic key.
assert.equal(topicFromText("French Revolution"), "french revolution");
assert.equal(topicFromText("  French Revolution Study Guide "), "french revolution");

// Long notes are not a topic — their topic key comes from the title.
assert.equal(
  topicFromText("The French Revolution began in 1789. ".repeat(20)),
  null
);

// The title of a generated guide gives its topic key.
assert.equal(
  topicFromTitle("French Revolution Study Guide"),
  "french revolution"
);
assert.equal(topicFromTitle(""), null);

// Wave 19 Job A: the title carries its article — "The Water
// Cycle Study Guide" must give the same topic as the retyped
// "Water Cycle", or the stored topic key and the lookup key never
// match (Dec 8 live miss).
assert.equal(topicFromTitle("The Water Cycle Study Guide"), "water cycle");
assert.equal(topicFromText("Water Cycle"), "water cycle");
assert.equal(topicFromTitle("A Brief History of Time Study Guide"), "brief history of time");
assert.equal(topicFromText("An Introduction to Biology"), "introduction to biology");

console.log("guideCacheKey.test: OK");
