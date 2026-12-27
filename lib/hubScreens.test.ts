import assert from "node:assert";
import { HUBS, hashForScreen, isHubScreen, parseScreenHash, screenIsolationCss } from "./hubScreens";

// Every nav anchor tool is a screen in exactly its hub.
for (const a of ["syllabus-scanner","lab-simulator","mega-merge","bookmarklet","practice-worksheet","brain-dump","panic-mode","focus-timer","study-buddy","your-path","exam-countdown"])
  assert.ok(isHubScreen("generate", a), a);
for (const a of ["music-tuner","music-sight-reading","music-warmup","music-tricky-loop","music-duet"])
  assert.ok(isHubScreen("music", a), a);
assert.ok(isHubScreen("arena", "infinite-practice"));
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
