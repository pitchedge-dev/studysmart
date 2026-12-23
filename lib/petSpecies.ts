/**
 * Study pet species (Dec 23 2026) — the pet you CHOOSE at hatch.
 *
 * Aarav's rule: at the 1-day-streak hatch the user chooses which pet
 * they want, and that pet stays their logo. Species ids are exactly
 * the built-in avatar ids (lib/avatar.ts), so the chosen pet renders
 * through the one shared Avatar component everywhere a face shows —
 * header, profile/account, Battle Arena, Friends, group chats — by
 * writing profiles.avatar_choice. No second identity system.
 */
import { AVATAR_CHOICES, isValidAvatarChoice } from "./avatar";

export type PetSpecies = {
  id: string;
  label: string;
  emoji: string;
  /** One-line personality shown in the chooser. */
  trait: string;
};

const TRAITS: Record<string, { emoji: string; trait: string }> = {
  fox: { emoji: "🦊", trait: "Quick and clever — loves a tricky question" },
  panda: { emoji: "🐼", trait: "Calm and steady — never rushes, never quits" },
  robot: { emoji: "🤖", trait: "Logical and tireless — built for streaks" },
  cat: { emoji: "🐱", trait: "Curious and independent — studies its own way" },
  dog: { emoji: "🐶", trait: "Loyal and upbeat — cheers every session" },
  penguin: { emoji: "🐧", trait: "Cool under pressure — exam-day energy" },
  frog: { emoji: "🐸", trait: "Bouncy and brave — leaps into hard topics" },
  lion: { emoji: "🦁", trait: "Bold and proud — leads the pack" },
  owl: { emoji: "🦉", trait: "Wise and watchful — remembers everything" },
  koala: { emoji: "🐨", trait: "Gentle and focused — slow, deep learning" },
  tiger: { emoji: "🐯", trait: "Fierce competitor — Arena ready" },
  monkey: { emoji: "🐵", trait: "Playful and inventive — learns by doing" },
  alien: { emoji: "👽", trait: "Out of this world — thinks differently" },
  unicorn: { emoji: "🦄", trait: "Rare and magical — one of a kind, like you" },
  bear: { emoji: "🐻", trait: "Strong and warm — a steady study buddy" },
  rabbit: { emoji: "🐰", trait: "Fast and bright — hops through homework" },
  turtle: { emoji: "🐢", trait: "Patient and wise — slow and steady wins" },
  elephant: { emoji: "🐘", trait: "Never forgets — memory champion" },
  giraffe: { emoji: "🦒", trait: "Sees the big picture — tall goals" },
  zebra: { emoji: "🦓", trait: "One of a kind — no two stripes alike" },
  hippo: { emoji: "🦛", trait: "Chill and mighty — calm under pressure" },
  deer: { emoji: "🦌", trait: "Gentle and alert — quick to spot answers" },
  raccoon: { emoji: "🦝", trait: "Clever problem-solver — finds every trick" },
  sheep: { emoji: "🐑", trait: "Soft and kind — cozy study sessions" },
  hamster: { emoji: "🐹", trait: "Tiny and tireless — runs the wheel daily" },
};

export const PET_SPECIES: readonly PetSpecies[] = AVATAR_CHOICES.map((c) => ({
  id: c.id,
  label: c.label,
  emoji: TRAITS[c.id]?.emoji ?? "🐾",
  trait: TRAITS[c.id]?.trait ?? "Your study companion",
}));

export function isValidPetSpecies(value: unknown): value is string {
  return isValidAvatarChoice(value);
}

export function petSpeciesById(id: unknown): PetSpecies | null {
  if (!isValidPetSpecies(id)) return null;
  return PET_SPECIES.find((s) => s.id === id) ?? null;
}
