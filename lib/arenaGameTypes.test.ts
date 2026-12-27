import assert from "node:assert";
import {
  ARENA_GAME_TYPES,
  arenaFlowStep,
  arenaFullscreenActive,
  arenaGameType,
  arenaGameTypeGroups,
  isArenaGameTypeId,
} from "./arenaGameTypes";

// Every type from the organizer catalogue is in the dropdown.
for (const id of ["trivia","flashcards","matching","blitz","spot-the-lie","infinite","realm","boss","royale","two-player","multiplayer","bounty","relay","tournament","brainstorm"]) {
  assert.ok(isArenaGameTypeId(id), `missing type ${id}`);
}
assert.equal(new Set(ARENA_GAME_TYPES.map((t) => t.id)).size, ARENA_GAME_TYPES.length, "ids unique");
for (const t of ARENA_GAME_TYPES) {
  assert.ok(t.name && t.desc && t.group, `${t.id} labelled`);
  if (t.route === "ideas" && t.id !== "brainstorm") {
    assert.ok(t.ideaInstruction.length > 20, `${t.id} constrains ideas to its type`);
    assert.ok(t.opensIn, `${t.id} opens in a play mode`);
  }
}
assert.equal(arenaGameType("nope").id, "brainstorm");
assert.equal(arenaGameType("boss").playerMode, "1 Player");
assert.equal(arenaGameType("two-player").playerMode, "2 Player Local");
assert.ok(arenaGameTypeGroups().length >= 4);

// Flow: choose type -> ideas -> building -> full-screen game.
assert.equal(arenaFlowStep({ hasGame: false, building: false, hasIdeas: false }), "choose-type");
assert.equal(arenaFlowStep({ hasGame: false, building: false, hasIdeas: true }), "ideas");
assert.equal(arenaFlowStep({ hasGame: false, building: true, hasIdeas: true }), "building");
assert.equal(arenaFlowStep({ hasGame: true, building: false, hasIdeas: true }), "playing-fullscreen");

// Final game always full screen.
assert.equal(arenaFullscreenActive({ hasGame: true, liveActive: false }), true);
assert.equal(arenaFullscreenActive({ hasGame: false, liveActive: true }), true);
assert.equal(arenaFullscreenActive({ hasGame: false, liveActive: false }), false);

console.log("arenaGameTypes: all assertions passed");
