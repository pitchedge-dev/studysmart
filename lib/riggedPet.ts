/**
 * Wave 105 — Blender/rigged pet models (Aarav Dec 27: the live pet
 * was still the weak first-draft procedural animation he declined;
 * he wants the hyper-focused Blender animation with good walking).
 *
 * Species with a real rigged model + walk/run/idle clips load a GLB
 * from /pets/ and animate with a phase-locked gait: clip phase
 * advances by distance travelled ÷ stride length, so feet match
 * ground speed at any speed — no sliding (the v4 sample fix, now
 * live). Native walk/run speeds below were MEASURED by FK sampling
 * of the toe bones in each GLB (stance-phase median foot speed,
 * Dec 27), not guessed.
 *
 * Models: Grab3D CC0 rigged animals, decimated/optimized to ~50k
 * tris + 1024 webp textures + meshopt (1.2–2.3 MB each, loaded
 * on demand only for the chosen species). Dog is the Blender
 * pipeline export from the v4 sample (golden retriever). Lion and
 * tiger have no rigged CC0 model, so their static CC0 meshes were
 * rigged in Blender by transferring the jaguar rig + actions onto
 * them (weight transfer + region constraints, proof frames in
 * hidden_files/wave105). Fox retarget failed quality (tail/leg
 * plank) and was NOT integrated.
 *
 * Species NOT listed here have no rigged CC0 model found yet and
 * keep the procedural pet — never a different animal standing in
 * (one-pet identity rule: a fox must look like a fox).
 */

export interface RiggedPetSpec {
  /** GLB under public/. */
  url: string;
  /** Measured stance-phase foot speed of the walk clip at native scale (units/s). */
  nativeWalkSpeed: number;
  /** Measured stance-phase foot speed of the run clip at native scale. */
  nativeRunSpeed: number;
  /** Native model length (max of x/z bbox) — used to scale to scene size. */
  nativeLength: number;
  /** Scene length at stage scale 1 (habitat units). */
  targetLength: number;
  /** Clip names by role; first present in the GLB wins. */
  clips: {
    idle: string[];
    walk: string[];
    run: string[];
    eat: string[];
    rest: string[]; // sit / lie / sleep
    play: string[];
    sniff: string[];
  };
}

export const RIGGED_PETS: Record<string, RiggedPetSpec> = {
  dog: {
    url: "/pets/dog.glb",
    nativeWalkSpeed: 0.913, nativeRunSpeed: 4.396, nativeLength: 1.1, targetLength: 1.55,
    clips: { idle: ["idle"], walk: ["walk"], run: ["run"], eat: ["eat"], rest: ["sit"], play: ["run"], sniff: ["eat", "idle"] },
  },
  cat: {
    url: "/pets/cat.glb",
    nativeWalkSpeed: 0.815, nativeRunSpeed: 3.943, nativeLength: 0.999, targetLength: 1.35,
    clips: { idle: ["idle"], walk: ["walk"], run: ["run"], eat: ["act-cute", "idle"], rest: ["sleep", "idle"], play: ["run", "act-cute"], sniff: ["idle"] },
  },
  bear: {
    url: "/pets/bear.glb",
    nativeWalkSpeed: 2.154, nativeRunSpeed: 9.857, nativeLength: 2.397, targetLength: 1.9,
    clips: { idle: ["idle"], walk: ["walk"], run: ["run"], eat: ["idle"], rest: ["lie-down", "idle"], play: ["run"], sniff: ["idle"] },
  },
  deer: {
    url: "/pets/deer.glb",
    nativeWalkSpeed: 2.37, nativeRunSpeed: 9.705, nativeLength: 2.126, targetLength: 1.7,
    clips: { idle: ["idle", "look-around"], walk: ["walk"], run: ["run"], eat: ["look-around", "idle"], rest: ["idle"], play: ["jump", "run"], sniff: ["look-around", "idle"] },
  },
  lion: {
    url: "/pets/lion.glb",
    nativeWalkSpeed: 1.5, nativeRunSpeed: 6.8, nativeLength: 1.86, targetLength: 1.8,
    clips: { idle: ["idle"], walk: ["walk"], run: ["run"], eat: ["idle"], rest: ["lie-down", "idle"], play: ["pounce", "run"], sniff: ["idle"] },
  },
  tiger: {
    url: "/pets/tiger.glb",
    nativeWalkSpeed: 1.55, nativeRunSpeed: 6.9, nativeLength: 1.9, targetLength: 1.75,
    clips: { idle: ["idle"], walk: ["walk"], run: ["run"], eat: ["idle"], rest: ["lie-down", "idle"], play: ["pounce", "run"], sniff: ["idle"] },
  },
  hamster: {
    url: "/pets/hamster.glb",
    nativeWalkSpeed: 0.127, nativeRunSpeed: 0.453, nativeLength: 0.17, targetLength: 0.85,
    clips: { idle: ["idle", "look-around"], walk: ["walk"], run: ["run"], eat: ["sniff", "idle"], rest: ["idle"], play: ["run"], sniff: ["sniff", "idle"] },
  },
};

export function riggedPetFor(speciesId: string): RiggedPetSpec | null {
  return RIGGED_PETS[speciesId] ?? null;
}

/**
 * Phase-locked gait math. The walk clip's feet move backward at
 * nativeWalkSpeed (native scale) during stance; scaled to the scene
 * by `scale`, one full clip cycle covers stride = speed × duration
 * scene units. Advancing phase by step ÷ stride keeps planted feet
 * stationary relative to the ground at ANY body speed.
 */
export function gaitStride(nativeSpeed: number, scale: number, clipDuration: number): number {
  return Math.max(0.0001, nativeSpeed * scale * clipDuration);
}

export function advancePhase(phase: number, step: number, stride: number): number {
  return phase + step / Math.max(0.0001, stride);
}

/** Scale factor from native model units to scene units for a stage. */
export function riggedScale(spec: RiggedPetSpec, stageScale: number): number {
  return (spec.targetLength / spec.nativeLength) * stageScale;
}

/** Natural ground speed of the walk clip once scaled into the scene. */
export function sceneWalkSpeed(spec: RiggedPetSpec, stageScale: number): number {
  return spec.nativeWalkSpeed * riggedScale(spec, stageScale);
}
