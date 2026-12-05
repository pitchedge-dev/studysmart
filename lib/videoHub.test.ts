/**
 * Logic tests for Video & Research Hub pure helpers (lib/videoHub.ts):
 * the topic fallback (title resolved → summary succeeds with no typed
 * topic), the deck counter, and the YouTube URL parsing the live test
 * exercised.
 *
 * Run: npx tsc lib/videoHub.test.ts --outDir /tmp/videohub-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && NODE_PATH="$PWD/node_modules" node /tmp/videohub-test/videoHub.test.js
 * (NODE_PATH is needed because the compiled output lives in /tmp and
 *  lib/videoHub.ts imports zod from the app's node_modules.)
 * (No test runner in package.json; plain node:assert, no network, no DB.
 *  youTubeTitleFor itself is NOT tested here — it fetches oEmbed over
 *  the network; the route test below pins the rule that uses it.)
 */
import assert from "node:assert";
import {
  buildReadMoreLinks,
  deckCounterPosition,
  parseYouTubeVideoId,
  READ_MORE_DISCLAIMER,
  resolveSummaryTopic,
  resolveVideoSummaryTopic,
  validateVideoSummary,
  wikipediaArticleLink,
} from "./videoHub";

// ---------------------------------------------------------------------------
// Topic fallback — REGRESSION (live test 2026-12-04):
// a valid YouTube URL + a timestamped transcript + NO typed topic
// failed with "That video link couldn't be identified", even though
// the embed had already resolved the video's title. The resolved
// title is a real, verified topic, so it is the fallback in every
// case — transcript or not — and a typed topic is only required
// when no title can be resolved at all.
// ---------------------------------------------------------------------------

// The exact URL from the live test: CrashCourse Photosynthesis.
const CRASHCOURSE_URL = "https://www.youtube.com/watch?v=sQK3Yr4Sc_k";

assert.strictEqual(
  parseYouTubeVideoId(CRASHCOURSE_URL),
  "sQK3Yr4Sc_k",
  "the live-test URL parses to a valid 11-character video id"
);

// Title resolved, no typed topic → the title IS the topic (the bug:
// the route used to skip the title lookup whenever a transcript
// was present, so this case 400'd).
assert.strictEqual(
  resolveSummaryTopic({
    topicInput: "",
    videoTitle: "Photosynthesis | The Crash Course Biology",
  }),
  "Photosynthesis | The Crash Course Biology",
  "resolved video title is the topic fallback when no topic is typed"
);

// A typed topic always wins over the resolved title.
assert.strictEqual(
  resolveSummaryTopic({
    topicInput: "Cellular respiration",
    videoTitle: "Photosynthesis | The Crash Course Biology",
  }),
  "Cellular respiration",
  "the student's own typed topic wins over the resolved title"
);

// Nothing typed and no title resolvable → null: the caller must ask
// the student to type the topic instead of guessing one.
assert.strictEqual(
  resolveSummaryTopic({ topicInput: "", videoTitle: null }),
  null,
  "no typed topic and no resolvable title means no topic at all"
);
assert.strictEqual(
  resolveSummaryTopic({ topicInput: "   ", videoTitle: "  " }),
  null,
  "blank topic and blank title are the same as none"
);

// A non-YouTube URL has no resolvable title, so the typed topic is
// the only thing that can save it.
assert.strictEqual(
  parseYouTubeVideoId("https://example.com/some-video.mp4"),
  null,
  "a non-YouTube URL has no video id and therefore no oEmbed title"
);
assert.strictEqual(
  resolveSummaryTopic({ topicInput: "Photosynthesis", videoTitle: null }),
  "Photosynthesis",
  "with no resolvable title, a typed topic is the topic"
);

// ---------------------------------------------------------------------------
// Deck counter — REGRESSION (live test 2026-12-04):
// "N of 13" lagged one card behind after advancing, because the
// counter was derived from the queue length and Hard/Good cards
// rejoin the queue, so the queue never shrank on those marks.
// The counter is now answered + 1, clamped to the run total.
// ---------------------------------------------------------------------------

assert.strictEqual(deckCounterPosition(0, 13), 1, "first card shows 1 of 13");
assert.strictEqual(
  deckCounterPosition(1, 13),
  2,
  "after one mark (Hard or Good — the card rejoins the queue) the counter is 2 of 13, not stuck at 1"
);
assert.strictEqual(
  deckCounterPosition(2, 13),
  3,
  "after two marks the counter is 3 of 13"
);
assert.strictEqual(
  deckCounterPosition(12, 13),
  13,
  "the last card of the run shows 13 of 13"
);
assert.strictEqual(
  deckCounterPosition(15, 13),
  13,
  "recycled Hard cards coming back after a full pass never push the counter past the total"
);
assert.strictEqual(deckCounterPosition(0, 0), 0, "an empty deck shows 0");
assert.strictEqual(
  deckCounterPosition(0, 3),
  1,
  "a weak-cards review run of 3 shows 1 of 3"
);
assert.strictEqual(
  deckCounterPosition(2, 3),
  3,
  "a weak-cards review run of 3 ends at 3 of 3"
);

