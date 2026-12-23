import assert from "node:assert";
import {
  autoImageUrl,
  autoImagePrompt,
  cleanTopicForImage,
  isAutoImageUrl,
  isUserCover,
  needsAutoImage,
  resolveItemImage,
} from "./autoImage";

// Deterministic + dedupe by topic
const a = autoImageUrl({ title: "The Water Cycle", subject: "Science", kind: "guide" });
const b = autoImageUrl({ title: "The Water Cycle", subject: "Science", kind: "guide" });
assert.equal(a, b, "same topic dedupes to same image");
assert.ok(isAutoImageUrl(a));
assert.ok(a.includes("width=384&height=256"), "small subtle size");
const arena = autoImageUrl({ title: "The Water Cycle", kind: "arena" });
assert.notEqual(a, arena, "arena variant differs");

// Prompt: relevant, subtle, no text
const p = autoImagePrompt({ title: "Photosynthesis", subject: "Science" });
assert.ok(p.includes("Photosynthesis") && p.includes("main subject") && p.includes("no text"));
assert.ok(autoImagePrompt({ title: "Quadratic equations", subject: "Math" }).includes("parabola"), "math scene in prompt");
assert.ok(autoImagePrompt({ title: "Photosynthesis", subject: "Science" }).includes("green leaves"), "photosynthesis scene in prompt");
assert.notEqual(
  autoImageUrl({ title: "Quadratic equations", subject: "Math" }),
  autoImageUrl({ title: "Photosynthesis", subject: "Science" }),
  "different topics get different prompt+seed"
);

// Cleaning strips quotes/URLs and caps length
assert.equal(cleanTopicForImage('a "quoted" https://x.com/y topic'), "a quoted topic");
assert.ok(cleanTopicForImage("x".repeat(200)).length <= 80);

// needsAutoImage: missing/SVG yes, AI no
assert.equal(needsAutoImage(null), true);
assert.equal(needsAutoImage("data:image/svg+xml;utf8,%3Csvg"), true);
assert.equal(needsAutoImage(a), false);
assert.ok(a.includes("&v=4"), "v4 marker");
assert.equal(needsAutoImage("https://image.pollinations.ai/prompt/old?seed=1&nologo=true"), true, "stale v1 re-derives");
assert.equal(needsAutoImage("https://image.pollinations.ai/prompt/old?seed=1&nologo=true&v=2"), true, "stale v2 (no subject scene) re-derives");
assert.equal(needsAutoImage("https://image.pollinations.ai/prompt/old?seed=1&nologo=true&v=3"), true, "stale v3 (seed collision) re-derives");

// Regression (Dec 23 preview): math card showed photosynthesis bee.
// Distinct topics must get distinct prompt AND distinct seed.
const mathUrl = autoImageUrl({ title: "Linear and Exponential Functions", subject: "Math", kind: "guide" });
const photoUrl = autoImageUrl({ title: "Photosynthesis", subject: "Science", kind: "guide" });
assert.notEqual(mathUrl, photoUrl, "math vs photosynthesis URLs differ");
const seedOf = (u: string) => new URL(u).searchParams.get("seed");
assert.notEqual(seedOf(mathUrl), seedOf(photoUrl), "math vs photosynthesis seeds differ");
assert.ok(decodeURIComponent(mathUrl).includes("exponential curve"), "math prompt has graph scene");
assert.ok(decodeURIComponent(photoUrl).includes("green leaves"), "photosynthesis prompt has leaf scene");
assert.ok(!decodeURIComponent(mathUrl).includes("leaves"), "math prompt has no photosynthesis scene");

// User cover wins; stored AI next; lazy derivation for old rows
assert.equal(isUserCover("data:image/jpeg;base64,abc"), true);
assert.equal(isUserCover("data:image/svg+xml;utf8,x"), false);
assert.equal(
  resolveItemImage({ title: "Cells", guideCover: "data:image/jpeg;base64,abc", storedCover: a }),
  "data:image/jpeg;base64,abc",
  "user-chosen cover wins"
);
assert.equal(resolveItemImage({ title: "The Water Cycle", subject: "Science", kind: "guide", storedCover: a }), a, "matching stored cover trusted");
assert.notEqual(resolveItemImage({ title: "Linear and Exponential Functions", subject: "Math", storedCover: photoUrl }), photoUrl, "wrong-topic stored cover ignored");
assert.notEqual(
  resolveItemImage({ title: "Cells", subject: "Science", storedCover: "https://image.pollinations.ai/prompt/old?seed=1" }),
  "https://image.pollinations.ai/prompt/old?seed=1",
  "stale v1 stored cover not shown"
);
const lazy = resolveItemImage({ title: "Cells", subject: "Science", storedCover: "data:image/svg+xml;utf8,x" });
assert.ok(isAutoImageUrl(lazy), "old SVG row lazily gets AI image");

console.log("autoImage.test.ts PASS");
