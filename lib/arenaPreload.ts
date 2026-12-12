/**
 * Arena asset preload cache + honest loading progress (Wave 43 Job T).
 *
 * The lobby wait is where a weak device should pay the scene-build cost —
 * not mid-question. This module is the pure core for that:
 *
 *   - A bounded LRU cache keyed by spec theme + mechanic, so re-entering
 *     the same realm (or a second game in the same theme) reuses what was
 *     already built instead of rebuilding it. Bounded because a cached
 *     scene holds GPU/CPU memory a 4GB Chromebook cannot spare; the oldest
 *     entry is evicted (and handed back so the caller can dispose it).
 *   - An ordered step list for one preload, and a progress state whose
 *     percent is ONLY ever done/total of real finished steps. It never
 *     creeps upward on a timer and never shows 100% before the last step
 *     really finished — if a step fails, the state says which one and the
 *     percent stays honest (the caller then falls back to the 2D realm or
 *     a plain error, never a fake-ready 3D scene).
 *
 * Contract for the scene assembler (Job S) / lobby (Job D): build steps in
 * `arenaPreloadSteps(theme, mechanic)` order during the lobby, call
 * `advance(stepId)` as each really completes, `put` the built bundle in
 * the cache under `arenaPreloadKey(theme, mechanic)`, and dispose whatever
 * `put`/`evict` returns. Cache identity is theme+mechanic only — questions,
 * scores and player state are never cached here.
 *
 * Pure, no DOM, no Three.js.
 */

export function arenaPreloadKey(theme: string, mechanic: string): string {
  return `${String(theme ?? "").trim().toLowerCase()}::${String(mechanic ?? "").trim().toLowerCase()}`;
}

export type ArenaPreloadStep = { id: string; label: string };

/** Ordered build steps for one realm preload. Labels are student-facing
 *  loading copy; ids are stable for progress accounting. */
const THEME_DISPLAY: Record<string, string> = {
  cyber_vault: "Crystal Vault",
  fantasy_castle: "Dragon's Keep",
  space_station: "Space Station",
  volcano_island: "Magma Climb / Space Race",
  underwater_lab: "Underwater Lab",
  neon_city: "Cyber Factory",
};
const MECHANIC_DISPLAY: Record<string, string> = {
  mystery_chest_heist: "vault heist",
  tower_defense_waves: "boss raid",
  factory_tycoon_upgrades: "factory",
  vertical_race_climb: "climb race",
  boss_hp_raid: "boss raid",
  "crystal-vault": "vault heist",
  "dragons-keep": "boss raid",
  "cyber-factory": "factory",
  "magma-climb": "climb race",
};

/** Themed display name for a theme/mechanic codename — loading copy
 *  must never leak internal ids like "mystery_chest_heist". */
export function arenaDisplayName(codename: string): string {
  const key = String(codename ?? "").trim();
  return (
    THEME_DISPLAY[key] ??
    MECHANIC_DISPLAY[key] ??
    key.replace(/[_-]+/g, " ").trim() ??
    "arena"
  );
}

export function arenaPreloadSteps(theme: string, mechanic: string): ArenaPreloadStep[] {
  const t = arenaDisplayName(theme) || "arena";
  const m = arenaDisplayName(mechanic) || "game";
  const steps: ArenaPreloadStep[] = [
    { id: "theme-materials", label: `Painting the ${t} world` },
    { id: "mechanic-props", label: `Placing the ${m} pieces` },
    { id: "tiles-avatars", label: "Setting out the path and players" },
    { id: "particles-effects", label: "Adding the sparkle" },
    { id: "first-frame", label: "Checking it runs smoothly" },
  ];
  // Defensive dedupe by id, first wins — progress math assumes unique ids.
  const seen = new Set<string>();
  return steps.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
}

export type PreloadProgressState = {
  done: number;
  total: number;
  /** Real finished fraction, 0..100. Never estimated. */
  percent: number;
  /** Label of the step currently expected, or null when finished. */
  currentLabel: string | null;
  complete: boolean;
  /** Step ids that failed, in order. Non-empty means NOT ready. */
  failed: string[];
};