// ---------------------------------------------------------------------------
// Read More — REGRESSION (audit 2026-12-05): the section is headed
// "Read More" and its links are search links, not direct articles.
// Every link must say so in its own label ("Search …" / "Browse …")
// and kind, its note must describe searching that source (never
// claim the link IS a specific article), and the section disclaimer
// must say it outright.
//
// UPDATE (Dec 5, Wave 1): one exception now exists — a Wikipedia
// article resolved by /api/wiki-article from Wikipedia's own search
// API (lib/wikiArticle.ts). That link IS a direct article, and it
// says so: kind "article", label "Read: <title>". It is built by
// wikipediaArticleLink below and prepended by the hub; the search
// links built here are unchanged, and the disclaimer now says most
// links are searches and the Wikipedia one is direct when present.
// ---------------------------------------------------------------------------

assert.ok(
  READ_MORE_DISCLAIMER.includes("search"),
  "the Read More disclaimer says most links are searches"
);
assert.ok(
  READ_MORE_DISCLAIMER.includes("direct link"),
  "the Read More disclaimer says the Wikipedia article is a direct link when present"
);

// The verified direct article: kind "article", names the exact
// article, lives in Quick Overview, and never pretends to be a
// search.
const wikiLink = wikipediaArticleLink({
  title: "Photosynthesis",
  url: "https://en.wikipedia.org/wiki/Photosynthesis",
});
assert.equal(wikiLink.id, "wikipedia");
assert.equal(wikiLink.source, "Wikipedia");
assert.equal(wikiLink.kind, "article");
assert.equal(wikiLink.group, "quick");
assert.equal(wikiLink.label, "Read: Photosynthesis");
assert.equal(wikiLink.url, "https://en.wikipedia.org/wiki/Photosynthesis");
assert.ok(
  /full article, not a search page/i.test(wikiLink.note),
  "the Wikipedia link note says it is the full article, not a search"
);

for (const topic of ["Photosynthesis", "Quadratic equations", "The French Revolution"]) {
  const links = buildReadMoreLinks(topic);
  assert.ok(links.length >= 4, `Read More offers links for "${topic}"`);
  for (const link of links) {
    assert.ok(
      link.kind === "search" || link.kind === "browse",
      `${link.id} has a search/browse kind`
    );
    assert.ok(
      link.kind === "search"
        ? link.label.startsWith("Search")
        : link.label.startsWith("Browse"),
      `${link.id} label starts with "Search" or "Browse" to match its kind ("${link.label}")`
    );
    // The label names the source and the topic (or the browse
    // destination) — never a specific article title.
    assert.ok(
      !/article:/i.test(link.label),
      `${link.id} label never claims a specific article ("${link.label}")`
    );
    assert.ok(
      /search|browse/i.test(link.note),
      `${link.id} note describes searching/browsing, not a specific article ("${link.note}")`
    );
  }
}

// STEM topics get the PhET browse link; non-STEM topics do not.
assert.ok(
  buildReadMoreLinks("Photosynthesis").some((l) => l.id === "phet"),
  "a STEM topic gets the PhET browse link"
);
assert.ok(
  !buildReadMoreLinks("The French Revolution").some((l) => l.id === "phet"),
  "a non-STEM topic gets no PhET link"
);
assert.deepStrictEqual(
  buildReadMoreLinks("   "),
  [],
  "a blank topic builds no Read More links"
);

// ---------------------------------------------------------------------------
// Guardrail: the summary validator still refuses a summary with no
// topic — the fallback only ever supplies a REAL title, never a
// guessed one, so a model response without a topic stays invalid.
// ---------------------------------------------------------------------------

assert.strictEqual(
  validateVideoSummary(
    {
      topic: "",
      tldr: "One. Two. Three.",
      chapters: [],
      takeaways: ["A", "B", "C"],
      vocabulary: [],
      formulas: [],
    },
    false
  ),
  null,
  "a summary with no topic is still invalid"
);

// ---------------------------------------------------------------------------
// REGRESSION (live test 2026-12-05): transcript-only (no link, no
// typed topic) failed with "That video link couldn't be identified",
// even though the help text says the topic comes from the video
// title or the transcript. The route can genuinely derive a topic
// from a transcript, so transcript-only resolves to
// derive-from-transcript; only an unidentifiable link with no
// transcript and no typed topic is still missing.
// ---------------------------------------------------------------------------

assert.deepStrictEqual(
  resolveVideoSummaryTopic({ topicInput: "Photosynthesis", videoTitle: null, hasTranscript: true }),
  { kind: "topic", topic: "Photosynthesis" },
  "typed topic wins over everything"
);
assert.deepStrictEqual(
  resolveVideoSummaryTopic({ topicInput: "", videoTitle: "CrashCourse Photosynthesis", hasTranscript: true }),
  { kind: "topic", topic: "CrashCourse Photosynthesis" },
  "resolved video title is the topic when nothing is typed"
);
assert.deepStrictEqual(
  resolveVideoSummaryTopic({ topicInput: "", videoTitle: null, hasTranscript: true }),
  { kind: "derive-from-transcript" },
  "transcript-only derives its topic from the transcript, it does not fail"
);
assert.deepStrictEqual(
  resolveVideoSummaryTopic({ topicInput: "  ", videoTitle: null, hasTranscript: true }),
  { kind: "derive-from-transcript" },
  "a blank typed topic is the same as no typed topic"
);
assert.deepStrictEqual(
  resolveVideoSummaryTopic({ topicInput: "", videoTitle: null, hasTranscript: false }),
  { kind: "missing" },
  "unidentifiable link with no transcript and no topic is still missing"
);
assert.deepStrictEqual(
  resolveVideoSummaryTopic({ topicInput: "", videoTitle: "  ", hasTranscript: false }),
  { kind: "missing" },
  "a blank video title is no title at all"
);

console.log("videoHub.test.ts: all assertions passed");
