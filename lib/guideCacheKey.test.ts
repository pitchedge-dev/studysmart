/**
 * Tests for the guide-generation cache keys (Wave 16 Job C).
 * Run: npx tsx lib/guideCacheKey.test.ts
 * (Plain node:assert, no network.)
 */
import assert from "node:assert";
import {
  canonicalCacheText,
  canonicalTopic,
  exactCacheKeyInput,
  topicCacheKeyInput,
  topicFromText,
  topicFromTitle,
  type GuideCacheKeyFields,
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

// Wave 20 Job A — the key composition (see KEY COMPOSITION in
// lib/guideCacheKey.ts): the key INCLUDES the form settings, so a
// repeat loads from cache only for the SAME request, and a
// same-topic different-settings miss is correct by design.

/** The default form request for a typed topic: level/timing/hours
 *  blank, quiz and concepts on, Middle tier — exactly what
 *  /api/generate builds when the form is submitted untouched. */
function defaultWaterCycleFields(): GuideCacheKeyFields {
  return {
    text: canonicalCacheText("Water Cycle"),
    images: [],
    files: null,
    includeQuiz: true,
    extractConcepts: true,
    educationLevel: "",
    testTiming: "",
    studyHours: "",
    ageTier: "middle",
  };
}

// Canonical topic equivalence: a leading article on either side
// changes nothing.
assert.equal(canonicalTopic("The Water Cycle"), canonicalTopic("Water Cycle"));
assert.equal(topicFromText("The Water Cycle"), topicFromText("Water Cycle"));
assert.equal(topicFromText("The Water Cycle"), "water cycle");

// Same request -> same keys (exact and topic): a repeat of the
// identical request genuinely reuses the stored guide.
assert.equal(
  exactCacheKeyInput(defaultWaterCycleFields()),
  exactCacheKeyInput(defaultWaterCycleFields())
);
assert.equal(
  topicCacheKeyInput(defaultWaterCycleFields(), topicFromText("Water Cycle")),
  topicCacheKeyInput(defaultWaterCycleFields(), topicFromText("Water Cycle"))
);

// Different settings -> different keys: changing ANY ONE setting
// changes both the exact key and the topic key, so a different
// level/timing/hours/tier/toggle never shares a cached guide.
const settingChanges: Array<{
  label: string;
  change: (f: GuideCacheKeyFields) => void;
}> = [
  { label: "educationLevel", change: (f) => { f.educationLevel = "High School"; } },
  { label: "testTiming", change: (f) => { f.testTiming = "Tomorrow"; } },
  { label: "studyHours", change: (f) => { f.studyHours = "2 hours"; } },
  { label: "ageTier", change: (f) => { f.ageTier = "high"; } },
  { label: "includeQuiz", change: (f) => { f.includeQuiz = false; } },
  { label: "extractConcepts", change: (f) => { f.extractConcepts = false; } },
];
for (const { label, change } of settingChanges) {
  const changed = defaultWaterCycleFields();
  change(changed);
  assert.notEqual(
    exactCacheKeyInput(changed),
    exactCacheKeyInput(defaultWaterCycleFields()),
    `exact key must change when ${label} changes`
  );
  assert.notEqual(
    topicCacheKeyInput(changed, topicFromText("Water Cycle")),
    topicCacheKeyInput(defaultWaterCycleFields(), topicFromText("Water Cycle")),
    `topic key must change when ${label} changes`
  );
}

// Topic-lookup-on-miss path: the key the STORE side writes from the
// generated guide's title must equal the key the LOOKUP side builds
// from the retyped topic, for the same settings — otherwise the
// topic lookup runs on every exact miss and still finds nothing
// (the Dec 8 Wave 19 miss). This is the property the live repeat
// depends on.
const storeFields = defaultWaterCycleFields();
const lookupFields = defaultWaterCycleFields();
assert.equal(
  topicCacheKeyInput(storeFields, topicFromTitle("The Water Cycle Study Guide")),
  topicCacheKeyInput(lookupFields, topicFromText("Water Cycle"))
);

// Images/files are in the exact key but NOT in the topic key: two
// different homework photos never share an exact entry, while a
// file upload of Water Cycle notes and a typed "Water Cycle" are
// the same topic.
const withUpload = defaultWaterCycleFields();
withUpload.images = ["data:image/png;base64,abc"];
withUpload.files = [{ name: "notes.pdf" }];
assert.notEqual(
  exactCacheKeyInput(withUpload),
  exactCacheKeyInput(defaultWaterCycleFields()),
  "exact key must change when images/files change"
);
assert.equal(
  topicCacheKeyInput(withUpload, topicFromText("Water Cycle")),
  topicCacheKeyInput(defaultWaterCycleFields(), topicFromText("Water Cycle")),
  "topic key must ignore images/files"
);

// No topic -> no topic key (long notes; their topic key is written
// from the title once the guide exists).
assert.equal(topicCacheKeyInput(defaultWaterCycleFields(), null), null);

console.log("guideCacheKey.test: OK");
