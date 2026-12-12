/**
 * Wave 43 Job S tests: idea-selection lock + game-spec architecture.
 * Run: npx tsx lib/arenaGameSpec.test.ts
 */
import assert from "node:assert";
import {
  ARENA_ENVIRONMENT_THEMES,
  ARENA_MECHANIC_TYPES,
  REALM_SPEC_MAP,
  applyBossDamage,
  applyChestReward,
  applyClimb,
  applyTowerWave,
  arenaTopUpPlan,
  assertArenaLaunch,
  buildSpecFromBlueprint,
  chestChoicesFor,
  deriveArenaHud,
  factoryTick,
  findGenericLabelConflicts,
  makeLateJoinPayload,
  makeSpecBroadcast,
  realmIdForSpec,
  specForRealm,
  specsEqual,
  stripAnswerKeys,
  validateGameSpec,
  validateSpecBroadcast,
  type ArenaConceptBlueprint,
  type BattleArenaGameSpec,
} from "./arenaGameSpec";
import { assembleArenaScene, ARENA_MECHANIC_SCENES, ARENA_THEME_PRESETS } from "./arenaSceneAssembler";
import { lockConceptSelection, validateConcepts, type ArenaConcept } from "./arenaConcepts";

const blueprint = (over: Partial<ArenaConceptBlueprint> = {}): ArenaConceptBlueprint => ({
  ideaId: "chloroplast-vault-heist",
  title: "Chloroplast Vault Heist",
  theme: "cyber_vault",
  coreMechanic: "mystery_chest_heist",
  currencyName: "Glucose Gems",
  upgradeShopItems: [
    { name: "Thylakoid Turbo", description: "Doubles Glucose Gems from correct answers.", cost: 300, effect: "score_multiplier", magnitude: 2 },
    { name: "Stroma Shield", description: "Blocks one steal from a rival.", cost: 200, effect: "steal_guard", magnitude: 1 },
    { name: "Photon Generator", description: "Grows gems every correct answer.", cost: 400, effect: "currency_generator", magnitude: 2 },
    { name: "Calvin Clock", description: "Adds seconds to every question.", cost: 250, effect: "extra_time", magnitude: 5 },
  ],
  sabotageActions: [
    { name: "Light Snatch", description: "Steal a quarter of the richest rival's gems.", kind: "steal_currency" },
    { name: "Shade Swap", description: "Swap positions with the leader.", kind: "swap_positions" },
    { name: "ATP Surge", description: "Next correct answer pays double.", kind: "double_points" },
  ],
  announcerCallouts: ["The chloroplasts are humming!", "Glucose Gems everywhere!", "Who cracks the vault?"],
  winCondition: "Finish with the most Glucose Gems when the vault seals.",
  environmentPreset3d: "cyber_vault",
  ...over,
});

const questions = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    question: `Photosynthesis question ${i + 1}: what happens in step ${i + 1}?`,
    options: [`Answer ${i + 1}`, `Wrong ${i + 1}a`, `Wrong ${i + 1}b`, `Wrong ${i + 1}c`],
    correctAnswer: `Answer ${i + 1}`,
    explanation: `Step ${i + 1} produces Answer ${i + 1}.`,
    points: 200,
  }));

const spec = (n = 10, over: Partial<ArenaConceptBlueprint> = {}): BattleArenaGameSpec => {
  const { spec: s, problems } = buildSpecFromBlueprint(blueprint(over), questions(n));
  assert.deepEqual(problems, []);
  assert.ok(s);
  return s;
};

// --- Schema valid / invalid ---
{
  assert.ok(validateGameSpec(spec()).spec);
  const bad = JSON.parse(JSON.stringify(spec()));
  bad.environmentTheme = "random_generic";
  assert.equal(validateGameSpec(bad).spec, null);
  const extra = JSON.parse(JSON.stringify(spec()));
  extra.rawThreeJsCode = "evil()";
  assert.equal(validateGameSpec(extra).spec, null, "strict: no raw 3D code field");
  const shortShop = JSON.parse(JSON.stringify(spec()));
  shortShop.customFlavorText.shopUpgrades.pop();
  assert.equal(validateGameSpec(shortShop).spec, null, "exactly 4 upgrades");
  const badKey = JSON.parse(JSON.stringify(spec()));
  badKey.questionsArray[0].correctAnswer = "Not an option";
  assert.equal(validateGameSpec(badKey).spec, null, "verified keys only");
  const dup = JSON.parse(JSON.stringify(spec()));
  dup.questionsArray[1] = dup.questionsArray[0];
  assert.equal(validateGameSpec(dup).spec, null, "no duplicate questions");
}

