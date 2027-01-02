/**
 * coins Shop store (Batch 3, items 1 + 17) — client localStorage only.
 *
 * Earned coins only, never real money. The shop keeps its own ledger
 * of what the student has SPENT (accessories, themes, banners,
 * streak shields), so the effective balance is `xp - spentXp` and a
 * purchase can never push the balance below zero. The mascot and the
 * theme shop share this one ledger, so buying a cape in one place
 * shows up as spent in the other.
 *
 * Wave 35 Job D — the ledger is PER ACCOUNT. It used to live under
 * one device-wide key, so the signed-out home and every other
 * account on the browser showed the last account's accessories,
 * equipped item, spent coins and shields. Now:
 *   - signed-in: `studysmart-shop:v1:<userId>` (same pattern as
 *     lib/activity.ts / lib/petEggStore.ts);
 *   - guest (no userId): the empty default, and saves are no-ops —
 *     a guest has no account to own accessories;
 *   - the legacy unscoped key is NEVER read or adopted: it carries
 *     no owner id, so there is no way to prove whose it is, and
 *     handing it to whoever signs in next is exactly the leak.
 *     (An owner's accessories already live on their egg —
 *     accessoryIds, adopted at egg creation — so the mascot keeps
 *     wearing them; only the spent-coins ledger restarts, which can
 *     only ever refund, never charge.)
 */

export type ShopState = {
  ownedIds: string[];
  equippedId: string | null;
  spentXp: number;
  shieldsOwned: number;
};

const LEGACY_STORAGE_KEY = "studysmart-shop:v1";

export function emptyShop(): ShopState {
  return { ownedIds: [], equippedId: null, spentXp: 0, shieldsOwned: 0 };
}

/** The storage key for one account, or null for a guest (guests
 *  get the empty default and persist nothing). */
export function shopStorageKeyFor(userId: string | null | undefined): string | null {
  if (!userId) return null;
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safe) return null;
  return `${LEGACY_STORAGE_KEY}:${safe}`;
}

export function loadShop(userId?: string | null): ShopState {
  const key = shopStorageKeyFor(userId);
  if (!key) return emptyShop();
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return emptyShop();
    const parsed = JSON.parse(raw) as Partial<ShopState>;
    return {
      ownedIds: Array.isArray(parsed.ownedIds)
        ? parsed.ownedIds.filter((id) => typeof id === "string" && id)
        : [],
      equippedId: typeof parsed.equippedId === "string" ? parsed.equippedId : null,
      spentXp: typeof parsed.spentXp === "number" ? Math.max(0, parsed.spentXp) : 0,
      shieldsOwned:
        typeof parsed.shieldsOwned === "number"
          ? Math.max(0, Math.floor(parsed.shieldsOwned))
          : 0,
    };
  } catch {
    return emptyShop();
  }
}

function saveShop(state: ShopState, userId?: string | null): void {
  const key = shopStorageKeyFor(userId);
  if (!key) return; // Guest: nothing persists (see header).
  try {
    window.localStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Shop still works in memory for this session.
  }
}

/** Buy an item with earned coins. Returns the new state, or null when unaffordable / already owned. */
export function buyItem(
  state: ShopState,
  itemId: string,
  xpCost: number,
  totalXp: number,
  userId?: string | null
): ShopState | null {
  if (state.ownedIds.includes(itemId)) return null;
  const balance = totalXp - state.spentXp;
  if (balance < xpCost) return null;
  const next = { ...state, ownedIds: [...state.ownedIds, itemId], spentXp: state.spentXp + xpCost };
  saveShop(next, userId);
  return next;
}

export function equipItem(
  state: ShopState,
  itemId: string,
  userId?: string | null
): ShopState {
  if (!state.ownedIds.includes(itemId)) return state;
  const next = { ...state, equippedId: itemId };
  saveShop(next, userId);
  return next;
}

/** Spend coins without buying an item (e.g. a Streak Shield, whose count
 *  now lives on the egg — see lib/petEgg.ts). Returns the new state,
 *  or null when unaffordable. */
export function spendXp(
  state: ShopState,
  xpCost: number,
  totalXp: number,
  userId?: string | null
): ShopState | null {
  const balance = totalXp - state.spentXp;
  if (balance < xpCost) return null;
  const next = { ...state, spentXp: state.spentXp + xpCost };
  saveShop(next, userId);
  return next;
}

/** Buy one Streak Shield (50 coins). Returns the new state, or null when unaffordable. */
export function buyShield(
  state: ShopState,
  totalXp: number,
  costXp: number,
  userId?: string | null
): ShopState | null {
  if (totalXp - state.spentXp < costXp) return null;
  const next = { ...state, shieldsOwned: state.shieldsOwned + 1, spentXp: state.spentXp + costXp };
  saveShop(next, userId);
  return next;
}

/** Spend one shield (e.g. Wake Up after a missed day). Returns null when none owned. */
export function useShield(state: ShopState, userId?: string | null): ShopState | null {
  if (state.shieldsOwned <= 0) return null;
  const next = { ...state, shieldsOwned: state.shieldsOwned - 1 };
  saveShop(next, userId);
  return next;
}

export function effectiveXp(totalXp: number, state: ShopState): number {
  return Math.max(0, totalXp - state.spentXp);
}

/** Wave 118: record ownership WITHOUT spending here — the spend
 *  already went through the unified coin wallet (lib/coinWallet.ts),
 *  so adding to spentXp too would charge twice. */
export function recordOwnedItem(state: ShopState, itemId: string, userId?: string | null): ShopState {
  if (state.ownedIds.includes(itemId)) return state;
  const next = { ...state, ownedIds: [...state.ownedIds, itemId] };
  saveShop(next, userId);
  return next;
}

/** Wave 118: record a shield bought through the unified wallet. */
export function recordShield(state: ShopState, userId?: string | null): ShopState {
  const next = { ...state, shieldsOwned: state.shieldsOwned + 1 };
  saveShop(next, userId);
  return next;
}
