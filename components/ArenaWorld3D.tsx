"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  Coins,
  Flame,
  Heart,
  Shield,
  Sparkles,
  Timer,
} from "lucide-react";
import {
  isPowerUpTile,
  powerUpTileKind,
  realmTileForCorrectCount,
  type ArenaConcept,
  type ArenaPowerUpKind,
} from "@/lib/arenaConcepts";
import {
  ARENA_WORLD_THEMES,
  classifyArenaConcept,
  type ArenaWorldPropKind,
  type ArenaWorldTheme,
} from "@/lib/arenaWorldThemes";
import { powerUpLabelFor, type BattleArenaGameSpec } from "@/lib/arenaGameSpec";
import {
  assembleArenaScene,
  legacyWorldThemeIdFor,
} from "@/lib/arenaSceneAssembler";
import { resolveTapTarget } from "@/lib/arenaWorldTap";
import {
  createFpsGuard,
  effectivePixelRatio,
  type ArenaQualitySettings,
} from "@/lib/arenaFpsGuard";
import {
  hopPosition,
  isEditableKeyTarget,
  normalizeRoamKey,
  nudgeHopY,
  nudgeRoamOffset,
  roamFacingAngle,
  stepRoamOffset,
  NUDGE_HOP_MS,
  TILE_HOP_MS,
} from "@/lib/arenaWorldRoam";
import ArenaOverlay from "./ArenaOverlay";
import ArenaQuestionPanel from "./ArenaQuestionPanel";
import type { ArenaRealmQuestion } from "./ArenaRealm";

/**
 * The Arena 3D World (Wave 17, Job 4): a real WebGL Three.js world
 * built for the concept the student picked.
 *
 * PRESENTATION ONLY — the question engine is untouched: the game
 * still plays through the exact chosen question count, one tile
 * per question, with a power-up tile every 5th question and the
 * same scoreboard, lives, streaks, timer, and power-ups as the 2D
 * realm (the question panel below the canvas is the shared
 * ArenaQuestionPanel). What changes is the world around the
 * questions:
 *
 *   - A themed 3D realm (terrain, sky, lighting, props) picked
 *     from the concept by lib/arenaWorldThemes — Gold Rush,
 *     Tower Defense, Factory, Space Race, Lava Climb, Breakout,
 *     or the default Adventure world. Never a blank scene.
 *   - A serpentine path of 3D tiles, one per question (+ START),
 *     power-up tiles glowing gold with a floating orb, the
 *     current tile pulsing, the finish marked with a flag.
 *   - One avatar per player. The current player's avatar walks
 *     (WASD / arrow keys, or the on-screen pad — touch-friendly)
 *     around its tile, and advances a tile per correct answer.
 *     The camera sits over the avatar's tile (not glued to the
 *     avatar itself), so free-roam walking is visible on screen
 *     instead of being cancelled out by the camera. Drag to orbit
 *     the camera around the avatar.
 *   - The world is interactive: golden coins scattered through
 *     the realm can be clicked to collect them (a cosmetic
 *     exploration counter — never points), and props bounce when
 *     tapped. Earned power-ups orbit the avatar as glowing orbs.
 *
 * Loaded lazily (next/dynamic, ssr:false in BattleArena) so the
 * three.js bundle never joins the app's initial load. When the
 * browser has no WebGL, BattleArena shows the 2D realm instead —
 * this component never mounts there.
 */

/** Token colours, one per player — the same as the 2D realm. */
const PLAYER_COLORS = ["#6366f1", "#f43f5e", "#059669", "#d97706"];

/** Tiles per path row — the serpentine matches the 2D board. */
const TILES_PER_ROW = 6;
/** Centre-to-centre tile spacing (world units). */
const TILE_SPACING = 2.4;

const POWER_UP_LABELS: Record<ArenaPowerUpKind, string> = {
  freeze: "Freeze Opponent's Timer 3s",
  fifty: "50/50",
  shield: "Double Points Shield",
};

const POWER_UP_ORB_COLORS: Record<ArenaPowerUpKind, string> = {
  fifty: "#8b5cf6",
  shield: "#10b981",
  freeze: "#0ea5e9",
};

/** Tile index → world position (serpentine: odd rows run right-to-left). */
function tilePosition(index: number): THREE.Vector3 {
  const row = Math.floor(index / TILES_PER_ROW);
  const inRow = index % TILES_PER_ROW;
  const col = row % 2 === 1 ? TILES_PER_ROW - 1 - inRow : inRow;
  return new THREE.Vector3(
    (col - (TILES_PER_ROW - 1) / 2) * TILE_SPACING,
    0,
    row * TILE_SPACING
  );
}

/** Deterministic pseudo-random from a seed — the same world every
 *  render for the same game (no layout jumps between answers). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Small hash of a string, for seeding the layout. */
function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

type LiveState = {
  current: number;
  turn: number;
  correctCounts: number[];
  powerUps: ArenaPowerUpKind[];
  selected: string | null;
};

type SceneHandles = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  avatars: THREE.Group[];
  avatarRings: THREE.Mesh[];
  avatarArrows: THREE.Mesh[];
  tileMeshes: THREE.Mesh[];
  tileMaterials: THREE.MeshStandardMaterial[];
  orbs: Array<{ mesh: THREE.Mesh; tile: number; kind: ArenaPowerUpKind }>;
  earnedOrbs: THREE.Mesh[];
  coins: Array<{ mesh: THREE.Group; id: number; taken: boolean }>;
  props: Array<{ group: THREE.Group; kind: ArenaWorldPropKind; baseY: number }>;
  clock: THREE.Clock;
  raf: number;
};

const PROP_LABELS: Record<ArenaWorldPropKind, string> = {
  coin: "a gold coin",
  chest: "a treasure chest",
  torch: "a torch",
  tower: "a stone tower",
  crystal: "a glowing crystal",
  wall: "a stone wall",
  crate: "a crate",
  chimney: "a chimney",
  conveyor: "a conveyor belt",
  planet: "a planet",
  rocket: "a rocket",
  star: "a star",
  lavaPool: "a lava pool",
  rock: "a rock",
  bars: "barred gates",
  watchtower: "a watchtower",
  tree: "a tree",
  flag: "a flag",
};

function mat(color: string, opts?: { emissive?: string; emissiveIntensity?: number; roughness?: number }): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts?.roughness ?? 0.8,
    metalness: 0.15,
    emissive: opts?.emissive ?? "#000000",
    emissiveIntensity: opts?.emissiveIntensity ?? 0,
  });
}

