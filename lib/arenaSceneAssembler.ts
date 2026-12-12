/**
 * Wave 43 Job S — modular 3D scene assembler.
 *
 * spec → scene config. The AI never emits 3D code: it fills the
 * strict BattleArenaGameSpec (lib/arenaGameSpec.ts), and this
 * module deterministically assembles the world from presets —
 * theme (lighting/skybox/floor/particles/props) × mechanic
 * (the Question → Action → Upgrade loop layout). Same spec in,
 * same scene out, on every multiplayer client.
 *
 * Perf honesty: budgets below are ESTIMATES from the config
 * (draw calls counted per instanced group, not per prop), plus
 * a measured assembly cost in the tests. Real fps on a Chromebook
 * is a preview measurement, not a claim made here. three.js
 * stays lazy (next/dynamic in BattleArena) and pixel ratio is
 * capped; an FPS-guard step-down ladder is part of the config so
 * Job T/D3 wire one policy, not three.
 */
import {
  deriveArenaHud,
  realmIdForSpec,
  type ArenaEnvironmentTheme,
  type ArenaMechanicType,
  type BattleArenaGameSpec,
} from "./arenaGameSpec";

export type ArenaThemePreset = {
  theme: ArenaEnvironmentTheme;
  label: string;
  sky: string;
  fog: string;
  ground: string;
  path: string;
  accent: string;
  lightSky: string;
  lightGround: string;
  sun: string;
  skybox: "gradient_dome" | "starfield" | "neon_grid" | "ash_clouds" | "water_caustics" | "castle_dusk";
  floor: "metal_grate" | "stone_flags" | "deck_plates" | "basalt" | "glass_tank" | "wet_asphalt";
  particles: { kind: "sparks" | "embers" | "bubbles" | "stars" | "dust" | "rain"; count: number };
  props: string[];
};

export const ARENA_THEME_PRESETS: Record<ArenaEnvironmentTheme, ArenaThemePreset> = {
  cyber_vault: {
    theme: "cyber_vault", label: "Cyber Vault", sky: "#0b1026", fog: "#0b1026",
    ground: "#1e293b", path: "#22d3ee", accent: "#f59e0b", lightSky: "#67e8f9",
    lightGround: "#020617", sun: "#e0f2fe", skybox: "neon_grid", floor: "metal_grate",
    particles: { kind: "sparks", count: 240 }, props: ["chest", "crystal", "wall", "coin"],
  },
  fantasy_castle: {
    theme: "fantasy_castle", label: "Fantasy Castle", sky: "#312e4a", fog: "#312e4a",
    ground: "#4b5563", path: "#c4b5fd", accent: "#f59e0b", lightSky: "#ddd6fe",
    lightGround: "#1f2937", sun: "#fef3c7", skybox: "castle_dusk", floor: "stone_flags",
    particles: { kind: "dust", count: 160 }, props: ["tower", "wall", "torch", "flag"],
  },
  space_station: {
    theme: "space_station", label: "Space Station", sky: "#020617", fog: "#020617",
    ground: "#1e293b", path: "#38bdf8", accent: "#a78bfa", lightSky: "#818cf8",
    lightGround: "#020617", sun: "#e0e7ff", skybox: "starfield", floor: "deck_plates",
    particles: { kind: "stars", count: 320 }, props: ["planet", "rocket", "star", "crystal"],
  },
  volcano_island: {
    theme: "volcano_island", label: "Volcano Island", sky: "#450a0a", fog: "#450a0a",
    ground: "#292524", path: "#fb923c", accent: "#ef4444", lightSky: "#fca5a5",
    lightGround: "#1c1917", sun: "#fde68a", skybox: "ash_clouds", floor: "basalt",
    particles: { kind: "embers", count: 260 }, props: ["lavaPool", "rock", "torch", "flag"],
  },
  underwater_lab: {
    theme: "underwater_lab", label: "Underwater Lab", sky: "#083344", fog: "#083344",
    ground: "#164e63", path: "#22d3ee", accent: "#34d399", lightSky: "#a5f3fc",
    lightGround: "#082f49", sun: "#ecfeff", skybox: "water_caustics", floor: "glass_tank",
    particles: { kind: "bubbles", count: 220 }, props: ["crystal", "crate", "wall", "star"],
  },
  neon_city: {
    theme: "neon_city", label: "Neon City", sky: "#111827", fog: "#111827",
    ground: "#1f2937", path: "#f472b6", accent: "#22d3ee", lightSky: "#f9a8d4",
    lightGround: "#030712", sun: "#fdf4ff", skybox: "neon_grid", floor: "wet_asphalt",
    particles: { kind: "rain", count: 280 }, props: ["chimney", "conveyor", "crate", "coin"],
  },
};

