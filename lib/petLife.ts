/**
 * Wave 104 — autonomous pet life (Aarav Dec 27).
 *
 * The pet is NOT controlled. No buttons, no joystick, no tap-to-walk,
 * no WASD — it is a little buddy living its own life in its home,
 * and studying (coins) is how you improve that life. It walks itself
 * between places and does things on its own: reads in the library,
 * eats, naps in the sun, explores the garden, plays, rests at home.
 */

export type PetActivityId =
  | "read" | "eat" | "nap" | "explore" | "play" | "garden" | "home" | "drink";

export interface PetActivity {
  id: PetActivityId;
  /** Where it goes, as fractions of the island radius (x, z). */
  place: readonly [number, number];
  /** Seconds it stays doing this before choosing the next thing. */
  seconds: number;
  /** Status line shown while it does this ("{name} is …"). */
  doing: string;
  /** Status line while walking there. */
  heading: string;
  pose: "sit" | "stand" | "lie" | "hop";
  headDown: boolean;
}

export const PET_ACTIVITIES: readonly PetActivity[] = [
  { id: "read", place: [0.42, -0.36], seconds: 11, doing: "sitting with a book in the library", heading: "heading to the library", pose: "sit", headDown: true },
  { id: "garden", place: [-0.5, 0.3], seconds: 8, doing: "sniffing around the garden", heading: "wandering into the garden", pose: "stand", headDown: true },
  { id: "eat", place: [0.52, 0.34], seconds: 8, doing: "eating from its bowl", heading: "trotting over for a snack", pose: "stand", headDown: true },
  { id: "play", place: [-0.28, 0.48], seconds: 7, doing: "playing in the meadow", heading: "bounding off to play", pose: "hop", headDown: false },
  { id: "home", place: [-0.1, -0.2], seconds: 9, doing: "resting by its house", heading: "heading home", pose: "sit", headDown: false },
  { id: "drink", place: [0.58, 0.42], seconds: 6, doing: "drinking from its bowl", heading: "going for a drink", pose: "stand", headDown: true },
  { id: "explore", place: [0.28, 0.1], seconds: 8, doing: "looking around its home", heading: "exploring somewhere new", pose: "stand", headDown: true },
  { id: "nap", place: [0.12, 0.52], seconds: 12, doing: "lying on its sunny bed", heading: "finding a sunny spot", pose: "lie", headDown: true },
] as const;

/** Pick the next thing to do — never the same twice in a row. */
export function nextPetActivity(
  current: PetActivityId | null,
  rand: () => number = Math.random,
): PetActivity {
  const options = PET_ACTIVITIES.filter((a) => a.id !== current);
  return options[Math.min(options.length - 1, Math.floor(rand() * options.length))];
}

export function petActivityLine(name: string, activity: PetActivity, walking: boolean): string {
  return `${name} is ${walking ? activity.heading : activity.doing} — all on its own.`;
}

/**
 * Wave 113 — subtitle/clip sync. The status line is derived from the
 * pet's ACTUAL visual state (body speed + phase), never from intent:
 * it only says "walking" while the body is moving at walk speed,
 * only says the doing-line once it has arrived and stopped, and
 * says "standing still" while it turns or gathers itself. The clip
 * role comes from the same mapping, so words and animation cannot
 * drift apart.
 */
export type PetVisualState = "standing" | "walking" | "running" | "doing";
export type PetClipRole = "idle" | "walk" | "run" | "eat" | "rest" | "play" | "sniff";

/** Destination noun per activity, for standing/walking lines. */
export const PET_PLACE_LABEL: Record<PetActivityId, string> = {
  read: "the library", garden: "the garden", eat: "its food bowl",
  play: "the meadow", home: "its house", drink: "its water bowl",
  explore: "a new corner of its home", nap: "its sunny bed",
};

/** Clip role while doing each activity (single source of truth). */
export const PET_DOING_CLIP: Record<PetActivityId, PetClipRole> = {
  read: "rest", home: "rest", nap: "rest",
  eat: "eat", drink: "eat",
  garden: "sniff", explore: "sniff",
  play: "play",
};

export function petClipRole(activity: PetActivity, visual: PetVisualState): PetClipRole {
  if (visual === "walking") return "walk";
  if (visual === "running") return activity.id === "play" ? "play" : "run";
  if (visual === "standing") return "idle";
  return PET_DOING_CLIP[activity.id];
}

/**
 * Visual state from measured body speed. `cruise` is the natural
 * walk speed; running is clearly above it (play circling).
 */
export function petVisualState(
  phase: "walking" | "doing", bodySpeed: number, cruise: number,
): PetVisualState {
  if (bodySpeed > Math.max(0.12, cruise * 1.45)) return "running";
  if (bodySpeed > 0.12) return "walking";
  return phase === "doing" ? "doing" : "standing";
}

export function petVisualLine(
  name: string, activity: PetActivity, visual: PetVisualState,
  restClipName?: string | null,
): string {
  const place = PET_PLACE_LABEL[activity.id];
  switch (visual) {
    case "standing":
      return `${name} is standing still, looking toward ${place} — all on its own.`;
    case "walking":
      return activity.id === "play"
        ? `${name} is walking around the meadow — all on its own.`
        : `${name} is walking to ${place} — all on its own.`;
    case "running":
      return activity.id === "play"
        ? `${name} is running around the meadow — all on its own.`
        : `${name} is running to ${place} — all on its own.`;
    case "doing": {
      // Rest wording follows the clip that is actually playing:
      // lie-down/sleep = lying, sit = sitting, idle = standing.
      if (PET_DOING_CLIP[activity.id] === "rest" && restClipName) {
        const where = activity.id === "read" ? "with a book in the library"
          : activity.id === "nap" ? "on its sunny bed" : "by its house";
        if (/lie|sleep/.test(restClipName)) return `${name} is lying down ${where} — all on its own.`;
        if (/sit/.test(restClipName)) return `${name} is sitting ${where} — all on its own.`;
        return `${name} is standing ${where} — all on its own.`;
      }
      return `${name} is ${activity.doing} — all on its own.`;
    }
  }
}