// --- Launch gate: idea lock + exact count 10/50/100, no 5-cap ---
{
  for (const n of [10, 50, 100]) {
    const gate = assertArenaLaunch(spec(n), { selectedIdeaId: "chloroplast-vault-heist", requestedCount: n });
    assert.ok(gate.ok, `exact ${n} launches`);
  }
  const mismatch = assertArenaLaunch(spec(), { selectedIdeaId: "some-other-idea", requestedCount: 10 });
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) assert.ok(mismatch.error.includes("isn't the idea you picked"));
  const short = assertArenaLaunch(spec(10), { selectedIdeaId: "chloroplast-vault-heist", requestedCount: 50 });
  assert.equal(short.ok, false);
  if (!short.ok) assert.equal(short.shortfall, 40);
  assert.equal(assertArenaLaunch(spec(), { selectedIdeaId: "chloroplast-vault-heist", requestedCount: 5 }).ok, false);
  assert.equal(assertArenaLaunch(spec(), { selectedIdeaId: "chloroplast-vault-heist", requestedCount: 101 }).ok, false);
  assert.equal(assertArenaLaunch(null, { selectedIdeaId: "x", requestedCount: 10 }).ok, false);
  assert.deepEqual(arenaTopUpPlan(37, 50), [5, 5, 3]);
  assert.deepEqual(arenaTopUpPlan(50, 50), []);
  assert.equal(arenaTopUpPlan(0, 100).reduce((a, b) => a + b, 0), 100);
}

// --- Theme/mechanic mapping completeness + D realm unification ---
{
  assert.equal(Object.keys(ARENA_THEME_PRESETS).length, ARENA_ENVIRONMENT_THEMES.length);
  for (const t of ARENA_ENVIRONMENT_THEMES) assert.ok(ARENA_THEME_PRESETS[t].props.length >= 4);
  assert.equal(Object.keys(ARENA_MECHANIC_SCENES).length, ARENA_MECHANIC_TYPES.length);
  for (const m of ARENA_MECHANIC_TYPES) {
    assert.deepEqual(ARENA_MECHANIC_SCENES[m].loop, ["question", "action", "upgrade"]);
  }
  // Every D2 realm maps to one spec pair and back.
  for (const [realm, mapped] of Object.entries(REALM_SPEC_MAP)) {
    assert.equal(realmIdForSpec(mapped), realm);
    const skeleton = specForRealm(realm as never, {
      ideaId: "x-idea", title: "X",
      customFlavorText: spec().customFlavorText, winCondition: "Win by finishing first overall.",
    });
    assert.equal(skeleton.mechanicType, mapped.mechanicType);
    assert.equal(skeleton.environmentTheme, mapped.environmentTheme);
  }
  assert.equal(realmIdForSpec({ mechanicType: "tower_defense_waves", environmentTheme: "fantasy_castle" }), "dragons-keep");
}

// --- Mechanic math: chest / boss / tower / tycoon / race ---
{
  const choices = chestChoicesFor(42);
  assert.equal(new Set(choices).size, 3);
  assert.deepEqual(chestChoicesFor(42), choices, "seeded: same chests on every client");
  const players = [
    { currency: 100, score: 500, nextMultiplier: 1, progress: 3 },
    { currency: 1000, score: 900, nextMultiplier: 1, progress: 7 },
  ];
  assert.equal(applyChestReward(players, 0, "currency_500").players[0].currency, 600);
  assert.equal(applyChestReward(players, 0, "double_next").players[0].nextMultiplier, 2);
  const steal = applyChestReward(players, 0, "steal_25");
  assert.equal(steal.players[0].currency, 350);
  assert.equal(steal.players[1].currency, 750);
  const swap = applyChestReward(players, 0, "swap_positions");
  assert.equal(swap.players[0].score, 900);
  assert.equal(swap.players[1].score, 500);
  assert.ok(applyChestReward(players, 1, "swap_positions").note.includes("Already leading"));

  assert.deepEqual(applyBossDamage(100, 500, 2), { damage: 100, remaining: 0, defeated: true });
  assert.equal(applyTowerWave({ waveHp: 50, gateIntegrity: 100 }, true, 2).waveHp, 30);
  assert.equal(applyTowerWave({ waveHp: 50, gateIntegrity: 100 }, false).gateIntegrity, 90);
  assert.equal(factoryTick({ currency: 0, generators: 3, multiplier: 2 }, true).earned, 60);
  assert.equal(factoryTick({ currency: 0, generators: 3, multiplier: 2 }, false).earned, 0);
  const slipped = applyClimb({ height: 5, recovering: false }, false);
  assert.deepEqual(slipped, { height: 4, recovering: true, gain: -1 });
  assert.equal(applyClimb(slipped, true).height, 6, "recovery climb doubles");
}

// --- HUD derivation from flavour ---
{
  const hud = deriveArenaHud(spec(), {
    players: [
      { label: "A", score: 800, currency: 350, streak: 4 },
      { label: "B", score: 1200, currency: 100, streak: 1 },
    ],
    currentPlayer: 0,
    questionIndex: 2,
  });
  assert.equal(hud.currencyLabel, "350 Glucose Gems");
  assert.equal(hud.rankLabel, "#2 of 2");
  assert.equal(hud.questionLabel, "Question 3 of 10");
  assert.equal(hud.shop.length, 4);
  assert.equal(hud.shop[0].affordable, true);
  assert.equal(hud.shop[2].affordable, false);
  assert.ok(hud.shop[0].priceLabel.includes("Glucose Gems"));
  assert.ok(findGenericLabelConflicts(spec(), ["Freeze Opponent's Timer 3s", "Glucose Gems"]).length === 1);
}

