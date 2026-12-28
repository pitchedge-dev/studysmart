/**
 * Wave 71 — My Pet section: ONE lifecycle, plain words.
 *
 * The egg IS the pet. There is one companion per account: it starts
 * as an egg, hatches at a 1-day streak, you choose its species, and
 * it grows with your streak. It never dies — a break just makes it
 * sleepy. The pet is a side reward for studying, never the main game.
 */
import type { PetEggState } from "./petEgg";

export type PetStage = "signed-out" | "egg" | "choose" | "pet";

export function petStage(userId: string | null, egg: PetEggState | null): PetStage {
  if (!userId) return "signed-out";
  if (!egg || !egg.hatched) return "egg";
  if (!egg.petSpeciesId) return "choose";
  return "pet";
}

/** One name for the one companion — egg name and pet name are the same name. */
export function companionName(egg: PetEggState | null): string {
  return egg?.petName ?? egg?.eggName ?? "Your pet";
}

export const PET_LIFECYCLE = [
  { title: "1. You get an egg", body: "Every account starts with one egg. The egg is your pet — same companion, just young." },
  { title: "2. Study one day to hatch it", body: "A 1-day streak hatches the egg. Then you choose which animal it is, and it becomes your logo around the site." },
  { title: "3. It lives its own life — you improve it", body: "No controls, ever. It walks around its home by itself, reads in its library, eats, naps and plays. Longer streaks grow it through Baby, Young, Adult and Elder, and coins from studying upgrades its home, books and clothes." },
  { title: "4. It never dies", body: "Take a break and it just gets sleepy. Study again and it wakes up. A Streak Shield can freeze your streak for a missed day." },
] as const;

export function petStatusLine(stage: PetStage, name: string, streak: number): string {
  switch (stage) {
    case "signed-out":
      return "Sign in and your egg is waiting — one study day hatches it.";
    case "egg":
      return `${name} is still an egg. Study today and it hatches.`;
    case "choose":
      return `${name} hatched! Choose which animal it is.`;
    case "pet":
      return streak > 0
        ? `${name} is happy — ${streak}-day streak. Studying is what grows your pet.`
        : `${name} is a bit sleepy. A little studying today wakes it up.`;
  }
}
