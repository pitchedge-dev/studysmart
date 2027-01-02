/**
 * Wave 83 — account coin wallet persistence.
 *
 * One balance per account: Arena Coins banked at game end, spent in
 * the egg/pet store (lib/petStore.ts). Server first: migration 0105
 * RPCs (get_coin_wallet / bank_arena_coins / buy_pet_store_item /
 * toggle_pet_store_equip) are authoritative and price-checked
 * server-side. Until 0105 is applied (or offline), a per-account
 * localStorage ledger keeps the store working on this device and
 * the UI says so honestly ("saved on this device"). Local state is
 * never silently presented as server-verified.
 */

import { getSupabase } from "./supabase";
import {
  bankArenaCoins,
  spendUnifiedCoins,
  buyPetStoreItem,
  buyWithUnifiedCoins,
  emptyWallet,
  parseWallet,
  toggleEquip,
  type CoinWalletState,
} from "./petStore";

const KEY = "studysmart-coins:v1";

/** Fired after every wallet write so every coin display on the
 *  page re-reads the same balance (Wave 118 sync). */
export const COINS_CHANGED_EVENT = "studysmart:coins-changed";

export function coinWalletKeyFor(userId: string | null | undefined): string | null {
  if (!userId) return null;
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "");
  return safe ? `${KEY}:${safe}` : null;
}

export function loadLocalWallet(userId: string | null | undefined): CoinWalletState {
  const key = coinWalletKeyFor(userId);
  if (!key) return emptyWallet();
  try {
    return parseWallet(window.localStorage.getItem(key));
  } catch {
    return emptyWallet();
  }
}

function saveLocalWallet(userId: string, state: CoinWalletState): void {
  const key = coinWalletKeyFor(userId);
  if (!key) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(state));
    window.dispatchEvent(new Event(COINS_CHANGED_EVENT));
  } catch {
    /* in-memory only this session */
  }
}

type ServerWallet = {
  balance?: unknown;
  owned_ids?: unknown;
  equipped_ids?: unknown;
};

function fromServer(data: unknown): CoinWalletState | null {
  if (!data || typeof data !== "object") return null;
  const d = data as ServerWallet;
  if (typeof d.balance !== "number") return null;
  return parseWallet(
    JSON.stringify({
      balance: d.balance,
      ownedIds: d.owned_ids,
      equippedIds: d.equipped_ids,
      bankedGameKeys: [],
    })
  );
}

export type WalletSource = "server" | "device";

/** Load the wallet: server when 0105 is live, else this device. */
export async function loadWallet(
  userId: string
): Promise<{ state: CoinWalletState; source: WalletSource }> {
  const sb = getSupabase();
  if (sb) {
    try {
      const { data, error } = await sb.rpc("get_coin_wallet");
      const server = error ? null : fromServer(data);
      if (server) {
        // Keep local banked-game keys so a game banked on this
        // device is never double-banked after a server load.
        const local = loadLocalWallet(userId);
        const merged = { ...server, bankedGameKeys: local.bankedGameKeys, studyCoinsSpent: local.studyCoinsSpent, ownedIds: [...new Set([...server.ownedIds, ...local.ownedIds])], equippedIds: [...new Set([...server.equippedIds, ...local.equippedIds])] };
        saveLocalWallet(userId, merged);
        return { state: merged, source: "server" };
      }
    } catch {
      /* fall through to device ledger */
    }
  }
  return { state: loadLocalWallet(userId), source: "device" };
}

/** Bank a finished Arena game's leftover coins. Returns coins banked. */
export async function bankCoins(
  userId: string,
  coins: number,
  gameKey: string
): Promise<{ banked: number; state: CoinWalletState; source: WalletSource }> {
  const local = loadLocalWallet(userId);
  const localResult = bankArenaCoins(local, coins, gameKey);
  if (localResult.banked <= 0) {
    return { banked: 0, state: local, source: "device" };
  }
  const sb = getSupabase();
  if (sb) {
    try {
      const { data, error } = await sb.rpc("bank_arena_coins", {
        p_coins: localResult.banked,
        p_game_key: gameKey,
      });
      const server = error ? null : fromServer(data);
      if (server) {
        const merged = { ...server, bankedGameKeys: localResult.state.bankedGameKeys };
        saveLocalWallet(userId, merged);
        return { banked: localResult.banked, state: merged, source: "server" };
      }
    } catch {
      /* device ledger below */
    }
  }
  saveLocalWallet(userId, localResult.state);
  return { banked: localResult.banked, state: localResult.state, source: "device" };
}

