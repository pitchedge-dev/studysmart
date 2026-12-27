/**
 * Pet portraits (Wave 89, Dec 27 2026) — snapshots of the ACTUAL
 * 3D pet model (lib/petModel.ts, the same builder the habitat
 * renders live), one per species. Aarav rejected the flat cartoon
 * faces: the chooser, header/logo, profile, Arena and Friends now
 * show the real 3D pet, rendered offscreen once per species and
 * cached in memory + localStorage. Egg = pet = habitat = logo.
 */
import * as THREE from "three";
import { buildPetForSpecies } from "./petModel";
import { isValidPetSpecies } from "./petSpecies";

const CACHE_VERSION = "w89-v2";
const RENDER_PX = 256;

const memoryCache = new Map<string, string>();
let renderer: THREE.WebGLRenderer | null = null;
let queue: Promise<unknown> = Promise.resolve();

function storageKey(speciesId: string): string {
  return `studysmart-pet-portrait:${CACHE_VERSION}:${speciesId}`;
}

function readStored(speciesId: string): string | null {
  try {
    const v = window.localStorage.getItem(storageKey(speciesId));
    return v && v.startsWith("data:image/") ? v : null;
  } catch {
    return null;
  }
}

function store(speciesId: string, url: string): void {
  try {
    window.localStorage.setItem(storageKey(speciesId), url);
  } catch {
    // Quota/private mode — memory cache still serves this session.
  }
}

function getRenderer(): THREE.WebGLRenderer {
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    renderer.setSize(RENDER_PX, RENDER_PX);
    renderer.setPixelRatio(1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
  }
  return renderer;
}

function disposeGroup(group: THREE.Object3D): void {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const m = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(m)) m.forEach((x) => x.dispose());
    else m?.dispose();
  });
}

/** Render one species portrait now (synchronous GPU work, ~ms). */
function renderPortrait(speciesId: string): string {
  const r = getRenderer();
  const scene = new THREE.Scene();
  // Same lighting recipe as the habitat so colors match exactly.
  scene.add(new THREE.HemisphereLight(0xd8f3ff, 0x5da244, 0.95));
  const fill = new THREE.DirectionalLight(0xbfe3ff, 0.55);
  fill.position.set(-10, 7, 10);
  scene.add(fill);
  const sun = new THREE.DirectionalLight(0xffe9bd, 2.6);
  sun.position.set(9, 14, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(512, 512);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 4;
  sun.shadow.camera.left = -4;
  sun.shadow.camera.right = 4;
  sun.shadow.camera.top = 4;
  sun.shadow.camera.bottom = -4;
  scene.add(sun);

  // Soft grass disc the pet stands on, like its habitat island.
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(1.35, 1.22, 0.22, 40),
    new THREE.MeshStandardMaterial({ color: 0x46b233, roughness: 0.95 })
  );
  disc.position.y = -0.11;
  disc.receiveShadow = true;
  scene.add(disc);
  const earth = new THREE.Mesh(
    new THREE.CylinderGeometry(1.22, 0.55, 0.7, 36),
    new THREE.MeshStandardMaterial({ color: 0x8a5a3b, roughness: 0.95 })
  );
  earth.position.y = -0.55;
  scene.add(earth);

  const pet = buildPetForSpecies(speciesId, [], "young");
  pet.rotation.y = 0.38;
  scene.add(pet);

  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);
  camera.position.set(2.0, 1.95, 3.9);
  camera.lookAt(0, 0.88, 0);

  r.render(scene, camera);
  const url = r.domElement.toDataURL("image/png");
  disposeGroup(scene);
  return url;
}

/**
 * Portrait data URL for a species, or null for an invalid id /
 * non-browser. Renders are serialized through one offscreen
 * renderer so the 25-species chooser never spins up 25 contexts.
 */
export function petPortrait(speciesId: string): Promise<string | null> {
  if (!isValidPetSpecies(speciesId) || typeof window === "undefined") {
    return Promise.resolve(null);
  }
  const hit = memoryCache.get(speciesId) ?? readStored(speciesId);
  if (hit) {
    memoryCache.set(speciesId, hit);
    return Promise.resolve(hit);
  }
  const job = queue.then(() => {
    const again = memoryCache.get(speciesId);
    if (again) return again;
    try {
      const url = renderPortrait(speciesId);
      memoryCache.set(speciesId, url);
      store(speciesId, url);
      return url;
    } catch {
      return null; // WebGL unavailable — caller shows the color disc.
    }
  });
  queue = job.catch(() => null);
  return job;
}

/** Synchronous cache peek (memory only) for first paint. */
export function cachedPetPortrait(speciesId: string): string | null {
  return memoryCache.get(speciesId) ?? null;
}
