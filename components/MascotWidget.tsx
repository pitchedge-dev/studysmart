"use client";

import { useEffect, useRef, useState } from "react";
import { Egg, Moon, PawPrint, Shield, Sparkles } from "lucide-react";
import {
  isMascotSleepy,
  mascotDisplay,
  MASCOT_ACCESSORIES,
  STREAK_SHIELD_COST_XP,
} from "@/lib/mascot";
import Avatar from "@/components/Avatar";
import PetHabitat from "@/components/PetHabitat";
import { isPetMaxed, nextHabitatUpgrade, petMoodFor, PET_MOOD_LABEL } from "@/lib/petHabitat";
import { petSpeciesById } from "@/lib/petSpecies";
import {
  addShieldToEgg,
  attachAccessory,
  mascotDisplayName,
  nameEgg,
  needsPetChoice,
  upgradeHabitat,
  namePet,
  type PetEggState,
} from "@/lib/petEgg";
import {
  buyItem,
  buyShield,
  effectiveXp,
  equipItem,
  loadShop,
  spendXp,
  useShield,
  type ShopState,
} from "@/lib/shopStore";

/**
 * Evolving Mascot (Batch 3, item 1) — Study Hub widget.
 * Wave 34 Job A: the egg is now a real per-account entity (lib/petEgg.ts).
 *
 * Egg → Rookie → Scholar → Sage → Grandmaster by total earned XP.
 * Accessories / themes unlock with XP and are bought with earned XP
 * only (shared ledger with the Theme Shop — see lib/shopStore.ts),
 * and attach to the SAME egg (its id never changes). The egg hatches
 * into the pet after a ONE-DAY streak. A Streak Shield (freeze) is
 * spent AUTOMATICALLY by the streak walk itself when a day is missed
 * (see computeProtectedStreak in lib/petEgg.ts) — the old Wake Up
 * button only decremented a counter while the streak still reset,
 * so it is gone: shields owned are shown, and shielded dates are
 * listed, so the freeze is visible doing its job. After 3 days of
 * inactivity the egg and the pet die (terminal — no replacement egg
 * is ever issued); a dead pet's owner is emailed via the Wave 28
 * send path (lib/petDeathEmail.ts). The egg and the pet can be named;
 * the chosen name is shown everywhere the mascot appears.
 * Every number comes from the parent's real activity (xp / streak /
 * last study day); a new student sees an Egg at 0 XP.
 *
 * When `egg` is not provided (legacy callers), the widget falls back
 * to the old shop-owned shield behaviour — the egg-aware path needs
 * the parent to own the egg state (app/page.tsx).
 */
