import assert from "node:assert";
import { HUBS, hashForScreen, isHubScreen, parseScreenHash, screenIsolationCss } from "./hubScreens";

// Wave 111: every tool is owned by its proper section.
// Wave 117: Guides only guide-related; practice tools in Arena.
for (const a of ["practice-worksheet","brain-dump","infinite-practice"])
  assert.ok(isHubScreen("arena", a), a);
assert.ok(isHubScreen("focus", "panic-mode"));
assert.ok(isHubScreen("homework", "lab-simulator"));
assert.ok(isHubScreen("homework", "bookmarklet"));
assert.ok(isHubScreen("generate", "mega-merge"));
for (const a of ["practice-worksheet","brain-dump","panic-mode","infinite-practice","bookmarklet","lab-simulator"])
  assert.equal(isHubScreen("generate", a), false, a);
// Wave 115: Memorize is a generator toggle, Focus is its own section.
assert.equal(isHubScreen("generate", "memorize-guide"), false);
assert.equal(isHubScreen("practice", "focus-timer"), false);
const gen = HUBS.find((h) => h.section === "generate")!;
assert.deepEqual(gen.screens.map(x=>x.anchor), ["mega-merge"]);
for (const a of ["mascot-study-room","study-buddy"])
  assert.ok(isHubScreen("friends", a), a);
for (const a of ["syllabus-scanner","classroom"])
  assert.ok(isHubScreen("tasks", a), a);
for (const a of ["music-tuner","music-sight-reading","music-warmup","music-tricky-loop","music-duet"])
  assert.ok(isHubScreen("music", a), a);
assert.ok(isHubScreen("tasks", "classroom"));
for (const a of ["your-path","exam-countdown"]) assert.ok(isHubScreen("home", a), a);
// No duplicate anchors within a hub.
for (const h of HUBS) assert.equal(new Set(h.screens.map(s=>s.anchor)).size, h.screens.length, h.section);
// Hash round-trip + rejection.
assert.deepEqual(parseScreenHash(hashForScreen("music","music-tuner")), {section:"music",anchor:"music-tuner"});
assert.equal(parseScreenHash("#music/nope"), null);
assert.equal(parseScreenHash("#friends/quests"), null);
// Isolation CSS hides non-screen siblings, keeps tab bar.
const css = screenIsolationCss("brain-dump");
assert.ok(css.includes(":has(#brain-dump)"));
assert.ok(css.includes(".hub-screen-bar"));
assert.equal(screenIsolationCss("x;evil"), "");
console.log("hubScreens.test PASS");