export type ArenaMechanicScene = {
  mechanicType: ArenaMechanicType;
  /** The loop every mechanic runs; only the Action differs. */
  loop: ["question", "action", "upgrade"];
  actionLabel: string;
  layout: "chest_row_3" | "wave_lane_turrets" | "conveyor_line" | "vertical_track" | "boss_arena";
  interactables: string[];
  camera: { mode: "orbit_follow" | "side_track" | "vertical_chase" | "boss_faceoff"; fov: number };
};

export const ARENA_MECHANIC_SCENES: Record<ArenaMechanicType, ArenaMechanicScene> = {
  mystery_chest_heist: {
    mechanicType: "mystery_chest_heist", loop: ["question", "action", "upgrade"],
    actionLabel: "Pick 1 of 3 chests", layout: "chest_row_3",
    interactables: ["chest_a", "chest_b", "chest_c", "vault_door"],
    camera: { mode: "orbit_follow", fov: 55 },
  },
  tower_defense_waves: {
    mechanicType: "tower_defense_waves", loop: ["question", "action", "upgrade"],
    actionLabel: "Power the turrets", layout: "wave_lane_turrets",
    interactables: ["turret_left", "turret_right", "gate", "wave_banner"],
    camera: { mode: "side_track", fov: 50 },
  },
  factory_tycoon_upgrades: {
    mechanicType: "factory_tycoon_upgrades", loop: ["question", "action", "upgrade"],
    actionLabel: "Run the conveyor", layout: "conveyor_line",
    interactables: ["conveyor", "generator_row", "upgrade_shop", "chimney_stack"],
    camera: { mode: "side_track", fov: 50 },
  },
  vertical_race_climb: {
    mechanicType: "vertical_race_climb", loop: ["question", "action", "upgrade"],
    actionLabel: "Climb — don't slip", layout: "vertical_track",
    interactables: ["climb_track", "recovery_ledge", "summit_flag", "hazard_pool"],
    camera: { mode: "vertical_chase", fov: 58 },
  },
  boss_hp_raid: {
    mechanicType: "boss_hp_raid", loop: ["question", "action", "upgrade"],
    actionLabel: "Hit the boss", layout: "boss_arena",
    interactables: ["boss", "boss_hp_bar", "shield_ring", "raid_banner"],
    camera: { mode: "boss_faceoff", fov: 52 },
  },
};

export type ArenaSceneConfig = {
  ideaId: string;
  realmId: ReturnType<typeof realmIdForSpec>;
  theme: ArenaThemePreset;
  mechanic: ArenaMechanicScene;
  /** Full-screen stage contract (100vw × 100dvh) with corner
   *  exit/pause — D3 applies these classes/styles verbatim. */
  stage: {
    width: "100vw";
    height: "100dvh";
    exitCorner: "top-left";
    pauseCorner: "top-right";
  };
  rendering: {
    /** Capped for Chromebook GPUs (was min(dpr,2) in ArenaWorld3D). */
    pixelRatioCap: number;
    pixelRatio: number;
    lowPoly: true;
    lazyThree: true;
    shadows: "off" | "soft_low";
    /** FPS guard ladder (Job T policy, config only here): below
     *  30fps step down in order, with hysteresis before stepping
     *  back up. Sync/multiplayer state is never touched. */
    fpsGuard: { floorFps: 30; steps: string[]; hysteresisFrames: number };
  };
  motion: {
    reducedMotion: boolean;
    /** Subtle impact shake amplitude; 0 under reduced motion. */
    shakeAmplitude: number;
    particleCount: number;
  };
  /** Question overlay contract: ArenaQuestionPanel (MathText for
   *  math/chem/accent rendering) docked over the canvas; the 3D
   *  scene never renders question text itself. */
  questionOverlay: {
    component: "ArenaQuestionPanel";
    mathRenderer: "MathText";
    position: "bottom_dock";
    blocksCanvasInput: true;
  };
  fallback: { mode: "3d" | "2d-fallback"; banner: string | null };
  hud: ReturnType<typeof deriveArenaHud> | null;
  perf: {
    /** Estimated draw calls: 1 skybox + 1 floor + 1 path + 1 per
     *  prop KIND (instanced) + interactables + avatars + 1
     *  particle system. An estimate, labelled as one. */
    estimatedDrawCalls: number;
    drawCallBudget: number;
    frameBudgetMs: number;
    targetFps: 60;
  };
};

