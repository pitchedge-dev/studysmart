"use client";

import { useEffect, useState } from "react";
import { Egg, Moon, Shield, Sparkles } from "lucide-react";
import {
  isMascotSleepy,
  mascotTierForXp,
  MASCOT_ACCESSORIES,
  STREAK_SHIELD_COST_XP,
  xpToNextTier,
} from "@/lib/mascot";
import {
  buyItem,
  buyShield,
  effectiveXp,
  equipItem,
  loadShop,
  useShield,
  type ShopState,
} from "@/lib/shopStore";

/**
 * Evolving Mascot (Batch 3, item 1) — Study Hub widget.
 *
 * Egg → Rookie → Scholar → Sage → Grandmaster by total earned XP.
 * Accessories / themes unlock with XP and are bought with earned XP
 * only (shared ledger with the Theme Shop — see lib/shopStore.ts).
 * Sleepy after a missed day, with a Wake Up button that spends one
 * Streak Shield (50 XP each). Tier-up shows a celebration animation.
 * Every number comes from the parent's real activity (xp / streak /
 * last study day); a new student sees an Egg at 0 XP.
 */
export default function MascotWidget({
  xp,
  streak,
  lastStudyDate,
  todayKey,
}: {
  xp: number;
  streak: number;
  lastStudyDate: string | null;
  todayKey: string;
}) {
  const [shop, setShop] = useState<ShopState>(() => loadShop());
  const [celebrating, setCelebrating] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const balance = effectiveXp(xp, shop);
  const tier = mascotTierForXp(balance);
  const { next, remaining } = xpToNextTier(balance);
  const sleepy = isMascotSleepy(lastStudyDate, todayKey);
  const equipped = MASCOT_ACCESSORIES.find((a) => a.id === shop.equippedId) ?? null;

  // Celebration animation when the tier changes upward.
  const tierName = tier.tier;
  useEffect(() => {
    setCelebrating(true);
    const id = window.setTimeout(() => setCelebrating(false), 2500);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tierName]);

  function onBuy(id: string, cost: number) {
    const nextShop = buyItem(shop, id, cost, xp);
    if (!nextShop) {
      setNote("Not enough XP yet — keep studying to earn it.");
      return;
    }
    setShop(nextShop);
    setNote("Unlocked! It is yours — XP only, no real money.");
  }

  function onBuyShield() {
    const nextShop = buyShield(shop, xp, STREAK_SHIELD_COST_XP);
    if (!nextShop) {
      setNote(`A Streak Shield costs ${STREAK_SHIELD_COST_XP} XP — keep studying to earn it.`);
      return;
    }
    setShop(nextShop);
    setNote("Streak Shield bought! Use Wake Up after a missed day to protect your streak.");
  }

  function onWakeUp() {
    const nextShop = useShield(shop);
    if (!nextShop) {
      setNote("No shields left — buy one with XP first.");
      return;
    }
    setShop(nextShop);
    setNote("Mascot woken up! Your streak is protected for today — study today to keep it going.");
  }

  return (
    <div className="card p-4 sm:p-5">
      <div className="flex items-start gap-4">
        <div
          className={`flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-brand-50 text-5xl ring-2 ring-brand-100 transition-transform ${
            celebrating ? "animate-bounce" : ""
          } ${sleepy ? "opacity-60 grayscale" : ""}`}
          role="img"
          aria-label={`Your mascot, a ${tier.tier}`}
        >
          {tier.emoji}
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
            {equipped ? `${equipped.emoji} ` : ""}
            {tier.tier}
            {sleepy && (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                <Moon className="h-3 w-3" /> Sleepy — missed a day
              </span>
            )}
            {celebrating && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700">
                <Sparkles className="h-3 w-3" /> Evolved!
              </span>
            )}
          </p>
          <p className="mt-0.5 text-sm font-medium text-ink-500">{tier.blurb}</p>
          <p className="mt-1 text-xs font-semibold text-ink-400">
            {balance.toLocaleString()} XP · {streak}-day streak
            {next ? ` · ${remaining} XP to ${next.tier}` : " · Top tier reached!"}
          </p>
          {next && (
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-ink-100" aria-hidden>
              <div
                className="h-full rounded-full bg-gradient-to-r from-brand-500 to-accent-400"
                style={{ width: `${Math.min(100, Math.max(0, ((balance - tier.minXp) / (next.minXp - tier.minXp)) * 100))}%` }}
              />
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={onBuyShield} className="btn-secondary text-xs">
          <Shield className="h-4 w-4" /> Buy Streak Shield ({STREAK_SHIELD_COST_XP} XP) — {shop.shieldsOwned} owned
        </button>
        {sleepy && (
          <button type="button" onClick={onWakeUp} className="btn-primary text-xs">
            <Egg className="h-4 w-4" /> Wake Up (use 1 shield)
          </button>
        )}
      </div>
      {note && <p className="mt-2 text-xs font-medium text-ink-500">{note}</p>}

      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-bold text-ink-900">
          Accessories &amp; themes — unlocked with XP
        </summary>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {MASCOT_ACCESSORIES.map((a) => {
            const owned = shop.ownedIds.includes(a.id);
            const affordable = balance >= a.xpCost;
            return (
              <div key={a.id} className="rounded-xl border border-ink-200 p-3 text-center dark:border-ink-700">
                <p className="text-2xl" aria-hidden>{a.emoji}</p>
                <p className="mt-1 text-xs font-bold text-ink-900">{a.name}</p>
                <p className="text-[11px] font-medium text-ink-400">{a.xpCost} XP</p>
                {owned ? (
                  <button
                    type="button"
                    onClick={() => setShop(equipItem(shop, a.id))}
                    className="mt-2 rounded-full bg-brand-50 px-3 py-1 text-[11px] font-bold text-brand-700 ring-1 ring-inset ring-brand-100"
                  >
                    {shop.equippedId === a.id ? "Equipped ✓" : "Equip"}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!affordable}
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
    </div>
  );
}
