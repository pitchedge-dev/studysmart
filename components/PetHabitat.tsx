"use client";

import dynamic from "next/dynamic";
import { Flame, Home, Sparkles, X } from "lucide-react";
import {
  evolutionStageForStreak,
  habitatTierInfo,
  nextEvolutionStage,
  nextHabitatUpgrade,
  speciesHabitatLabel,
  PET_MOOD_LABEL,
  accessoriesForPet,
  type PetMood,
} from "@/lib/petHabitat";
import { petSpeciesById } from "@/lib/petSpecies";
import { petGuideNextStep } from "@/lib/petGuide";
import { PET_CONTROLS, PET_CONTROL_HELP, type PetCommand } from "@/lib/petSection";

const PetHabitat3D = dynamic(() => import("./PetHabitat3D"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm font-bold text-ink-400">
      Opening the habitat…
    </div>
  ),
});

/**
 * Press-the-pet habitat (Dec 23 2026): full-screen 3D home. The pet
 * grows through evolution stages at streak milestones; the habitat
 * upgrades with earned XP. Tap the pet in 3D — it hops with hearts.
 */
export default function PetHabitat({
  speciesId,
  petName,
  streak,
  totalXp,
  mood,
  accuracyPct,
  habitatTier,
  accessoryIds,
  xpBalance,
  onUpgrade,
  ownedAccessoryIds = [],
  onBuyAccessory,
  canAdopt = false,
  collection = [],
  onAdopt,
  onJumpToStudy,
  onClose,
  embedded = false,
}: {
  speciesId: string;
  petName: string;
  streak: number;
  /** Total XP earned = time spent studying; drives natural growth. */
  totalXp: number;
  mood: PetMood;
  accuracyPct: number | null;
  habitatTier: number;
  accessoryIds: string[];
  xpBalance: number;
  onUpgrade: () => void;
  ownedAccessoryIds?: string[];
  onBuyAccessory?: (id: string, costXp: number) => void;
  canAdopt?: boolean;
  collection?: string[];
  onAdopt?: () => void;
  /** Tap-the-bubble jump: close habitat, land on the study generator. */
  onJumpToStudy?: () => void;
  onClose?: () => void;
  /** Wave 71: rendered inside the My Pet section (not full-screen). */
  embedded?: boolean;
}) {
  const species = petSpeciesById(speciesId);
  const stage = evolutionStageForStreak(streak);
  const nextStage = nextEvolutionStage(streak);
  const home = habitatTierInfo(habitatTier);
  const upgrade = nextHabitatUpgrade(habitatTier);
  const canAfford = upgrade ? xpBalance >= upgrade.costXp : false;
  const guide = petGuideNextStep({ petName, speciesId, streak, mood, habitatTier, xpBalance, canAdopt });
  const onGuideTap = () => {
    if (guide.action === "adopt") onAdopt?.();
    else if (guide.action === "upgrade") onUpgrade();
    else if (onJumpToStudy) onJumpToStudy();
    else onClose?.();
  };
  const sendCommand = (command: PetCommand) =>
    window.dispatchEvent(new CustomEvent("pet-command", { detail: command }));

  return (
    <div
      className={embedded
        ? "flex flex-col overflow-hidden rounded-3xl bg-sky-100 ring-1 ring-ink-100 dark:bg-ink-900"
        : "fixed inset-0 z-[90] flex flex-col bg-sky-100 dark:bg-ink-900"}
      role={embedded ? "region" : "dialog"}
      aria-modal={embedded ? undefined : true}
      aria-label={`${petName}'s habitat`}
    >
      <div className="flex items-center gap-3 px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-extrabold tracking-tight text-ink-900 dark:text-white sm:text-xl">
            {species?.emoji} {petName}&rsquo;s {speciesHabitatLabel(speciesId, habitatTier)}
          </h2>
          <p className="flex flex-wrap items-center gap-x-3 text-xs font-bold text-ink-500">
            <span>
              {stage.label} {species?.label} — {stage.blurb} Wearing: {stage.clothing}.
            </span>
            <span className="inline-flex items-center gap-1">
              <Flame className="h-3.5 w-3.5 text-orange-500" /> {streak}-day streak
            </span>
            <span>{mood === "proud" ? "😌" : mood === "sleepy" ? "😴" : "😄"} {PET_MOOD_LABEL[mood]}{accuracyPct !== null ? ` (${accuracyPct}% overall)` : ""}</span>
            {nextStage && (
              <span>
                Evolves to {nextStage.next.label} at a {nextStage.next.minStreak}-day streak ({nextStage.daysLeft} to go) — unlocks {nextStage.next.clothing}
              </span>
            )}
          </p>
        </div>
        {!embedded && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close habitat"
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-ink-200 bg-white p-2 text-ink-600 shadow-sm transition hover:text-ink-900 dark:border-ink-700 dark:bg-ink-800 dark:text-ink-200"
        >
          <X className="h-5 w-5" />
        </button>
        )}
      </div>

      <div className={embedded ? "relative h-[420px] sm:h-[480px]" : "relative min-h-0 flex-1"}>
        <PetHabitat3D
          speciesId={speciesId}
          streak={streak}
          mood={mood}
          habitatTier={habitatTier}
          accessoryIds={accessoryIds}
        />
        {/* Pet guide speech bubble: next step, tap jumps there. */}
        <button
          type="button"
          onClick={onGuideTap}
          aria-label={`${petName} says: ${guide.message} ${guide.cta}`}
          className="group absolute left-3 top-3 max-w-[290px] text-left sm:left-6 sm:top-5"
        >
          <span className="relative block rounded-3xl bg-white px-4 py-3 shadow-lift ring-2 ring-brand-200 transition group-hover:scale-[1.03] dark:bg-ink-800">
            <span className="block text-sm font-extrabold leading-snug text-ink-900 dark:text-white">
              {species?.emoji} {guide.message}
            </span>
            <span className="mt-1 block text-xs font-extrabold text-brand-600 dark:text-brand-300">
              {guide.cta}
            </span>
            <span className="absolute -bottom-2 left-10 h-4 w-4 rotate-45 bg-white ring-2 ring-brand-200 [clip-path:polygon(100%_0,100%_100%,0_100%)] dark:bg-ink-800" />
          </span>
        </button>
      </div>

      {/* Wave 71 clear controls: buttons + plain how-to. */}
      <div className="px-4 pt-3 sm:px-6">
        <div className="flex flex-wrap gap-2" role="group" aria-label={`Controls for ${petName}`}>
          {PET_CONTROLS.map((c) => (
            <button key={c.command} type="button" onClick={() => sendCommand(c.command)}
              title={c.hint} aria-label={`${c.label} — ${c.hint}`}
              className="min-h-11 rounded-full bg-white px-4 py-2 text-sm font-extrabold text-ink-900 shadow-sm ring-1 ring-ink-200 transition hover:ring-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 dark:bg-ink-800 dark:text-white">
              {c.label}
            </button>
          ))}
        </div>
        <ul className="mt-2 space-y-0.5 text-xs font-semibold text-ink-500">
          {PET_CONTROL_HELP.map((line) => <li key={line}>{line}</li>)}
        </ul>
      </div>

      <div className="flex gap-2 overflow-x-auto px-4 pb-1 sm:px-6" aria-label="Pet accessories">
        {accessoriesForPet(speciesId, stage.id, habitatTier).map((a) => {
          const owned = ownedAccessoryIds.includes(a.id);
          return (
            <button
              key={a.id}
              type="button"
              disabled={owned || !a.unlocked || xpBalance < a.costXp}
              onClick={() => onBuyAccessory?.(a.id, a.costXp)}
              title={!a.unlocked ? `Unlocks at ${a.minStage} stage + habitat level ${a.minHabitatTier + 1}` : a.name}
              className="shrink-0 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-ink-700 shadow-sm ring-1 ring-ink-100 disabled:opacity-45 dark:bg-ink-800 dark:text-ink-100"
            >
              {a.emoji} {a.name} · {owned ? "Equipped ✓" : a.unlocked ? `${a.costXp} XP` : `🔒 ${a.minStage}`}
            </button>
          );
        })}
        {collection.length > 0 && (
          <span className="shrink-0 rounded-full bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-700">
            🏆 Collection: {collection.join(", ")}
          </span>
        )}
      </div>
      <div className="flex flex-col items-stretch gap-2 px-4 py-3 sm:flex-row sm:items-center sm:px-6">
        <p className="flex-1 text-sm font-semibold text-ink-600 dark:text-ink-300">
          <Home className="mr-1 inline h-4 w-4" />
          {speciesHabitatLabel(speciesId, habitatTier)}: {home.blurb}{" "}
          <span className="text-ink-400">You have {xpBalance.toLocaleString()} XP.</span>
        </p>
        {canAdopt && onAdopt ? (
          <button type="button" onClick={onAdopt} className="btn-primary">
            🎉 Maxed out! Adopt another pet
          </button>
        ) : upgrade ? (
          <button
            type="button"
            disabled={!canAfford}
            onClick={onUpgrade}
            className="btn-primary disabled:opacity-40"
          >
            <Sparkles className="h-4 w-4" />
            Upgrade to {speciesHabitatLabel(speciesId, upgrade.next.tier)} — {upgrade.costXp.toLocaleString()} XP
            {!canAfford && ` (need ${(upgrade.costXp - xpBalance).toLocaleString()} more)`}
          </button>
        ) : (
          <p className="rounded-full bg-amber-50 px-4 py-2 text-sm font-extrabold text-amber-700 ring-1 ring-inset ring-amber-100">
            👑 Legendary Realm — maxed out!
          </p>
        )}
      </div>
    </div>
  );
}
