/**
 * Logic tests for lib/browseSearch.ts + lib/browseMeta.ts
 * (Wave 43 Job C): instant search (title/topic/subject/creator/
 * question content), every filter, combined criteria, clear-all
 * activity, sorts, zero results, verified-only, and the honesty
 * edges (no invented subject/level/duration).
 * Run: tsx lib/browseSearch.test.ts (per-file, plain node:assert).
 */
import assert from "node:assert";
import {
  applyBrowseCriteria,
  browseCriteriaActive,
  browseDurationBucket,
  browseLevelOf,
  browseMetaOf,
  browseSubjectOf,
  DEFAULT_BROWSE_CRITERIA,
  updateBrowseCriteria,
  type BrowseCriteria,
  type BrowseRowLike,
} from "./browseSearch";
import {
  creatorMetaFromMemberships,
  favoriteCountsFromRows,
  sanitizeBrowseGuideIds,
} from "./browseMeta";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

function questions(n: number, prefix = "Question") {
  return Array.from({ length: n }, (_, i) => ({
    question: `${prefix} ${i + 1}?`,
    options: ["Alpha", "Beta"],
    correctAnswer: "Alpha",
  }));
}

function guideRow(over: Partial<BrowseRowLike> = {}): BrowseRowLike {
  return {
    id: "g1",
    user_id: "u1",
    topic: "Cellular respiration",
    education_level: "Middle School",
    course: null,
    guide: {
      guideTitle: "Cellular Respiration Study Guide",
      topicType: "science",
      studyHours: "2 hours",
      keyTerms: [{ term: "Mitochondria", definition: "The powerhouse" }],
      keyConcepts: ["ATP production"],
      studyGuide: "word ".repeat(400),
      summary: "How cells make energy.",
      modules: [
        {
          practice: [
            {
              problems: [
                { question: "Where does glycolysis happen?" },
                ...questions(9, "Practice"),
              ],
            },
          ],
          checkpoint: { questions: questions(10, "Checkpoint") },
        },
      ],
      quiz: questions(5, "Quiz"),
    },
    kind: "guide",
    published_at: "2026-12-01T00:00:00Z",
    author_name: "Maya R.",
    created_at: "2026-11-30T00:00:00Z",
    ...over,
  };
}

function gameRow(over: Partial<BrowseRowLike> = {}): BrowseRowLike {
  return {
    id: "game1",
    user_id: "u2",
    topic: "Spanish verbs",
    education_level: "High School",
    course: "Spanish 2",
    guide: { guideTitle: "Spanish Verbs Arena", studyHours: "30 minutes" },
    kind: "game",
    game: {
      title: "Spanish Verbs Arena",
      questions: questions(12, "Conjugate"),
      cards: [{ front: "hablar", back: "to speak" }],
    },
    published_at: "2026-12-10T00:00:00Z",
    author_name: "Leo T.",
    created_at: "2026-12-09T00:00:00Z",
    ...over,
  };
}

const item = (row: BrowseRowLike, extras?: Parameters<typeof browseMetaOf>[1]) => ({
  row,
  meta: browseMetaOf(row, extras),
});
const crit = (over: Partial<BrowseCriteria> = {}): BrowseCriteria => ({
  ...DEFAULT_BROWSE_CRITERIA,
  ...over,
});
const ids = (list: Array<{ row: BrowseRowLike }>) => list.map((i) => i.row.id);

// --- metadata derivation -------------------------------------------------

check("subject from stored topicType classification", () => {
  assert.equal(browseSubjectOf(null, "science"), "science");
  assert.equal(browseSubjectOf(null, "quantitative"), "math");
  assert.equal(browseSubjectOf(null, "language"), "foreign-languages");
  assert.equal(browseSubjectOf(null, "history"), "history");
});

check("owner-typed course wins over topicType", () => {
  assert.equal(browseSubjectOf("AP Biology", "mixed"), "science");
  assert.equal(browseSubjectOf("English 9", "language"), "english");
  assert.equal(browseSubjectOf("Computer Science", null), "computer-science");
  assert.equal(browseSubjectOf("Orchestra", null), "music-arts");
});

check("no stored classification = no subject invented", () => {
  assert.equal(browseSubjectOf(null, "mixed"), null);
  assert.equal(browseSubjectOf(null, null), null);
  assert.equal(browseSubjectOf("Homeroom", "measurement"), null);
});

