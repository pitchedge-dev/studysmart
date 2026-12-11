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

/** One discrete step for a single key press / pad tap (Wave 23
 *  Job C, enlarged Wave 33 Job E). Holding a key walks
 *  continuously through stepRoamOffset, but a TAP lasts ~100ms —
 *  at speed 5 that moves the roam target ~0.5 units, and the
 *  avatar's lerp closes only part of the gap before the key is
 *  released, so a tap moved the avatar ~0.2 units (~15px): the
 *  Dec 9 re-test's "2× ArrowRight, 2× pad Move right produced NO
 *  visible movement". A press now ALSO steps the offset at once —
 *  Wave 23 set the step to 0.9 units, but the Dec 10 re-test
 *  ("Solar System Race": a correct answer visibly moved the
 *  avatar a tile, pad "Move right" and ArrowRight showed NO
 *  visible movement) showed 0.9 is still too small to read: at
 *  the 420px canvas it is ~35px — about one avatar-width — and
 *  the lerp trails behind the tap, so a tester watching the
 *  world reads it as nothing moving. The step is now 1.6 units
 *  (half the roam radius, ~60px on screen, two avatar-widths),
 *  and every discrete press ALSO plays the step-hop below, so a
 *  tap is unmistakable even at a glance. Unknown keys return the
 *  offset unchanged. */
export const ROAM_NUDGE_STEP = 1.6;

/** The step-hop (Wave 33 Job E): the short vertical hop the
 *  avatar plays on every discrete press / pad tap, on top of the
 *  horizontal nudge above. The tile-advance hop (TILE_HOP_MS /
 *  TILE_HOP_HEIGHT) already proved that a hop reads as movement
 *  where a slide does not — the Dec 10 re-test saw the tile
 *  advance and missed the tap, so the tap gets a hop of its own:
 *  320ms, 0.35 units high, quick enough to feel like a step and
 *  small enough never to look like a tile jump. The two hops
 *  compose (the loop adds both heights) and never fight: the
 *  tile hop moves the base between tiles, the step-hop lifts the
 *  avatar where it stands. */
export const NUDGE_HOP_MS = 320;
export const NUDGE_HOP_HEIGHT = 0.35;

/** Height of the step-hop at `progress` (0–1 across the hop):
 *  a sine arc — up fast, back down to the ground — 0 outside
 *  0–1 so a finished or unstarted hop adds nothing. */
export function nudgeHopY(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  if (p <= 0 || p >= 1) return 0;
  return Math.sin(p * Math.PI) * NUDGE_HOP_HEIGHT;
}

export function nudgeRoamOffset(
  offset: RoamOffset,
  key: string,
  step: number = ROAM_NUDGE_STEP,
  maxRadius: number = ROAM_MAX_RADIUS
): RoamOffset {
  const k = (key ?? "").toLowerCase();
  let mx = 0;
  let mz = 0;
  if (k === "w" || k === "arrowup") mz -= 1;
  else if (k === "s" || k === "arrowdown") mz += 1;
  else if (k === "a" || k === "arrowleft") mx -= 1;
  else if (k === "d" || k === "arrowright") mx += 1;
  else return offset;
  let x = offset.x + mx * step;
  let z = offset.z + mz * step;
  const r = Math.hypot(x, z);
  if (r > maxRadius) {
    x *= maxRadius / r;
    z *= maxRadius / r;
  }
  return { x, z };
}

/** One tile-advance hop (Wave 23 Job C): the avatar's base position
 *  while it travels from one tile to the next. `progress` is 0–1
 *  across the hop; the position eases out (fast start, soft
 *  landing) and arcs up to HOP_HEIGHT at the midpoint, so the move
 *  reads as a jump, not a slide. Outside 0–1 the endpoints are
 *  returned exactly (progress ≤ 0 → from, ≥ 1 → to, y = 0).
 *
 *  The hop exists because the camera used to follow the avatar's
 *  tile 1:1 — a correct answer moved the avatar AND the camera by
 *  the same tile, so the avatar never changed screen position and
 *  the Dec 9 re-test saw "no visible avatar movement" through Q3
 *  even though the token advanced. The hop (plus the camera now
 *  lagging behind the tile, see ArenaWorld3D) makes the advance
 *  visible: the avatar jumps forward while the camera catches up.
 */
export const TILE_HOP_MS = 650;
export const TILE_HOP_HEIGHT = 0.55;

export function hopPosition(
  from: RoamOffset,
  to: RoamOffset,
  progress: number
): { x: number; y: number; z: number } {
  const p = Math.min(1, Math.max(0, progress));
  if (p <= 0) return { x: from.x, y: 0, z: from.z };
  if (p >= 1) return { x: to.x, y: 0, z: to.z };
  // easeOutCubic: fast off the tile, soft landing.
  const e = 1 - Math.pow(1 - p, 3);
  return {
    x: from.x + (to.x - from.x) * e,
    y: Math.sin(p * Math.PI) * TILE_HOP_HEIGHT,
    z: from.z + (to.z - from.z) * e,
  };
}

/**
 * Canonical movement key for a keyboard event (Wave 35 Job D), or
 * null when the key does not move the avatar. Reads BOTH e.key and
 * e.code: e.code ("KeyW", "ArrowRight") is layout-independent and
 * survives Caps Lock / dead-key layouts where e.key is not the
 * letter the student pressed; legacy e.key values ("Right", "Up"
 * — old IE/Edge) map too. The component records the canonical key
 * in its held-keys set, so stepRoamOffset / nudgeRoamOffset see
 * exactly "w"/"a"/"s"/"d"/"arrowup"/… however the press arrived.
 */
export function normalizeRoamKey(
  key: string | null | undefined,
  code?: string | null
): string | null {
  const byCode: Record<string, string> = {
    KeyW: "w",
    KeyA: "a",
    KeyS: "s",
    KeyD: "d",
    ArrowUp: "arrowup",
    ArrowDown: "arrowdown",
    ArrowLeft: "arrowleft",
    ArrowRight: "arrowright",
  };
  if (code && byCode[code]) return byCode[code];
  const k = (key ?? "").toLowerCase();
  if (k === "w" || k === "a" || k === "s" || k === "d") return k;
  if (
    k === "arrowup" ||
    k === "arrowdown" ||
    k === "arrowleft" ||
    k === "arrowright"
  )
    return k;
  const legacy: Record<string, string> = {
    up: "arrowup",
    down: "arrowdown",
    left: "arrowleft",
    right: "arrowright",
  };
  return legacy[k] ?? null;
}

/** True when a keyboard event's target is a field the student is
 *  typing in — movement keys must not steal arrows/letters from
 *  it. Everything else (body, buttons, the world container) moves
 *  the avatar: the Dec 10–11 re-test's ArrowRight did nothing
 *  while the pad worked, because focus was still in a setup field
 *  and the old handler silently returned. The world container now
 *  takes focus on mount, and this check covers SELECT and
 *  contentEditable too, which the old INPUT/TEXTAREA check missed. */
export function isEditableKeyTarget(target: {
  tagName?: string;
  isContentEditable?: boolean;
} | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}
