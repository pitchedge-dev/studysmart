/**
 * Integration pins for Wave 43 Arena D3+K+S+F
 * (lib/arenaIntegration.ts + components/ArenaLiveRoom.tsx wiring
 * into components/BattleArena.tsx).
 *
 * Run: npx tsx lib/arenaIntegration.test.ts
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ARENA_BAND_OPTIONS,
  SOLO_ROYALE_AI,
  addRealmPlayer,
  applyHostAnswer,
  applyHostRequest,
  arenaJoinUrl,
  bandForSubMode,
  buildRealmSpec,
  createEnvelope,
  createSoloRealmState,
  envelopeToRoomState,
  generationPlayerCount,
  oldModeForBand,
  pacingForBand,
  parseBattleCodeInput,
  parseEnvelope,
  realmBandForBand,
  realmForConceptSpec,
  reconcileReveal,
  royaleFromEnvelope,
  soloRoyaleAiCorrect,
  startRealmEnvelope,
  startRoyaleEnvelope,
  syncRoyaleRoster,
  validateLiveQuestionCount,
  type ArenaLiveQuestion,
} from "./arenaIntegration";
import { REALM_PACING } from "./arenaRealms";
import { bandPacing } from "./arenaRoom";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const questions = (n: number): ArenaLiveQuestion[] =>
  Array.from({ length: n }, (_, i) => ({
    question: `Question ${i + 1}: what is ${i} + 1?`,
    options: [`${i}`, `${i + 1}`, `${i + 2}`, `${i + 3}`],
    correctAnswer: `${i + 1}`,
    explanation: `Adding one to ${i} gives ${i + 1}.`,
    points: 200,
  }));

check("creation flow: four bands with the exact sub-modes", () => {
  assert.deepEqual(
    ARENA_BAND_OPTIONS.map((o) => o.band),
    ["solo", "duo", "group", "classroom"]
  );
  const subs = ARENA_BAND_OPTIONS.flatMap((o) => o.subModes.map((s) => s.id));
  assert.deepEqual(subs, [
    "solo-ai-boss",
    "solo-speed-run",
    "duo-relay",
    "duo-duel",
    "group",
    "classroom",
  ]);
  assert.equal(bandForSubMode("duo-relay"), "duo");
  assert.equal(bandForSubMode("classroom"), "classroom");
  assert.equal(ARENA_BAND_OPTIONS[2].playersLabel, "3–6 players");
  assert.equal(ARENA_BAND_OPTIONS[3].playersLabel, "7–40+ players");
});

check("band mapping: realm band, classic mode, generation count", () => {
  assert.equal(realmBandForBand("group"), "small-group");
  assert.equal(realmBandForBand("classroom"), "classroom");
  assert.equal(oldModeForBand("solo"), "1 Player");
  assert.equal(oldModeForBand("duo"), "2 Player Local");
  assert.equal(oldModeForBand("group"), "Multiplayer");
  assert.equal(oldModeForBand("classroom"), "Multiplayer");
  assert.equal(generationPlayerCount("solo"), 1);
  assert.equal(generationPlayerCount("duo"), 2);
});

check("pacing composes REALM_PACING seconds + room layout", () => {
  for (const band of ["solo", "duo", "group", "classroom"] as const) {
    const pacing = pacingForBand(band);
    assert.equal(
      pacing.questionSeconds,
      REALM_PACING[realmBandForBand(band)].secondsPerQuestion
    );
    assert.equal(pacing.leaderboardColumns, bandPacing(band).leaderboardColumns);
    assert.equal(pacing.maxPlayers, bandPacing(band).maxPlayers);
  }
  assert.equal(pacingForBand("duo").leaderboardLayout, "head-to-head");
  assert.equal(
    pacingForBand("classroom").leaderboardLayout,
    "compact-multi-column"
  );
  assert.ok(
    pacingForBand("solo", "solo-speed-run").questionSeconds <
      pacingForBand("solo", "solo-ai-boss").questionSeconds
  );
});

check("live question count is 10-100, zero 5-cap", () => {
  assert.ok("error" in validateLiveQuestionCount(5));
  assert.ok("error" in validateLiveQuestionCount(9));
  assert.deepEqual(validateLiveQuestionCount(10), { count: 10 });
  assert.deepEqual(validateLiveQuestionCount(100), { count: 100 });
  assert.ok("error" in validateLiveQuestionCount(101));
});

check("realm choice builds a spec and passes the launch gate", () => {
  for (const realm of [
    "crystal-vault",
    "dragons-keep",
    "cyber-factory",
    "magma-climb",
  ] as const) {
    const built = buildRealmSpec({
      realm,
      title: "Cellular Respiration Showdown",
      questions: questions(20),
      requestedCount: 20,
    });
    assert.ok(built.ok, realm);
    if (built.ok) {
      assert.equal(built.spec.ideaId, `realm-${realm}`);
      assert.equal(realmForConceptSpec(built.spec), realm);
      assert.equal(built.spec.questionsArray.length, 20);
    }
  }
  const short = buildRealmSpec({
    realm: "crystal-vault",
    title: "Short",
    questions: questions(12),
    requestedCount: 20,
  });
  assert.equal(short.ok, false);
});

check("battle code parsing: typed, scanned, and join URLs", () => {
  assert.equal(parseBattleCodeInput("ARENA-ABC234"), "ABC234");
  assert.equal(parseBattleCodeInput("arena abc234"), "ABC234");
  assert.equal(parseBattleCodeInput("abc234"), "ABC234");
  assert.equal(
    parseBattleCodeInput("https://studysmart.example/?arena=ARENA-ABC234"),
    "ABC234"
  );
  assert.equal(parseBattleCodeInput("https://example.com/no-code"), null);
  assert.equal(parseBattleCodeInput(""), null);
  assert.equal(
    arenaJoinUrl("https://studysmart.example/", "ARENA-ABC234"),
    "https://studysmart.example/?arena=ARENA-ABC234"
  );
});

check("envelope round-trips through the opaque room slot, no keys", () => {
  const built = buildRealmSpec({
    realm: "dragons-keep",
    title: "Dragon Raid",
    questions: questions(10),
    requestedCount: 10,
  });
  assert.ok(built.ok);
  const env = createEnvelope({
    kind: "realm",
    band: "group",
    subMode: "group",
    realm: "dragons-keep",
    title: "Dragon Raid",
    spec: built.ok ? built.spec : null,
  });
  const wire = envelopeToRoomState(env);
  const parsed = parseEnvelope(wire);
  assert.ok(parsed);
  assert.equal(parsed?.spec?.ideaId, "realm-dragons-keep");
  const json = JSON.stringify(wire);
  assert.ok(!json.includes("correctAnswer"), "no answer keys in envelope");
  assert.ok(!json.includes("questionsArray"), "no questions in envelope");
  assert.equal(parseEnvelope({}), null);
  assert.equal(parseEnvelope(null), null);
});

check("host applies answer events once (dedupe) and realm moves", () => {
  let env = createEnvelope({
    kind: "realm",
    band: "duo",
    subMode: "duo-duel",
    realm: "dragons-keep",
    title: "Raid",
  });
  env = startRealmEnvelope(env, ["host", "guest"], 10);
  assert.ok(env.realmState);
  const hpBefore =
    env.realmState?.realm === "dragons-keep" ? env.realmState.bossHp : 0;
  const event = {
    playerId: "guest",
    questionIndex: 0,
    correct: true,
    speedMs: 2000,
    streak: 1,
    points: 900,
  };
  const once = applyHostAnswer(env, event);
  assert.equal(once.applied, true);
  const twice = applyHostAnswer(once.envelope, event);
  assert.equal(twice.applied, false, "resend never double-counts");
  const hpAfter =
    twice.envelope.realmState?.realm === "dragons-keep"
      ? twice.envelope.realmState.bossHp
      : 0;
  assert.ok(hpAfter < hpBefore, "boss took damage exactly once");
});

check("late joiner enters realm state fresh; solo AI switches off", () => {
  const solo = createSoloRealmState("magma-climb", 10);
  assert.ok(solo.realm === "magma-climb" && solo.aiPosition >= 0);
  const joined = addRealmPlayer(solo, "late");
  assert.ok(joined.playerIds.includes("late"));
  assert.equal(joined.score.late, 0);
  assert.ok(joined.realm === "magma-climb" && joined.aiPosition === -1);
  assert.equal(addRealmPlayer(joined, "late"), joined);
});

check("reveal reconciliation books missed broadcasts from score deltas", () => {
  let env = createEnvelope({
    kind: "realm",
    band: "group",
    subMode: "group",
    realm: "crystal-vault",
    title: "Heist",
  });
  env = startRealmEnvelope(env, ["a", "b", "c"], 10);
  // a answered correctly via broadcast; b correct + c wrong missed.
  env = applyHostAnswer(env, {
    playerId: "a",
    questionIndex: 0,
    correct: true,
    speedMs: 3000,
    points: 850,
  }).envelope;
  const row = (userId: string, score: number) => ({
    userId,
    displayName: userId,
    score,
    streak: 0,
    correctCount: score > 0 ? 1 : 0,
    answeredCount: 1,
    connected: true,
    isHost: userId === "a",
    joinedAtMs: 0,
    realm: {},
    rank: 1,
  });
  const result = reconcileReveal(env, {
    questionIndex: 0,
    answeredThisQuestion: 3,
    settings: {
      questionSeconds: 25,
      countdownSeconds: 3,
      revealSeconds: 5,
      leaderboardSeconds: 6,
    },
    leaderboard: [row("a", 850), row("b", 700), row("c", 0)],
  });
  assert.equal(result.applied, 2, "b correct + c miss booked, a not twice");
  assert.equal(result.envelope.realmState?.answered.b, 1);
  assert.equal(result.envelope.realmState?.correctCount.b, 1);
  assert.equal(result.envelope.realmState?.answered.c, 1);
  assert.equal(result.envelope.realmState?.correctCount.c, 0);
  const again = reconcileReveal(result.envelope, {
    questionIndex: 0,
    answeredThisQuestion: 3,
    settings: {
      questionSeconds: 25,
      countdownSeconds: 3,
      revealSeconds: 5,
      leaderboardSeconds: 6,
    },
    leaderboard: [row("a", 850), row("b", 700), row("c", 0)],
  });
  assert.equal(again.applied, 0, "same question never reconciles twice");
});

check("host validates power-up requests; forgery and replay refused", () => {
  let env = createEnvelope({
    kind: "realm",
    band: "duo",
    subMode: "duo-duel",
    realm: "crystal-vault",
    title: "Heist",
  });
  env = startRealmEnvelope(env, ["a", "b"], 10);
  // Earn a charge: streak of 3 correct.
  for (let q = 0; q < 3; q++) {
    env = applyHostAnswer(env, {
      playerId: "a",
      questionIndex: q,
      correct: true,
      speedMs: 2000,
      streak: q + 1,
    }).envelope;
  }
  const forged = applyHostRequest(env, {
    requestId: "r1",
    playerId: "b",
    kind: "power-up",
    event: { playerId: "a", kind: "shield" },
  });
  assert.equal(forged.ok, false, "cannot spend someone else's charge");
  const legit = applyHostRequest(env, {
    requestId: "r2",
    playerId: "a",
    kind: "power-up",
    event: { playerId: "a", kind: "shield" },
  });
  assert.equal(legit.ok, true);
  const replay = applyHostRequest(legit.envelope, {
    requestId: "r2",
    playerId: "a",
    kind: "power-up",
    event: { playerId: "a", kind: "shield" },
  });
  assert.equal(replay.ok, false, "requestId applies at most once");
});

check("tycoon purchase is host-validated against real coins", () => {
  let env = createEnvelope({
    kind: "realm",
    band: "solo",
    subMode: "solo-speed-run",
    realm: "cyber-factory",
    title: "Factory",
  });
  env = startRealmEnvelope(env, ["a"], 10);
  const broke = applyHostRequest(env, {
    requestId: "p1",
    playerId: "a",
    kind: "purchase",
    event: { playerId: "a", item: "multiplier" },
  });
  assert.equal(broke.ok, false, "25 starting coins cannot buy a 100-coin tier");
});

check("Royale envelope: start, hearts, spectator late-join, cheer gate", () => {
  let env = createEnvelope({
    kind: "royale",
    band: "classroom",
    subMode: "classroom",
    realm: "crystal-vault",
    title: "Royale",
  });
  env = startRoyaleEnvelope(env, {
    hostId: "host",
    hostName: "Host",
    joinCode: "ABC234",
    players: [
      { id: "host", name: "Host" },
      { id: "guest", name: "Guest" },
    ],
    secondsPerQuestion: 20,
    nowMs: 1000,
  });
  let royale = royaleFromEnvelope(env);
  assert.equal(royale?.phase, "live");
  // Guest misses three times -> eliminated spectator.
  for (let q = 0; q < 3; q++) {
    env = applyHostAnswer(env, {
      playerId: "guest",
      questionIndex: q,
      correct: false,
    }).envelope;
  }
  royale = royaleFromEnvelope(env);
  const guest = royale?.players.find((p) => p.id === "guest");
  assert.equal(guest?.hearts, 0);
  assert.equal(guest?.role, "spectator");
  assert.equal(royale?.championId, "host");
  // Late joiner spectates.
  const synced = syncRoyaleRoster(
    env,
    [
      { id: "host", name: "Host" },
      { id: "guest", name: "Guest" },
      { id: "late", name: "Late" },
    ],
    2000
  );
  assert.equal(synced.changed, true);
  const late = royaleFromEnvelope(synced.envelope)?.players.find(
    (p) => p.id === "late"
  );
  assert.equal(late?.role, "spectator");
  assert.equal(late?.lateJoin, true);
});

check("solo Royale AI pace is deterministic and skill-ordered", () => {
  for (const ai of SOLO_ROYALE_AI) {
    assert.equal(
      soloRoyaleAiCorrect(ai.id, ai.skill, 7),
      soloRoyaleAiCorrect(ai.id, ai.skill, 7)
    );
  }
  const rate = (skill: number) =>
    Array.from({ length: 60 }, (_, q) =>
      soloRoyaleAiCorrect("ai-x", skill, q + 1)
    ).filter(Boolean).length;
  assert.ok(rate(3) > rate(1), "stronger AI answers correctly more often");
});

// --- source pins: the wiring BattleArena/ArenaLiveRoom must keep ---
const root = join(__dirname, "..");
const battleArena = readFileSync(join(root, "components/BattleArena.tsx"), "utf8");
const liveRoom = readFileSync(join(root, "components/ArenaLiveRoom.tsx"), "utf8");
const panel = readFileSync(join(root, "components/ArenaQuestionPanel.tsx"), "utf8");

check("BattleArena: creation flow replaces the 1/2/3/4 ask", () => {
  assert.ok(!battleArena.includes("PLAYER_COUNT_OPTIONS.map"));
  assert.ok(battleArena.includes("ArenaCreationFlow"));
  assert.ok(battleArena.includes("How many people are playing?") || liveRoom.includes("How many people"));
  assert.ok(liveRoom.includes("are playing?"));
  assert.ok(liveRoom.includes("ArenaRealmPicker"));
  assert.ok(liveRoom.includes("Brainstorm game ideas instead"));
});

check("BattleArena: join card + Royale hub + live surfaces wired", () => {
  assert.ok(battleArena.includes("ArenaJoinCard"));
  assert.ok(battleArena.includes("Create Royale room"));
  assert.ok(battleArena.includes("ArenaRoyaleSolo"));
  assert.ok(battleArena.includes("ArenaSoloRealm"));
  assert.ok(battleArena.includes("ArenaLiveRoom"));
  assert.ok(battleArena.includes('params.get("arena")'));
});

check("live room: code banner, QR, copy, status, stage, preload", () => {
  for (const needle of [
    "Enter Battle Code",
    "Scan QR",
    "QrCodeScanner",
    "Copy Code",
    "Copy Join Link",
    "sticky top-2",
    "subscribeArenaRoom",
    "createArenaRoom",
    "joinArenaRoom",
    "submitArenaAnswer",
    "ArenaRealmStage",
    "ArenaRoyale",
    "arenaPreloadSteps",
    "createArenaPreloadCache",
    "Reconnecting — your score is safe",
    "getArenaClockOffsetMs",
    "checkNameAllowed",
  ]) {
    assert.ok(liveRoom.includes(needle), needle);
  }
});

check("MathText wraps arena question cards (F2)", () => {
  assert.ok(panel.includes("<MathText text={question.question} />"));
  assert.ok(panel.includes("<MathText text={opt} />"));
  assert.ok(panel.includes("<MathText text={question.correctAnswer} />"));
  assert.ok(panel.includes("<MathText text={question.explanation} />"));
  assert.ok(battleArena.includes("<MathText text={question.question} />"));
  assert.ok(battleArena.includes("<MathText text={overtimeQuestion.question} />"));
  assert.ok(battleArena.includes("<MathText text={q.question} />"));
  assert.ok(liveRoom.includes("<MathText text={question.prompt} />"));
});

check("pause button freezes the local timer (S)", () => {
  assert.ok(battleArena.includes("arenaPausedRef"));
  assert.ok(battleArena.includes("onPausedChange"));
  assert.ok(liveRoom.includes("Paused — timer stopped"));
});

console.log(`\n${passed} integration checks passed`);