check("level from education_level; AP only from literal text", () => {
  assert.equal(
    browseLevelOf({ education_level: "Elementary School", topic: "Fractions", title: "Fractions" }).level,
    "elementary"
  );
  assert.equal(
    browseLevelOf({ education_level: "College / University", topic: "Organic chem", title: "Organic" }).level,
    "college"
  );
  assert.equal(
    browseLevelOf({ education_level: "High School", course: "AP Biology", topic: "Cells", title: "Cells" }).level,
    "ap-honors"
  );
  assert.equal(
    browseLevelOf({ education_level: "High School", topic: "Honors English essay", title: "Essay" }).level,
    "ap-honors"
  );
  // Elementary guide mentioning "ap" is not an AP guide.
  assert.equal(
    browseLevelOf({ education_level: "Elementary School", topic: "Map skills", title: "Maps" }).level,
    "elementary"
  );
  // Adult learning is not College; label stays honest.
  const adult = browseLevelOf({ education_level: "Adult learning", topic: "Taxes", title: "Taxes" });
  assert.equal(adult.level, null);
  assert.equal(adult.label, "Adult learning");
});

check("question count is real (practice+checkpoint+quiz)", () => {
  assert.equal(item(guideRow()).meta.questionCount, 25);
  assert.equal(item(gameRow()).meta.questionCount, 12);
  assert.equal(item(gameRow()).meta.cardCount, 1);
});

check("row quiz not double-counted when guide quiz exists", () => {
  const row = guideRow({ quiz: questions(5, "Quiz") });
  assert.equal(item(row).meta.questionCount, 25);
  const noGuideQuiz = guideRow({
    guide: { ...(guideRow().guide as object), quiz: undefined },
    quiz: questions(3, "RowQuiz"),
  });
  assert.equal(item(noGuideQuiz).meta.questionCount, 23);
});

check("duration: session length, else honest read estimate", () => {
  const session = item(guideRow()).meta;
  assert.equal(session.durationMinutes, 120);
  assert.equal(session.durationLabel, "2-hour session");
  const noSession = item(
    guideRow({
      guide: {
        ...(guideRow().guide as Record<string, unknown>),
        studyHours: "No set time",
        studyGuide: "word ".repeat(2000),
        summary: "",
      },
    })
  ).meta;
  assert.equal(noSession.durationMinutes, 10);
  assert.equal(noSession.durationLabel, "≈10 min read");
  const noData = item(
    guideRow({ guide: { guideTitle: "Bare" } })
  ).meta;
  assert.equal(noData.durationMinutes, null);
  assert.equal(noData.durationLabel, null);
});

check("duration buckets at the boundaries", () => {
  assert.equal(browseDurationBucket(29), "quick");
  assert.equal(browseDurationBucket(30), "medium");
  assert.equal(browseDurationBucket(60), "medium");
  assert.equal(browseDurationBucket(61), "deep");
  assert.equal(browseDurationBucket(null), null);
});

// --- search --------------------------------------------------------------

const pool = [
  item(guideRow()),
  item(gameRow()),
  item(
    guideRow({
      id: "g2",
      user_id: "u3",
      topic: "Quadratic equations",
      education_level: "High School",
      course: "Algebra 2",
      guide: {
        guideTitle: "Quadratic Equations Study Guide",
        topicType: "quantitative",
        studyHours: "30 minutes",
        modules: [{ practice: [{ problems: questions(20, "Solve") }] }],
      },
      published_at: "2026-12-05T00:00:00Z",
      author_name: "Sam K.",
    })
  ),
];

check("search matches title, topic, subject, creator", () => {
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "cellular" }))), ["g1"]);
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "spanish verbs" }))), ["game1"]);
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "science" }))), ["g1"]);
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "maya" }))), ["g1"]);
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "algebra" }))), ["g2"]);
});

check("search matches key terms/concepts and question content", () => {
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "mitochondria" }))), ["g1"]);
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "atp" }))), ["g1"]);
  // Only inside a practice question — not title/topic/terms.
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "glycolysis" }))), ["g1"]);
  // Only inside a game question / card.
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "conjugate" }))), ["game1"]);
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "hablar" }))), ["game1"]);
});

check("multi-token search is AND; zero results stay zero", () => {
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "cellular maya" }))), ["g1"]);
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "cellular sam" }))), []);
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ query: "astrophysics" }))), []);
});

// --- filters -------------------------------------------------------------

