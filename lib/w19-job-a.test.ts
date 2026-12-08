/**
 * Tests for Wave 19 Job A (Dec 8 2026) — the three combined
 * re-test failures at e7d520d.
 *
 *  (1) Class codes: teachers see the SCHOOL's codes, not just
 *      their own (classCodeListScope).
 *  (2) Cache: a repeat topic loads from cache — the "Water Cycle"
 *      miss, reproduced at key level (title article + shared
 *      topic-key builder + per-service TTL).
 *  (3) Counts: one canonical total everywhere, and growth after
 *      first render is named, never silent.
 *
 * Run: npx tsx lib/w19-job-a.test.ts
 * (Plain node:assert, no network, no live database.)
 */
import assert from "node:assert";
import { classCodeListScope } from "./classCodesServer";
import {
  canonicalTopic,
  topicCacheKeyInput,
  topicFromText,
  topicFromTitle,
  type GuideCacheKeyFields,
} from "./guideCacheKey";
import { cacheTtlMsForService } from "./ai/cache";
import {
  countGuideQuestions,
  describeQuestionGrowth,
  guideQuestionTotal,
  type QuestionBreakdown,
} from "./questionCount";

// ---------------------------------------------------------------------------
// (1) School-wide class-code listing
// ---------------------------------------------------------------------------

assert.equal(
  classCodeListScope("teacher"),
  "school",
  "a teacher sees the whole school's codes, not just their own"
);
assert.equal(
  classCodeListScope("school_admin"),
  "school",
  "a school_admin sees the whole school's codes"
);
assert.equal(
  classCodeListScope("student"),
  "own",
  "any other role defaults to its own codes (students are 403'd before this)"
);

// ---------------------------------------------------------------------------
// (2) Cache — the Dec 8 "Water Cycle" miss, reproduced at key level
// ---------------------------------------------------------------------------

// The title carries its article; the retyped topic does not —
// both must canonicalise to the same topic.
assert.equal(topicFromTitle("The Water Cycle Study Guide"), "water cycle");
assert.equal(topicFromText("Water Cycle"), "water cycle");
assert.equal(
  canonicalTopic("The Water Cycle Study Guide"),
  canonicalTopic("Water Cycle"),
  "title and retype of the same topic must agree"
);
assert.equal(topicFromTitle("A Tale of Two Cities Study Guide"), "tale of two cities");
assert.equal(topicFromText("An Introduction to Biology"), "introduction to biology");

// The exact Dec 8 sequence: B's first guide came from a .txt file
// upload (long notes text), stored under its title's topic; the
// repeat was the typed topic "Water Cycle". The store-side topic
// key and the lookup-side topic key must be IDENTICAL strings —
// before this wave they differed ("the water cycle" vs
// "water cycle", and the lookup was skipped outright when the
// request was the topic).
const uploadKeyFields: GuideCacheKeyFields = {
  text: "--- From file: water-cycle.txt ---\nthe water cycle has four main stages: evaporation, condensation, precipitation, collection. evaporation is when water turns into vapour. ".repeat(
    4
  ),
  images: [],
  files: null,
  includeQuiz: true,
  extractConcepts: true,
  educationLevel: "",
  testTiming: "",
  studyHours: "",
  ageTier: "middle",
};
const storedTopicKey = topicCacheKeyInput(
  uploadKeyFields,
  topicFromTitle("The Water Cycle Study Guide")
);
const repeatKeyFields: GuideCacheKeyFields = {
  ...uploadKeyFields,
  text: "water cycle",
};
const lookupTopicKey = topicCacheKeyInput(
  repeatKeyFields,
  topicFromText("Water Cycle")
);
assert.ok(storedTopicKey, "the upload stores a topic key");
assert.ok(lookupTopicKey, "the typed repeat looks a topic key up");
assert.equal(
  lookupTopicKey,
  storedTopicKey,
  "repeat topic must hit the stored topic key"
);

// The topic key carries the toggles/tier but NOT images/files —
// otherwise an upload-derived guide could never be found by a
// typed repeat (and vice versa).
const parsedTopicKey = JSON.parse(storedTopicKey as string) as Record<
  string,
  unknown
