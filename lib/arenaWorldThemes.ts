/**
 * Battle Arena 3D world themes (Wave 17, Job 4).
 *
 * The concept picker hands the Arena a free-text game concept
 * (name / pitch / mechanic / howItPlays / realmLook) — e.g. "Gold
 * Quest", "Tower Defense", "Factory Tycoon", "Space Race", "Lava
 * Climb", "Bastille Breakout". The 3D world has to look like THAT
 * idea, so this module classifies the concept's text into one of
 * the built world themes, each with its own terrain, palette,
 * lighting, and props. Nothing here is content: the themes are
 * visual shells — every question, title, and score still comes
 * from the generated game.
 *
 * An idea that matches no theme gets the default "adventure"
 * theme — never a blank or unthemed scene.
 *
 * Also in here: the honest WebGL check. The 3D world only renders
 * when the browser really has WebGL; otherwise the Arena falls
 * back to the 2D realm and says so on screen (never pretending
 * the 2D board is 3D).
 *
 * Pure, no network, no DB — plain node tests pin the mapping.
 */
import type { ArenaConcept } from "./arenaConcepts";

/** The built 3D world themes. */
export type ArenaWorldThemeId =
  | "gold"
  | "tower"
  | "factory"
  | "space"
  | "lava"
  | "prison"
  | "adventure";

/** Everything the 3D scene needs to paint one theme. Colours are
 *  CSS hex strings the Three.js scene reads directly. */
export type ArenaWorldTheme = {
  id: ArenaWorldThemeId;
  /** Display name shown on the world ("Gold Rush World"). */
  label: string;
  /** One line describing the world, shown under its name. */
  description: string;
  /** Sky / clear colour. */
  sky: string;
  /** Fog colour (matches the sky so the horizon melts away). */
  fog: string;
  /** Ground / terrain colour. */
  ground: string;
  /** The question-path tile colour. */
  path: string;
  /** Accent colour for props, glows, and the finish marker. */
  accent: string;
  /** Hemisphere-light sky colour for the scene lighting. */
  lightSky: string;
  /** Hemisphere-light ground colour. */
  lightGround: string;
  /** Directional (sun/moon) light colour. */
  sun: string;
  /** Prop kinds this world is dressed with (the scene builds one
   *  mesh group per kind from the list — see ArenaWorld3D). */
  props: ArenaWorldPropKind[];
};

/** Prop kinds the 3D scene knows how to build. */
export type ArenaWorldPropKind =
  | "coin"
  | "chest"
  | "torch"
  | "tower"
  | "crystal"
  | "wall"
  | "crate"
  | "chimney"
  | "conveyor"
  | "planet"
  | "rocket"
  | "star"
  | "lavaPool"
  | "rock"
  | "bars"
  | "watchtower"
  | "tree"
  | "flag";

/** The theme every world starts from when no keyword matches. */
export const DEFAULT_ARENA_WORLD_THEME_ID: ArenaWorldThemeId = "adventure";

export const ARENA_WORLD_THEMES: Record<ArenaWorldThemeId, ArenaWorldTheme> = {
  gold: {
    id: "gold",
    label: "Gold Rush World",
    description:
      "A sun-baked treasure canyon — gold coins, treasure chests, and torches line the trail.",
    sky: "#fde68a",
    fog: "#fde68a",
    ground: "#d9a05b",
    path: "#fbbf24",
    accent: "#f59e0b",
    lightSky: "#fef3c7",
    lightGround: "#92400e",
    sun: "#fff7cc",
    props: ["coin", "chest", "torch", "rock"],
  },
  tower: {
    id: "tower",
    label: "Tower Defense World",
    description:
      "A fortified ridge — stone towers, walls, and a glowing boss crystal guard the path.",
    sky: "#bfdbfe",
    fog: "#bfdbfe",
    ground: "#6b7280",
    path: "#93c5fd",
    accent: "#7c3aed",
    lightSky: "#dbeafe",
    lightGround: "#374151",
    sun: "#ffffff",
    props: ["tower", "wall", "crystal", "flag"],
  },
  factory: {
    id: "factory",
    label: "Factory Tycoon World",
    description:
      "A buzzing workshop floor — crates, chimneys, and conveyor belts keep the line moving.",
    sky: "#e0e7ff",
    fog: "#e0e7ff",
    ground: "#78716c",
    path: "#f59e0b",
    accent: "#ea580c",
    lightSky: "#eef2ff",
    lightGround: "#44403c",
    sun: "#fffbeb",
    props: ["crate", "chimney", "conveyor", "coin"],
  },
  space: {
    id: "space",
    label: "Space Race World",
    description:
      "A starlit launch runway — planets, rockets, and stars light the way to orbit.",
    sky: "#0f172a",
    fog: "#0f172a",
    ground: "#1e293b",
    path: "#38bdf8",
    accent: "#a78bfa",
    lightSky: "#818cf8",
    lightGround: "#020617",
    sun: "#e0e7ff",
    props: ["planet", "rocket", "star", "crystal"],
  },
  lava: {
    id: "lava",
    label: "Lava Climb World",
    description:
      "A volcano slope — glowing lava pools and hot rocks, with the summit far above.",
    sky: "#450a0a",
    fog: "#450a0a",
    ground: "#292524",
    path: "#fb923c",
    accent: "#ef4444",
    lightSky: "#fca5a5",
    lightGround: "#1c1917",
    sun: "#fde68a",
    props: ["lavaPool", "rock", "torch", "flag"],
  },
  prison: {
    id: "prison",
    label: "Breakout World",
    description:
      "A stone prison yard at dusk — high walls, barred gates, and a watchtower to slip past.",
    sky: "#334155",
    fog: "#334155",
    ground: "#57534e",
    path: "#a8a29e",
    accent: "#facc15",
    lightSky: "#94a3b8",
    lightGround: "#292524",
    sun: "#fef9c3",
    props: ["wall", "bars", "watchtower", "torch"],
  },
  adventure: {
    id: "adventure",
    label: "Adventure World",
    description:
      "A bright meadow trail — trees, rocks, and flags mark the road to the finish.",
    sky: "#bae6fd",
    fog: "#bae6fd",
    ground: "#65a30d",
    path: "#fde68a",
    accent: "#16a34a",
    lightSky: "#e0f2fe",
    lightGround: "#365314",
    sun: "#ffffff",
    props: ["tree", "rock", "flag", "coin"],
  },
};

