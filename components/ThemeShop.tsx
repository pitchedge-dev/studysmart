"use client";

import { useEffect, useState } from "react";
import { ShoppingBag } from "lucide-react";
import { MASCOT_ACCESSORIES } from "@/lib/mascot";
import { buyItem, effectiveXp, equipItem, loadShop, type ShopState } from "@/lib/shopStore";

/**
 * coins Theme & Soundpack Shop (Batch 3, item 17).
 *
 * Earned coins only — no real money, ever. Retro arcade themes, dark
 * neon boards, Battle Arena entrance banners and mascot outfits,
 * bought with coins the student actually earned. Shares one ledger
 * with the Mascot widget (lib/shopStore.ts), so spending shows up in
 * both places. A student with 0 coins sees everything locked, honestly.
 */
export default function ThemeShop({
  xp,
  userId,
}: {
  xp: number;
  /** Per-account shop ledger (Wave 35 Job D); guest = empty. */
  userId?: string | null;
}) {
  const [shop, setShop] = useState<ShopState>(() => loadShop(userId));
  useEffect(() => {
    setShop(loadShop(userId));
    setNote(null);
  }, [userId]);
  const [note, setNote] = useState<string | null>(null);
  const balance = effectiveXp(xp, shop);

  return (
    <div className="card p-4 sm:p-5">
      <p className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
        <ShoppingBag className="h-5 w-5 text-brand-600" /> coins Shop — themes, banners &amp; outfits
      </p>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Balance: <span className="font-extrabold text-ink-900">{balance.toLocaleString()} coins</span> (earned only —
        no real money). Equipped items show on your mascot and Battle Arena entrance.
      </p>
      {note && <p className="mt-2 text-xs font-medium text-ink-500">{note}</p>}
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {MASCOT_ACCESSORIES.map((a) => {
          const owned = shop.ownedIds.includes(a.id);
          const affordable = balance >= a.xpCost;
          return (
            <div key={a.id} className="rounded-xl border border-ink-200 p-3 text-center dark:border-ink-700">
              <p className="text-2xl" aria-hidden>{a.emoji}</p>
              <p className="mt-1 text-xs font-bold text-ink-900">{a.name}</p>
              <p className="text-[11px] font-medium capitalize text-ink-400">
                {a.kind} · {a.xpCost} coins
              </p>
              {owned ? (
                <button
                  type="button"
                  onClick={() => {
                    setShop(equipItem(shop, a.id, userId));
                    setNote(`${a.name} equipped.`);
                  }}
                  className="mt-2 rounded-full bg-brand-50 px-3 py-1 text-[11px] font-bold text-brand-700 ring-1 ring-inset ring-brand-100"
                >
                  {shop.equippedId === a.id ? "Equipped ✓" : "Equip"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!affordable}
                  onClick={() => {
                    if (!userId) {
                      setNote("Sign in to unlock shop items — they belong to your account.");
                      return;
                    }
                    const next = buyItem(shop, a.id, a.xpCost, xp, userId);
                    if (next) {
                      setShop(next);
                      setNote(`${a.name} unlocked with coins!`);
                    } else {
                      setNote("Not enough coins yet — keep studying to earn it.");
                    }
                  }}
                  className="mt-2 rounded-full bg-ink-900 px-3 py-1 text-[11px] font-bold text-white disabled:opacity-40"
                >
                  {affordable ? "Unlock" : "Locked"}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
