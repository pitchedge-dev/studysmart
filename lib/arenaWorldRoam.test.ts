/**
 * Tests for the Arena 3D free-roam step + tap resolution (Wave 19
 * Job D). Pure node:assert, no browser, no network, no DB.
 * Run: npx tsx lib/arenaWorldRoam.test.ts
 *      npx tsx lib/arenaWorldTap.test.ts
 */
import assert from "node:assert";
import {
  ROAM_MAX_RADIUS,
  ROAM_SPEED,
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
