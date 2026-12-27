/**
 * Wave 83 — ONE egg/pet store, ONE coin balance.
 *
 * Before this wave there were two disconnected shops spending XP
 * (MascotWidget accessories + ThemeShop, lib/mascot.ts) and a third
 * in the habitat (lib/petHabitat.ts PET_ACCESSORIES, duplicate ids
 * cap/glasses/crown at different prices), while Arena Coins
 * (lib/arenaEconomy.ts) were per-game state that reset to zero and
 * never reached the pet. Aarav: "get the whole egg store running,
 * connect to pet, it's the same thing" + pet accessories shop with
 * Arena coins.
 *
 * Now: Arena Coins left over at game end bank into the account coin
 * wallet (lib/coinWallet.ts, server RPCs in migration 0105), and
 * this single catalog is what they buy — clothing, accessories,
 * habitat decor and egg items for the SAME egg/pet. Prices are in
 * coins (a 10-question Arena game banks roughly 80–250). Earned
 * coins only, never real money. The SQL catalog in 0105 mirrors
 * these ids/prices exactly so the server, not the client, decides
 * what a purchase costs.
 */

export type PetStoreCategory = "clothing" | "accessory" | "habitat" | "egg";

export type PetStoreItem = {
  id: string;
  name: string;
  emoji: string;
  category: PetStoreCategory;
  coinPrice: number;
  blurb: string;
  /** Wearable on the pet itself (shows in the 3D habitat). */
  wearable: boolean;
};

export const PET_STORE_CATEGORIES: Array<{ id: PetStoreCategory; label: string }> = [
  { id: "clothing", label: "Clothing" },
  { id: "accessory", label: "Accessories" },
  { id: "habitat", label: "Habitat" },
  { id: "egg", label: "Egg" },
];

export const PET_STORE_ITEMS: readonly PetStoreItem[] = [
  // Clothing (wearable)
  { id: "cap", name: "Study Cap", emoji: "🧢", category: "clothing", coinPrice: 40, blurb: "For serious study sessions.", wearable: true },
  { id: "cape", name: "Sage Cape", emoji: "🦸", category: "clothing", coinPrice: 120, blurb: "Every hero needs one.", wearable: true },
  { id: "winter-scarf", name: "Winter Scarf", emoji: "🧶", category: "clothing", coinPrice: 80, blurb: "Cosy on cold study nights.", wearable: true },
  { id: "bandana-plus", name: "Star Bandana", emoji: "🧣", category: "clothing", coinPrice: 50, blurb: "A bandana with a star on it.", wearable: true },
  { id: "saddle-blanket", name: "Saddle Blanket", emoji: "🟪", category: "clothing", coinPrice: 90, blurb: "A smart purple blanket.", wearable: true },
  // Accessories (wearable)
  { id: "glasses", name: "Scholar Glasses", emoji: "👓", category: "accessory", coinPrice: 60, blurb: "Instant scholar energy.", wearable: true },
  { id: "crown", name: "Golden Crown", emoji: "👑", category: "accessory", coinPrice: 300, blurb: "For a true Grandmaster pet.", wearable: true },
  { id: "bell-collar", name: "Bell Collar", emoji: "🔔", category: "accessory", coinPrice: 35, blurb: "You can hear it coming.", wearable: true },
  { id: "bow", name: "Bow", emoji: "🎀", category: "accessory", coinPrice: 35, blurb: "A very smart bow.", wearable: true },
  { id: "antenna-bow", name: "Antenna Bow", emoji: "🎗️", category: "accessory", coinPrice: 60, blurb: "For pets with antennae.", wearable: true },
  { id: "shell-polish", name: "Shiny Shell Polish", emoji: "✨", category: "accessory", coinPrice: 60, blurb: "A mirror-shine shell.", wearable: true },
  { id: "perch-toy", name: "Perch Toy", emoji: "🪶", category: "accessory", coinPrice: 55, blurb: "Something fun to perch on.", wearable: false },
  // Habitat decor (shows in the habitat accessory row)
  { id: "habitat-lamp", name: "Reading Lamp", emoji: "🪔", category: "habitat", coinPrice: 70, blurb: "Warm light for evening reading.", wearable: false },
  { id: "habitat-plant", name: "Leafy Plant", emoji: "🪴", category: "habitat", coinPrice: 45, blurb: "A plant that never needs watering.", wearable: false },
  { id: "habitat-bookshelf", name: "Mini Bookshelf", emoji: "📚", category: "habitat", coinPrice: 110, blurb: "Your pet's own little library.", wearable: false },
  { id: "habitat-rug", name: "Cosy Rug", emoji: "🧸", category: "habitat", coinPrice: 65, blurb: "Soft place to nap between studies.", wearable: false },
  { id: "theme-neon", name: "Dark Neon Board", emoji: "🌃", category: "habitat", coinPrice: 90, blurb: "A neon glow for the habitat.", wearable: false },
  { id: "theme-arcade", name: "Retro Arcade Corner", emoji: "🕹️", category: "habitat", coinPrice: 100, blurb: "An arcade corner at home.", wearable: false },
  { id: "banner-arena", name: "Battle Arena Banner", emoji: "⚔️", category: "habitat", coinPrice: 85, blurb: "Show off your Arena wins at home.", wearable: false },
  // Egg items (the egg IS the pet, just young)
  { id: "egg-blanket", name: "Egg Blanket", emoji: "🛏️", category: "egg", coinPrice: 30, blurb: "Keeps your egg warm while it grows.", wearable: false },
  { id: "egg-stickers", name: "Egg Stickers", emoji: "⭐", category: "egg", coinPrice: 25, blurb: "Star stickers for the shell.", wearable: false },
  { id: "egg-nightlight", name: "Egg Nightlight", emoji: "🌙", category: "egg", coinPrice: 55, blurb: "A soft glow while your egg sleeps.", wearable: false },
  { id: "egg-nest", name: "Deluxe Nest", emoji: "🪺", category: "egg", coinPrice: 95, blurb: "The comfiest nest an egg could want.", wearable: false },
] as const;

