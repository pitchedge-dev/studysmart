import assert from "node:assert";
import { HUBS, hashForScreen, isHubScreen, parseScreenHash, screenIsolationCss } from "./hubScreens";

// Wave 111: every tool is owned by its proper section.
for (const a of ["lab-simulator","mega-merge","bookmarklet","memorize-guide"])
  assert.ok(isHubScreen("generate", a), a);
for (const a of ["practice-worksheet","brain-dump","panic-mode","focus-timer","infinite-practice"])
  assert.ok(isHubScreen("practice", a), a);
for (const a of ["mascot-study-room","study-buddy"])
  assert.ok(isHubScreen("friends", a), a);
for (const a of ["syllabus-scanner","your-path","exam-countdown","classroom"])
  assert.ok(isHubScreen("tasks", a), a);
for (const a of ["music-tuner","music-sight-reading","music-warmup","music-tricky-loop","music-duet"])
  assert.ok(isHubScreen("music", a), a);
assert.ok(isHubScreen("tasks", "classroom"));
// No duplicate anchors within a hub.
for (const h of HUBS) assert.equal(new Set(h.screens.map(s=>s.anchor)).size, h.screens.length, h.section);
// Hash round-trip + rejection.
assert.deepEqual(parseScreenHash(hashForScreen("music","music-tuner")), {section:"music",anchor:"music-tuner"});
assert.equal(parseScreenHash("#music/nope"), null);
assert.equal(parseScreenHash("#friends/quests"), null);
// Isolation CSS hides non-screen siblings, keeps tab bar.
const css = screenIsolationCss("focus-timer");
assert.ok(css.includes(":has(#focus-timer)"));
assert.ok(css.includes(".hub-screen-bar"));
assert.equal(screenIsolationCss("x;evil"), "");
console.log("hubScreens.test PASS");