/** Build one prop group for a kind, at the given position. */
function buildProp(
  kind: ArenaWorldPropKind,
  pos: THREE.Vector3,
  theme: ArenaWorldTheme
): THREE.Group {
  const g = new THREE.Group();
  g.position.copy(pos);
  const add = (mesh: THREE.Mesh, y = 0) => {
    mesh.position.y = y;
    mesh.castShadow = true;
    g.add(mesh);
    return mesh;
  };
  switch (kind) {
    case "coin": {
      const coin = add(
        new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.08, 20), mat("#fbbf24", { emissive: "#b45309", emissiveIntensity: 0.35, roughness: 0.3 })),
        0.9
      );
      coin.rotation.x = Math.PI / 2;
      g.userData.spin = coin;
      break;
    }
    case "chest": {
      add(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.6), mat("#92400e")), 0.28);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.22, 0.6), mat("#b45309")), 0.65);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.6, 0.62), mat("#fbbf24", { roughness: 0.3 })), 0.45);
      break;
    }
    case "torch": {
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.9, 8), mat("#78350f")), 0.45);
      add(new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.5, 8), mat("#f97316", { emissive: "#ea580c", emissiveIntensity: 0.9 })), 1.1);
      break;
    }
    case "tower": {
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 2.2, 10), mat("#9ca3af")), 1.1);
      add(new THREE.Mesh(new THREE.ConeGeometry(0.75, 0.8, 10), mat("#4b5563")), 2.6);
      break;
    }
    case "crystal": {
      const c = add(
        new THREE.Mesh(new THREE.OctahedronGeometry(0.55), mat(theme.accent, { emissive: theme.accent, emissiveIntensity: 0.7, roughness: 0.2 })),
        0.9
      );
      g.userData.spin = c;
      break;
    }
    case "wall": {
      add(new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 0.4), mat("#78716c")), 0.7);
      break;
    }
    case "crate": {
      add(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), mat("#a16207")), 0.45);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.12, 0.94), mat("#78350f")), 0.45);
      break;
    }
    case "chimney": {
      add(new THREE.Mesh(new THREE.BoxGeometry(0.7, 2.4, 0.7), mat("#57534e")), 1.2);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.25, 0.9), mat("#292524")), 2.5);
      break;
    }
    case "conveyor": {
      add(new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 0.8), mat("#44403c")), 0.35);
      add(new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.06, 0.2), mat(theme.accent, { emissive: theme.accent, emissiveIntensity: 0.4 })), 0.46);
      break;
    }
    case "planet": {
      add(new THREE.Mesh(new THREE.SphereGeometry(0.7, 20, 16), mat("#38bdf8", { roughness: 0.5 })), 1.6);
      const ring = add(
        new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.06, 8, 32), mat("#fbbf24", { roughness: 0.4 })),
        1.6
      );
      ring.rotation.x = Math.PI / 2.4;
      break;
    }
    case "rocket": {
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 1.1, 12), mat("#f8fafc", { roughness: 0.4 })), 0.9);
      add(new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.6, 12), mat("#ef4444")), 1.75);
      break;
    }
    case "star": {
      const s = add(
        new THREE.Mesh(new THREE.OctahedronGeometry(0.3), mat("#fde047", { emissive: "#eab308", emissiveIntensity: 0.9, roughness: 0.2 })),
        1.2
      );
      g.userData.spin = s;
      break;
    }
    case "lavaPool": {
      const pool = add(
        new THREE.Mesh(new THREE.CircleGeometry(0.9, 20), mat("#f97316", { emissive: "#dc2626", emissiveIntensity: 0.9 })),
        0.06
      );
      pool.rotation.x = -Math.PI / 2;
      break;
    }
    case "rock": {
      add(new THREE.Mesh(new THREE.DodecahedronGeometry(0.55), mat("#78716c")), 0.4);
      break;
    }
    case "bars": {
      for (let i = -2; i <= 2; i++) {
        add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), mat("#374151", { roughness: 0.4 })), 0.8).position.x = i * 0.3;
      }
      add(new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 0.1), mat("#374151")), 1.6);
      break;
    }
    case "watchtower": {
      for (const [dx, dz] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]] as const) {
        add(new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.8, 0.12), mat("#78350f")), 0.9).position.set(dx, 0.9, dz);
      }
      add(new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.15, 1.2), mat("#92400e")), 1.9);
      add(new THREE.Mesh(new THREE.ConeGeometry(0.9, 0.6, 4), mat("#451a03")), 2.3);
      break;
    }
    case "tree": {
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.7, 8), mat("#78350f")), 0.35);
      add(new THREE.Mesh(new THREE.ConeGeometry(0.7, 1.4, 8), mat("#16a34a")), 1.3);
      break;
    }
    case "flag": {
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.6, 6), mat("#e5e7eb")), 0.8);
      const cloth = add(new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.4, 0.03), mat(theme.accent)), 1.35);
      cloth.position.x = 0.38;
      break;
    }
  }
  return g;
}