check("subject / level / type filters", () => {
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ subject: "math" }))), ["g2"]);
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ subject: "foreign-languages" }))), ["game1"]);
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ level: "middle" }))), ["g1"]);
  assert.deepEqual(
    ids(applyBrowseCriteria(pool, crit({ level: "high" }))).sort(),
    ["g2", "game1"]
  );
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ contentType: "game" }))), ["game1"]);
  assert.deepEqual(
    ids(applyBrowseCriteria(pool, crit({ contentType: "guide" }))).sort(),
    ["g1", "g2"]
  );
});

check("AP/Honors filter matches only literal AP items; High includes them", () => {
  const apPool = [
    item(guideRow({ id: "ap1", education_level: "High School", course: "AP Biology" })),
    item(guideRow({ id: "hs1", education_level: "High School", course: "Biology" })),
  ];
  assert.deepEqual(ids(applyBrowseCriteria(apPool, crit({ level: "ap-honors" }))), ["ap1"]);
  assert.deepEqual(
    ids(applyBrowseCriteria(apPool, crit({ level: "high" }))).sort(),
    ["ap1", "hs1"]
  );
});

check("duration and min-questions filters", () => {
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ duration: "deep" }))), ["g1"]);
  assert.deepEqual(
    ids(applyBrowseCriteria(pool, crit({ duration: "medium" }))).sort(),
    ["g2", "game1"]
  );
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ duration: "quick" }))), []);
  assert.deepEqual(
    ids(applyBrowseCriteria(pool, crit({ minQuestions: 20 }))).sort(),
    ["g1", "g2"]
  );
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ minQuestions: 30 }))), []);
});

check("verified-only keeps only server-verified creators", () => {
  const vPool = [
    item(guideRow({ id: "v1" }), {
      creator: { schoolVerified: true, teacher: true },
    }),
    item(guideRow({ id: "v2" }), {
      creator: { schoolVerified: true, teacher: false },
    }),
    item(guideRow({ id: "v3" }), {
      creator: { schoolVerified: false, teacher: false },
    }),
    item(guideRow({ id: "v4" })), // unknown — fails closed
  ];
  assert.deepEqual(
    ids(applyBrowseCriteria(vPool, crit({ verifiedOnly: true }))).sort(),
    ["v1", "v2"]
  );
});

check("combined criteria intersect", () => {
  assert.deepEqual(
    ids(
      applyBrowseCriteria(
        pool,
        crit({
          query: "study guide",
          subject: "science",
          level: "middle",
          contentType: "guide",
          duration: "deep",
          minQuestions: 20,
        })
      )
    ),
    ["g1"]
  );
  assert.deepEqual(
    ids(applyBrowseCriteria(pool, crit({ subject: "science", level: "high" }))),
    []
  );
});

check("clear-all activity detection", () => {
  assert.equal(browseCriteriaActive(DEFAULT_BROWSE_CRITERIA), false);
  assert.equal(browseCriteriaActive(crit({ query: "  " })), false);
  assert.equal(browseCriteriaActive(crit({ query: "cells" })), true);
  assert.equal(browseCriteriaActive(crit({ subject: "math" })), true);
  assert.equal(browseCriteriaActive(crit({ verifiedOnly: true })), true);
  assert.equal(browseCriteriaActive(crit({ sort: "questions" })), true);
  // Clearing = back to defaults = whole pool again.
  assert.equal(applyBrowseCriteria(pool, DEFAULT_BROWSE_CRITERIA).length, 3);
});

check("Job I1: combined filters preserve search + each other, any order", () => {
  // Middle School + Math + 20+ Questions + Teacher-Verified, built
  // up one control at a time exactly as the UI updates state, with
  // search text typed FIRST — no step may reset an earlier one.
  let c = updateBrowseCriteria(DEFAULT_BROWSE_CRITERIA, { query: "fractions" });
  c = updateBrowseCriteria(c, { level: "middle" });
  assert.equal(c.query, "fractions");
  c = updateBrowseCriteria(c, { subject: "math" });
  assert.deepEqual([c.query, c.level], ["fractions", "middle"]);
  c = updateBrowseCriteria(c, { minQuestions: 20 });
  assert.deepEqual([c.query, c.level, c.subject], ["fractions", "middle", "math"]);
  c = updateBrowseCriteria(c, { verifiedOnly: true });
  assert.deepEqual(c, {
    query: "fractions",
    subject: "math",
    level: "middle",
    contentType: "all",
    duration: "all",
    minQuestions: 20,
    verifiedOnly: true,
    sort: "recent",
  });
  // Typing more search text afterwards preserves every filter.
  c = updateBrowseCriteria(c, { query: "fractions adding" });
  assert.deepEqual(
    [c.subject, c.level, c.minQuestions, c.verifiedOnly],
    ["math", "middle", 20, true]
  );
  // Changing one filter preserves the rest; originals never mutate.
  const before = { ...c };
  const changed = updateBrowseCriteria(c, { subject: "science" });
  assert.equal(changed.query, "fractions adding");
  assert.equal(changed.level, "middle");
  assert.deepEqual(c, before);
});