export type PreloadProgress = {
  state: () => PreloadProgressState;
  /** Mark a step really finished. Unknown/duplicate ids are ignored. */
  advance: (stepId: string) => PreloadProgressState;
  /** Mark a step failed. Progress stops claiming readiness. */
  fail: (stepId: string) => PreloadProgressState;
};

export function createPreloadProgress(steps: readonly ArenaPreloadStep[]): PreloadProgress {
  const ids = steps.map((s) => s.id);
  const doneIds = new Set<string>();
  const failedIds: string[] = [];

  function state(): PreloadProgressState {
    const total = ids.length;
    const done = doneIds.size;
    const next = steps.find((s) => !doneIds.has(s.id) && !failedIds.includes(s.id));
    return {
      done,
      total,
      percent: total === 0 ? 100 : Math.floor((done / total) * 100),
      currentLabel: next ? next.label : null,
      complete: total > 0 && done === total && failedIds.length === 0,
      failed: [...failedIds],
    };
  }

  return {
    state,
    advance(stepId) {
      if (ids.includes(stepId) && !failedIds.includes(stepId)) doneIds.add(stepId);
      return state();
    },
    fail(stepId) {
      if (ids.includes(stepId) && !doneIds.has(stepId) && !failedIds.includes(stepId)) {
        failedIds.push(stepId);
      }
      return state();
    },
  };
}

export type ArenaPreloadCache<T> = {
  get: (theme: string, mechanic: string) => T | undefined;
  has: (theme: string, mechanic: string) => boolean;
  /**
   * Store a built bundle. Returns any evicted entries (oldest first, plus a
   * replaced same-key entry) so the caller can dispose GPU resources.
   */
  put: (theme: string, mechanic: string, value: T) => T[];
  /** Remove one entry, returning it for disposal. */
  evict: (theme: string, mechanic: string) => T | undefined;
  /** Remove everything, returning all entries for disposal. */
  clear: () => T[];
  size: () => number;
  keys: () => string[];
  stats: () => { hits: number; misses: number; evictions: number };
};

/**
 * Bounded LRU. Default capacity 3 realms: enough for "play again / switch
 * game mode in the same theme" without holding a library of scenes in
 * memory on a low-RAM device.
 */
export function createArenaPreloadCache<T>(capacity = 3): ArenaPreloadCache<T> {
  const cap = Math.max(1, Math.floor(capacity) || 1);
  const map = new Map<string, T>(); // insertion order = LRU order
  let hits = 0;
  let misses = 0;
  let evictions = 0;

  return {
    get(theme, mechanic) {
      const key = arenaPreloadKey(theme, mechanic);
      const value = map.get(key);
      if (value === undefined) {
        misses++;
        return undefined;
      }
      hits++;
      map.delete(key);
      map.set(key, value); // most-recently-used
      return value;
    },
    has: (theme, mechanic) => map.has(arenaPreloadKey(theme, mechanic)),
    put(theme, mechanic, value) {
      const key = arenaPreloadKey(theme, mechanic);
      const evicted: T[] = [];
      const replaced = map.get(key);
      if (replaced !== undefined && replaced !== value) evicted.push(replaced);
      map.delete(key);
      map.set(key, value);
      while (map.size > cap) {
        const oldestKey = map.keys().next().value as string;
        const oldest = map.get(oldestKey) as T;
        map.delete(oldestKey);
        evicted.push(oldest);
        evictions++;
      }
      return evicted;
    },
    evict(theme, mechanic) {
      const key = arenaPreloadKey(theme, mechanic);
      const value = map.get(key);
      if (value !== undefined) {
        map.delete(key);
        evictions++;
      }
      return value;
    },
    clear() {
      const all = [...map.values()];
      evictions += all.length;
      map.clear();
      return all;
    },
    size: () => map.size,
    keys: () => [...map.keys()],
    stats: () => ({ hits, misses, evictions }),
  };
}