export type BuyOutcome =
  | { ok: true; state: CoinWalletState; source: WalletSource }
  | { ok: false; reason: "unknown-item" | "already-owned" | "insufficient"; shortBy?: number };

/** Buy an item: server decides the price when 0105 is live. */
export async function buyWithCoins(
  userId: string,
  current: CoinWalletState,
  itemId: string
): Promise<BuyOutcome> {
  const sb = getSupabase();
  if (sb) {
    try {
      const { data, error } = await sb.rpc("buy_pet_store_item", { p_item_id: itemId });
      if (!error && data && typeof data === "object") {
        const d = data as ServerWallet & { ok?: unknown; reason?: unknown; short_by?: unknown };
        if (d.ok === true) {
          const server = fromServer(d);
          if (server) {
            const merged = { ...server, bankedGameKeys: current.bankedGameKeys };
            saveLocalWallet(userId, merged);
            return { ok: true, state: merged, source: "server" };
          }
        } else if (d.reason === "insufficient" || d.reason === "already-owned" || d.reason === "unknown-item") {
          return {
            ok: false,
            reason: d.reason,
            shortBy: typeof d.short_by === "number" ? d.short_by : undefined,
          };
        }
      }
    } catch {
      /* device ledger below */
    }
  }
  const result = buyPetStoreItem(current, itemId);
  if (!result.ok) return result;
  saveLocalWallet(userId, result.state);
  return { ok: true, state: result.state, source: "device" };
}

/** Equip/unequip: server when available, device ledger otherwise. */
export async function toggleEquipPersisted(
  userId: string,
  current: CoinWalletState,
  itemId: string
): Promise<{ state: CoinWalletState; source: WalletSource }> {
  const next = toggleEquip(current, itemId);
  const sb = getSupabase();
  if (sb) {
    try {
      const { data, error } = await sb.rpc("toggle_pet_store_equip", { p_item_id: itemId });
      const server = error ? null : fromServer(data);
      if (server) {
        const merged = { ...server, bankedGameKeys: current.bankedGameKeys };
        saveLocalWallet(userId, merged);
        return { state: merged, source: "server" };
      }
    } catch {
      /* device ledger below */
    }
  }
  saveLocalWallet(userId, next);
  return { state: next, source: "device" };
}

/** Wave 115 unified buy: server path only when Arena coins alone
 *  cover it; otherwise the device ledger spends study coins too. */
export async function buyUnifiedPersisted(userId: string, current: CoinWalletState, itemId: string, studyCoinsEarned: number, legacyShopSpent: number = 0): Promise<BuyOutcome> {
  const local = buyWithUnifiedCoins(current, itemId, studyCoinsEarned, legacyShopSpent);
  if (!local.ok) return local;
  // If no study coins were needed, prefer the server-authoritative buy.
  if (local.state.studyCoinsSpent === current.studyCoinsSpent && legacyShopSpent === 0) {
    return buyWithCoins(userId, current, itemId);
  }
  saveLocalWallet(userId, local.state);
  return { ok: true, state: local.state, source: "device" };
}


  /** Wave 118: spend through the ONE unified balance (habitat
   *  upgrades, shields, mascot accessories). Returns the new wallet
   *  state, or null when unaffordable. Device ledger until
   *  migration 0105; the event keeps every display in sync. */
  export function spendCoinsUnified(
    userId: string,
    cost: number,
    studyCoinsEarned: number,
    legacyShopSpent: number = 0
  ): CoinWalletState | null {
    const current = loadLocalWallet(userId);
    const next = spendUnifiedCoins(current, cost, studyCoinsEarned, legacyShopSpent);
    if (!next) return null;
    if (next !== current) saveLocalWallet(userId, next);
    return next;
  }