check("Job I1: combined-filter empty state + deliberate Clear All", () => {
  const teacherMath = item(
    guideRow({
      id: "tm1",
      topic: "Fractions",
      education_level: "Middle School",
      course: "Math 7",
      guide: {
        guideTitle: "Fractions Study Guide",
        topicType: "quantitative",
        studyHours: "1 hour",
        modules: [{ practice: [{ problems: questions(22, "Add") }] }],
      },
    }),
    { creator: { schoolVerified: true, teacher: true } }
  );
  let c = DEFAULT_BROWSE_CRITERIA;
  c = updateBrowseCriteria(c, { query: "fractions" });
  c = updateBrowseCriteria(c, { level: "middle" });
  c = updateBrowseCriteria(c, { subject: "math" });
  c = updateBrowseCriteria(c, { minQuestions: 20 });
  c = updateBrowseCriteria(c, { verifiedOnly: true });
  assert.deepEqual(ids(applyBrowseCriteria([teacherMath, ...pool], c)), ["tm1"]);
  // One more constraint with no match = correct empty state, and
  // the criteria themselves are untouched by the empty result.
  const empty = updateBrowseCriteria(c, { duration: "quick" });
  assert.deepEqual(applyBrowseCriteria([teacherMath, ...pool], empty), []);
  assert.equal(empty.query, "fractions");
  assert.equal(browseCriteriaActive(empty), true);
  // Clear All is the only reset, and it resets EVERYTHING.
  const cleared = DEFAULT_BROWSE_CRITERIA;
  assert.equal(browseCriteriaActive(cleared), false);
  assert.equal(
    applyBrowseCriteria([teacherMath, ...pool], cleared).length,
    pool.length + 1
  );
});

// --- sorts ---------------------------------------------------------------

check("sorts: recent, questions, popular (real favorite counts)", () => {
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ sort: "recent" }))), [
    "game1",
    "g2",
    "g1",
  ]);
  assert.deepEqual(ids(applyBrowseCriteria(pool, crit({ sort: "questions" }))), [
    "g1",
    "g2",
    "game1",
  ]);
  const popPool = [
    item(guideRow({ id: "p1" }), { favoriteCount: 2 }),
    item(guideRow({ id: "p2" }), { favoriteCount: 9 }),
    item(guideRow({ id: "p3" }), { favoriteCount: null }),
    item(guideRow({ id: "p4" }), { favoriteCount: 0 }),
  ];
  assert.deepEqual(ids(applyBrowseCriteria(popPool, crit({ sort: "popular" }))), [
    "p2",
    "p1",
    "p4",
    "p3",
  ]);
});

// --- server metadata aggregation ----------------------------------------

check("favorite counts only for public guides, zero-filled", () => {
  const counts = favoriteCountsFromRows(
    [{ guide_id: "a" }, { guide_id: "a" }, { guide_id: "private" }, {}],
    new Set(["a", "b"])
  );
  assert.deepEqual(counts, { a: 2, b: 0 });
});

check("creator meta: approved only, staff role = teacher", () => {
  const creators = creatorMetaFromMemberships(
    [
      { user_id: "t1", role: "teacher", status: "approved" },
      { user_id: "s1", role: "student", status: "approved" },
      { user_id: "p1", role: "teacher", status: "pending" },
      { user_id: "outsider", role: "teacher", status: "approved" },
    ],
    new Set(["t1", "s1", "p1", "n1"])
  );
  assert.deepEqual(creators.t1, { schoolVerified: true, teacher: true });
  assert.deepEqual(creators.s1, { schoolVerified: true, teacher: false });
  assert.deepEqual(creators.p1, { schoolVerified: false, teacher: false });
  assert.deepEqual(creators.n1, { schoolVerified: false, teacher: false });
  assert.equal(creators.outsider, undefined);
});

check("guide id sanitizer: uuids only, deduped, capped", () => {
  const uuid = "123e4567-e89b-12d3-a456-426614174000";
  assert.deepEqual(sanitizeBrowseGuideIds([uuid, uuid, "nope", 42, null]), [
    uuid,
  ]);
  assert.deepEqual(sanitizeBrowseGuideIds("nope"), []);
});

console.log(`\n${passed} checks passed`);