export function petStoreItem(id: string): PetStoreItem | null {
  return PET_STORE_ITEMS.find((i) => i.id === id) ?? null;
}

/** Max coins one finished Arena game can bank (server enforces too). */
export const MAX_BANK_PER_GAME = 600;

export type CoinWalletState = {
  balance: number;
  ownedIds: string[];
  equippedIds: string[];
  /** Idempotency keys of Arena games already banked (local guard;
   *  the server has its own unique key). */
  bankedGameKeys: string[];
};

export function emptyWallet(): CoinWalletState {
  return { balance: 0, ownedIds: [], equippedIds: [], bankedGameKeys: [] };
}

export function parseWallet(raw: string | null): CoinWalletState {
  if (!raw) return emptyWallet();
  try {
    const p = JSON.parse(raw) as Partial<CoinWalletState>;
    const ids = (v: unknown) =>
      Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && !!petStoreItem(x)))] : [];
    const ownedIds = ids(p.ownedIds);
    return {
      balance: typeof p.balance === "number" && Number.isFinite(p.balance) ? Math.max(0, Math.floor(p.balance)) : 0,
      ownedIds,
      equippedIds: ids(p.equippedIds).filter((id) => ownedIds.includes(id)),
      bankedGameKeys: Array.isArray(p.bankedGameKeys)
        ? p.bankedGameKeys.filter((x): x is string => typeof x === "string").slice(-50)
        : [],
    };
  } catch {
    return emptyWallet();
  }
}

/** Bank leftover Arena coins once per finished game. Pure. */
export function bankArenaCoins(
  state: CoinWalletState,
  coins: number,
  gameKey: string
): { state: CoinWalletState; banked: number } {
  const amount = Math.min(MAX_BANK_PER_GAME, Math.max(0, Math.floor(coins) || 0));
  if (!gameKey || amount <= 0 || state.bankedGameKeys.includes(gameKey)) {
    return { state, banked: 0 };
  }
  return {
    state: {
      ...state,
      balance: state.balance + amount,
      bankedGameKeys: [...state.bankedGameKeys, gameKey].slice(-50),
    },
    banked: amount,
  };
}

export type BuyResult =
  | { ok: true; state: CoinWalletState }
  | { ok: false; reason: "unknown-item" | "already-owned" | "insufficient"; shortBy?: number };

/** Buy + auto-equip. Pure; never lets the balance go negative. */
export function buyPetStoreItem(state: CoinWalletState, itemId: string): BuyResult {
  const item = petStoreItem(itemId);
  if (!item) return { ok: false, reason: "unknown-item" };
  if (state.ownedIds.includes(itemId)) return { ok: false, reason: "already-owned" };
  if (state.balance < item.coinPrice) {
    return { ok: false, reason: "insufficient", shortBy: item.coinPrice - state.balance };
  }
  return {
    ok: true,
    state: {
      ...state,
      balance: state.balance - item.coinPrice,
      ownedIds: [...state.ownedIds, itemId],
      equippedIds: [...state.equippedIds, itemId],
    },
  };
}

/** Equip/unequip an owned item. Pure. */
export function toggleEquip(state: CoinWalletState, itemId: string): CoinWalletState {
  if (!state.ownedIds.includes(itemId)) return state;
  const equipped = state.equippedIds.includes(itemId)
    ? state.equippedIds.filter((id) => id !== itemId)
    : [...state.equippedIds, itemId];
  return { ...state, equippedIds: equipped };
}

/** Equipped wearables — what the 3D habitat draws on the pet. */
export function equippedWearableIds(state: CoinWalletState): string[] {
  return state.equippedIds.filter((id) => petStoreItem(id)?.wearable);
}
