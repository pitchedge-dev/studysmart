/**
 * Battle Arena 3D tap resolution (Wave 19 Job D).
 *
 * The re-test tapped a green power-up orb and got nothing: the
 * scene's raycast only knew coins and scenery props, so the orb —
 * the most tappable-looking thing in the world — resolved to no
 * target at all. This module is the pure half of the fix: given the
 * Three.js object a ray hit, walk up its parents until an object
 * that carries a tap identity is found (coin, scenery prop,
 * power-up orb), or null when the ray hit only the
 * ground, a tile, or an avatar. The finish flag is a prop (its
 * group carries propKind "flag"), so it resolves through the prop
 * branch, not a special case. The component tags the objects
 * (userData.coinId / propKind / orbKind / flag) and this function
 * decides what a tap means — no Three.js import here, so the plain
 * node tests exercise the real rule with fake object trees.
 */

import type { ArenaPowerUpKind } from "./arenaConcepts";
import type { ArenaWorldPropKind } from "./arenaWorldThemes";

export type TapTargetObject = {
  userData: Record<string, unknown>;
  parent: TapTargetObject | null;
};

export type WorldTapTarget =
  | { kind: "coin"; id: number }
  | { kind: "prop"; propKind: ArenaWorldPropKind }
  | { kind: "orb"; orbKind: ArenaPowerUpKind; tile: number };

/**
 * Resolve one raycast hit to a tap target. Walks up from the hit
 * object: a child mesh of a coin group resolves to that coin, a
 * child of a prop group to that prop, and so on. The first identity
 * found on the way up wins; a hit with no identity anywhere up to
 * the scene root is not a tap target (ground, path tile, avatar).
 */
export function resolveTapTarget(
  hitObject: TapTargetObject | null | undefined
): WorldTapTarget | null {
  let obj: TapTargetObject | null | undefined = hitObject;
  while (obj) {
    const data = obj.userData ?? {};
    if (typeof data.coinId === "number") {
      return { kind: "coin", id: data.coinId };
    }
    if (typeof data.propKind === "string") {
      return { kind: "prop", propKind: data.propKind as ArenaWorldPropKind };
    }
    if (typeof data.orbKind === "string") {
      return {
        kind: "orb",
        orbKind: data.orbKind as ArenaPowerUpKind,
        tile: typeof data.orbTile === "number" ? data.orbTile : 0,
      };
    }
    obj = obj.parent;
  }
  return null;
}
