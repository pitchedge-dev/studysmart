"use client";

import { useEffect, useMemo, useState } from "react";
import { Coins, Search, ShoppingBag } from "lucide-react";
import {
  PET_STORE_CATEGORIES,
  PET_STORE_ITEMS,
  emptyWallet,
  unifiedSpendableCoins,
  type CoinWalletState,
  type PetStoreCategory,
} from "@/lib/petStore";
import {
  buyUnifiedPersisted,
  COINS_CHANGED_EVENT,
  loadLocalWallet,
  loadWallet,
  toggleEquipPersisted,
  type WalletSource,
} from "@/lib/coinWallet";
import { loadShop } from "@/lib/shopStore";

/**
 * Wave 115 — ONE shop, ONE currency. Coins are what studying earns
 * (formerly called XP) plus Arena coins banked at game end: a
 * single balance, spent here on clothing, accessories, home, toys
 * and egg things. The old separate Accessories page is gone — this
 * is the shop. Buying auto-equips, and equipped items are pushed
 * onto the pet (accessoryIds) so they show in its world.
 */
export default function PetStore({
  userId,
  petName,
  studyCoins,
  ownedAccessoryIds,
  onEquipped,
}: {
  userId: string;
  petName: string;
  /** Coins earned by studying (activity total). */
  studyCoins: number;
  /** Items already on the pet (older accessories) — shown owned. */
  ownedAccessoryIds: string[];
  onEquipped: (ids: string[]) => void;
}) {
  const [wallet, setWallet] = useState<CoinWalletState>(emptyWallet);
  const [source, setSource] = useState<WalletSource>("device");
  const [category, setCategory] = useState<PetStoreCategory | "all">("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"featured" | "cheap" | "pricey" | "name">("featured");
  const [filter, setFilter] = useState<"all" | "owned" | "affordable">("all");
  const [note, setNote] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadWallet(userId).then(({ state, source: src }) => {
      if (cancelled) return;
      setWallet(state);
      setSource(src);
      onEquipped(state.equippedIds);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const [legacySpent, setLegacySpent] = useState(0);
  useEffect(() => {
    const read = () => { setWallet(loadLocalWallet(userId)); setLegacySpent(loadShop(userId).spentXp); };
    read();
    window.addEventListener(COINS_CHANGED_EVENT, read);
    return () => window.removeEventListener(COINS_CHANGED_EVENT, read);
  }, [userId]);
  const balance = unifiedSpendableCoins(wallet, studyCoins, legacySpent);
  const owned = useMemo(
    () => new Set([...wallet.ownedIds, ...ownedAccessoryIds]),
    [wallet.ownedIds, ownedAccessoryIds]
  );

  function apply(state: CoinWalletState, src: WalletSource) {
    setWallet(state);
    setSource(src);
    onEquipped(state.equippedIds);
  }

  async function onBuy(itemId: string, name: string, price: number) {
    setBusyId(itemId);
    const result = await buyUnifiedPersisted(userId, wallet, itemId, studyCoins, legacySpent);
    setBusyId(null);
    if (!result.ok) {
      setNote(
        result.reason === "insufficient"
          ? `Not enough coins for ${name} — you need ${result.shortBy ?? price - balance} more. Study or play Battle Arena to earn coins.`
          : result.reason === "already-owned"
            ? `You already own ${name}.`
            : "That item is not in the shop."
      );
      return;
    }
    apply(result.state, result.source);
    setNote(`${name} bought for ${price} coins and equipped — look at ${petName}'s home!`);
  }

  async function onToggle(itemId: string, name: string) {
    if (!wallet.ownedIds.includes(itemId)) {
      // Owned from the old accessories page: equip straight onto the pet.
      const next = ownedAccessoryIds.includes(itemId)
        ? ownedAccessoryIds.filter((id) => id !== itemId)
        : [...ownedAccessoryIds, itemId];
      onEquipped([...new Set([...wallet.equippedIds, ...next])]);
      setNote(next.includes(itemId) ? `${name} equipped.` : `${name} put away.`);
      return;
    }
    setBusyId(itemId);
    const { state, source: src } = await toggleEquipPersisted(userId, wallet, itemId);
    setBusyId(null);
    apply(state, src);
    setNote(state.equippedIds.includes(itemId) ? `${name} equipped — it shows in ${petName}'s home.` : `${name} put away.`);
  }

  const items = useMemo(() => {
    let list = PET_STORE_ITEMS.filter(
      (i) =>
        (category === "all" || i.category === category) &&
        (query.trim() === "" || `${i.name} ${i.blurb}`.toLowerCase().includes(query.trim().toLowerCase())) &&
        (filter === "all" || (filter === "owned" ? owned.has(i.id) : balance >= i.coinPrice && !owned.has(i.id)))
    );
    if (sort === "cheap") list = [...list].sort((a, b) => a.coinPrice - b.coinPrice);
    if (sort === "pricey") list = [...list].sort((a, b) => b.coinPrice - a.coinPrice);
    if (sort === "name") list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [category, query, filter, sort, owned, balance]);

  const chip = (active: boolean) =>
    `min-h-11 rounded-full px-4 py-2 text-sm font-extrabold ring-1 ring-inset transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
      active ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-ink-700 ring-ink-200 hover:ring-brand-300"
    }`;

  return (
    <div className="card overflow-hidden" aria-label="Pet shop">
      <div className="bg-gradient-to-br from-amber-400 via-orange-400 to-rose-400 p-5 text-white sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 text-xl font-black tracking-tight">
            <ShoppingBag className="h-6 w-6" /> {petName}&rsquo;s Shop
          </h3>
          <p className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-base font-black text-amber-700 shadow">
            <Coins className="h-5 w-5" /> {balance.toLocaleString()} coins
          </p>
        </div>
        <p className="mt-2 max-w-2xl text-sm font-semibold text-white/95">
          One coin balance for everything: studying earns coins, Battle Arena banks more.
          Spend them on {petName}&rsquo;s clothes, accessories, home, toys and egg things —
          everything you buy and equip shows up in {petName}&rsquo;s world. Coins are earned
          only, never real money.{source === "device" && " Balance is saved on this device for now."}
        </p>
      </div>
      <div className="p-5 sm:p-7">
        {note && <p className="mb-3 rounded-2xl bg-brand-50 px-4 py-3 text-sm font-bold text-brand-800" role="status">{note}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-48 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-400" aria-hidden />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the shop…" aria-label="Search the shop"
              className="input w-full pl-10" />
          </label>
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort shop items" className="input w-auto">
            <option value="featured">Featured</option>
            <option value="cheap">Cheapest first</option>
            <option value="pricey">Most expensive</option>
            <option value="name">Name A–Z</option>
          </select>
          <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Filter shop items" className="input w-auto">
            <option value="all">Everything</option>
            <option value="owned">Owned</option>
            <option value="affordable">I can afford</option>
          </select>
        </div>
        <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="Shop categories">
          <button type="button" role="tab" aria-selected={category === "all"} onClick={() => setCategory("all")} className={chip(category === "all")}>All</button>
          {PET_STORE_CATEGORIES.map((c) => (
            <button key={c.id} type="button" role="tab" aria-selected={category === c.id} onClick={() => setCategory(c.id)} className={chip(category === c.id)}>
              {c.label}
            </button>
          ))}
        </div>
        {items.length === 0 ? (
          <p className="mt-6 text-center text-sm font-semibold text-ink-500">Nothing matches — try another search or category.</p>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {items.map((item) => {
              const isOwned = owned.has(item.id);
              const equipped = wallet.equippedIds.includes(item.id) || ownedAccessoryIds.includes(item.id);
              const affordable = balance >= item.coinPrice;
              return (
                <div key={item.id} className={`rounded-3xl border p-4 text-center shadow-sm ${equipped ? "border-brand-300 bg-brand-50/60" : "border-ink-200 dark:border-ink-700"}`}>
                  <p className="text-4xl" aria-hidden>{item.emoji}</p>
                  <p className="mt-2 text-sm font-extrabold text-ink-900">{item.name}</p>
                  <p className="mt-0.5 text-xs font-medium leading-relaxed text-ink-500">{item.blurb}</p>
                  <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-black text-amber-800 ring-1 ring-inset ring-amber-200">
                    <Coins className="h-3.5 w-3.5" /> {item.coinPrice} coins
                  </p>
                  <div>
                    {isOwned ? (
                      <button type="button" disabled={busyId === item.id} onClick={() => onToggle(item.id, item.name)}
                        className="mt-3 min-h-11 rounded-full bg-brand-50 px-4 py-2 text-xs font-extrabold text-brand-700 ring-1 ring-inset ring-brand-200 disabled:opacity-40">
                        {equipped ? "Equipped ✓ — tap to put away" : "Equip"}
                      </button>
                    ) : (
                      <button type="button" disabled={busyId === item.id} onClick={() => onBuy(item.id, item.name, item.coinPrice)}
                        className={`mt-3 min-h-11 rounded-full px-4 py-2 text-xs font-extrabold text-white disabled:opacity-40 ${affordable ? "bg-ink-900" : "bg-ink-400"}`}>
                        {affordable ? `Buy for ${item.coinPrice}` : `Need ${item.coinPrice - balance} more`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
