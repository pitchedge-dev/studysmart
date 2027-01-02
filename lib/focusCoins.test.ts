import assert from "node:assert";
import { focusCoinsEarnedSoFar, focusCoinsForMinutes, clampFocusMinutes } from "./focusCoins";
import { spendUnifiedCoins, unifiedSpendableCoins, emptyWallet } from "./petStore";
// Aarav: 10 coins/minute, 60 = 600.
assert.equal(focusCoinsForMinutes(60), 600);
assert.equal(focusCoinsForMinutes(25), 250);
assert.equal(clampFocusMinutes(999), 180);
assert.equal(focusCoinsEarnedSoFar(30 * 60000, 60), 300);
assert.equal(focusCoinsEarnedSoFar(90 * 60000, 60), 600);
assert.equal(focusCoinsEarnedSoFar(59999, 25), 0);
// 200 vs 650: wallet 450 arena + 200 study = 650 everywhere;
// legacy mascot spends reduce it once.
const w = { ...emptyWallet(), balance: 450 };
assert.equal(unifiedSpendableCoins(w, 200), 650);
assert.equal(unifiedSpendableCoins(w, 200, 50), 600);
const after = spendUnifiedCoins(w, 500, 200, 0);
assert.ok(after);
assert.equal(unifiedSpendableCoins(after, 200), 150);
assert.equal(spendUnifiedCoins(w, 651, 200), null);
console.log("focusCoins + unified coins: all passed");
