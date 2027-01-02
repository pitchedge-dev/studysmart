"use client";

import { BookOpen, Coins, Egg, Flame, Target } from "lucide-react";
import MascotWidget from "@/components/MascotWidget";
import PetPortrait from "@/components/PetPortrait";
import PetStore from "@/components/PetStore";
import PetMark from "@/components/PetMark";
import { petStoreItem } from "@/lib/petStore";
import type { PetEggState } from "@/lib/petEgg";
import { companionName, petStage, petStatusLine, PET_LIFECYCLE } from "@/lib/petSection";

/**
 * Wave 71 — My Pet section. The pet Aarav already likes, given its
 * own calm home instead of a squeezed homepage widget. Study-first
 * framing: the pet is a small reward for studying, explained plainly.
 * Egg = pet: one companion, one name, never dies.
 */
export default function PetSection({
  userId, egg, onEggChange, onChoosePet, xp, coinBalance, streak, displayStreak,
  lastStudyDate, todayKey, accuracyPct, onStudy, onSignUp,
}: {
  userId: string | null;
  egg: PetEggState | null;
  onEggChange: (next: PetEggState) => void;
  onChoosePet: () => void;
  xp: number;
  /** Wave 118: the one spendable balance (same as shop/header). */
  coinBalance?: number;
  streak: number;
  displayStreak: number;
  lastStudyDate: string | null;
  todayKey: string;
  accuracyPct: number | null;
  onStudy: () => void;
  onSignUp: () => void;
}) {
  const stage = petStage(userId, egg);
  const name = companionName(egg);
  return (
    <section aria-label="My Pet" className="mx-auto mt-6 max-w-4xl space-y-4">
      {/* Wave 102: hero balanced — copy left, pet portrait + real
          stats right (was a large empty right whitespace). */}
      <header className="card grid items-center gap-6 p-5 sm:p-7 md:grid-cols-[1fr_auto]">
        <div>
        <p className="flex items-center gap-2 text-[11px] font-extrabold uppercase tracking-[0.18em] text-brand-600">
          <PetMark className="h-6 w-6" /> My Pet
        </p>
        <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-ink-900">
          {stage === "pet" ? `${name}'s home` : "Your study pet"}
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-500 sm:text-base">
          Your little buddy, living its own life in its home below — walking,
          reading in its library, eating, napping and playing, all by itself.
          There are no controls: studying is how you help it. Coins make its home
          bigger, its library fuller and its clothes better. It starts as an egg,
          hatches after one study day, and never dies.
        </p>
        <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-brand-50 px-3.5 py-1.5 text-sm font-bold text-brand-700 ring-1 ring-inset ring-brand-100">
          {stage === "pet" ? <PetMark className="h-5 w-5" /> : <Egg className="h-4 w-4" />} {petStatusLine(stage, name, displayStreak)}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={onStudy} className="btn-primary">
            <BookOpen className="h-4 w-4" /> Make a study guide
          </button>
          {stage === "signed-out" && (
            <button type="button" onClick={onSignUp} className="btn-secondary">
              Make a free account to get your egg
            </button>
          )}
          {stage === "choose" && (
            <button type="button" onClick={onChoosePet} className="btn-secondary">
              Choose your pet
            </button>
          )}
        </div>
        </div>
        <div className="flex items-center gap-4 md:flex-col md:gap-3">
          {egg?.petSpeciesId ? (
            <PetPortrait speciesId={egg.petSpeciesId} size={132} label={name} />
          ) : (
            <span
              role="img"
              aria-label="Your pet egg"
              className="flex h-[132px] w-[132px] shrink-0 items-center justify-center rounded-full ring-1 ring-black/5"
              style={{ background: "radial-gradient(circle at 50% 30%, #e8f7ff 0%, #bfeaff 55%, #7ed6ff 100%)" }}
            >
              <Egg className="h-16 w-16 text-brand-600" aria-hidden />
            </span>
          )}
          <ul className="grid gap-1.5 text-sm font-bold text-ink-700 dark:text-ink-200">
            <li className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-amber-500" aria-hidden />
              {displayStreak} day{displayStreak === 1 ? "" : "s"} streak
            </li>
            <li className="flex items-center gap-2">
              <Coins className="h-4 w-4 text-amber-500" aria-hidden />
              {(coinBalance ?? xp).toLocaleString()} coins
            </li>
            {accuracyPct !== null && (
              <li className="flex items-center gap-2">
                <Target className="h-4 w-4 text-teal-600" aria-hidden />
                {Math.round(accuracyPct)}% accuracy
              </li>
            )}
          </ul>
        </div>
      </header>

      {userId ? (
        <MascotWidget
          key={userId}
          embedded
          userId={userId}
          xp={xp}
          streak={streak}
          displayStreak={displayStreak}
          lastStudyDate={lastStudyDate}
          todayKey={todayKey}
          egg={egg}
          onEggChange={onEggChange}
          onChoosePet={onChoosePet}
          accuracyPct={accuracyPct}
        />
      ) : (
        <div className="card p-5 text-sm font-medium text-ink-500 sm:p-7">
          No pet yet — pets belong to an account so your streak, coins and accessories
          are saved. Make a free account, study one day, and your egg hatches.
        </div>
      )}

      {userId && egg && (
        <PetStore
          key={userId}
          userId={userId}
          petName={name}
          studyCoins={xp}
          ownedAccessoryIds={egg.accessoryIds}
          onEquipped={(ids) => {
            const keep = egg.accessoryIds.filter((id) => !petStoreItem(id));
            const next = [...new Set([...keep, ...ids])];
            if (next.join(",") !== egg.accessoryIds.join(",")) {
              onEggChange({ ...egg, accessoryIds: next });
            }
          }}
        />
      )}

      <div className="card p-5 sm:p-7">
        <h3 className="text-base font-extrabold tracking-tight text-ink-900">How your pet works</h3>
        <ol className="mt-3 grid gap-3 sm:grid-cols-2">
          {PET_LIFECYCLE.map((step) => (
            <li key={step.title} className="rounded-2xl bg-ink-50 p-4 dark:bg-ink-800">
              <p className="text-sm font-extrabold text-ink-900 dark:text-white">{step.title}</p>
              <p className="mt-1 text-sm leading-relaxed text-ink-500">{step.body}</p>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-sm font-medium text-ink-500">
          You never control your pet — it lives its life, and your studying improves it. Earn coins, then spend them in the shop on its home, clothes and egg things.
        </p>
      </div>
    </section>
  );
}
