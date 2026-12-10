/**
 * Tests for the Arena 3D free-roam step + tap resolution (Wave 19
 * Job D). Pure node:assert, no browser, no network, no DB.
 * Run: npx tsx lib/arenaWorldRoam.test.ts
 *      npx tsx lib/arenaWorldTap.test.ts
 */
import assert from "node:assert";
import {
  ROAM_MAX_RADIUS,
  ROAM_NUDGE_STEP,
  ROAM_SPEED,
  TILE_HOP_HEIGHT,
  TILE_HOP_MS,
  hopPosition,
  nudgeRoamOffset,
  roamFacingAngle,
  stepRoamOffset,
} from "./arenaWorldRoam";
import { resolveTapTarget, type TapTargetObject } from "./arenaWorldTap";

// --- stepRoamOffset: holding W moves the avatar -----------------------
{
  // One second of W at speed 5 would travel 5 units — clamped to
  // the roam radius, straight back (negative z).
  const next = stepRoamOffset({ x: 0, z: 0 }, new Set(["w"]), 1);
  assert.equal(next.x, 0);
  assert.equal(next.z, -ROAM_MAX_RADIUS);
  // A short hold moves part-way, unclamped: 0.2s of D = +1 unit.
  const short = stepRoamOffset({ x: 0, z: 0 }, new Set(["d"]), 0.2);
  assert.ok(Math.abs(short.x - ROAM_SPEED * 0.2) < 1e-9);
  assert.equal(short.z, 0);
  // Arrow keys are the same as WASD.
  const arrow = stepRoamOffset({ x: 0, z: 0 }, new Set(["arrowup"]), 0.2);
  assert.ok(Math.abs(arrow.z + ROAM_SPEED * 0.2) < 1e-9);
  // No keys: the offset is returned unchanged (same reference).
  const still = { x: 1, z: -1 };
  assert.strictEqual(stepRoamOffset(still, new Set(), 1), still);
  // Zero / negative dt never moves (same values, no drift).
  assert.deepStrictEqual(stepRoamOffset(still, new Set(["w"]), 0), still);
  assert.deepStrictEqual(stepRoamOffset(still, new Set(["w"]), -1), still);
  // Diagonal is normalized: W+D for 1s travels the radius, not
  // speed * sqrt(2) — the direction is 45 degrees.
  const diag = stepRoamOffset({ x: 0, z: 0 }, new Set(["w", "d"]), 1);
  assert.ok(Math.abs(Math.hypot(diag.x, diag.z) - ROAM_MAX_RADIUS) < 1e-9);
  assert.ok(diag.x > 0 && diag.z < 0);
  assert.ok(Math.abs(diag.x + diag.z) < 1e-9);
  // Opposing keys cancel out — the offset is returned unchanged.
  const origin = { x: 0, z: 0 };
  assert.strictEqual(stepRoamOffset(origin, new Set(["w", "s"]), 1), origin);
}

// --- roamFacingAngle ----------------------------------------------------
assert.equal(roamFacingAngle(0, 0), null);
assert.ok(Math.abs((roamFacingAngle(0, -1) ?? 0) - Math.PI) < 1e-9);
assert.equal(roamFacingAngle(1, 0), Math.PI / 2);

// --- nudgeRoamOffset: one tap visibly moves the avatar (Wave 23
//     Job C, enlarged Wave 33 Job E) -------------------------------
// The Dec 9 re-test pressed ArrowRight twice and the pad twice and
// saw nothing: a ~100ms tap moves the continuous-roam target only
// ~0.5 units and the avatar's lerp closes part of that, so a tap
// moved the avatar ~0.2 units. A press now steps the offset by
// ROAM_NUDGE_STEP at once — Wave 23 set it to 0.9, but the Dec 10
// re-test still saw no movement on pad / ArrowRight (0.9 units is
// ~35px at the 420px canvas, about one avatar-width, and the lerp
// trails the tap), so Wave 33 raises it to 1.6 and adds the
// step-hop (nudgeHopY) on every discrete press.
{
  // One tap right steps +1.6 in x, nothing in z.
  const one = nudgeRoamOffset({ x: 0, z: 0 }, "d");
  assert.ok(Math.abs(one.x - ROAM_NUDGE_STEP) < 1e-9);
  assert.equal(one.z, 0);
  // Arrow keys are the same as WASD.
  const arrow = nudgeRoamOffset({ x: 0, z: 0 }, "arrowright");
  assert.ok(Math.abs(arrow.x - ROAM_NUDGE_STEP) < 1e-9);
  const up = nudgeRoamOffset({ x: 0, z: 0 }, "arrowup");
  assert.ok(Math.abs(up.z + ROAM_NUDGE_STEP) < 1e-9);
  // Two taps add up: two rights = 3.2 units — the roam radius,
  // plainly visible.
  const two = nudgeRoamOffset(nudgeRoamOffset({ x: 0, z: 0 }, "d"), "d");
  assert.ok(Math.abs(two.x - 2 * ROAM_NUDGE_STEP) < 1e-9);
  // The step never leaves the roam radius: nudging past the edge
  // clamps to the circle, it does not walk off the board.
  const edge = nudgeRoamOffset({ x: ROAM_MAX_RADIUS, z: 0 }, "d");
  assert.ok(Math.abs(Math.hypot(edge.x, edge.z) - ROAM_MAX_RADIUS) < 1e-9);
  // Case-insensitive (the component lower-cases keys already; the
  // helper does not depend on it) and unknown keys are no-ops.
  assert.ok(Math.abs(nudgeRoamOffset({ x: 0, z: 0 }, "D").x - ROAM_NUDGE_STEP) < 1e-9);
  const still = { x: 1, z: -1 };
  assert.strictEqual(nudgeRoamOffset(still, " "), still);
  assert.strictEqual(nudgeRoamOffset(still, "enter"), still);
  // A custom step is honoured.
  assert.ok(Math.abs(nudgeRoamOffset({ x: 0, z: 0 }, "w", 0.5).z + 0.5) < 1e-9);
}

