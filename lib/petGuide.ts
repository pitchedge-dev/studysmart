import { nextEvolutionStage, nextHabitatUpgrade, speciesHabitatLabel, type PetMood } from "./petHabitat";

/** Pet guide: the pet tells you your single next step, tap jumps there. */
export type PetGuideAction = "adopt" | "upgrade" | "study" | "streak";
export type PetGuideStep = { message: string; cta: string; action: PetGuideAction };

export function petGuideNextStep(input: {
  petName: string;
  speciesId: string;
  streak: number;
  mood: PetMood;
  habitatTier: number;
  xpBalance: number;
  canAdopt: boolean;
}): PetGuideStep {
  const { petName, speciesId, streak, mood, habitatTier, xpBalance, canAdopt } = input;
  if (canAdopt) {
    return {
      message: `We maxed out, ${petName} is a legend! Ready to adopt a new friend?`,
      cta: "Adopt another pet →",
      action: "adopt",
    };
  }
  const upgrade = nextHabitatUpgrade(habitatTier);
  if (upgrade && xpBalance >= upgrade.costXp) {
    return {
      message: `You have enough coins! Upgrade my home to ${speciesHabitatLabel(speciesId, upgrade.next.tier)}?`,
      cta: "Upgrade my home →",
      action: "upgrade",
    };
  }
  if (mood === "sleepy") {
    return {
      message: "I'm sleepy… study a little today and I'll wake right up!",
      cta: "Jump to studying →",
      action: "study",
    };
  }
  const next = nextEvolutionStage(streak);
  if (next && next.daysLeft <= 3) {
    return {
      message: `Only ${next.daysLeft} more day${next.daysLeft === 1 ? "" : "s"} until I grow into ${next.next.label}! Keep the streak alive.`,
      cta: "Jump to studying →",
      action: "streak",
    };
  }
  if (upgrade) {
    const need = upgrade.costXp - xpBalance;
    return {
      message: `${need.toLocaleString()} more coins and my home becomes ${speciesHabitatLabel(speciesId, upgrade.next.tier)}. Let's earn it!`,
      cta: "Jump to studying →",
      action: "study",
    };
  }
  return {
    message: "Legendary home, legendary us. Let's keep learning!",
    cta: "Jump to studying →",
    action: "study",
  };
}
