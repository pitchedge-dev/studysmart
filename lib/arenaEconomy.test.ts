import assert from "node:assert";
import {
  applyCorrect,
  applyWrong,
  buyShopItem,
  coinsForCorrect,
  consumeTimeBank,
  freshEconomy,
  shopItemCost,
} from "./arenaEconomy";

// Earning scales with speed, streak, and multiplier (compounding).
assert.strictEqual(coinsForCorrect({ speedFraction: 0, streakAfter: 1, multiplierLevel: 1 }), 10);
assert.strictEqual(coinsForCorrect({ speedFraction: 1, streakAfter: 6, multiplierLevel: 1 }), 30);
assert.strictEqual(coinsForCorrect({ speedFraction: 1, streakAfter: 6, multiplierLevel: 3 }), 90);
assert.ok(coinsForCorrect({ speedFraction: 2, streakAfter: 99, multiplierLevel: 1 }) <= 30, "caps hold");

let s = applyCorrect(freshEconomy(), 100);
assert.strictEqual(s.coins, 100);
assert.strictEqual(s.coinsEarnedTotal, 100);

// Multiplier upgrades cost more each level and max at x3.
let buy = buyShopItem(s, "multiplier");
assert.ok(buy.ok && buy.state.multiplierLevel === 2 && buy.state.coins === 40);
s = applyCorrect((buy as { state: typeof s }).state, 200);
buy = buyShopItem(s, "multiplier");
assert.ok(buy.ok && buy.state.multiplierLevel === 3);
s = (buy as { state: typeof s }).state;
assert.strictEqual(shopItemCost("multiplier", s), null);
assert.ok(!buyShopItem(s, "multiplier").ok, "maxed multiplier cannot re-buy");

// Can't buy what you can't afford; state unchanged on failure.
const poor = freshEconomy();
assert.ok(!buyShopItem(poor, "insurance").ok);
assert.strictEqual(poor.coins, 0);

// Wrong answers cost coins, floored at 0.
const w1 = applyWrong({ ...freshEconomy(), coins: 3 });
assert.strictEqual(w1.coinsLost, 3);
assert.strictEqual(w1.state.coins, 0);
assert.strictEqual(w1.streakProtected, false);

// Insurance protects streak + coins exactly once.
let insured = applyCorrect(freshEconomy(), 50);
const ib = buyShopItem(insured, "insurance");
assert.ok(ib.ok);
insured = (ib as { state: typeof insured }).state;
assert.ok(!buyShopItem(insured, "insurance").ok, "no double insurance");
const w2 = applyWrong(insured);
assert.strictEqual(w2.streakProtected, true);
assert.strictEqual(w2.coinsLost, 0);
assert.strictEqual(w2.state.insuranceArmed, false);
const w3 = applyWrong(w2.state);
assert.strictEqual(w3.streakProtected, false, "insurance is single-use");

// Time bank accumulates and is consumed once.
let tb = applyCorrect(freshEconomy(), 100);
tb = (buyShopItem(tb, "time-bank") as { state: typeof tb }).state;
tb = (buyShopItem(tb, "time-bank") as { state: typeof tb }).state;
const consumed = consumeTimeBank(tb);
assert.strictEqual(consumed.seconds, 20);
assert.strictEqual(consumeTimeBank(consumed.state).seconds, 0);

console.log("arenaEconomy: all assertions passed");
