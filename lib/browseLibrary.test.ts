/**
 * Wave 64 — Browse public library logic tests.
 * Run: tsx lib/browseLibrary.test.ts (per-file, plain node:assert).
 */
import assert from "node:assert";
import {
  findPersonalInfo,
  publicCoverPath,
  publicGuideDescription,
  publicGuideFaqs,
  publishQualityGate,
  relatedPublicGuides,
  subjectShelves,
  type PublicRowLike,
} from "./browseLibrary";
import { browseSlug, idFromBrowseSlug } from "./seo";
import { browseSubjectOf } from "./browseSearch";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

const ID = "123e4567-e89b-12d3-a456-426614174000";
function guideRow(patch: Partial<PublicRowLike> = {}): PublicRowLike {
  return {
    id: ID,
    user_id: "owner-1",
    topic: "Photosynthesis",
    education_level: "Middle School",
    course: null,
    kind: "guide",
    published_at: "2026-12-20T00:00:00Z",
    author_name: "Aarav K.",
    created_at: "2026-12-20T00:00:00Z",
    subject_tag: "Science",
    cover_image_url: "/api/cover-image?title=Photosynthesis&v=5&subject=Science&kind=guide",
    guide: {
      guideTitle: "Photosynthesis Study Guide",
      summary:
        "Photosynthesis is how plants turn sunlight, water and carbon dioxide into glucose and oxygen, storing light energy as chemical energy.",
      studyGuide: "x".repeat(500),
      keyTerms: [{ term: "Chlorophyll", definition: "The green pigment that absorbs light." }],
      keyConcepts: ["Light reactions"],
      modules: [
        { title: "Light reactions" },
        { title: "Calvin cycle" },
      ],
      quiz: Array.from({ length: 12 }, (_, i) => ({ question: `Q${i + 1}?` })),
      faq: [{ question: "Where does photosynthesis happen?", answer: "In chloroplasts." }],
    },
    ...patch,
  };
}

/* Slug round-trip (stable SEO URL scheme) */
check("browse slug is descriptive and round-trips the id", () => {
  const slug = browseSlug("Photosynthesis Study Guide", ID);
  assert.equal(slug, `photosynthesis-study-guide--${ID}`);
  assert.equal(idFromBrowseSlug(slug), ID);
  assert.equal(idFromBrowseSlug("no-id-here"), null);
  assert.equal(idFromBrowseSlug("x--not-a-uuid"), null);
});

/* Subject mapping from backfilled subject_tag values */
check("subject_tag values map to browse subjects", () => {
  assert.equal(browseSubjectOf("Science"), "science");
  assert.equal(browseSubjectOf("Math"), "math");
  assert.equal(browseSubjectOf("History & Social Studies"), "history");
  assert.equal(browseSubjectOf("English & Literature"), "english");
  assert.equal(browseSubjectOf("Foreign Languages"), "foreign-languages");
  assert.equal(browseSubjectOf("Computer Science"), "computer-science");
  assert.equal(browseSubjectOf("Music & Arts"), "music-arts");
  assert.equal(browseSubjectOf("Test Prep / SSAT"), "test-prep");
  assert.equal(browseSubjectOf(null), null);
});

/* Quality gate */
check("complete guide passes the publish gate", () => {
  assert.deepEqual(publishQualityGate(guideRow()), { ok: true, reasons: [] });
});

check("thin guide is blocked with reasons", () => {
  const row = guideRow({
    guide: { guideTitle: "Cells Study Guide", summary: "Short.", modules: [], quiz: [{ question: "Q?" }] },
  });
  const gate = publishQualityGate(row);
  assert.equal(gate.ok, false);
  assert.ok(gate.reasons.some((r) => r.includes("practice questions")));
  assert.ok(gate.reasons.some((r) => r.includes("too thin")));
});

check("pasted-notes topic is blocked", () => {
  const row = guideRow({ topic: "Unit 3 notes ".repeat(40) });
  const gate = publishQualityGate(row);
  assert.equal(gate.ok, false);
  assert.ok(gate.reasons.some((r) => r.includes("pasted notes")));
});

