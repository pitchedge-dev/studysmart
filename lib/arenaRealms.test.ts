/**
 * Wave 43 Job D2 (+F2/F3) — Realm Ideas mechanics tests.
 * Run: npx tsx lib/arenaRealms.test.ts
 * Pure reducers, no network/DB. Pins: each realm's distinct math
 * (vault gems/crack/steal/shield, boss HP scaling + solo
 * winnability, tycoon economy, race recovery), pacing table,
 * 10–100 question count with no 5-cap, JSON serializability,
 * realm sound names, and stage/picker source pins (MathText,
 * memoized top-N leaderboard, reduced motion).
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  BOSS_HP_PER_PLAYER_QUESTION,
  REALM_CATALOG,
  REALM_IDS,
  REALM_PACING,
  applyRealmAnswer,
  applyRealmPowerUp,
  applyRealmPurchase,
  applyRealmTick,
  bandForPlayerCount,
  createRealmState,
  deriveBossOutcome,
  deriveRaceWinner,
  isRealmId,
  realmLeaderboardWindow,
  realmShortfallMessage,
  speedTier,
  tycoonMultiplier,
  tycoonShop,
  validateRealmQuestionCount,
  type BossState,
  type RaceState,
  type RealmState,
  type TycoonState,
  type VaultState,
} from "./arenaRealms";
import { REALM_SOUND_NAMES } from "./arenaSound";
import { mathTextToPlain } from "./homeworkMath";

const answer = (
  state: RealmState,
  playerId: string,
  correct: boolean,
  speedMs = 4_000
) => applyRealmAnswer(state, { playerId, correct, speedMs }).state;

// --- catalog / bands / pacing (F3) -----------------------------------
assert.deepStrictEqual([...REALM_IDS], [
  "crystal-vault",
  "dragons-keep",
  "cyber-factory",
  "magma-climb",
]);
assert.strictEqual(REALM_CATALOG.length, 4);
for (const realm of REALM_CATALOG) {
  assert.ok(isRealmId(realm.id));
  assert.ok(realm.name && realm.tagline && realm.howItPlays.length > 40);
  assert.ok(realm.theme.primary.startsWith("#"));
}
assert.ok(!isRealmId("space-race"));
assert.strictEqual(bandForPlayerCount(1), "solo");
assert.strictEqual(bandForPlayerCount(2), "duo");
assert.strictEqual(bandForPlayerCount(6), "small-group");
assert.strictEqual(bandForPlayerCount(7), "classroom");
assert.strictEqual(bandForPlayerCount(40), "classroom");
// Pacing table: solo fastest clock, classroom slowest + softest points.
assert.strictEqual(REALM_PACING.solo.secondsPerQuestion, 15);
assert.strictEqual(REALM_PACING.classroom.secondsPerQuestion, 30);
assert.ok(
  REALM_PACING.solo.secondsPerQuestion < REALM_PACING.duo.secondsPerQuestion &&
    REALM_PACING.duo.secondsPerQuestion <
      REALM_PACING["small-group"].secondsPerQuestion &&
    REALM_PACING["small-group"].secondsPerQuestion <
      REALM_PACING.classroom.secondsPerQuestion
);
assert.strictEqual(REALM_PACING.solo.pointScalePct, 100);
assert.strictEqual(REALM_PACING.classroom.pointScalePct, 75);

// --- question count 10–100, zero 5-cap --------------------------------
for (const n of [10, 15, 20, 50, 100]) {
  assert.deepStrictEqual(validateRealmQuestionCount(n), { count: n });
}
for (const bad of [5, 9, 101, 0, 1.5, "20", undefined, NaN]) {
  assert.ok("error" in validateRealmQuestionCount(bad), `reject ${String(bad)}`);
}
// The general Arena validator still allows 1–100 (old modes keep
// working) and has no 5-cap either — slices are batching, not a
// cap. (Source pin: importing arenaGenerate pulls zod/ai, which
// this dependency-free test avoids.)
const generateSource = readFileSync(
  new URL("./arenaGenerate.ts", import.meta.url),
  "utf8"
);
assert.ok(generateSource.includes("export const MAX_ARENA_QUESTIONS = 100;"));
assert.ok(generateSource.includes("export const MIN_ARENA_QUESTIONS = 1;"));
const routeSource = readFileSync(
  new URL("../app/api/generate-game/route.ts", import.meta.url),
  "utf8"
);
assert.ok(routeSource.includes("fillMissing"), "route tops up shortfalls");
assert.ok(routeSource.includes("shortfall:"), "route reports honest shortfall");
assert.throws(() => createRealmState("crystal-vault", ["a"], 5), /at least 10/);
assert.throws(() => createRealmState("crystal-vault", ["a"], 101), /up to 100/);
assert.throws(() => createRealmState("crystal-vault", [], 20), /at least one player/);
assert.throws(() => createRealmState("crystal-vault", ["a", "a"], 20), /only join/);
// Honest shortfall copy.
assert.strictEqual(realmShortfallMessage(20, 20), null);
assert.match(realmShortfallMessage(20, 17)!, /17 of the 20/);
assert.match(realmShortfallMessage(100, 5)!, /95 short/);

// --- speed tiers -------------------------------------------------------
assert.strictEqual(speedTier(1_000), "lightning");
assert.strictEqual(speedTier(5_000), "fast");
assert.strictEqual(speedTier(9_000), "steady");
assert.strictEqual(speedTier(20_000), "slow");
assert.strictEqual(speedTier(undefined), "steady");

// --- Crystal Vault Heist ----------------------------------------------
{
  let s = createRealmState("crystal-vault", ["a", "b"], 20) as VaultState;
  assert.strictEqual(s.band, "duo");
  assert.strictEqual(s.aiVaultPool, 0, "no AI pool in multiplayer");
  // Lightning correct = 3 gems, 100 points; fast = 2 gems, 80 points.
  s = answer(s, "a", true, 1_000) as VaultState;
  assert.strictEqual(s.gemsTotal.a, 3);
  assert.strictEqual(s.score.a, 100);
  s = answer(s, "a", true, 4_000) as VaultState;
  assert.strictEqual(s.gemsTotal.a, 5);
  assert.strictEqual(s.score.a, 180);
  // Third in a row: streak charge earned; gems 5+2=7.
  const third = applyRealmAnswer(s, { playerId: "a", correct: true, speedMs: 4_000 });
  s = third.state as VaultState;
  assert.strictEqual(s.powerUpCharges.a, 1);
  assert.ok(third.effects.some((e) => e.type === "message" && /charge/i.test(e.text)));
  // Two more lightning answers crack the vault (7+3=10 gems).
  s = answer(s, "a", true, 1_000) as VaultState;
  assert.strictEqual(s.vaultsCracked.a, 1);
  assert.strictEqual(s.score.a, 180 + 80 + 100 + 150, "crack bonus lands");
  // b scores, then a steals from b (capped at 100).
  s = answer(s, "b", true, 1_000) as VaultState;
  s = answer(s, "b", true, 1_000) as VaultState; // b = 200
  const steal = applyRealmPowerUp(s, { playerId: "a", kind: "steal", targetId: "b" });
  assert.ok(steal.ok);
  s = steal.state as VaultState;
  assert.strictEqual(s.score.b, 100);
  assert.strictEqual(s.powerUpCharges.a, 0, "charge spent");
  // No charge left: plain rejection, state untouched.
  const noCharge = applyRealmPowerUp(s, { playerId: "a", kind: "steal", targetId: "b" });
  assert.ok(!noCharge.ok && /streak of 3/.test(noCharge.reason!));
  assert.strictEqual(noCharge.state, s);
}
{
  // Shield blocks + is consumed; the steal charge is still spent.
  let s = createRealmState("crystal-vault", ["a", "b"], 20) as VaultState;
  for (let i = 0; i < 3; i++) {
    s = answer(s, "a", true) as VaultState;
    s = answer(s, "b", true) as VaultState;
  }
  const shield = applyRealmPowerUp(s, { playerId: "b", kind: "shield" });
  assert.ok(shield.ok);
  s = shield.state as VaultState;
  assert.ok(s.shieldUp.b);
  const blocked = applyRealmPowerUp(s, { playerId: "a", kind: "steal", targetId: "b" });
  assert.ok(blocked.ok);
  s = blocked.state as VaultState;
  assert.ok(!s.shieldUp.b, "shield consumed");
  assert.strictEqual(s.score.b, 240, "no points moved through a shield");
  assert.strictEqual(s.powerUpCharges.a, 0);
  // Stealing from an empty vault rejects without spending.
  let t = createRealmState("crystal-vault", ["a", "b"], 20) as VaultState;
  for (let i = 0; i < 3; i++) t = answer(t, "a", true) as VaultState;
  const empty = applyRealmPowerUp(t, { playerId: "a", kind: "steal", targetId: "b" });
  assert.ok(!empty.ok && /empty/.test(empty.reason!));
  assert.strictEqual((empty.state as VaultState).powerUpCharges.a, 1);
}
{
  // Solo: steal targets the AI vault pool.
  let s = createRealmState("crystal-vault", ["solo"], 20) as VaultState;
  assert.strictEqual(s.aiVaultPool, 400);
  for (let i = 0; i < 3; i++) s = answer(s, "solo", true) as VaultState;
  const steal = applyRealmPowerUp(s, { playerId: "solo", kind: "steal" });
  assert.ok(steal.ok);
  s = steal.state as VaultState;
  assert.strictEqual(s.aiVaultPool, 300);
  assert.strictEqual(s.score.solo, 240 + 100);
}

// --- Dragon's Keep Boss Raid -------------------------------------------
{
  // HP scales with players x questions x band tuning.
  const solo = createRealmState("dragons-keep", ["a"], 20) as BossState;
  assert.strictEqual(solo.bossMaxHp, BOSS_HP_PER_PLAYER_QUESTION.solo * 20);
  const room = createRealmState(
    "dragons-keep",
    Array.from({ length: 30 }, (_, i) => `p${i}`),
    20
  ) as BossState;
  assert.strictEqual(room.band, "classroom");
  assert.strictEqual(room.bossMaxHp, BOSS_HP_PER_PLAYER_QUESTION.classroom * 30 * 20);
  // Damage = base + speed + streak.
  const hit = applyRealmAnswer(solo, { playerId: "a", correct: true, speedMs: 1_000 });
  assert.strictEqual((hit.state as BossState).bossHp, solo.bossMaxHp - (40 + 30 + 2));
  assert.ok(hit.effects.some((e) => e.type === "sound" && e.sound === "boss-hit"));
  assert.strictEqual((hit.state as BossState).damageBy.a, 72);
}
{
  // F3 solo winnability: perfect fast run wins with margin (boss
  // dead well before the last question); ~70% correct at a normal
  // pace still wins; all wrong loses honestly.
  let perfect = createRealmState("dragons-keep", ["a"], 20) as BossState;
  let wonAt = -1;
  for (let i = 0; i < 20; i++) {
    perfect = answer(perfect, "a", true, 2_000) as BossState;
    if (perfect.outcome === "won" && wonAt === -1) wonAt = i + 1;
  }
  assert.strictEqual(perfect.outcome, "won");
  assert.ok(wonAt > 0 && wonAt <= 15, `perfect solo wins by Q15 (won at ${wonAt})`);
  assert.strictEqual(deriveBossOutcome(perfect), "won");

  let seventy = createRealmState("dragons-keep", ["a"], 20) as BossState;
  for (let i = 0; i < 20; i++) {
    // 14/20 correct = 70%, normal 4s pace, misses spread out.
    seventy = answer(seventy, "a", i % 10 < 7, 4_000) as BossState;
  }
  // The boss dies before Q20, so the last answers are rejected as
  // post-game — 13 correct landed of the 14 the pattern offered.
  assert.ok(seventy.correctCount.a >= 13);
  assert.ok(seventy.answered.a < 20, "won before running out of questions");
  assert.strictEqual(seventy.outcome, "won", "70% solo run is winnable");

  let whiff = createRealmState("dragons-keep", ["a"], 10) as BossState;
  for (let i = 0; i < 10; i++) whiff = answer(whiff, "a", false) as BossState;
  assert.strictEqual(whiff.outcome, "lost");
  assert.ok(whiff.finished);
  // Answers after the end are rejected, never double-counted.
  const late = applyRealmAnswer(whiff, { playerId: "a", correct: true });
  assert.ok(late.effects.some((e) => e.type === "rejected"));
  assert.strictEqual(late.state, whiff);
}
{
  // Enrage: 75% of answers spent, boss above 25% -> +25% damage.
  let s = createRealmState("dragons-keep", ["a"], 20) as BossState;
  for (let i = 0; i < 15; i++) s = answer(s, "a", i % 3 === 0, 9_000) as BossState;
  assert.ok(s.enraged, "enrage triggers late with boss healthy");
  const before = s.bossHp;
  s = answer(s, "a", true, 9_000) as BossState;
  // streak 1 (previous was a miss pattern) -> (40+10+2)*1.25 = 65.
  assert.strictEqual(before - s.bossHp, 65);
}

// --- Cyber Factory Tycoon ----------------------------------------------
{
  let s = createRealmState("cyber-factory", ["a", "b"], 20) as TycoonState;
  assert.strictEqual(s.coins.a, 25);
  // Insufficient funds: plain rejection, nothing changes.
  const broke = applyRealmPurchase(s, { playerId: "a", item: "generator" });
  assert.ok(!broke.ok && /Not enough coins/.test(broke.reason!));
  assert.strictEqual(broke.state, s);
  // Correct fast answer: (20+12) x1 = 32 coins + score.
  s = answer(s, "a", true, 4_000) as TycoonState;
  assert.strictEqual(s.coins.a, 57);
  assert.strictEqual(s.score.a, 32);
  s = answer(s, "a", true, 4_000) as TycoonState; // coins 89
  // Buy generator level 1 for 60; score does NOT drop.
  const buy = applyRealmPurchase(s, { playerId: "a", item: "generator" });
  assert.ok(buy.ok);
  s = buy.state as TycoonState;
  assert.strictEqual(s.coins.a, 29);
  assert.strictEqual(s.score.a, 64);
  assert.strictEqual(s.generatorLevel.a, 1);
  // Passive tick: level 1 x 4 x multiplier 1 = 4 coins + score.
  const tick = applyRealmTick(s, { playerId: "a" });
  s = tick.state as TycoonState;
  assert.strictEqual(s.coins.a, 33);
  assert.strictEqual(s.score.a, 68);
  assert.ok(tick.effects.some((e) => e.type === "sound" && e.sound === "factory-hum"));
  // Tick for a player with no factory pays nothing.
  const idle = applyRealmTick(s, { playerId: "b" });
  assert.strictEqual((idle.state as TycoonState).coins.b, 25);
  assert.strictEqual(idle.effects.length, 0);
  // Multiplier: earn to 100+, buy x2, earnings double.
  for (let i = 0; i < 3; i++) s = answer(s, "a", true, 4_000) as TycoonState;
  assert.ok(s.coins.a >= 100);
  const mult = applyRealmPurchase(s, { playerId: "a", item: "multiplier" });
  assert.ok(mult.ok);
  s = mult.state as TycoonState;
  assert.strictEqual(tycoonMultiplier(s, "a"), 2);
  const coinsBefore = s.coins.a;
  s = answer(s, "a", true, 4_000) as TycoonState;
  assert.strictEqual(s.coins.a - coinsBefore, 64, "x2 multiplier applies");
  // Generator pay also multiplies: 1 level x 4 x 2 = 8.
  const tick2 = applyRealmTick(s, { playerId: "a" });
  assert.strictEqual((tick2.state as TycoonState).coins.a, s.coins.a + 8);
  // Shop view agrees with the economy.
  const shop = tycoonShop(s, "a");
  assert.strictEqual(shop.multiplier.current, 2);
  assert.strictEqual(shop.multiplier.cost, 250);
  assert.strictEqual(shop.generator.cost, 120);
  // Wrong realm purchase/power-up reject plainly.
  const vault = createRealmState("crystal-vault", ["a"], 10);
  assert.ok(!applyRealmPurchase(vault, { playerId: "a", item: "generator" }).ok);
  assert.ok(!applyRealmPowerUp(s, { playerId: "a", kind: "steal" }).ok);
}

// --- Magma Climb ---------------------------------------------------------
{
  let s = createRealmState("magma-climb", ["a", "b"], 20) as RaceState;
  assert.strictEqual(s.trackLength, 280);
  assert.strictEqual(s.aiPosition, -1, "no AI racer in multiplayer");
  // Correct fast, streak 1: 10 + 4 + 1 = 15.
  s = answer(s, "a", true, 4_000) as RaceState;
  assert.strictEqual(s.position.a, 15);
  assert.strictEqual(s.score.a, 15);
  // Miss -> recovery challenge, no slip yet.
  s = answer(s, "a", false) as RaceState;
  assert.ok(s.recovering.a);
  assert.strictEqual(s.position.a, 15);
  // Next correct = recovery boost: 10 + 4 + 1 + 6 = 21.
  const boost = applyRealmAnswer(s, { playerId: "a", correct: true, speedMs: 4_000 });
  s = boost.state as RaceState;
  assert.strictEqual(s.position.a, 36);
  assert.ok(!s.recovering.a);
  assert.ok(boost.effects.some((e) => e.type === "sound" && e.sound === "race-boost"));
  // Miss, miss again = slip back 8.
  s = answer(s, "a", false) as RaceState;
  const slip = applyRealmAnswer(s, { playerId: "a", correct: false });
  s = slip.state as RaceState;
  assert.strictEqual(s.position.a, 28);
  assert.ok(!s.recovering.a);
  assert.ok(slip.effects.some((e) => e.type === "sound" && e.sound === "race-slip"));
  // Slip never goes below the start.
  let t = createRealmState("magma-climb", ["a", "b"], 10) as RaceState;
  t = answer(t, "a", false) as RaceState;
  t = answer(t, "a", false) as RaceState;
  assert.strictEqual(t.position.a, 0);
  // Finish derivation + winner.
  let race = createRealmState("magma-climb", ["a", "b"], 10) as RaceState;
  for (let i = 0; i < 10; i++) race = answer(race, "a", true, 1_000) as RaceState;
  assert.ok(race.finishOrder.includes("a"), "perfect fast run summits");
  assert.strictEqual(deriveRaceWinner(race), "a");
  assert.strictEqual(race.position.a, race.trackLength, "position clamped at summit");
}
{
  // Solo AI racer advances deterministically, faster on a miss.
  let s = createRealmState("magma-climb", ["a"], 20) as RaceState;
  assert.strictEqual(s.aiPosition, 0);
  s = answer(s, "a", true) as RaceState;
  assert.strictEqual(s.aiPosition, 13);
  s = answer(s, "a", false) as RaceState;
  assert.strictEqual(s.aiPosition, 28);
}

// --- shared reducer contract ---------------------------------------------
for (const realm of REALM_IDS) {
  const fresh = createRealmState(realm, ["a", "b", "c"], 10);
  assert.strictEqual(fresh.band, "small-group");
  // Serializable round-trip is lossless (D1 syncs this as JSON).
  assert.deepStrictEqual(JSON.parse(JSON.stringify(fresh)), fresh);
  // Reducer does not mutate its input.
  const snapshot = JSON.stringify(fresh);
  const out = applyRealmAnswer(fresh, { playerId: "a", correct: true, speedMs: 2_000 });
  assert.strictEqual(JSON.stringify(fresh), snapshot, `${realm} input untouched`);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(out.state)), out.state);
  // Deterministic: same event, same result.
  const again = applyRealmAnswer(fresh, { playerId: "a", correct: true, speedMs: 2_000 });
  assert.deepStrictEqual(again.state, out.state);
  // Unknown player rejected.
  const stranger = applyRealmAnswer(fresh, { playerId: "zzz", correct: true });
  assert.ok(stranger.effects.some((e) => e.type === "rejected"));
  assert.strictEqual(stranger.state, fresh);
  // Every sound effect names a real ArenaSound.
  const sounds = out.effects.filter((e) => e.type === "sound");
  assert.ok(sounds.length >= 1, `${realm} emits a sound`);
}

// Classroom point scaling: vault points at 75% in a 30-player room.
{
  const ids = Array.from({ length: 30 }, (_, i) => `p${i}`);
  let s = createRealmState("crystal-vault", ids, 20) as VaultState;
  s = answer(s, "p0", true, 1_000) as VaultState;
  assert.strictEqual(s.score.p0, 75, "100 base points x 75% classroom scale");
  // Leaderboard window: top 10 + own rank, never all 30 rows.
  const win = realmLeaderboardWindow(s, "p29", 10);
  assert.strictEqual(win.total, 30);
  assert.strictEqual(win.rows.length, 11);
  assert.strictEqual(win.ownRank, 30);
  assert.strictEqual(win.rows[0].playerId, "p0");
  assert.strictEqual(win.rows[10].playerId, "p29");
}

// --- sounds ---------------------------------------------------------------
assert.strictEqual(REALM_SOUND_NAMES.length, 12);
const soundSource = readFileSync(new URL("./arenaSound.ts", import.meta.url), "utf8");
for (const name of REALM_SOUND_NAMES) {
  assert.ok(soundSource.includes(`case "${name}"`), `synth case for ${name}`);
}
// Existing sounds API untouched.
for (const name of ["correct", "wrong", "tick", "win", "match", "click"]) {
  assert.ok(soundSource.includes(`case "${name}"`), `existing sound ${name} kept`);
}
assert.ok(soundSource.includes("if (muted) return;"), "mute respected");

// --- F2 formatting: MathText converts, never raw ---------------------------
assert.strictEqual(mathTextToPlain("What is x^2?"), "What is x²?");
assert.strictEqual(mathTextToPlain("Simplify \\frac{1}{2} + \\frac{1}{4}"), "Simplify 1/2 + 1/4");
assert.strictEqual(mathTextToPlain("¿Cómo se dice niño?"), "¿Cómo se dice niño?");
assert.ok(!mathTextToPlain("$\\sqrt{16} \\times 3$").includes("\\"));

// --- stage / picker source pins -------------------------------------------
const stage = readFileSync(
  new URL("../components/ArenaRealmStage.tsx", import.meta.url),
  "utf8"
);
const picker = readFileSync(
  new URL("../components/ArenaRealmPicker.tsx", import.meta.url),
  "utf8"
);
assert.ok(stage.includes('import MathText from "./MathText"'), "stage uses MathText");
assert.ok(stage.includes("<MathText text={prompt}"), "prompt renders via MathText");
assert.ok(picker.includes("<MathText text={realm.howItPlays}"), "picker copy via MathText");
assert.ok(stage.includes("memo(function LeaderboardRow"), "memoized leaderboard rows");
assert.ok(stage.includes("realmLeaderboardWindow"), "top-N + own-rank window");
assert.ok(stage.includes("prefers-reduced-motion"), "reduced motion honoured");
assert.ok(stage.includes('role="progressbar"'), "accessible progress bars");
assert.ok(!stage.includes("arena-flash"), "no flash frames on the stage");
for (const label of ["AI vault pool", "Dragon HP", "coins", "Summit", "Leaderboard"]) {
  assert.ok(stage.includes(label), `stage renders ${label}`);
}
assert.ok(picker.includes('role="radiogroup"'), "picker is an accessible radiogroup");
assert.ok(picker.includes("REALM_PACING"), "picker shows band pacing");

console.log("arenaRealms.test.ts: all assertions passed");
