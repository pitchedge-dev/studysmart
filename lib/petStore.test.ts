import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  PET_STORE_ITEMS,
  bankArenaCoins,
  buyPetStoreItem,
  emptyWallet,
  equippedWearableIds,
  parseWallet,
  petStoreItem,
  toggleEquip,
  buyWithUnifiedCoins,
  unifiedCoinBalance,
} from "./petStore";

// Catalog: unique ids, all four categories, sane coin prices.
assert.strictEqual(new Set(PET_STORE_ITEMS.map((i) => i.id)).size, PET_STORE_ITEMS.length);
for (const cat of ["clothing", "accessory", "habitat", "toys", "egg"]) {
  assert.ok(PET_STORE_ITEMS.some((i) => i.category === cat), `category ${cat}`);
}
for (const i of PET_STORE_ITEMS) assert.ok(i.coinPrice > 0 && i.coinPrice <= 300, i.id);

// SQL catalog mirrors TS ids/prices exactly (server decides price).
const sql = readFileSync("supabase/migrations/0105_coin_wallet_pet_store.sql", "utf8");
for (const i of PET_STORE_ITEMS) {
  assert.ok(sql.includes(`('${i.id}', ${i.coinPrice})`), `0105 price for ${i.id}`);
}

// Banking: once per game, capped, never negative.
let w = emptyWallet();
let r = bankArenaCoins(w, 150, "arena-game-1");
assert.strictEqual(r.banked, 150);
w = r.state;
r = bankArenaCoins(w, 150, "arena-game-1");
assert.strictEqual(r.banked, 0, "same game never double-banks");
assert.strictEqual(r.state.balance, 150);
r = bankArenaCoins(w, 99999, "arena-game-2");
assert.strictEqual(r.banked, 600, "per-game cap");
w = r.state;
assert.strictEqual(w.balance, 750);
assert.strictEqual(bankArenaCoins(w, -50, "arena-game-3").banked, 0);

// Buying: deducts, owns, auto-equips; insufficient is honest.
const cap = petStoreItem("cap")!;
const bought = buyPetStoreItem(w, "cap");
assert.ok(bought.ok);
if (bought.ok) {
  assert.strictEqual(bought.state.balance, 750 - cap.coinPrice);
  assert.ok(bought.state.ownedIds.includes("cap"));
  assert.ok(bought.state.equippedIds.includes("cap"));
  const again = buyPetStoreItem(bought.state, "cap");
  assert.ok(!again.ok && again.reason === "already-owned");
  w = bought.state;
}
const poor = buyPetStoreItem(emptyWallet(), "crown");
assert.ok(!poor.ok && poor.reason === "insufficient" && poor.shortBy === 300);
assert.ok(!buyPetStoreItem(w, "nope").ok);

// Equip toggle only for owned; wearables feed the 3D habitat.
w = toggleEquip(w, "cap");
assert.ok(!w.equippedIds.includes("cap"));
assert.deepStrictEqual(equippedWearableIds(w), []);
w = toggleEquip(w, "cap");
assert.deepStrictEqual(equippedWearableIds(w), ["cap"]);
assert.strictEqual(toggleEquip(w, "crown"), w, "unowned cannot equip");

// Parse repairs junk, drops unknown ids, equipped subset of owned.
const parsed = parseWallet(JSON.stringify({
  balance: -5,
  ownedIds: ["cap", "bogus", "cap"],
  equippedIds: ["cap", "crown"],
  bankedGameKeys: ["arena-game-1"],
}));
assert.strictEqual(parsed.balance, 0);
assert.deepStrictEqual(parsed.ownedIds, ["cap"]);
assert.deepStrictEqual(parsed.equippedIds, ["cap"]);
assert.deepStrictEqual(parseWallet("not json"), emptyWallet());
assert.deepStrictEqual(parseWallet(null), emptyWallet());

console.log("petStore.test.ts: all assertions passed");

// Wave 115: coins = XP — one balance (Arena + study coins).
{
  const w = { ...emptyWallet(), balance: 30 };
  assert.strictEqual(unifiedCoinBalance(w, 650), 680);
  const bought = buyWithUnifiedCoins(w, "cap", 650); // 40 coins: 30 arena + 10 study
  assert.ok(bought.ok);
  if (bought.ok) {
    assert.strictEqual(bought.state.balance, 0);
    assert.strictEqual(bought.state.studyCoinsSpent, 10);
    assert.strictEqual(unifiedCoinBalance(bought.state, 650), 640);
    assert.ok(bought.state.equippedIds.includes("cap"));
  }
  const poor = buyWithUnifiedCoins(emptyWallet(), "crown", 100);
  assert.ok(!poor.ok && poor.reason === "insufficient" && poor.shortBy === 200);
}