check("personal info blocks publishing", () => {
  for (const bad of [
    "Email me at kid@example.com for answers",
    "Call 555-123-4567 after school",
    "I live at 30 Cherry Brook Rd in Weston",
    "my password is hunter2",
  ]) {
    const row = guideRow();
    (row.guide as Record<string, unknown>).summary = `${bad}. ${"Study content. ".repeat(20)}`;
    const gate = publishQualityGate(row);
    assert.equal(gate.ok, false, bad);
    assert.ok(gate.reasons.some((r) => r.includes("personal information")), bad);
  }
  assert.equal(findPersonalInfo("The mitochondria is the powerhouse of the cell."), null);
  assert.equal(findPersonalInfo("In 1776 the Declaration was signed."), null);
});

check("game gate uses game question floor", () => {
  const few = publishQualityGate({
    topic: "Fractions", kind: "game", guide: {},
    game: { questions: [{ question: "Q?" }] },
  });
  assert.equal(few.ok, false);
  const enough = publishQualityGate({
    topic: "Fractions", kind: "game", guide: {},
    game: { questions: Array.from({ length: 10 }, () => ({ question: "Q?" })) },
  });
  assert.equal(enough.ok, true);
});

/* Covers */
check("cover path: v5 stored wins, stale re-derives, data URL never public", () => {
  assert.ok(publicCoverPath(guideRow()).startsWith("/api/cover-image?title=Photosynthesis"));
  const stale = guideRow({ cover_image_url: "https://image.pollinations.ai/prompt/x" });
  assert.ok(publicCoverPath(stale).startsWith("/api/cover-image?"));
  const uploaded = guideRow({ cover_image_url: "data:image/jpeg;base64,abc" });
  assert.ok(publicCoverPath(uploaded).startsWith("/api/cover-image?"));
  const https = guideRow({ cover_image_url: "https://example.com/cover.jpg" });
  assert.equal(publicCoverPath(https), "https://example.com/cover.jpg");
});

/* SEO copy */
check("description uses real summary, capped at 160", () => {
  const d = publicGuideDescription(guideRow());
  assert.ok(d.startsWith("Photosynthesis is how plants"));
  assert.ok(d.length <= 160);
  const noSummary = guideRow();
  (noSummary.guide as Record<string, unknown>).summary = "";
  const fb = publicGuideDescription(noSummary);
  assert.ok(fb.includes("Photosynthesis"));
  assert.ok(fb.includes("12 practice questions"));
});

check("faqs: guide's own first, then honest factual ones", () => {
  const faqs = publicGuideFaqs(guideRow());
  assert.equal(faqs[0].q, "Where does photosynthesis happen?");
  assert.ok(faqs.some((f) => f.a.includes("Light reactions")));
  assert.ok(faqs.some((f) => f.a.includes("12 practice questions")));
  assert.ok(faqs.length <= 6);
});

/* Related + shelves */
check("related: same subject first, excludes self", () => {
  const self = guideRow();
  const sameSubject = guideRow({ id: "a".repeat(8) + "-e89b-12d3-a456-426614174001", topic: "Cells" });
  const otherSubject = guideRow({
    id: "b".repeat(8) + "-e89b-12d3-a456-426614174002",
    topic: "Algebra", subject_tag: "Math",
  });
  const related = relatedPublicGuides(self, [self, otherSubject, sameSubject]);
  assert.deepEqual(related.map((r) => r.topic), ["Cells", "Algebra"]);
});

check("shelves group by subject_tag, untagged honest", () => {
  const rows = [
    guideRow(),
    guideRow({ id: "c".repeat(8) + "-e89b-12d3-a456-426614174003", subject_tag: "Math" }),
    guideRow({ id: "d".repeat(8) + "-e89b-12d3-a456-426614174004", subject_tag: null }),
  ];
  const shelves = subjectShelves(rows);
  assert.deepEqual(
    shelves.map((s) => s.subject).sort(),
    ["Math", "More subjects", "Science"]
  );
});

console.log(`\nbrowseLibrary: ${passed} checks passed`);