export default function MascotWidget({
  xp,
  streak,
  lastStudyDate,
  todayKey,
  egg,
  onEggChange,
  onChoosePet,
  accuracyPct,
  displayStreak,
  userId,
  embedded = false,
}: {
  xp: number;
  streak: number;
  lastStudyDate: string | null;
  todayKey: string;
  /** The signed-in account the shop ledger belongs to (Wave 35
   *  Job D — per-account storage; null/guest = empty default). */
  userId?: string | null;
  /** The account's one egg (Wave 34). Omit for the legacy shop path. */
  egg?: PetEggState | null;
  onEggChange?: (next: PetEggState) => void;
  /** Reopen the hatch pet chooser (Dec 23). */
  onChoosePet?: () => void;
  /** Overall question % across everything; drives pet mood. */
  accuracyPct?: number | null;
  /** Shield-aware streak (computeProtectedStreak). Falls back to `streak`. */
  displayStreak?: number;
  /** Wave 71: inside the My Pet section the habitat is already on
   *  the page, so the "visit habitat" button/modal is hidden. */
  embedded?: boolean;
}) {
  const [shop, setShop] = useState<ShopState>(() => loadShop(userId));
  // Account switch without a remount must not keep the previous
  // account's accessories/equipped item in memory (Wave 35 Job D).
  useEffect(() => {
    setShop(loadShop(userId));
    setNote(null);
  }, [userId]);
  const [celebrating, setCelebrating] = useState(false);
  const [habitatOpen, setHabitatOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [eggNameInput, setEggNameInput] = useState(egg?.eggName ?? "");
  const [petNameInput, setPetNameInput] = useState(egg?.petName ?? "");

  const eggActive = egg != null && onEggChange != null;
  // Wave 71: the pet never dies — legacy diedAt is cleared by the daily check; a break only makes it sleepy.
  const dead = false;

  const balance = effectiveXp(xp, shop);
  // Wave 35 Job D: tier/emoji/blurb/next come from ONE
  // deterministic display (lib/mascot.ts mascotDisplay) keyed on
  // the egg's hatched state — the XP tier alone contradicted it.
  const display = mascotDisplay(
    balance,
    eggActive && egg
      ? egg.hatched
        ? "hatched"
        : "unhatched"
      : // Signed out (Wave 36 Job C): no account, no egg — generic
        // egg copy, never an XP tier or an "Evolved!" story.
        !userId
        ? "guest"
        : "legacy"
  );
  const tier = display.tier;
  const { next, remaining } = display;
  const sleepy = isMascotSleepy(lastStudyDate, todayKey);
  const equipped = MASCOT_ACCESSORIES.find((a) => a.id === shop.equippedId) ?? null;
  const shownStreak = displayStreak ?? streak;
  // Egg-aware path: the freeze lives on the egg; legacy path: the shop.
  const shieldsOwned = eggActive && egg ? egg.shieldsOwned : shop.shieldsOwned;

  // Celebration animation when the tier changes upward — only on a
  // real change after mount (Wave 36 Job C). This effect used to
  // fire on first render too, so every mount — including the
  // signed-out home, where there is no mascot at all — flashed
  // "Evolved!" next to a brand-new egg.
  const tierName = tier.tier;
  const prevTierRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevTierRef.current;
    prevTierRef.current = tierName;
    if (prev === null || prev === tierName || !userId) return;
    setCelebrating(true);
    const id = window.setTimeout(() => setCelebrating(false), 2500);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tierName]);

  // Keep the name inputs in sync when the egg is renamed elsewhere.
  useEffect(() => {
    setEggNameInput(egg?.eggName ?? "");
  }, [egg?.eggName]);
  useEffect(() => {
    setPetNameInput(egg?.petName ?? "");
  }, [egg?.petName]);

  function onBuy(id: string, cost: number) {
    if (!userId) {
      setNote("Sign in to keep accessories — they belong to your account's mascot.");
      return;
    }
    const nextShop = buyItem(shop, id, cost, xp, userId);
    if (!nextShop) {
      setNote("Not enough XP yet — keep studying to earn it.");
      return;
    }
    setShop(nextShop);
    // The accessory attaches to the SAME egg — it is never re-issued
    // on a fresh egg, because there is no fresh egg.
    if (eggActive && egg && onEggChange) {
      const nextEgg = attachAccessory(egg, id);
      if (nextEgg) onEggChange(nextEgg);
    }
    setNote("Unlocked! It is yours — XP only, no real money.");
  }

  function onBuyShield() {
    if (!userId) {
      setNote("Sign in to buy a Streak Shield — it belongs to your account's mascot.");
      return;
    }
    if (eggActive && egg && onEggChange) {
      const nextShop = spendXp(shop, STREAK_SHIELD_COST_XP, xp, userId);
      if (!nextShop) {
        setNote(`A Streak Shield costs ${STREAK_SHIELD_COST_XP} XP — keep studying to earn it.`);
        return;
      }
      const nextEgg = addShieldToEgg(egg);
      if (!nextEgg) {
        setNote("That did not work — try again in a moment.");
        return;
      }
      setShop(nextShop);
      onEggChange(nextEgg);
      setNote(
        "Streak Shield bought! If you miss a day, it is used automatically to protect your streak — no button to remember."
      );
      return;
    }
    const nextShop = buyShield(shop, xp, STREAK_SHIELD_COST_XP, userId);
    if (!nextShop) {
      setNote(`A Streak Shield costs ${STREAK_SHIELD_COST_XP} XP — keep studying to earn it.`);
      return;
    }
    setShop(nextShop);
    setNote("Streak Shield bought! Use Wake Up after a missed day to protect your streak.");
  }

  function onWakeUp() {
    const nextShop = useShield(shop, userId);
    if (!nextShop) {
      setNote("No shields left — buy one with XP first.");
      return;
    }
    setShop(nextShop);
    setNote("Mascot woken up! Your streak is protected for today — study today to keep it going.");
  }

  function onUpgradeHabitat() {
    if (!egg || !onEggChange || !userId) return;
    const upgrade = nextHabitatUpgrade(egg.habitatTier);
    if (!upgrade) return;
    const nextShop = spendXp(shop, upgrade.costXp, xp, userId);
    if (!nextShop) {
      setNote(`Upgrading to ${upgrade.next.label} costs ${upgrade.costXp} XP — keep studying to earn it.`);
      return;
    }
    const nextEgg = upgradeHabitat(egg);
    if (!nextEgg) return;
    setShop(nextShop);
    onEggChange(nextEgg);
    setNote(`Habitat upgraded to ${upgrade.next.label}!`);
  }

  function onBuyPetAccessory(id: string, cost: number) {
    if (!egg || !onEggChange || !userId) return;
    if (egg.accessoryIds.includes(id)) return;
    const nextShop = spendXp(shop, cost, xp, userId);
    if (!nextShop) { setNote(`That accessory costs ${cost} XP — keep studying!`); return; }
    setShop(nextShop);
    onEggChange({ ...egg, accessoryIds: [...egg.accessoryIds, id] });
    setNote("Accessory unlocked and equipped!");
  }

  function onSaveEggName() {
    if (!egg || !onEggChange) return;
    const nextEgg = nameEgg(egg, eggNameInput);
    if (!nextEgg) {
      setNote("That name does not work — use 1–30 characters.");
      return;
    }
    onEggChange(nextEgg);
    setNote(`Your pet is now called ${nextEgg.petName}. Same name after it hatches.`);
  }

  function onSavePetName() {
    if (!egg || !onEggChange) return;
    const nextEgg = namePet(egg, petNameInput);
    if (!nextEgg) {
      setNote("That name does not work — use 1–30 characters.");
      return;
    }
    onEggChange(nextEgg);
    setNote(`Your pet is now called ${nextEgg.petName}.`);
  }

  const displayName = eggActive && egg ? mascotDisplayName(egg) : tier.tier;

  return (
    <div className="card p-4 sm:p-5">
      <div className="flex items-start gap-4">
        <button
          type="button"
          disabled={!egg?.petSpeciesId || dead}
          onClick={() => setHabitatOpen(true)}
          title={egg?.petSpeciesId ? `Visit ${displayName}'s habitat` : undefined}
          className={`flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-brand-50 text-5xl ring-2 ring-brand-100 transition-transform ${egg?.petSpeciesId && !dead ? "cursor-pointer hover:scale-105" : "cursor-default"} ${
            celebrating ? "animate-bounce" : ""
          } ${sleepy && !dead ? "opacity-80" : ""}`}
          role="img"
          aria-label={
            dead
              ? `Your pet, ${displayName}`
              : `Your mascot, ${displayName}, a ${tier.tier}`
          }
        >
          {egg?.petSpeciesId ? (
            <Avatar displayName={displayName} avatarChoice={egg.petSpeciesId} size={72} />
          ) : egg?.hatched ? (
            <PawPrint className="h-10 w-10 text-brand-600" aria-hidden />
          ) : (
            <Egg className="h-10 w-10 text-amber-500" aria-hidden />
          )}
        </button>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
            {equipped ? `${equipped.emoji} ` : ""}
            {dead ? (
              <span className="inline-flex items-center gap-1">
                {displayName}
              </span>
            ) : (
              displayName
            )}
            {eggActive && !dead && (
              <span className="text-xs font-bold text-ink-400">{tier.tier}</span>
            )}
            {sleepy && !dead && (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                <Moon className="h-3 w-3" /> Sleepy — missed a day
              </span>
            )}
            {celebrating && !dead && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700">
                <Sparkles className="h-3 w-3" /> Evolved!
              </span>
            )}
          </p>
          {dead && egg ? (
            <p className="mt-0.5 text-sm font-medium text-ink-500">
              {`${displayName} is resting. Your pet never dies — study a little and it wakes right up.`}
            </p>
          ) : (
            <p className="mt-0.5 text-sm font-medium text-ink-500">{display.blurb}</p>
          )}
          <p className="mt-1 text-xs font-semibold text-ink-400">
            {userId ? `${balance.toLocaleString()} XP · ${shownStreak}-day streak` : "Sign in to start your streak"}
            {next && !dead ? ` · ${remaining} XP to ${next.tier}` : dead || !userId || (eggActive && egg && !egg.hatched) ? "" : " · Top tier reached!"}
          </p>
          {eggActive && egg && egg.hatched && !dead && (
            <p className="mt-1 text-xs font-semibold text-ink-400">
              Hatched {egg.hatchedAt} after a 1-day streak — same pet since {egg.createdAt}, egg first.
            </p>
          )}
          {eggActive && egg && egg.petSpeciesId && !dead && (
            <p className="mt-1 text-xs font-semibold text-ink-400">
              {petSpeciesById(egg.petSpeciesId)?.label} — your logo everywhere,
              same pet as your 3D habitat.
            </p>
          )}
          {!embedded && eggActive && egg && egg.petSpeciesId && !dead && (
            <button type="button" onClick={() => setHabitatOpen(true)} className="btn-primary mt-2 text-xs">
              🏡 Visit {displayName}&rsquo;s habitat
            </button>
          )}
          {eggActive && egg && needsPetChoice(egg) && onChoosePet && (
            <button type="button" onClick={onChoosePet} className="btn-primary mt-2 text-xs">
              <Sparkles className="h-4 w-4" /> Choose your pet — it becomes your logo
            </button>
          )}
          {eggActive && egg && !egg.hatched && !dead && (
            <p className="mt-1 text-xs font-semibold text-ink-400">
              Your pet since {egg.createdAt} — it starts as an egg; study one day to hatch it.
            </p>
          )}
          {next && !dead && (
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-ink-100" aria-hidden>
              <div
                className="h-full rounded-full bg-gradient-to-r from-brand-500 to-accent-400"
                style={{ width: `${Math.min(100, Math.max(0, ((balance - tier.minXp) / (next.minXp - tier.minXp)) * 100))}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {eggActive && egg && !dead && (
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          {!egg.hatched ? (
            <label className="flex flex-1 items-center gap-2 text-xs font-bold text-ink-900">
              Name your pet
              <input
                type="text"
                value={eggNameInput}
                maxLength={30}
                onChange={(e) => setEggNameInput(e.target.value)}
                placeholder="Your egg"
                aria-label="Name your pet"
                className="min-w-0 flex-1 rounded-full border border-ink-200 px-3 py-1.5 text-xs font-medium text-ink-900"
              />
              <button type="button" onClick={onSaveEggName} className="btn-secondary shrink-0 text-xs">
                Save
              </button>
            </label>
          ) : (
            <label className="flex flex-1 items-center gap-2 text-xs font-bold text-ink-900">
              Name your pet
              <input
                type="text"
                value={petNameInput}
                maxLength={30}
                onChange={(e) => setPetNameInput(e.target.value)}
                placeholder="Your pet"
                aria-label="Name your pet"
                className="min-w-0 flex-1 rounded-full border border-ink-200 px-3 py-1.5 text-xs font-medium text-ink-900"
              />
              <button type="button" onClick={onSavePetName} className="btn-secondary shrink-0 text-xs">
                Save
              </button>
            </label>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {!dead && (
          <button type="button" onClick={onBuyShield} className="btn-secondary text-xs">
            <Shield className="h-4 w-4" /> Buy Streak Shield ({STREAK_SHIELD_COST_XP} XP) — {shieldsOwned} owned
          </button>
        )}
        {sleepy && !eggActive && (
          <button type="button" onClick={onWakeUp} className="btn-primary text-xs">
            <Egg className="h-4 w-4" /> Wake Up (use 1 shield)
          </button>
        )}
      </div>
      {eggActive && egg && !dead && (
        <p className="mt-2 text-xs font-medium text-ink-500">
          {shieldsOwned > 0
            ? `${shieldsOwned} shield${shieldsOwned === 1 ? "" : "s"} ready — used automatically if you miss a day, so your streak (and your pet) survive a break.`
            : "No shields — a missed day breaks your streak. Buy one with XP to freeze it."}
          {egg.shieldedDates.length > 0 &&
            ` Shielded days: ${[...egg.shieldedDates].sort().join(", ")}.`}
        </p>
      )}
      {note && <p className="mt-2 text-xs font-medium text-ink-500">{note}</p>}

      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-bold text-ink-900">
          Accessories &amp; themes — unlocked with XP
        </summary>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {MASCOT_ACCESSORIES.map((a) => {
            const owned = shop.ownedIds.includes(a.id) || (egg?.accessoryIds.includes(a.id) ?? false);
            const affordable = balance >= a.xpCost;
            return (
              <div key={a.id} className="rounded-xl border border-ink-200 p-3 text-center dark:border-ink-700">
                <p className="text-2xl" aria-hidden>{a.emoji}</p>
                <p className="mt-1 text-xs font-bold text-ink-900">{a.name}</p>
                <p className="text-[11px] font-medium text-ink-400">{a.xpCost} XP</p>
                {owned ? (
                  <button
                    type="button"
                    onClick={() =>
                        setShop(
                          equipItem(
                            // Egg-owned accessories (adopted before
                            // the per-account shop ledger) equip
                            // without re-buying: record ownership
                            // in this account's ledger, no XP spent.
                            shop.ownedIds.includes(a.id)
                              ? shop
                              : { ...shop, ownedIds: [...shop.ownedIds, a.id] },
                            a.id,
                            userId
                          )
                        )
                      }
                    className="mt-2 rounded-full bg-brand-50 px-3 py-1 text-[11px] font-bold text-brand-700 ring-1 ring-inset ring-brand-100"
                  >
                    {shop.equippedId === a.id ? "Equipped ✓" : "Equip"}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!affordable || dead}
                    onClick={() => onBuy(a.id, a.xpCost)}
                    className="mt-2 rounded-full bg-ink-900 px-3 py-1 text-[11px] font-bold text-white disabled:opacity-40"
                  >
                    {affordable ? "Unlock" : "Locked"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </details>
      {embedded && egg?.petSpeciesId && !dead && (
        <div className="mt-4">
          <PetHabitat
            embedded
            speciesId={egg.petSpeciesId}
            petName={displayName}
            streak={shownStreak}
            totalXp={xp}
            mood={petMoodFor(accuracyPct ?? null, sleepy)}
            accuracyPct={accuracyPct ?? null}
            habitatTier={egg.habitatTier}
            accessoryIds={egg.accessoryIds}
            xpBalance={balance}
            onUpgrade={onUpgradeHabitat}
            ownedAccessoryIds={egg.accessoryIds}
            onBuyAccessory={onBuyPetAccessory}
            canAdopt={isPetMaxed(shownStreak, egg.habitatTier)}
            collection={egg.adoptedSpeciesIds}
            onAdopt={onChoosePet}
            onJumpToStudy={() => window.dispatchEvent(new Event("pet-jump-study"))}
          />
        </div>
      )}
      {!embedded && habitatOpen && egg?.petSpeciesId && !dead && (
        <PetHabitat
          speciesId={egg.petSpeciesId}
          petName={displayName}
          streak={shownStreak}
          totalXp={xp}
          mood={petMoodFor(accuracyPct ?? null, sleepy)}
          accuracyPct={accuracyPct ?? null}
          habitatTier={egg.habitatTier}
          accessoryIds={egg.accessoryIds}
          xpBalance={balance}
          onUpgrade={onUpgradeHabitat}
          ownedAccessoryIds={egg.accessoryIds}
          onBuyAccessory={onBuyPetAccessory}
          canAdopt={isPetMaxed(shownStreak, egg.habitatTier)}
          collection={egg.adoptedSpeciesIds}
          onAdopt={onChoosePet}
          onJumpToStudy={() => {
            setHabitatOpen(false);
            window.dispatchEvent(new Event("pet-jump-study"));
          }}
          onClose={() => setHabitatOpen(false)}
        />
      )}
    </div>
  );
}
