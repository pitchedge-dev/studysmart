import assert from "node:assert";
import { playStartScene, afterSceneFinish, pressPlay } from "./motionPlayerState";

// Mid-playlist finish advances to the next scene, not ended.
assert.deepEqual(afterSceneFinish(0, 4), { scene: 1, playing: true, ended: false });
assert.deepEqual(afterSceneFinish(2, 4), { scene: 3, playing: true, ended: false });

// Finishing the last scene (scene 4 of 4) marks ended, stays on it.
const ended = afterSceneFinish(3, 4);
assert.deepEqual(ended, { scene: 3, playing: false, ended: true });

// Regression: ended -> Play resets to scene 0 (was: stayed on scene 4).
assert.equal(playStartScene(ended), 0);
assert.deepEqual(pressPlay(ended), { scene: 0, playing: true, ended: false });

// Paused/scrubbed mid-playlist: Play resumes that scene, no reset.
assert.equal(playStartScene({ scene: 3, ended: false }), 3);
assert.deepEqual(pressPlay({ scene: 2, playing: false, ended: false }), { scene: 2, playing: true, ended: false });

// Full cycle: play through all scenes, then replay starts over.
let s = pressPlay({ scene: 0, playing: false, ended: false });
for (let i = 0; i < 4; i++) s = afterSceneFinish(s.scene, 4);
assert.equal(s.ended, true);
assert.equal(pressPlay(s).scene, 0);

console.log("motionPlayerState tests passed");
