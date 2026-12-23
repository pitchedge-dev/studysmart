/**
 * Pure playback-state logic for MotionPlayer (News Watch), extracted
 * so the replay behaviour is unit-testable: finishing the last scene
 * marks the player ended, and pressing Play while ended restarts at
 * scene 0 — never replays only the last scene.
 */
export interface PlayerState { scene: number; playing: boolean; ended: boolean }

/** Scene to start when Play is pressed from a stopped state. */
export function playStartScene(state: Pick<PlayerState, "scene" | "ended">): number {
  return state.ended ? 0 : state.scene;
}

/** State after scene `i` finishes narrating. */
export function afterSceneFinish(i: number, sceneCount: number): PlayerState {
  if (i + 1 < sceneCount) return { scene: i + 1, playing: true, ended: false };
  return { scene: i, playing: false, ended: true };
}

/** Simulate ended -> Play: must reset to scene 0 and clear ended. */
export function pressPlay(state: PlayerState): PlayerState {
  return { scene: playStartScene(state), playing: true, ended: false };
}
