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
  { id: "read", place: [0.42, -0.36], seconds: 11, doing: "reading a book in the library", heading: "heading to the library", pose: "sit", headDown: true },
  { id: "garden", place: [-0.5, 0.3], seconds: 8, doing: "sniffing around the garden", heading: "wandering into the garden", pose: "stand", headDown: true },
  { id: "eat", place: [0.52, 0.34], seconds: 8, doing: "having a snack", heading: "trotting over for a snack", pose: "stand", headDown: true },
  { id: "play", place: [-0.28, 0.48], seconds: 7, doing: "playing in the meadow", heading: "bounding off to play", pose: "hop", headDown: false },
  { id: "home", place: [-0.1, -0.2], seconds: 9, doing: "resting by its house", heading: "heading home", pose: "sit", headDown: false },
  { id: "drink", place: [0.58, 0.42], seconds: 6, doing: "getting a drink", heading: "going for a drink", pose: "stand", headDown: true },
  { id: "explore", place: [0.28, 0.1], seconds: 8, doing: "exploring its home", heading: "exploring somewhere new", pose: "stand", headDown: true },
  { id: "nap", place: [0.12, 0.52], seconds: 12, doing: "napping in the sun", heading: "finding a sunny spot", pose: "lie", headDown: true },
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