export function assembleArenaScene(
  spec: BattleArenaGameSpec,
  opts: {
    webglAvailable: boolean;
    reducedMotion?: boolean;
    devicePixelRatio?: number;
    playerCount?: number;
    hudState?: Parameters<typeof deriveArenaHud>[1];
  }
): ArenaSceneConfig {
  const theme = ARENA_THEME_PRESETS[spec.environmentTheme];
  const mechanic = ARENA_MECHANIC_SCENES[spec.mechanicType];
  const reducedMotion = opts.reducedMotion === true;
  const pixelRatioCap = 1.5;
  const avatars = Math.max(1, Math.min(40, opts.playerCount ?? 1));
  const estimatedDrawCalls =
    3 + theme.props.length + mechanic.interactables.length + avatars + 1;
  return {
    ideaId: spec.ideaId,
    realmId: realmIdForSpec(spec),
    theme,
    mechanic,
    stage: { width: "100vw", height: "100dvh", exitCorner: "top-left", pauseCorner: "top-right" },
    rendering: {
      pixelRatioCap,
      pixelRatio: Math.min(opts.devicePixelRatio ?? 1, pixelRatioCap),
      lowPoly: true,
      lazyThree: true,
      shadows: "soft_low",
      fpsGuard: {
        floorFps: 30,
        steps: ["shadows_off", "particles_half", "pixel_ratio_1"],
        hysteresisFrames: 120,
      },
    },
    motion: {
      reducedMotion,
      shakeAmplitude: reducedMotion ? 0 : 0.06,
      particleCount: reducedMotion ? 0 : theme.particles.count,
    },
    questionOverlay: {
      component: "ArenaQuestionPanel",
      mathRenderer: "MathText",
      position: "bottom_dock",
      blocksCanvasInput: true,
    },
    fallback: opts.webglAvailable
      ? { mode: "3d", banner: null }
      : {
          mode: "2d-fallback",
          banner: `2D fallback — this browser doesn't support WebGL 3D, so "${spec.title}" plays on the 2D board. Same questions, same ${spec.customFlavorText.currencyName}, same win condition.`,
        },
    hud: opts.hudState ? deriveArenaHud(spec, opts.hudState) : null,
    perf: {
      estimatedDrawCalls,
      drawCallBudget: 80,
      frameBudgetMs: 16.7,
      targetFps: 60,
    },
  };
}

/** Legacy theme-id bridge so ArenaWorld3D's existing painter can
 *  consume a spec theme without a second classification path.
 *  New themes map to the closest built painter; the spec theme
 *  (not this id) is the identity shown in HUD/banner copy. */
export function legacyWorldThemeIdFor(
  theme: ArenaEnvironmentTheme
): "gold" | "tower" | "factory" | "space" | "lava" | "prison" | "adventure" {
  switch (theme) {
    case "cyber_vault":
      return "gold";
    case "fantasy_castle":
      return "tower";
    case "space_station":
      return "space";
    case "volcano_island":
      return "lava";
    case "underwater_lab":
      return "adventure";
    case "neon_city":
      return "factory";
  }
}