>;
assert.equal("images" in parsedTopicKey, false, "topic key has no images");
assert.equal("files" in parsedTopicKey, false, "topic key has no files");
assert.equal(parsedTopicKey.ageTier, "middle", "topic key keeps the tier");
assert.equal(parsedTopicKey.includeQuiz, true, "topic key keeps the toggles");

// A different tier never shares the topic key.
const otherTierKey = topicCacheKeyInput(
  { ...repeatKeyFields, ageTier: "high" },
  topicFromText("Water Cycle")
);
assert.notEqual(lookupTopicKey, otherTierKey);

// No topic (long notes) → no topic key.
assert.equal(topicCacheKeyInput(uploadKeyFields, null), null);

// The guide cache outlives a school day: a repeat hours or days
// later must still hit. (The 1-hour TTL was the second reason the
// Dec 8 repeat missed — the guide it repeated was generated the
// day before.)
assert.equal(
  cacheTtlMsForService("guide-generation"),
  7 * 24 * 60 * 60 * 1000,
  "guide-generation cache lives 7 days"
);
assert.equal(
  cacheTtlMsForService("tutor-chat"),
  60 * 60 * 1000,
  "other services keep the 1-hour default"
);
assert.equal(
  cacheTtlMsForService("no-such-service"),
  60 * 60 * 1000,
  "an unknown service falls back to the 1-hour default"
);

// ---------------------------------------------------------------------------
// (3) One canonical question total, and named growth
// ---------------------------------------------------------------------------

// A guide with every section: the canonical total is the sum of
// all of them — practice + checkpoint + quiz + final review +
// curveballs. The old ad-hoc sums left final review and/or
// curveballs out (and counted raw lengths), which is how one page
// showed 21, 26 and 35 for the same guide.
const solarSystem = {
  modules: [
    {
      practice: [
        { problems: [{ question: "Q1" }, { question: "Q2" }, { question: "" }] },
        { problems: [{ question: "Q3" }] },
      ],
      checkpoint: { questions: [{ question: "C1" }, { question: "C2" }] },
    },
    {
      practice: [{ problems: [{ question: "Q4" }] }],
    },
  ],
  quiz: [{ question: "Z1" }, { question: "Z2" }],
  finalReview: { questions: [{ question: "F1" }] },
  curveballQuestions: [{ question: "B1" }, { question: "B2" }],
};
const breakdown = countGuideQuestions(solarSystem);
// The empty-question problem does NOT count (raw .length would
// have counted it — one more way the old sums disagreed).
assert.equal(breakdown.practice, 4, "empty problems do not count");
assert.equal(breakdown.moduleQuiz, 2);
assert.equal(breakdown.quiz, 2);
assert.equal(breakdown.finalReview, 1);
assert.equal(breakdown.curveball, 2);
assert.equal(breakdown.total, 11);
assert.equal(guideQuestionTotal(solarSystem), 11);

// The Dec 8 Solar System shape: 21 at first render (practice +
// checkpoint + quiz + curveballs, no final review yet), 26 once
// the finishing sections land (+5 final-review questions).
const before: QuestionBreakdown = {
  practice: 14,
  moduleQuiz: 0,
  quiz: 5,
  finalReview: 0,
  curveball: 2,
  total: 21,
};
const after: QuestionBreakdown = { ...before, finalReview: 5, total: 26 };
assert.equal(guideQuestionTotal({ ...solarSystem, finalReview: { questions: [] } }), 10);
assert.equal(
  describeQuestionGrowth(before, after),
  "+5 final-review questions",
  "enrichment growth is named, never silent"
);
assert.equal(describeQuestionGrowth(before, before), null, "no growth, no note");
assert.equal(
  describeQuestionGrowth(before, { ...before, practice: 17, total: 24 }),
  "+3 practice questions",
  "top-up growth is named too"
);
assert.equal(
  describeQuestionGrowth(before, {
    practice: 15,
    moduleQuiz: 1,
    quiz: 5,
    finalReview: 5,
    curveball: 2,
    total: 28,
  }),
  "+1 practice questions, +1 checkpoint questions, +5 final-review questions",
  "growth across sections is listed in full"
);

console.log("w19-job-a.test: OK");
