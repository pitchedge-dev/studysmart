import assert from "node:assert";
import {
  autoImageUrl,
  cleanTopicForImage,
  conceptForTopic,
  isAutoImageUrl,
  isCurrentAutoImageUrl,
  isRelevantArticle,
  isUserCover,
  needsAutoImage,
  resolveItemImage,
} from "./autoImage";

// v5: deterministic, dedupes by topic, versioned
const a = autoImageUrl({ title: "The Water Cycle", subject: "Science", kind: "guide" });
assert.equal(a, autoImageUrl({ title: "The Water Cycle", subject: "Science", kind: "guide" }));
assert.ok(a.startsWith("/api/cover-image?") && a.includes("v=5"), "v5 cover API URL");
assert.ok(isAutoImageUrl(a) && isCurrentAutoImageUrl(a));
assert.notEqual(a, autoImageUrl({ title: "Photosynthesis", subject: "Science" }), "different topics differ");
assert.ok(!a.includes("pollinations"), "no Pollinations in v5");

// Topic cleanup: suffixes/quotes/URLs stripped
assert.equal(cleanTopicForImage("Quadratic Equations — Study Guide"), "Quadratic Equations");
assert.equal(cleanTopicForImage('a "quoted" https://x.com/y topic'), "a quoted topic");
assert.ok(cleanTopicForImage("x".repeat(200)).length <= 80);

// Concept map fixes literal searches that sampled badly (Dec 26)
assert.equal(conceptForTopic("Quadratic Equations — Study Guide"), "Parabola");
assert.equal(conceptForTopic("Spanish Verb Conjugation"), "Spanish language");
assert.equal(conceptForTopic("Ancient Egypt"), "Giza pyramid complex");
assert.equal(conceptForTopic("Newton's Laws of Motion"), "Newton's cradle");
assert.equal(conceptForTopic("Jazz Music History"), "Louis Armstrong");
assert.equal(conceptForTopic("The French Revolution"), "French Revolution");

// Relevance gate
assert.equal(isRelevantArticle("Photosynthesis", "Photosynthesis"), true);
assert.equal(isRelevantArticle("Linear Functions", "Linear function"), true);
assert.equal(isRelevantArticle("Photosynthesis", "Bee"), false);
assert.equal(isRelevantArticle("Quadratic Equations", "Photosynthesis"), false);

// Wholesale invalidation: every Pollinations version re-derives
for (const v of ["", "&v=2", "&v=3", "&v=4"]) {
  const stale = `https://image.pollinations.ai/prompt/old?seed=1&nologo=true${v}`;
  assert.equal(needsAutoImage(stale), true, `stale ${v || "v1"} re-derives`);
  assert.equal(isCurrentAutoImageUrl(stale), false);
}
assert.equal(needsAutoImage(null), true);
assert.equal(needsAutoImage("data:image/svg+xml;utf8,%3Csvg"), true);
assert.equal(needsAutoImage(a), false);

// User cover wins; stale/wrong stored covers never shown
assert.equal(isUserCover("data:image/jpeg;base64,abc"), true);
assert.equal(isUserCover("data:image/svg+xml;utf8,x"), false);
assert.equal(
  resolveItemImage({ title: "Cells", guideCover: "data:image/jpeg;base64,abc", storedCover: a }),
  "data:image/jpeg;base64,abc",
  "user-chosen cover wins"
);
assert.equal(resolveItemImage({ title: "The Water Cycle", subject: "Science", kind: "guide", storedCover: a }), a);
const staleShown = resolveItemImage({
  title: "Linear and Exponential Functions",
  subject: "Math",
  storedCover: "https://image.pollinations.ai/prompt/photosynthesis?seed=1&v=4",
});
assert.ok(staleShown.startsWith("/api/cover-image?"), "stale v4 stored cover replaced by v5");
assert.ok(decodeURIComponent(staleShown.replace(/\+/g, " ")).includes("Linear and Exponential Functions"));

console.log("autoImage.test.ts PASS");
