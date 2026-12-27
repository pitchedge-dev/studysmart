"use client";

import { useEffect, useState } from "react";
import { Coins, ShoppingBag } from "lucide-react";
import {
  PET_STORE_CATEGORIES,
  PET_STORE_ITEMS,
  emptyWallet,
  equippedWearableIds,
  type CoinWalletState,
  type PetStoreCategory,
} from "@/lib/petStore";
import {
  buyWithCoins,
  loadWallet,
  toggleEquipPersisted,
  type WalletSource,
} from "@/lib/coinWallet";

/**
 * Wave 83 — the whole egg/pet store, inside the My Pet section.
 * One coin balance: Arena Coins banked at game end are spent here
 * on clothing, accessories, habitat decor and egg items for the
 * same egg/pet. Buy auto-equips; equipped wearables are pushed onto
 * the egg (accessoryIds) so the 3D habitat draws them on the pet.
 */
export default function PetStore({
  userId,
  petName,
  onEquippedWearables,
}: {
  userId: string;
  petName: string;
  /** Keep the egg's accessoryIds = equipped wearables (3D habitat). */
  onEquippedWearables: (ids: string[]) => void;
}) {
  const [wallet, setWallet] = useState<CoinWalletState>(emptyWallet);
  const [source, setSource] = useState<WalletSource>("device");
  const [category, setCategory] = useState<PetStoreCategory>("clothing");
  const [note, setNote] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadWallet(userId).then(({ state, source: src }) => {
      if (cancelled) return;
      setWallet(state);
      setSource(src);
      onEquippedWearables(equippedWearableIds(state));
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  function apply(state: CoinWalletState, src: WalletSource) {
    setWallet(state);
    setSource(src);
    onEquippedWearables(equippedWearableIds(state));
  }

  async function onBuy(itemId: string, name: string, price: number) {
    setBusyId(itemId);
    const result = await buyWithCoins(userId, wallet, itemId);
    setBusyId(null);
    if (!result.ok) {
      setNote(
        result.reason === "insufficient"
          ? `Not enough coins for ${name} — you need ${result.shortBy ?? price - wallet.balance} more. Play Battle Arena: coins left over at the end bank here.`
          : result.reason === "already-owned"
            ? `You already own ${name}.`
            : "That item is not in the store."
      );
      return;
    }
    apply(result.state, result.source);
    setNote(`${name} bought for ${price} coins and equipped on ${petName}!`);
  }

  async function onToggle(itemId: string, name: string) {
    setBusyId(itemId);
    const { state, source: src } = await toggleEquipPersisted(userId, wallet, itemId);
    setBusyId(null);
    apply(state, src);
    setNote(state.equippedIds.includes(itemId) ? `${name} equipped.` : `${name} put away.`);
  }

  const items = PET_STORE_ITEMS.filter((i) => i.category === category);

  return (
    <div className="card p-5 sm:p-7" aria-label="Egg and pet store">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-base font-extrabold tracking-tight text-ink-900">
          <ShoppingBag className="h-5 w-5 text-brand-600" /> {petName}&rsquo;s store — egg &amp; pet
        </h3>
        <p className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3.5 py-1.5 text-sm font-extrabold text-amber-800 ring-1 ring-inset ring-amber-200">
          <Coins className="h-4 w-4" /> {wallet.balance.toLocaleString()} coins
        </p>
      </div>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Earn coins in Battle Arena — whatever is left when a game ends banks here
        automatically. Spend them on {petName}&rsquo;s clothes, accessories, home and
        egg things. Coins are earned only, never real money.
        {source === "device" && " Balance is saved on this device for now."}
      </p>
      {note && <p className="mt-2 text-sm font-bold text-brand-700" role="status">{note}</p>}

      <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="Store categories">
        {PET_STORE_CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={category === c.id}
            onClick={() => setCategory(c.id)}
            className={`min-h-11 rounded-full px-4 py-2 text-sm font-extrabold ring-1 ring-inset transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
              category === c.id
                ? "bg-brand-600 text-white ring-brand-600"
                : "bg-white text-ink-700 ring-ink-200 hover:ring-brand-300"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {items.map((item) => {
          const owned = wallet.ownedIds.includes(item.id);
          const equipped = wallet.equippedIds.includes(item.id);
          const affordable = wallet.balance >= item.coinPrice;
          return (
            <div
              key={item.id}
              className={`rounded-2xl border p-3 text-center ${
                equipped ? "border-brand-300 bg-brand-50/60" : "border-ink-200 dark:border-ink-700"
              }`}
            >
              <p className="text-3xl" aria-hidden>{item.emoji}</p>
              <p className="mt-1 text-sm font-extrabold text-ink-900">{item.name}</p>
              <p className="text-xs font-medium text-ink-500">{item.blurb}</p>
              <p className="mt-1 text-xs font-extrabold text-amber-700">🪙 {item.coinPrice} coins</p>
              {owned ? (
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => onToggle(item.id, item.name)}
                  className="mt-2 min-h-11 rounded-full bg-brand-50 px-4 py-2 text-xs font-extrabold text-brand-700 ring-1 ring-inset ring-brand-200 disabled:opacity-40"
                >
                  {equipped ? "Equipped ✓ — tap to put away" : "Equip"}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => onBuy(item.id, item.name, item.coinPrice)}
                  className={`mt-2 min-h-11 rounded-full px-4 py-2 text-xs font-extrabold text-white disabled:opacity-40 ${
                    affordable ? "bg-ink-900" : "bg-ink-400"
                  }`}
                >
                  {affordable ? `Buy for ${item.coinPrice}` : `Need ${item.coinPrice - wallet.balance} more`}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