// --- Broadcast: equality, key strip, late join, tamper refusal ---
{
  const s = spec(20);
  const payload = makeSpecBroadcast(s, 20);
  assert.ok(payload.spec.questionsArray.every((q) => !q.correctAnswer && !q.explanation));
  assert.ok(validateSpecBroadcast(payload, { selectedIdeaId: s.ideaId, requestedCount: 20 }).ok);
  assert.equal(validateSpecBroadcast(payload, { selectedIdeaId: "other", requestedCount: 20 }).ok, false);
  const tampered = JSON.parse(JSON.stringify(payload));
  tampered.spec.title = "Generic Quiz";
  assert.equal(validateSpecBroadcast(tampered, { selectedIdeaId: s.ideaId, requestedCount: 20 }).ok, false);
  const leaked = { ...payload, spec: s, fingerprint: payload.fingerprint };
  assert.equal(validateSpecBroadcast(leaked, { selectedIdeaId: s.ideaId, requestedCount: 20 }).ok, false);
  assert.ok(specsEqual(stripAnswerKeys(s), payload.spec));
  const late = makeLateJoinPayload(s, 20, { questionIndex: 5, scores: [100], currency: [50] });
  assert.equal(late.fingerprint, payload.fingerprint);
  assert.equal(late.lateJoinState.questionIndex, 5);
}

// --- Concepts carry blueprints; lock contract; distinct mechanics ---
{
  const concept = (bp: ArenaConceptBlueprint): ArenaConcept => ({
    name: bp.title, pitch: "Fun.", mechanic: bp.coreMechanic,
    howItPlays: "Answer, act, upgrade. Most currency wins.",
    realmLook: "A vault.", pointsAndPowerUps: "Correct answers pay points and gems; save sabotages for the leader.",
    ideaId: bp.ideaId, blueprint: bp,
  });
  const set = [
    concept(blueprint()),
    concept(blueprint({ ideaId: "dragon-keep-raid", title: "Dragon Keep Raid", theme: "fantasy_castle", environmentPreset3d: "fantasy_castle", coreMechanic: "boss_hp_raid" })),
    concept(blueprint({ ideaId: "magma-climb", title: "Magma Climb", theme: "volcano_island", environmentPreset3d: "volcano_island", coreMechanic: "vertical_race_climb" })),
  ];
  const ok = validateConcepts({ concepts: set }, { requireBlueprint: true });
  assert.deepEqual(ok.problems, []);
  assert.equal(lockConceptSelection(set[0])?.selectedIdeaId, "chloroplast-vault-heist");
  const noBp = { ...set[0], blueprint: undefined, ideaId: undefined };
  assert.equal(lockConceptSelection(noBp as ArenaConcept), null);
  assert.equal(validateConcepts({ concepts: [noBp, set[1], set[2]] }, { requireBlueprint: true }).concepts, null);
  const dupMechanic = validateConcepts(
    { concepts: [set[0], concept(blueprint({ ideaId: "vault-2", title: "Vault Two" })), set[2]] },
    { requireBlueprint: true }
  );
  assert.equal(dupMechanic.concepts, null, "distinct coreMechanic per idea");
}

// --- Scene assembler: fullscreen, fallback, reduced motion, perf ---
{
  const scene = assembleArenaScene(spec(), { webglAvailable: true, devicePixelRatio: 3, playerCount: 4 });
  assert.equal(scene.stage.width, "100vw");
  assert.equal(scene.stage.height, "100dvh");
  assert.equal(scene.rendering.pixelRatio, 1.5, "pixel ratio capped");
  assert.equal(scene.questionOverlay.mathRenderer, "MathText");
  assert.ok(scene.perf.estimatedDrawCalls <= scene.perf.drawCallBudget);
  const noGl = assembleArenaScene(spec(), { webglAvailable: false });
  assert.equal(noGl.fallback.mode, "2d-fallback");
  assert.ok(noGl.fallback.banner?.includes("Glucose Gems"));
  const calm = assembleArenaScene(spec(), { webglAvailable: true, reducedMotion: true });
  assert.equal(calm.motion.shakeAmplitude, 0);
  assert.equal(calm.motion.particleCount, 0);
  // Measured assembly cost (reported, not a fps claim).
  const s100 = spec(100);
  const t0 = performance.now();
  for (let i = 0; i < 1000; i++) assembleArenaScene(s100, { webglAvailable: true, playerCount: 40 });
  const perCallMs = (performance.now() - t0) / 1000;
  assert.ok(perCallMs < 1, `assemble ${perCallMs.toFixed(3)}ms/call`);
  console.log(`assembleArenaScene: ${perCallMs.toFixed(3)}ms/call (100q, 40 players)`);
}

console.log("arenaGameSpec.test: all assertions passed");
