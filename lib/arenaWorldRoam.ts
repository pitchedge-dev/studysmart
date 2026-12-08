/**
 * Battle Arena 3D free-roam movement (Wave 19 Job D).
 *
 * The re-test found WASD / arrow keys and the on-screen pad moved
 * nothing: the avatar only ever moved when a correct answer advanced
 * it a tile. The movement MATH lives here as a pure step so the
 * plain node tests can prove it — the component (ArenaWorld3D) only
 * wires keys into it and renders the result. One step = one animation
 * frame: the pressed keys give a direction, the offset grows at
 * ROAM_SPEED, diagonals are normalized (no faster diagonal), and the
 * offset is clamped to ROAM_MAX_RADIUS around the avatar's tile, so
 * free roaming never walks the avatar off the board. No keys means
 * no movement — the offset is left exactly as it was.
 */

export const ROAM_SPEED = 5;
export const ROAM_MAX_RADIUS = 3.2;

export type RoamOffset = { x: number; z: number };

export type RoamKeys = ReadonlySet<string>;

/**
 * One frame of free-roam movement. `keys` holds the lower-cased
 * keys currently held ("w"/"arrowup" and friends, exactly what the
 * component's keydown handler and pad buttons record). Returns the
 * new offset around the avatar's tile — never a fresh object when
 * nothing is pressed, so the caller can keep the same reference.
 */
export function stepRoamOffset(
  offset: RoamOffset,
  keys: RoamKeys,
  dtSeconds: number,
  maxRadius: number = ROAM_MAX_RADIUS,
  speed: number = ROAM_SPEED
): RoamOffset {
  const dt = Math.max(0, dtSeconds);
  let mx = 0;
  let mz = 0;
  if (keys.has("w") || keys.has("arrowup")) mz -= 1;
  if (keys.has("s") || keys.has("arrowdown")) mz += 1;
  if (keys.has("a") || keys.has("arrowleft")) mx -= 1;
  if (keys.has("d") || keys.has("arrowright")) mx += 1;
  if (mx === 0 && mz === 0) return offset;
  const len = Math.hypot(mx, mz);
  let x = offset.x + (mx / len) * speed * dt;
  let z = offset.z + (mz / len) * speed * dt;
  const r = Math.hypot(x, z);
  if (r > maxRadius) {
    x *= maxRadius / r;
    z *= maxRadius / r;
  }
  return { x, z };
}

/**
 * The facing angle for an avatar moving in a roam direction —
 * the same atan2 the scene used inline before this wave, now
 * pinned here: 0 when there is no movement (keep facing), else
 * the direction of travel.
 */
export function roamFacingAngle(mx: number, mz: number): number | null {
  if (mx === 0 && mz === 0) return null;
  return Math.atan2(mx, mz);
}