// --- hopPosition: a correct answer visibly jumps the avatar
//     (Wave 23 Job C) -------------------------------------------------
// The camera used to follow the avatar's tile 1:1, so a correct
// answer moved the avatar AND the camera by the same tile and the
// avatar never changed screen position. The hop arcs the avatar
// between tiles while the camera lags behind (see ArenaWorld3D).
{
  const from = { x: 0, z: 0 };
  const to = { x: 2.4, z: 0 };
  // Endpoints are exact, on the ground.
  assert.deepStrictEqual(hopPosition(from, to, 0), { x: 0, y: 0, z: 0 });
  assert.deepStrictEqual(hopPosition(from, to, 1), { x: 2.4, y: 0, z: 0 });
  assert.deepStrictEqual(hopPosition(from, to, -0.5), { x: 0, y: 0, z: 0 });
  assert.deepStrictEqual(hopPosition(from, to, 1.5), { x: 2.4, y: 0, z: 0 });
  // Mid-hop the avatar is up in the air, between the tiles.
  const mid = hopPosition(from, to, 0.5);
  assert.ok(mid.y > 0.4 && mid.y <= TILE_HOP_HEIGHT, "the hop arcs upward");
  assert.ok(mid.x > 1 && mid.x < 2.4, "mid-hop is past halfway (ease-out)");
  // The hop is monotonic in x: no going backwards mid-jump.
  let prev = -Infinity;
  for (let i = 0; i <= 10; i++) {
    const p = hopPosition(from, to, i / 10);
    assert.ok(p.x >= prev, "the hop never moves backwards");
    prev = p.x;
  }
  // The hop duration constant is the one the component uses.
  assert.equal(TILE_HOP_MS, 650);
}

// --- resolveTapTarget ---------------------------------------------------
function obj(
  userData: Record<string, unknown>,
  parent: TapTargetObject | null = null
): TapTargetObject {
  return { userData, parent };
}
{
  // A child mesh of a coin group resolves to the coin.
  const coinGroup = obj({ coinId: 3 });
  assert.deepStrictEqual(resolveTapTarget(obj({}, coinGroup)), {
    kind: "coin",
    id: 3,
  });
  // A child mesh of a prop group resolves to the prop.
  const propGroup = obj({ propKind: "watchtower" });
  assert.deepStrictEqual(resolveTapTarget(obj({}, propGroup)), {
    kind: "prop",
    propKind: "watchtower",
  });
  // The green power-up orb (the re-test's tap): the orb mesh
  // itself carries the orb kind + tile, so it resolves — this is
  // the case the old raycast walk dropped entirely.
  assert.deepStrictEqual(
    resolveTapTarget(obj({ orbKind: "shield", orbTile: 6 })),
    { kind: "orb", orbKind: "shield", tile: 6 }
  );
  // The finish flag is a prop (propKind "flag"), so it resolves
  // through the prop branch and bounces like any other prop.
  assert.deepStrictEqual(resolveTapTarget(obj({ propKind: "flag" })), {
    kind: "prop",
    propKind: "flag",
  });
  // Ground / tile / avatar hits have no identity up to the root.
  const scene = obj({});
  assert.equal(resolveTapTarget(obj({}, scene)), null);
  assert.equal(resolveTapTarget(obj({})), null);
  assert.equal(resolveTapTarget(null), null);
  assert.equal(resolveTapTarget(undefined), null);
  // The nearest identity on the way up wins.
  const inner = obj({ propKind: "torch" }, obj({ coinId: 1 }));
  assert.deepStrictEqual(resolveTapTarget(obj({}, inner)), {
    kind: "prop",
    propKind: "torch",
  });
}

console.log("arenaWorldRoam + arenaWorldTap: all assertions passed");
