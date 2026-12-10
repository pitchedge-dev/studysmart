/**
 * XP Shop store (Batch 3, items 1 + 17) — client localStorage only.
 *
 * Earned XP only, never real money. The shop keeps its own ledger
 * of what the student has SPENT (accessories, themes, banners,
 * streak shields), so the effective balance is `xp - spentXp` and a
 * purchase can never push the balance below zero. The mascot and the
 * theme shop share this one ledger, so buying a cape in one place
 * shows up as spent in the other.
 */

export type ShopState = {
  ownedIds: string[];
  equippedId: string | null;
  spentXp: number;
  shieldsOwned: number;
};

const STORAGE_KEY = "studysmart-shop:v1";

export function loadShop(): ShopState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ownedIds: [], equippedId: null, spentXp: 0, shieldsOwned: 0 };
    const parsed = JSON.parse(raw) as Partial<ShopState>;
    return {
      ownedIds: Array.isArray(parsed.ownedIds) ? parsed.ownedIds : [],
      equippedId: typeof parsed.equippedId === "string" ? parsed.equippedId : null,
      spentXp: typeof parsed.spentXp === "number" ? parsed.spentXp : 0,
      shieldsOwned: typeof parsed.shieldsOwned === "number" ? parsed.shieldsOwned : 0,
    };
  } catch {
    return { ownedIds: [], equippedId: null, spentXp: 0, shieldsOwned: 0 };
  }
}

function saveShop(state: ShopState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Shop still works in memory for this session.
  }
}

/** Buy an item with earned XP. Returns the new state, or null when unaffordable / already owned. */
export function buyItem(state: ShopState, itemId: string, xpCost: number, totalXp: number): ShopState | null {
  if (state.ownedIds.includes(itemId)) return null;
  const balance = totalXp - state.spentXp;
  if (balance < xpCost) return null;
  const next = { ...state, ownedIds: [...state.ownedIds, itemId], spentXp: state.spentXp + xpCost };
  saveShop(next);
  return next;
}

export function equipItem(state: ShopState, itemId: string): ShopState {
  if (!state.ownedIds.includes(itemId)) return state;
  const next = { ...state, equippedId: itemId };
  saveShop(next);
  return next;
}

/** Spend XP without buying an item (e.g. a Streak Shield, whose count
 *  now lives on the egg — see lib/petEgg.ts). Returns the new state,
 *  or null when unaffordable. */
export function spendXp(state: ShopState, xpCost: number, totalXp: number): ShopState | null {
  const balance = totalXp - state.spentXp;
  if (balance < xpCost) return null;
  const next = { ...state, spentXp: state.spentXp + xpCost };
  saveShop(next);
  return next;
}

/** Buy one Streak Shield (50 XP). Returns the new state, or null when unaffordable. */
export function buyShield(state: ShopState, totalXp: number, costXp: number): ShopState | null {
  if (totalXp - state.spentXp < costXp) return null;
  const next = { ...state, shieldsOwned: state.shieldsOwned + 1, spentXp: state.spentXp + costXp };
  saveShop(next);
  return next;
}

/** Spend one shield (e.g. Wake Up after a missed day). Returns null when none owned. */
export function useShield(state: ShopState): ShopState | null {
  if (state.shieldsOwned <= 0) return null;
  const next = { ...state, shieldsOwned: state.shieldsOwned - 1 };
  saveShop(next);
  return next;
}

export function effectiveXp(totalXp: number, state: ShopState): number {
  return Math.max(0, totalXp - state.spentXp);
}