/** All theme ids, in classification order (most specific first). */
export const ARENA_WORLD_THEME_IDS = Object.keys(
  ARENA_WORLD_THEMES
) as ArenaWorldThemeId[];

/**
 * Keyword rules, most specific first. A concept matches the first
 * rule whose keywords appear as WHOLE WORDS anywhere in its text
 * (name, mechanic, pitch, how-it-plays, realm look) — whole words,
 * so "quest" never fires on "questions", and "cell" (a biology
 * word as often as a prison one) is not a keyword at all. Order
 * matters: "Volcano Sprint" is lava, not a plain race; "Space
 * Race" is space, not a plain race; "The Great Heist" is gold (it
 * mentions escaping WITH the gold), not a prison game — so gold is
 * checked before prison, while "Bastille Breakout" still lands in
 * prison because nothing in it mentions gold or treasure. "Race"
 * alone falls through to the default adventure world.
 */
function textHasKeyword(haystack: string, keyword: string): boolean {
  const words = haystack.split(/[^a-z]+/).filter(Boolean);
  return words.some(
    (w) =>
      w === keyword ||
      w === `${keyword}s` ||
      w === `${keyword}es` ||
      w === `${keyword}ing` ||
      w === `${keyword}ed`
  );
}
const ARENA_WORLD_THEME_RULES: Array<{
  id: ArenaWorldThemeId;
  keywords: string[];
}> = [
  {
    id: "space",
    keywords: [
      "space",
      "rocket",
      "galaxy",
      "planet",
      "orbit",
      "starship",
      "astronaut",
      "cosmos",
      "alien",
      "moon",
    ],
  },
  {
    id: "lava",
    keywords: [
      "lava",
      "volcano",
      "magma",
      "eruption",
      "climb",
      "summit",
      "mountain",
    ],
  },
  {
    id: "gold",
    keywords: [
      "gold",
      "treasure",
      "coin",
      "rich",
      "fortune",
      "pirate",
      "quest",
      "heist",
    ],
  },
  {
    id: "prison",
    keywords: [
      "prison",
      "breakout",
      "bastille",
      "escape",
      "jail",
      "dungeon",
    ],
  },
  {
    id: "tower",
    keywords: [
      "tower",
      "defense",
      "defence",
      "boss",
      "raid",
      "fort",
      "castle",
      "siege",
      "guard",
    ],
  },
  {
    id: "factory",
    keywords: [
      "factory",
      "tycoon",
      "resource",
      "builder",
      "build",
      "industry",
      "workshop",
      "machine",
      "craft",
    ],
  },
];

/**
 * Classify a picked concept into its 3D world theme. `concept`
 * may be null (a plain game opened in the Realm from the play-mode
 * toggle, with no concept) — that is the default adventure world,
 * never an error and never a blank scene. The returned theme is
 * always one of ARENA_WORLD_THEMES.
 */
export function classifyArenaConcept(
  concept: ArenaConcept | null | undefined
): ArenaWorldTheme {
  const haystack = [
    concept?.name ?? "",
    concept?.mechanic ?? "",
    concept?.pitch ?? "",
    concept?.howItPlays ?? "",
    concept?.realmLook ?? "",
  ]
    .join(" ")
    .toLowerCase();
  for (const rule of ARENA_WORLD_THEME_RULES) {
    if (rule.keywords.some((k) => textHasKeyword(haystack, k))) {
      return ARENA_WORLD_THEMES[rule.id];
    }
  }
  return ARENA_WORLD_THEMES[DEFAULT_ARENA_WORLD_THEME_ID];
}

/** The theme id for a concept — the short form the scene keys off. */
export function arenaWorldThemeIdFor(
  concept: ArenaConcept | null | undefined
): ArenaWorldThemeId {
  return classifyArenaConcept(concept).id;
}

// ---------------------------------------------------------------------------
// WebGL detection + which world to show.
//
// The 3D world only renders when the browser really has WebGL.
// Detection is a real probe (create a canvas, ask for a context),
// not a user-agent guess. In a non-browser environment (tests,
// server render) there is no document, so detection is false —
// the 2D fallback is the honest answer there too.
// ---------------------------------------------------------------------------

/** Whether this browser can actually open a WebGL context. */
export function detectWebGLSupport(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2") ||
      canvas.getContext("webgl") ||
      canvas.getContext("experimental-webgl");
    return gl !== null && gl !== undefined;
  } catch {
    return false;
  }
}

/** Which world the Realm shows: "loading" while the probe has not
 *  run yet (first client paint), "3d" when WebGL is there, and
 *  "2d-fallback" when it is not — the 2D realm, labelled as such. */
export type ArenaWorldMode = "loading" | "3d" | "2d-fallback";

export function resolveArenaWorldMode(
  webglAvailable: boolean | null | undefined
): ArenaWorldMode {
  if (webglAvailable === null || webglAvailable === undefined) {
    return "loading";
  }
  return webglAvailable ? "3d" : "2d-fallback";
}