export default function ArenaWorld3D({
  concept,
  gameSpec = null,
  questions,
  current,
  turn,
  playerLabels,
  scores,
  correctCounts,
  lives,
  streaks,
  powerUps,
  shieldActive,
  removedOptions,
  selected,
  timedOut,
  timeLeft,
  timedSeconds,
  lastAward,
  relayActive,
  relayHandoff,
  relayNextName,
  isLastQuestion,
  onPick,
  onNext,
  onUsePowerUp,
  onAskTutor,
  /** Wave 23 Job C — fired once, after the scene builds and the
   *  first frame renders. BattleArena holds the per-question timer
   *  until this fires: the world is a lazily-loaded chunk, so the
   *  timer used to tick while Q1 was still behind the "Building
   *  your 3D world…" fallback and the first question timed out
   *  before it could be answered. */
  onReady,
  /** Wave 26 Job B — fired with the question panel's node on
   *  mount (and null on unmount): BattleArena holds the
   *  per-question timer until the panel is actually displayed, in
   *  EVERY realm mode — onReady alone only proves the 3D canvas
   *  rendered its first frame. */
  onQuestionPanelReady,
  /** Wave 43 S/D3: pause button state — BattleArena freezes the
   *  per-question timer while paused. */
  onPausedChange,
}: {
  concept: ArenaConcept | null;
  /** Wave 43 Job S: locked spec — theme/mechanic/HUD derive from
   *  it via the scene assembler; keyword classification is only
   *  the legacy no-spec path. */
  gameSpec?: BattleArenaGameSpec | null;
  questions: ArenaRealmQuestion[];
  current: number;
  turn: number;
  playerLabels: string[];
  scores: number[];
  correctCounts: number[];
  lives: number;
  streaks: number[];
  powerUps: ArenaPowerUpKind[];
  shieldActive: boolean;
  removedOptions: string[];
  selected: string | null;
  timedOut: boolean;
  timeLeft: number | null;
  timedSeconds?: number;
  lastAward: {
    base: number;
    speed: number;
    combo: number;
    total: number;
  } | null;
  relayActive: boolean;
  relayHandoff: string | null;
  relayNextName: string | null;
  isLastQuestion: boolean;
  onPick: (option: string) => void;
  onNext: () => void;
  onUsePowerUp: (kind: ArenaPowerUpKind) => void;
  onAskTutor: () => void;
  onReady?: (ready: boolean) => void;
  onQuestionPanelReady?: (node: HTMLDivElement | null) => void;
  onPausedChange?: (paused: boolean) => void;
}) {
  const total = questions.length;
  const question = questions[current];
  const sceneConfig = useMemo(
    () =>
      gameSpec
        ? assembleArenaScene(gameSpec, {
            webglAvailable: true,
            reducedMotion:
              typeof window !== "undefined" &&
              window.matchMedia("(prefers-reduced-motion: reduce)").matches,
            devicePixelRatio:
              typeof window !== "undefined" ? window.devicePixelRatio : 1,
            playerCount: playerLabels.length,
          })
        : null,
    [gameSpec, playerLabels.length]
  );
  const theme = useMemo<ArenaWorldTheme>(() => {
    if (!gameSpec || !sceneConfig) return classifyArenaConcept(concept);
    const base = ARENA_WORLD_THEMES[legacyWorldThemeIdFor(gameSpec.environmentTheme)];
    const preset = sceneConfig.theme;
    return {
      ...base,
      label: `${gameSpec.title} — ${preset.label}`,
      description: `${sceneConfig.mechanic.actionLabel}. Win: ${gameSpec.winCondition}`,
      sky: preset.sky, fog: preset.fog, ground: preset.ground,
      path: preset.path, accent: preset.accent,
      lightSky: preset.lightSky, lightGround: preset.lightGround, sun: preset.sun,
      props: preset.props as ArenaWorldPropKind[],
    };
  }, [concept, gameSpec, sceneConfig]);
  const mountRef = useRef<HTMLDivElement | null>(null);
  // Wave 43 Job S: spec games start full-screen (100vw x 100dvh
  // stage from the assembler) with corner exit/pause; exit drops
  // back to the inline card, pause freezes the per-question timer
  // via onPausedChange (Wave 43 D3).
  const [stageFull, setStageFull] = useState(false);
  const [stagePaused, setStagePaused] = useState(false);
  useEffect(() => {
    onPausedChange?.(stagePaused);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stagePaused]);
  useEffect(
    () => () => onPausedChange?.(false),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  useEffect(() => { if (gameSpec) setStageFull(true); }, [gameSpec]);
  const sceneRef = useRef<SceneHandles | null>(null);
  /** Wave 23 Job C — the tile-advance hop + camera lag (see the
   *  animation loop): the hop runs from the tile the avatar is
   *  leaving to the tile it is joining, and the camera chases a
   *  smoothed tile position instead of the tile itself, so a
   *  correct answer visibly moves the avatar across the frame.
   *  `hop` is null when no hop is running. `camBase` is the tile
   *  the camera is currently looking at. Both are refs — the
   *  animation loop owns them, React never re-renders for them. */
  const hopRef = useRef<{
    from: { x: number; z: number };
    to: { x: number; z: number };
    start: number;
  } | null>(null);
  /** The tile the avatar's base is on (or hopping towards) — the
   *  hop starts when this stops matching the current player's
   *  tile. Null until the first frame, so mounting never hops. */
  const baseTileRef = useRef<number | null>(null);
  const camBaseRef = useRef<{ x: number; z: number } | null>(null);
  const readyFiredRef = useRef(false);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  /** Wave 26 Job B — mirror of onReadyRef: the question panel's
   *  mount ref reports its node up to BattleArena (stable identity,
   *  so React calls it only on mount/unmount). */
  const onQuestionPanelReadyRef = useRef(onQuestionPanelReady);
  onQuestionPanelReadyRef.current = onQuestionPanelReady;
  const questionPanelRef = useCallback((node: HTMLDivElement | null) => {
    onQuestionPanelReadyRef.current?.(node);
  }, []);
  const keysRef = useRef<Set<string>>(new Set());
  const yawRef = useRef(0.6);
  const roamRef = useRef<{ x: number; z: number }>({ x: 0, z: 0 });
  /** Wave 33 Job E — the step-hop: performance.now() when the
   *  current player's avatar last stepped (a non-repeat key
   *  press or a pad tap), null when no hop is running. The
   *  animation loop lifts the avatar by nudgeHopY while it
   *  runs, so a tap reads as a visible jump as well as a
   *  sideways step — the Dec 10 re-test saw the tile-advance
   *  hop and missed the tap, so the tap gets a hop of its own. */
  const nudgeHopStartRef = useRef<number | null>(null);
  const liveRef = useRef<LiveState>({
    current,
    turn,
    correctCounts,
    powerUps,
    selected,
  });
  liveRef.current = { current, turn, correctCounts, powerUps, selected };
  const [coinsFound, setCoinsFound] = useState(0);
  const [coinTotal, setCoinTotal] = useState(0);
  const [worldNote, setWorldNote] = useState<string | null>(null);
  const noteTimerRef = useRef<number | null>(null);
  const playerCount = Math.max(1, playerLabels.length);

  function flashNote(text: string) {
    setWorldNote(text);
    if (noteTimerRef.current !== null) window.clearTimeout(noteTimerRef.current);
    noteTimerRef.current = window.setTimeout(() => setWorldNote(null), 2200);
  }

  // ---- Scene build (theme + question count) + animation loop. ----
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    // A rebuilt scene fires onReady again once its first frame
    // renders (see the animation loop). Wave 35 Job D: report
    // NOT ready at rebuild start too, so the parent timer gate
    // cannot ride the previous scene's ready flag while this
    // world is still building.
    readyFiredRef.current = false;
    onReadyRef.current?.(false);
    const width = mount.clientWidth || 640;
    const height = mount.clientHeight || 420;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, sceneConfig?.rendering.pixelRatioCap ?? 1.5));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Wave 19 Job D — the canvas MUST sit under the overlays. It
    // used to be appended last in DOM order with no positioning, so
    // it painted OVER the movement pad, the power-up buttons, and
    // the world note: pad taps hit the canvas instead of the pad,
    // and a prop tap's note rendered invisibly behind the opaque
    // canvas. Absolute + z-0 pins it to the back; the overlays
    // below carry z-10.
    renderer.domElement.style.position = "absolute";
    renderer.domElement.style.inset = "0";
    renderer.domElement.style.zIndex = "0";
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(theme.sky);
    scene.fog = new THREE.Fog(theme.fog, 26, 60);

    const camera = new THREE.PerspectiveCamera(55, width / height, 0.1, 120);

    const hemi = new THREE.HemisphereLight(theme.lightSky, theme.lightGround, 0.95);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(theme.sun, 1.6);
    sun.position.set(12, 18, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -20;
    sun.shadow.camera.right = 20;
    sun.shadow.camera.top = 20;
    sun.shadow.camera.bottom = -20;
    scene.add(sun);

    // Ground, sized to the path.
    const rows = Math.ceil((total + 1) / TILES_PER_ROW);
    const groundW = TILES_PER_ROW * TILE_SPACING + 7;
    const groundD = rows * TILE_SPACING + 7;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(groundW, groundD),
      mat(theme.ground, { roughness: 1 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.16, ((rows - 1) * TILE_SPACING) / 2);
    ground.receiveShadow = true;
    scene.add(ground);

    // Path tiles: 0 = START, 1..total = the questions.
    const tileGeo = new THREE.BoxGeometry(2, 0.32, 2);
    const tileMeshes: THREE.Mesh[] = [];
    const tileMaterials: THREE.MeshStandardMaterial[] = [];
    for (let i = 0; i <= total; i++) {
      const isStart = i === 0;
      const isFinish = i === total;
      const kind = !isStart && !isFinish ? powerUpTileKind(i - 1) : null;
      const material = mat(
        isStart ? "#f8fafc" : isFinish ? theme.accent : kind ? "#fbbf24" : theme.path,
        {
          emissive: kind ? "#b45309" : isFinish ? theme.accent : "#000000",
          emissiveIntensity: kind ? 0.45 : isFinish ? 0.5 : 0,
        }
      );
      const tile = new THREE.Mesh(tileGeo, material);
      const pos = tilePosition(i);
      tile.position.set(pos.x, 0, pos.z);
      tile.receiveShadow = true;
      tile.castShadow = true;
      tile.userData.tileIndex = i;
      scene.add(tile);
      tileMeshes.push(tile);
      tileMaterials.push(material);
    }

    // Finish flag — tagged as a prop (it bounces and names itself
    // when tapped, like every other prop) and registered in the
    // props list so the bounce animation drives it. Before this
    // wave it carried no tap identity at all, so tapping it did
    // nothing.
    const finishFlag = buildProp("flag", tilePosition(total).add(new THREE.Vector3(0, 0.2, 0)), theme);
    finishFlag.userData.propKind = "flag";
    scene.add(finishFlag);

    // Power-up orbs above power-up tiles.
    const orbs: SceneHandles["orbs"] = [];
    for (let q = 0; q < total; q++) {
      const kind = powerUpTileKind(q);
      if (!kind) continue;
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(0.32, 16, 12),
        mat(POWER_UP_ORB_COLORS[kind], {
          emissive: POWER_UP_ORB_COLORS[kind],
          emissiveIntensity: 0.9,
          roughness: 0.2,
        })
      );
      // Wave 19 Job D — the orb is a tap target: the green shield
      // orb is the most tappable-looking thing in the world, and
      // the old raycast walk only knew coins and scenery props, so
      // tapping it resolved to nothing at all.
      orb.userData.orbKind = kind;
      orb.userData.orbTile = q + 1;
      const pos = tilePosition(q + 1);
      orb.position.set(pos.x, 1.5, pos.z);
      scene.add(orb);
      orbs.push({ mesh: orb, tile: q + 1, kind });
    }

    // Avatars: one per player, on their correct-count tile.
    const avatars: THREE.Group[] = [];
    const avatarRings: THREE.Mesh[] = [];
    const avatarArrows: THREE.Mesh[] = [];
    for (let p = 0; p < playerCount; p++) {
      const colour = PLAYER_COLORS[p % PLAYER_COLORS.length];
      const group = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.34, 0.5, 6, 12),
        mat(colour, { roughness: 0.5 })
      );
      body.position.y = 0.75;
      body.castShadow = true;
      group.add(body);
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.27, 16, 12),
        mat("#fde68a", { roughness: 0.6 })
      );
      head.position.y = 1.45;
      head.castShadow = true;
      group.add(head);
      const visor = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.1, 0.1),
        mat("#1f2937", { roughness: 0.3 })
      );
      visor.position.set(0, 1.48, 0.24);
      group.add(visor);
      const tile = realmTileForCorrectCount(correctCounts[p] ?? 0, total);
      const pos = tilePosition(tile);
      group.position.set(pos.x, 0.16, pos.z);
      scene.add(group);
      avatars.push(group);

      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.62, 0.05, 8, 32),
        mat(colour, { emissive: colour, emissiveIntensity: 0.5 })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.set(pos.x, 0.2, pos.z);
      scene.add(ring);
      avatarRings.push(ring);

      const arrow = new THREE.Mesh(
        new THREE.ConeGeometry(0.22, 0.5, 4),
        mat("#facc15", { emissive: "#eab308", emissiveIntensity: 0.7 })
      );
      arrow.rotation.x = Math.PI;
      arrow.position.set(pos.x, 2.3, pos.z);
      scene.add(arrow);
      avatarArrows.push(arrow);
    }

    // Earned power-up orbs — they orbit the current player's avatar.
    const earnedOrbs: THREE.Mesh[] = [];

    // Themed props scattered around the path (deterministic layout).
    const rand = mulberry32(hashString(theme.id) + total * 7919);
    const props: SceneHandles["props"] = [];
    const propCount = 14;
    for (let i = 0; i < propCount; i++) {
      const kind = theme.props[i % theme.props.length];
      const side = rand() > 0.5 ? 1 : -1;
      const x = side * (TILES_PER_ROW * TILE_SPACING / 2 + 1.2 + rand() * 2.4);
      const z = rand() * (rows * TILE_SPACING) - 1;
      const prop = buildProp(kind, new THREE.Vector3(x, 0, z), theme);
      prop.userData.propKind = kind;
      scene.add(prop);
      props.push({ group: prop, kind, baseY: 0 });
    }
    // The finish flag bounces when tapped, like every other prop.
    // Its base height is 0.2 (it sits on the finish tile), so the
    // bounce loop restores baseY, not 0.
    props.push({ group: finishFlag, kind: "flag", baseY: 0.2 });

    // Collectible coins in the world (clickable — cosmetic finds).
    const coins: SceneHandles["coins"] = [];
    const coinCount = Math.min(12, Math.max(6, Math.floor(total / 4)));
    for (let i = 0; i < coinCount; i++) {
      const row = Math.floor(rand() * rows);
      const col = Math.floor(rand() * TILES_PER_ROW);
      const base = tilePosition(row * TILES_PER_ROW + col);
      const coin = buildProp("coin", new THREE.Vector3(base.x + (rand() - 0.5) * 1.6, 0, base.z + (rand() - 0.5) * 1.6), theme);
      coin.userData.coinId = i;
      scene.add(coin);
      coins.push({ mesh: coin, id: i, taken: false });
    }
    setCoinTotal(coinCount);
    setCoinsFound(0);

    // ---- Interaction: drag to orbit, click to collect / inspect. ----
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    let dragging = false;

    function setPointer(e: PointerEvent) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    }

    function onPointerDown(e: PointerEvent) {
      downX = e.clientX;
      downY = e.clientY;
      dragging = false;
      renderer.domElement.setPointerCapture(e.pointerId);
    }
    function onPointerMove(e: PointerEvent) {
      if (e.buttons === 0) return;
      const dx = e.clientX - downX;
      const dy = e.clientY - downY;
      if (Math.abs(dx) + Math.abs(dy) > 5) dragging = true;
      if (dragging) {
        yawRef.current += (e.movementX || 0) * 0.005;
        downX = e.clientX;
        downY = e.clientY;
      }
    }
    function onPointerUp(e: PointerEvent) {
      if (dragging) return;
      setPointer(e);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(scene.children, true);
      for (const hit of hits) {
        // Wave 19 Job D — one resolver for every tappable thing
        // (lib/arenaWorldTap.ts): coins, scenery props, power-up
        // orbs, and the finish flag. A hit with no identity (ground,
        // path tile, avatar) is skipped, not returned.
        const target = resolveTapTarget(hit.object);
        if (!target) continue;
        if (target.kind === "coin") {
          const coin = coins.find((c) => c.id === target.id);
          if (coin && !coin.taken) {
            coin.taken = true;
            coin.mesh.visible = false;
            setCoinsFound((n) => n + 1);
            flashNote("Coin found! Keep exploring the world.");
          }
          return;
        }
        if (target.kind === "prop") {
          flashNote(`You found ${PROP_LABELS[target.propKind]}.`);
          // A little bounce for the tapped prop (progress-based,
          // so the hop always starts at the tap, not mid-swing).
          // The bounce is driven per prop group in the animation
          // loop — find the group this hit belongs to.
          let group: THREE.Object3D | null = hit.object;
          while (group && group.userData.propKind === undefined) {
            group = group.parent;
          }
          if (group) group.userData.bounceStart = performance.now();
          return;
        }
        if (target.kind === "orb") {
          flashNote(
            `Power-up orb: ${POWER_UP_LABELS[target.orbKind]} — answer this tile's question right to earn it.`
          );
          // A visible pop for the tapped orb (the animation loop
          // scales it up while popUntil is in the future).
          (hit.object as THREE.Object3D).userData.popUntil =
            performance.now() + 450;
          return;
        }
      }
    }
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    // ---- Resize. ----
    const resizeObserver = new ResizeObserver(() => {
      const w = mount.clientWidth || 640;
      const h = mount.clientHeight || 420;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(mount);

    // ---- Animation loop. ----
    const clock = new THREE.Clock();
    let raf = 0;
    const handles: SceneHandles = {
      renderer,
      scene,
      camera,
      avatars,
      avatarRings,
      avatarArrows,
      tileMeshes,
      tileMaterials,
      orbs,
      earnedOrbs,
      coins,
      props,
      clock,
      raf: 0,
    };
    sceneRef.current = handles;

    // Wave 43 Job T — FPS guard: on a weak device the scene gets cheaper
    // (shadows -> pixel ratio -> cosmetic effects, hysteresis in
    // lib/arenaFpsGuard.ts) instead of stuttering through questions.
    // Presentation only: game state, timers and sync are never touched.
    // particleScale has no particle system to thin in this scene yet —
    // coins stay collectible and countable; the Job S assembler applies
    // particleScale to its particle emitters.
    const fpsGuard = createFpsGuard();
    let cosmeticEffectsOn = true;
    let lastFrameAt = performance.now();
    const applyQuality = (settings: ArenaQualitySettings) => {
      cosmeticEffectsOn = settings.effectsEnabled;
      if (renderer.shadowMap.enabled !== settings.shadowsEnabled) {
        renderer.shadowMap.enabled = settings.shadowsEnabled;
        scene.traverse((obj) => {
          const material = (obj as THREE.Mesh).material as
            | THREE.Material
            | THREE.Material[]
            | undefined;
          if (Array.isArray(material)) material.forEach((m) => (m.needsUpdate = true));
          else if (material) material.needsUpdate = true;
        });
      }
      if (settings.shadowsEnabled && sun.shadow.mapSize.x !== settings.shadowMapSize) {
        sun.shadow.mapSize.set(settings.shadowMapSize, settings.shadowMapSize);
        if (sun.shadow.map) {
          sun.shadow.map.dispose();
          sun.shadow.map = null;
        }
      }
      const pixelRatio = effectivePixelRatio(settings.level, window.devicePixelRatio);
      if (renderer.getPixelRatio() !== pixelRatio) {
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(mount.clientWidth || 640, mount.clientHeight || 420);
      }
    };

    function animate() {
      raf = requestAnimationFrame(animate);
      const frameNow = performance.now();
      const fpsSample = fpsGuard.sample(frameNow - lastFrameAt, frameNow);
      lastFrameAt = frameNow;
      if (fpsSample.changed) applyQuality(fpsSample.settings);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      const live = liveRef.current;
      const turnIdx = Math.min(live.turn, avatars.length - 1);
      const avatar = avatars[turnIdx];
      // The current player's tile — the camera follows THIS, not
      // the avatar's roam offset (Wave 19 Job D): the camera used
      // to track the avatar 1:1, so roaming kept the avatar dead
      // centre on screen and the movement read as nothing moving
      // at all. Now the camera sits over the tile and the avatar
      // visibly walks around the frame; a correct answer still
      // moves the camera, because the tile itself advances.
      const turnTile = realmTileForCorrectCount(
        live.correctCounts[turnIdx] ?? 0,
        total
      );
      const turnBase = tilePosition(turnTile);

      // Wave 23 Job C — the tile-advance hop: when the current
      // player's tile changes (a correct answer), the avatar JUMPS
      // from its old tile to the new one over TILE_HOP_MS (see
      // hopPosition, lib/arenaWorldRoam.ts) instead of sliding
      // with the camera. The old slide was invisible: the camera
      // followed the tile 1:1, so avatar and camera moved together
      // and the avatar never changed screen position — the Dec 9
      // re-test saw "no visible avatar movement" through Q3 even
      // though the token advanced. A hop interrupted by another
      // tile change restarts from its current mid-hop position.
      const now = performance.now();
      if (baseTileRef.current === null) baseTileRef.current = turnTile;
      if (baseTileRef.current !== turnTile) {
        let from: { x: number; z: number };
        if (hopRef.current) {
          const mid = hopPosition(
            hopRef.current.from,
            hopRef.current.to,
            (now - hopRef.current.start) / TILE_HOP_MS
          );
          from = { x: mid.x, z: mid.z };
        } else {
          const prev = tilePosition(baseTileRef.current);
          from = { x: prev.x, z: prev.z };
        }
        hopRef.current = {
          from,
          to: { x: turnBase.x, z: turnBase.z },
          start: now,
        };
        baseTileRef.current = turnTile;
      }
      let baseX = turnBase.x;
      let baseZ = turnBase.z;
      let baseY = 0.16;
      if (hopRef.current) {
        const progress = (now - hopRef.current.start) / TILE_HOP_MS;
        if (progress >= 1) {
          hopRef.current = null;
        } else {
          const hp = hopPosition(
            hopRef.current.from,
            hopRef.current.to,
            progress
          );
          baseX = hp.x;
          baseZ = hp.z;
          baseY = 0.16 + hp.y;
        }
      }

      // Move the current player's avatar: keyboard / pad roam
      // (an offset around its tile, via lib/arenaWorldRoam.ts) +
      // the tile itself, which follows the correct-answer count.
      // The lerp is fast (dt*8, was dt*5) so a tap's nudge lands
      // in ~0.4s instead of trailing behind the press.
      // Wave 33 Job E — the step-hop: a discrete press / pad tap
      // lifts the avatar by nudgeHopY for 320ms on top of the
      // tile-advance hop above (the two compose — the tile hop
      // moves the base between tiles, this one lifts the avatar
      // where it stands), so a tap reads as a jump as well as a
      // sideways step.
      if (avatar) {
        roamRef.current = stepRoamOffset(roamRef.current, keysRef.current, dt);
        if (nudgeHopStartRef.current !== null) {
          const hopProgress =
            (now - nudgeHopStartRef.current) / NUDGE_HOP_MS;
          if (hopProgress >= 1) {
            nudgeHopStartRef.current = null;
          } else {
            baseY += nudgeHopY(hopProgress);
          }
        }
        const target = new THREE.Vector3(
          baseX + roamRef.current.x,
          baseY,
          baseZ + roamRef.current.z
        );
        avatar.position.lerp(target, Math.min(1, dt * 8));
        // Face the movement direction.
        const mx =
          (keysRef.current.has("d") || keysRef.current.has("arrowright") ? 1 : 0) -
          (keysRef.current.has("a") || keysRef.current.has("arrowleft") ? 1 : 0);
        const mz =
          (keysRef.current.has("s") || keysRef.current.has("arrowdown") ? 1 : 0) -
          (keysRef.current.has("w") || keysRef.current.has("arrowup") ? 1 : 0);
        const facing = roamFacingAngle(mx, mz);
        if (facing !== null) avatar.rotation.y = facing;
      }

      // Other players' avatars sit on their own tiles.
      avatars.forEach((av, i) => {
        if (i === turnIdx) return;
        const tile = realmTileForCorrectCount(live.correctCounts[i] ?? 0, total);
        const pos = tilePosition(tile);
        av.position.lerp(new THREE.Vector3(pos.x, 0.16, pos.z), Math.min(1, dt * 5));
      });

      // Turn ring + arrow follow the current player; only the
      // current player's arrow shows.
      avatars.forEach((av, i) => {
        const ring = avatarRings[i];
        ring.position.set(av.position.x, 0.2, av.position.z);
        ring.visible = i === turnIdx;
        const arrow = avatarArrows[i];
        arrow.position.set(av.position.x, 2.3 + Math.sin(t * 3) * 0.12, av.position.z);
        arrow.visible = i === turnIdx && !live.selected;
      });

      // Current tile pulses; power-up orbs bob (the current one bigger).
      tileMaterials.forEach((m, i) => {
        const isCurrentTile = i === live.current + 1;
        m.emissiveIntensity =
          i === 0
            ? 0
            : i === total
              ? 0.5 + Math.sin(t * 2) * 0.2
              : powerUpTileKind(i - 1)
                ? 0.45 + (isCurrentTile ? Math.sin(t * 5) * 0.3 : 0)
                : isCurrentTile
                  ? 0.35 + Math.sin(t * 5) * 0.25
                  : 0;
        if (isCurrentTile && !powerUpTileKind(i - 1) && i !== total) {
          m.emissive.set("#6366f1");
        } else if (i !== total && !powerUpTileKind(i - 1)) {
          m.emissive.set("#000000");
        }
      });
      orbs.forEach((o) => {
        o.mesh.position.y = 1.5 + Math.sin(t * 2.5 + o.tile) * 0.18;
        const baseScale =
          o.tile === live.current + 1 ? 1.35 + Math.sin(t * 5) * 0.15 : 1;
        // A tapped orb pops (Wave 19 Job D) — the visible response
        // to tapping a power-up orb.
        const popUntil = o.mesh.userData.popUntil as number | undefined;
        const pop = popUntil !== undefined && performance.now() < popUntil ? 1.6 : 1;
        o.mesh.scale.setScalar(baseScale * pop);
      });

      // Earned power-ups orbit the current player's avatar.
      const earned = live.powerUps;
      while (earnedOrbs.length < earned.length) {
        const orb = new THREE.Mesh(
          new THREE.SphereGeometry(0.16, 12, 8),
          mat("#ffffff", { emissive: "#ffffff", emissiveIntensity: 0.6 })
        );
        scene.add(orb);
        earnedOrbs.push(orb);
      }
      while (earnedOrbs.length > earned.length) {
        const orb = earnedOrbs.pop();
        if (orb) {
          scene.remove(orb);
          orb.geometry.dispose();
          (orb.material as THREE.Material).dispose();
        }
      }
      earnedOrbs.forEach((orb, i) => {
        const kind = earned[i];
        const colour = POWER_UP_ORB_COLORS[kind];
        (orb.material as THREE.MeshStandardMaterial).color.set(colour);
        (orb.material as THREE.MeshStandardMaterial).emissive.set(colour);
        const angle = t * 1.6 + (i * Math.PI * 2) / Math.max(1, earned.length);
        if (avatar) {
          orb.position.set(
            avatar.position.x + Math.cos(angle) * 0.95,
            1.5 + Math.sin(t * 2 + i) * 0.1,
            avatar.position.z + Math.sin(angle) * 0.95
          );
        }
        orb.visible = true;
      });

      // Coins spin; props with a bounce tap hop once. The hop is
      // progress-based (Wave 19 Job D): it starts at the tap and
      // rises and falls over 500ms, then the prop rests back at
      // its own base height — the old version read the absolute
      // clock modulo pi, so the hop could start mid-swing, and it
      // reset every prop to y=0 even when its base was not 0.
      coins.forEach((c) => {
        if (c.taken || !cosmeticEffectsOn) return;
        const spin = c.mesh.userData.spin as THREE.Mesh | undefined;
        if (spin) spin.rotation.y += dt * 2.5;
        c.mesh.position.y = Math.sin(t * 2 + c.id) * 0.08;
      });
      props.forEach((p) => {
        const spin = p.group.userData.spin as THREE.Mesh | undefined;
        if (spin && cosmeticEffectsOn) spin.rotation.y += dt * 0.8;
        const start = p.group.userData.bounceStart as number | undefined;
        if (start !== undefined) {
          const progress = (performance.now() - start) / 500;
          if (progress < 1) {
            p.group.position.y =
              p.baseY + Math.sin(progress * Math.PI) * 0.5;
          } else {
            p.group.position.y = p.baseY;
            delete p.group.userData.bounceStart;
          }
        } else if (p.group.position.y !== p.baseY) {
          p.group.position.y = p.baseY;
        }
      });

      // Camera follows the current player's TILE (Wave 19 Job D —
      // see turnBase above), so free-roam movement is visible on
      // screen instead of being cancelled out by the camera.
      // Wave 23 Job C — the camera chases a SMOOTHED tile position
      // (camBase, dt*1.5) instead of the tile itself: it used to
      // sit exactly on the tile, so a correct answer moved the
      // camera and the avatar by the same tile and the avatar never
      // changed screen position. Now the avatar hops ahead at
      // dt*8 while the camera lags behind, so the advance reads as
      // the avatar moving across the frame — then the camera
      // catches up. The yaw orbit still works: it offsets from
      // camBase, not from the avatar.
      if (avatar) {
        if (!camBaseRef.current) {
          camBaseRef.current = { x: turnBase.x, z: turnBase.z };
        }
        const camBase = camBaseRef.current;
        const camLerp = Math.min(1, dt * 1.5);
        camBase.x += (turnBase.x - camBase.x) * camLerp;
        camBase.z += (turnBase.z - camBase.z) * camLerp;
        const yaw = yawRef.current;
        const camTarget = new THREE.Vector3(
          camBase.x + Math.sin(yaw) * 9,
          6.5,
          camBase.z + Math.cos(yaw) * 9
        );
        camera.position.lerp(camTarget, Math.min(1, dt * 3));
        camera.lookAt(camBase.x, 1.2, camBase.z);
      }

      renderer.render(scene, camera);
      // Wave 23 Job C — the world is ready: the scene built and a
      // frame rendered, so Q1's panel is on screen and the
      // per-question timer may start (see onReady). Fires once per
      // scene build.
      if (!readyFiredRef.current) {
        readyFiredRef.current = true;
        onReadyRef.current?.(true);
      }
    }
    animate();
    handles.raf = raf;

    return () => {
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const material = (mesh as THREE.Mesh).material as
          | THREE.Material
          | THREE.Material[]
          | undefined;
        if (Array.isArray(material)) material.forEach((m) => m.dispose());
        else if (material) material.dispose();
      });
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) {
        mount.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme.id, total, playerCount]);

  // Keep the scene honest when the turn changes: the new player's
  // avatar starts roaming from its own tile.
  useEffect(() => {
    roamRef.current = { x: 0, z: 0 };
    nudgeHopStartRef.current = null;
  }, [turn]);

  useEffect(() => {
    return () => {
      if (noteTimerRef.current !== null) window.clearTimeout(noteTimerRef.current);
    };
  }, []);

  // ---- Keyboard movement (WASD / arrows), Wave 35 Job D. ----
  // Its OWN effect, registered once for the component's life in
  // the CAPTURE phase — it used to live inside the scene-build
  // effect, so it existed only while that effect's scene did, and
  // it silently returned when focus was still in a setup field
  // (the Dec 10–11 re-test: pad Move right worked, ArrowRight did
  // nothing). Now: the world container takes focus on mount (see
  // the mount div), movement keys are recognised by e.code as
  // well as e.key (normalizeRoamKey), arrows preventDefault so
  // the page never scrolls instead of the avatar moving, and only
  // a genuinely editable target (typing in a field) is left alone.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableKeyTarget(e.target as HTMLElement | null)) return;
      const k = normalizeRoamKey(e.key, e.code);
      if (!k) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) {
        const stepped = nudgeRoamOffset(roamRef.current, k);
        if (stepped !== roamRef.current) {
          roamRef.current = stepped;
          nudgeHopStartRef.current = performance.now();
        }
      }
      keysRef.current.add(k);
    }
    function onKeyUp(e: KeyboardEvent) {
      const k = normalizeRoamKey(e.key, e.code);
      if (k) keysRef.current.delete(k);
    }
    function onBlur() {
      keysRef.current.clear();
    }
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      keysRef.current.clear();
    };
  }, []);

  // Take keyboard focus when the world mounts, so WASD/arrows move
  // the avatar immediately instead of going to whatever setup
  // field was last focused. preventScroll: the timer effect owns
  // scrolling Q1 into view.
  useEffect(() => {
    mountRef.current?.focus({ preventScroll: true });
  }, []);

  if (!question) return null;

  const padButton =
    "flex h-11 w-11 items-center justify-center rounded-xl bg-white/85 text-lg font-extrabold text-ink-800 shadow-md ring-1 ring-ink-200 active:scale-95";
  function padDown(key: string) {
    return () => {
      // Wave 23 Job C — a pad tap steps the avatar at once (see
      // nudgeRoamOffset): holding the pad keeps walking through
      // the animation loop, but a tap alone used to move the
      // avatar ~0.2 units — invisible.
      // Wave 33 Job E — the tap ALSO plays the step-hop
      // (nudgeHopY), and the step is now 1.6 units (was 0.9):
      // the Dec 10 re-test saw the tile-advance hop and missed
      // the tap, so a tap jumps as well as steps. The hop only
      // fires when the offset actually moved.
      const stepped = nudgeRoamOffset(roamRef.current, key);
      if (stepped !== roamRef.current) {
        roamRef.current = stepped;
        nudgeHopStartRef.current = performance.now();
      }
      keysRef.current.add(key);
    };
  }
  function padUp(key: string) {
    return () => keysRef.current.delete(key);
  }

  const stage = (
    <div className={stageFull && sceneConfig ? "space-y-4" : "arena-slide-in mt-4 space-y-4"}>
      {/* The 3D world. */}
      <div className="overflow-hidden rounded-2xl border border-ink-100 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 bg-ink-900 px-4 py-2.5 text-white">
          <div>
            <h4 className="flex items-center gap-1.5 text-base font-extrabold tracking-tight">
              <Sparkles className="h-4 w-4 text-amber-300" />
              {gameSpec ? `${gameSpec.title} — 3D World` : concept ? `${concept.name} — 3D World` : "Battle Realm — 3D World"}
            </h4>
            <p className="mt-0.5 text-xs leading-relaxed text-white/70">
              {theme.description}
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-xs font-bold">
            <Coins className="h-3.5 w-3.5 text-amber-300" /> {coinsFound} of{" "}
            {coinTotal}{" "}
            {gameSpec ? gameSpec.customFlavorText.currencyName : "coins"} found
          </span>
        </div>

        <div
          ref={mountRef}
          tabIndex={0}
          role="application"
          onPointerDown={() => mountRef.current?.focus({ preventScroll: true })}
          style={
            sceneConfig
              ? { width: sceneConfig.stage.width, height: "min(100dvh, 720px)", maxWidth: "100%" }
              : undefined
          }
          className="relative h-[420px] w-full touch-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-400 sm:h-[480px]"
          aria-label={`${theme.label} — interactive 3D world. Move with WASD or arrow keys, drag to look around, tap coins to collect them.`}
        >
          {sceneConfig && (
            <>
              <button type="button" onClick={() => setStageFull(false)}
                className="absolute left-3 top-14 z-20 rounded-full bg-ink-900/85 px-3 py-1.5 text-xs font-bold text-white shadow-lg">
                Exit full screen
              </button>
              <button type="button" onClick={() => setStagePaused((v) => !v)}
                className="absolute right-3 top-14 z-20 rounded-full bg-ink-900/85 px-3 py-1.5 text-xs font-bold text-white shadow-lg">
                {stagePaused ? "Resume" : "Pause"}
              </button>
              {stagePaused && (
                <p className="absolute inset-x-0 top-24 z-20 mx-auto w-fit rounded-full bg-ink-900/90 px-4 py-2 text-sm font-bold text-white shadow-lg">
                  Paused — {gameSpec?.customFlavorText.announcerCallouts[0] ?? ""}
                </p>
              )}
            </>
          )}
          {/* Scoreboard + lives + timer, over the world. z-10 puts
              it above the canvas (Wave 19 Job D — the canvas is
              z-0; without this the overlays painted underneath it). */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap items-center gap-2 p-3">
            {playerLabels.map((label, i) => (
              <span
                key={`${label}-${i}`}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium shadow-md ${
                  i === turn
                    ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white"
                    : "bg-white/90 text-ink-700"
                }`}
                title={`${label} — ${correctCounts[i] ?? 0} correct`}
              >
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: PLAYER_COLORS[i % PLAYER_COLORS.length] }}
                />
                {relayActive ? label : `Player ${i + 1}`}: {scores[i] ?? 0} pts
                {i === turn ? " · your turn" : ""}
              </span>
            ))}
            <span className="inline-flex items-center gap-1 rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-rose-700 shadow-md">
              <Heart className="h-3.5 w-3.5 fill-rose-500 text-rose-500" /> {lives}{" "}
              {lives === 1 ? "life" : "lives"}
            </span>
            {streaks[turn] !== undefined && streaks[turn] >= 2 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800 shadow-md">
                <Flame className="h-3.5 w-3.5" /> {streaks[turn]} in a row
              </span>
            )}
            {timedSeconds && timeLeft !== null && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold shadow-md ${
                  timeLeft <= 5
                    ? "animate-pulse bg-rose-100 text-rose-700"
                    : "bg-amber-100 text-amber-800"
                }`}
              >
                <Timer className="h-3.5 w-3.5" /> {timeLeft}s left
              </span>
            )}
          </div>

          {/* Power-ups, over the world (bottom-left). z-10: these
              are buttons — under the canvas they could never be
              tapped (Wave 19 Job D). */}
          {(powerUps.length > 0 || shieldActive) && (
            <div className="absolute bottom-3 left-3 z-10 flex max-w-[70%] flex-wrap items-center gap-2">
              {shieldActive && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 shadow-md">
                  <Shield className="h-3.5 w-3.5" /> Shield armed — next correct
                  answer scores double
                </span>
              )}
              {(["freeze", "fifty", "shield"] as ArenaPowerUpKind[]).map((kind) => {
                const count = powerUps.filter((p) => p === kind).length;
                if (count === 0) return null;
                const disabled = !!selected || (kind === "freeze" && playerCount < 2);
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => onUsePowerUp(kind)}
                    disabled={disabled}
                    className="inline-flex items-center gap-1.5 rounded-full bg-violet-100 px-3 py-1.5 text-xs font-bold text-violet-800 shadow-md transition hover:bg-violet-200 disabled:opacity-50"
                  >
                    {powerUpLabelFor(gameSpec, kind, POWER_UP_LABELS[kind])}
                    {count > 1 ? ` ×${count}` : ""}
                  </button>
                );
              })}
            </div>
          )}

          {/* On-screen movement pad (touch / mouse). z-10 puts it
              above the canvas: before this wave the pad sat under
              the canvas and no tap ever reached a button (Wave 19
              Job D). onPointerCancel releases the key if the press
              is interrupted, so the avatar never keeps walking. */}
          <div
            className="absolute bottom-3 right-3 z-10 grid grid-cols-3 gap-1"
            aria-label="Move your avatar"
          >
            <span />
            <button
              type="button"
              aria-label="Move up"
              className={padButton}
              onPointerDown={padDown("w")}
              onPointerUp={padUp("w")}
              onPointerLeave={padUp("w")}
              onPointerCancel={padUp("w")}
            >
              ▲
            </button>
            <span />
            <button
              type="button"
              aria-label="Move left"
              className={padButton}
              onPointerDown={padDown("a")}
              onPointerUp={padUp("a")}
              onPointerLeave={padUp("a")}
              onPointerCancel={padUp("a")}
            >
              ◀
            </button>
            <button
              type="button"
              aria-label="Move down"
              className={padButton}
              onPointerDown={padDown("s")}
              onPointerUp={padUp("s")}
              onPointerLeave={padUp("s")}
              onPointerCancel={padUp("s")}
            >
              ▼
            </button>
            <button
              type="button"
              aria-label="Move right"
              className={padButton}
              onPointerDown={padDown("d")}
              onPointerUp={padUp("d")}
              onPointerLeave={padUp("d")}
              onPointerCancel={padUp("d")}
            >
              ▶
            </button>
          </div>

          {/* World note (coin found / prop tapped). z-10: under the
              canvas this note was invisible even when the tap
              handler fired (Wave 19 Job D). */}
          {worldNote && (
            <p className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-ink-900/85 px-4 py-1.5 text-xs font-bold text-white shadow-lg">
              {worldNote}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 bg-white px-4 py-2.5">
          <p className="text-xs font-medium text-ink-500">
            Move with <strong>WASD</strong> or <strong>arrow keys</strong> (or
            the pad) · drag to look around · tap coins to collect them · a
            correct answer moves your avatar a tile
            {isPowerUpTile(current)
              ? ` · this is a power-up tile — answer right to earn: ${POWER_UP_LABELS[powerUpTileKind(current) ?? "fifty"]}`
              : ""}
          </p>
          <span className="chip">
            {concept ? `${concept.mechanic} · ` : ""}
            {total} tiles to the finish
          </span>
        </div>

        {relayActive && relayHandoff && (
          <p className="border-t border-ink-100 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900">
            🤝 {relayHandoff}
          </p>
        )}
      </div>

      {/* The question driving this tile — shared with the 2D realm.
          The wrapper carries the mount ref (Wave 26 Job B): the
          per-question timer waits until this panel is displayed. */}
      <div ref={questionPanelRef}>
        <ArenaQuestionPanel
          question={question}
          current={current}
          total={total}
          removedOptions={removedOptions}
          selected={selected}
          timedOut={timedOut}
          lastAward={lastAward}
          relayActive={relayActive}
          relayNextName={relayNextName}
          isLastQuestion={isLastQuestion}
          onPick={onPick}
          onNext={onNext}
          onAskTutor={onAskTutor}
        />
      </div>
    </div>
  );
  // Wave 43.2: full-screen stage portals to body — an in-tree
  // fixed overlay is trapped by the transformed Arena section
  // ancestor (animate-fade-up fill both) under the site header.
  return stageFull && sceneConfig ? (
    <ArenaOverlay label={`${gameSpec?.title ?? "Battle Realm"} 3D game`}>
      {stage}
    </ArenaOverlay>
  ) : (
    stage
  );
}
