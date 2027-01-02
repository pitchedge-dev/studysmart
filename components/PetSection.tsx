"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowRight, BookOpen, Coins, Egg, Flame, Target, X } from "lucide-react";
import MascotWidget from "@/components/MascotWidget";
import PetPortrait from "@/components/PetPortrait";
import PetStore from "@/components/PetStore";
import PetMark from "@/components/PetMark";
import { petStoreItem } from "@/lib/petStore";
import type { PetEggState } from "@/lib/petEgg";
import { companionName, petStage, petStatusLine, PET_LIFECYCLE } from "@/lib/petSection";

const PET_TOUR: { title: string; body: string; where: string; target?: string }[] = [
  { title: "This is your pet's home", body: "It lives here on its own — walking, reading in its library, eating, napping and playing. There are no controls, ever. You just watch.", where: "The 3D home is right below this pop-up", target: "pet-home-anchor" },
  ...PET_LIFECYCLE.map((s, i) => ({
    title: s.title, body: s.body,
    where: i === 2 ? "Coins you earn upgrade this home" : i === 3 ? "Your streak is at the top of this page" : "Keep going — one more spot to see",
    target: "pet-home-anchor",
  })),
  { title: "Spend coins in the shop", body: "Clothes, accessories, home upgrades and toys are all in one shop with one coin balance. Everything you buy and equip shows up in your pet's world.", where: "The shop is below the home — scroll there", target: "pet-shop-anchor" },
  { title: "Studying is how you help", body: "Make a study guide, finish a test, or focus — coins and streak days make your pet grow and its life better. It never dies.", where: "Tap \u201cMake a study guide\u201d at the top to start" },
];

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
  // Wave 120: "How your pet works" is an interactive pop-up on
  // first My Pet open (Aarav), pointing at where things are —
  // not a static card at the bottom. Reopenable any time.
  const [tourStep, setTourStep] = useState<number | null>(null);
  useEffect(() => {
    try {
      if (!localStorage.getItem("studysmart-pet-tour-v1")) setTourStep(0);
    } catch { /* private mode: skip */ }
  }, []);
  const closeTour = () => {
    setTourStep(null);
    try { localStorage.setItem("studysmart-pet-tour-v1", "1"); } catch {}
  };
  const goStep = (i: number) => {
    setTourStep(i);
    const target = PET_TOUR[i]?.target;
    if (target) document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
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
        <div id="pet-home-anchor"><MascotWidget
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
        /></div>
      ) : (
        <div className="card p-5 text-sm font-medium text-ink-500 sm:p-7">
          No pet yet — pets belong to an account so your streak, coins and accessories
          are saved. Make a free account, study one day, and your egg hatches.
        </div>
      )}

      {userId && egg && (
        <div id="pet-shop-anchor"><PetStore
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
        /></div>
      )}

      <div className="card flex flex-wrap items-center justify-between gap-3 p-5">
        <p className="text-sm font-bold text-ink-700">New here? See how {name} works.</p>
        <button type="button" onClick={() => goStep(0)} className="btn-secondary">
          How your pet works
        </button>
      </div>

      {tourStep !== null && (
        <div className="fixed inset-0 z-[120] flex items-end justify-center bg-ink-950/50 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label="How your pet works">
          <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-lift dark:bg-ink-800">
            <div className="flex items-start justify-between gap-3">
              <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-brand-600">
                How your pet works · {tourStep + 1} of {PET_TOUR.length}
              </p>
              <button type="button" onClick={closeTour} aria-label="Close" className="rounded-full p-1 text-ink-400 hover:bg-ink-100"><X className="h-5 w-5" /></button>
            </div>
            <h3 className="mt-2 text-xl font-extrabold tracking-tight text-ink-900 dark:text-white">{PET_TOUR[tourStep].title}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-500">{PET_TOUR[tourStep].body}</p>
            <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-brand-50 px-3 py-1.5 text-xs font-extrabold text-brand-700">
              <ArrowDown className="h-3.5 w-3.5 animate-bounce" /> {PET_TOUR[tourStep].where}
            </p>
            <div className="mt-4 flex items-center justify-between gap-2">
              <button type="button" disabled={tourStep === 0} onClick={() => goStep(tourStep - 1)} className="btn-secondary disabled:opacity-40">Back</button>
              <span className="flex gap-1.5" aria-hidden>{PET_TOUR.map((_, i) => (<span key={i} className={`h-2 w-2 rounded-full ${i === tourStep ? "bg-brand-600" : "bg-ink-200"}`} />))}</span>
              {tourStep < PET_TOUR.length - 1 ? (
                <button type="button" onClick={() => goStep(tourStep + 1)} className="btn-primary">Next <ArrowRight className="h-4 w-4" /></button>
              ) : (
                <button type="button" onClick={closeTour} className="btn-primary">Got it</button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
