/**
 * Logic tests for Battle Arena multiplayer pure helpers
 * (lib/multiplayer.ts): join codes, wager math, sudden-death
 * tiebreaks, boss battles, ghost-race progress, and Co-Op Relay
 * turn rotation + shared team score.
 *
 * Run: npx tsc lib/multiplayer.test.ts --outDir /tmp/multiplayer-test \
 *        --module commonjs --target es2020 --esModuleInterop --skipLibCheck \
 *        && node /tmp/multiplayer-test/multiplayer.test.js
 * (No test runner in package.json; plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import {
  BOSS_BASE_DAMAGE,
  BOSS_HIT_DAMAGE,
  JOIN_CODE_ALPHABET,
  JOIN_CODE_LENGTH,
  PLAYER_MAX_HP,
  applyBossCorrectAnswer,
  applyBossHit,
  applyWager,
  buildJoinUrl,
  buildRelayRoster,
  capWager,
  createBoss,
  createBossBattle,
  damageForCorrectAnswer,
  ghostHasPerQuestionTiming,
  ghostPaceEstimate,
  ghostProgressAtTime,
  ghostScoreAfterQuestions,
  isAheadOfGhost,
  isBossDefeated,
  isPlayerDefeated,
  isTie,
  isValidJoinCode,
  makeJoinCode,
  nextRelayTurnIndex,
  normaliseJoinCode,
  pickTiebreakerQuestions,
  relayHandoffMessage,
  relayPlayerResults,
  relayTeamScore,
  resolveSuddenDeathRound,
  tiedPlayerIndices,
  type GhostRecording,
} from "./multiplayer";

// ---------------------------------------------------------------------------
// Join codes
// ---------------------------------------------------------------------------

// Deterministic "random": cycles 0, 0.5, 0.25, ... — enough to pin
// the code generator without depending on Math.random.
const fixedRandom = (() => {
  const seq = [0, 0.5, 0.25, 0.75, 0.1, 0.9, 0.3, 0.6];
  let i = 0;
  return () => seq[i++ % seq.length];
})();

const code = makeJoinCode(fixedRandom);
assert.strictEqual(code.length, JOIN_CODE_LENGTH, "join code is 6 characters");
assert.ok(
  [...code].every((ch) => JOIN_CODE_ALPHABET.includes(ch)),
  "every join-code character comes from the unambiguous alphabet"
);
assert.ok(!/[01IOl]/.test(code), "no 0/O, 1/I or l in a join code");
assert.ok(isValidJoinCode(code), "a generated code validates");
assert.ok(isValidJoinCode(code.toLowerCase()), "lower-case input validates");
assert.ok(isValidJoinCode(`  ${code}  `), "surrounding whitespace is tolerated");
assert.ok(!isValidJoinCode("ABC12"), "a 5-character code is invalid");
assert.ok(!isValidJoinCode("ABC1234"), "a 7-character code is invalid");
assert.ok(!isValidJoinCode("ABC01O"), "0 and O are never valid in a code");
assert.ok(!isValidJoinCode("ABC1I1"), "1 and I are never valid in a code");
assert.ok(!isValidJoinCode("ABCl23"), "lower-case l is never valid in a code");
assert.strictEqual(normaliseJoinCode(" ab2d4f "), "AB2D4F", "codes normalise to upper-case");
assert.strictEqual(
  buildJoinUrl("https://example.com/", "ab2d4f"),
  "https://example.com/?join=AB2D4F",
  "join URL is origin + ?join=CODE with a normalised code"
);

// ---------------------------------------------------------------------------
// Wager math
// ---------------------------------------------------------------------------

assert.strictEqual(capWager(100, 60), 50, "a bet over half the points is capped at 50%");
assert.strictEqual(capWager(100, 50), 50, "exactly half the points is allowed");
assert.strictEqual(capWager(100, 30), 30, "a bet under the cap passes through");
assert.strictEqual(capWager(99, 60), 49, "the cap floors to whole points (49 of 99)");
assert.strictEqual(capWager(0, 10), 0, "a player with no points cannot bet");
assert.strictEqual(capWager(100, -5), 0, "a negative bet becomes zero");
assert.strictEqual(capWager(-20, 10), 0, "negative points cannot fund a bet");

assert.deepStrictEqual(
  applyWager(100, 40, true),
  { points: 140, delta: 40 },
  "winning the final round adds the bet"
);
assert.deepStrictEqual(
  applyWager(100, 40, false),
  { points: 60, delta: -40 },
  "losing the final round takes the bet away"
);
assert.deepStrictEqual(
  applyWager(100, 90, false),
  { points: 50, delta: -50 },
  "an over-cap bet is capped before it is lost"
);
assert.deepStrictEqual(
  applyWager(30, 15, false),
  { points: 15, delta: -15 },
  "losing a max bet leaves the other half"
);
assert.deepStrictEqual(
  applyWager(10, 5, false),
  { points: 5, delta: -5 },
  "a wager can never drive the score negative (5 - 5 = 5, not below zero)"
);
assert.deepStrictEqual(
  applyWager(0, 0, false),
  { points: 0, delta: 0 },
  "a zero bet settles at zero"
);

// ---------------------------------------------------------------------------
// Sudden death
// ---------------------------------------------------------------------------

assert.strictEqual(isTie([100, 100]), true, "equal top scores are a tie");
assert.strictEqual(isTie([100, 90]), false, "different top scores are not a tie");
assert.strictEqual(isTie([50, 50, 50]), true, "a three-way tie is a tie");
assert.strictEqual(isTie([100]), false, "one player cannot tie");
assert.strictEqual(isTie([]), false, "no players cannot tie");
assert.deepStrictEqual(tiedPlayerIndices([100, 90, 100]), [0, 2], "tied indices are the top scorers");
assert.deepStrictEqual(tiedPlayerIndices([80, 100]), [1], "a single leader has one index");

const pool = [
  { question: "Q1" },
  { question: "Q2" },
  { question: "Q3" },
  { question: "Q4" },
  { question: "Q5" },
];
const picked = pickTiebreakerQuestions(pool, new Set(["Q1"]), 2, () => 0.99);
assert.strictEqual(picked.length, 2, "two tiebreakers are picked");
assert.ok(!picked.some((q) => q.question === "Q1"), "already-used tiebreakers are skipped");
assert.strictEqual(
  new Set(picked.map((q) => q.question)).size,
  2,
  "tiebreakers are distinct"
);
assert.strictEqual(
  pickTiebreakerQuestions(pool, new Set(["Q1", "Q2", "Q3", "Q4", "Q5"]), 3).length,
  0,
  "an exhausted pool yields no tiebreakers"
);
assert.strictEqual(
  pickTiebreakerQuestions(pool, new Set(), 99).length,
  5,
  "asking for more tiebreakers than the pool holds returns the whole pool"
);

assert.strictEqual(
  resolveSuddenDeathRound([100, 100], [10, 0]),
  0,
  "player 1 leads after the overtime round and wins"
);
assert.strictEqual(
  resolveSuddenDeathRound([100, 100], [0, 10]),
  1,
  "player 2 leads after the overtime round and wins"
);
assert.strictEqual(
  resolveSuddenDeathRound([100, 100], [10, 10]),
  null,
  "both players scoring the same keeps the tie — overtime continues"
);
assert.strictEqual(
  resolveSuddenDeathRound([100, 100], [0, 0]),
  null,
  "both players missing keeps the tie"
);
assert.strictEqual(
  resolveSuddenDeathRound([100, 90], [0, 10]),
  null,
  "no tie at the start means no sudden-death winner"
);
assert.strictEqual(
  resolveSuddenDeathRound([100, 100, 100], [10, 0, 0]),
  0,
  "a three-way tie resolves to the single leader"
);
assert.strictEqual(
  resolveSuddenDeathRound([100, 100, 100], [10, 10, 0]),
  null,
  "two players still tied at the top means overtime continues"
);

// ---------------------------------------------------------------------------
// Boss battles
// ---------------------------------------------------------------------------

assert.strictEqual(createBoss("easy").maxHp, 50, "easy boss has 50 HP");
assert.strictEqual(createBoss("medium").maxHp, 100, "medium boss has 100 HP");
assert.strictEqual(createBoss("hard").maxHp, 150, "hard boss has 150 HP");
assert.strictEqual(createBoss("easy").hp, 50, "a fresh boss starts at full HP");
assert.strictEqual(createBoss("hard").name, "Final Boss: The Examiner", "hard boss is named");

assert.strictEqual(damageForCorrectAnswer(1), BOSS_BASE_DAMAGE, "first correct answer deals base damage");
assert.strictEqual(damageForCorrectAnswer(3), BOSS_BASE_DAMAGE + 4, "a 3-streak deals base + 4");
assert.strictEqual(damageForCorrectAnswer(0), BOSS_BASE_DAMAGE, "a zero streak still deals base damage");

let battle = createBossBattle("easy");
assert.strictEqual(battle.playerHp, PLAYER_MAX_HP, "player starts at full HP");
assert.strictEqual(isBossDefeated(battle), false, "a fresh boss is not defeated");
assert.strictEqual(isPlayerDefeated(battle), false, "a fresh player is not defeated");
battle = applyBossCorrectAnswer(battle, 1);
assert.strictEqual(battle.boss.hp, 40, "one correct answer deals 10 damage to the easy boss");
battle = applyBossCorrectAnswer(battle, 3);
assert.strictEqual(battle.boss.hp, 26, "a 3-streak answer deals 14 damage");
battle = applyBossHit(battle);
assert.strictEqual(battle.playerHp, PLAYER_MAX_HP - BOSS_HIT_DAMAGE, "a boss hit costs 10 player HP");

// Five correct answers at streak 1 beat the easy boss (5 × 10 = 50).
let quick = createBossBattle("easy");
for (let i = 0; i < 5; i++) quick = applyBossCorrectAnswer(quick, 1);
assert.strictEqual(quick.boss.hp, 0, "boss HP floors at zero, never negative");
assert.strictEqual(isBossDefeated(quick), true, "boss HP at zero is a win");

// Ten boss hits beat the player (10 × 10 = 100).
let doomed = createBossBattle("medium");
for (let i = 0; i < 10; i++) doomed = applyBossHit(doomed);
assert.strictEqual(doomed.playerHp, 0, "player HP floors at zero, never negative");
assert.strictEqual(isPlayerDefeated(doomed), true, "player HP at zero is a loss");
assert.strictEqual(isBossDefeated(doomed), false, "losing to the boss is not a boss win");

// ---------------------------------------------------------------------------
// Ghost challenges
// ---------------------------------------------------------------------------

const ghost: GhostRecording = {
  userId: "friend-1",
  displayName: "Maya",
  score: 800,
  accuracy: 0.8,
  bestStreak: 4,
  correct: 16,
  answered: 20,
  questionCount: 20,
  playedAt: "2026-12-05T00:00:00.000Z",
};
assert.strictEqual(ghostHasPerQuestionTiming(ghost), false, "an aggregate-only recording has no per-question timing");
assert.strictEqual(ghostPaceEstimate(ghost, 10), 400, "pace estimate spreads the final score evenly (half the questions, half the score)");
assert.strictEqual(ghostPaceEstimate(ghost, 20), 800, "pace estimate reaches the final score at the last question");
assert.strictEqual(ghostPaceEstimate(ghost, 0), 0, "pace estimate starts at zero");
assert.strictEqual(ghostPaceEstimate(ghost, 99), 800, "pace estimate never runs past the final score");
assert.strictEqual(ghostScoreAfterQuestions(ghost, 10), 400, "without timing, the ghost score is the pace estimate");
assert.strictEqual(
  ghostProgressAtTime(ghost, 60, 100),
  null,
  "without per-question timing there is no honest time-based ghost progress"
);
assert.strictEqual(isAheadOfGhost(450, ghost, 10), true, "450 beats the ghost's estimated 400 after 10 questions");
assert.strictEqual(isAheadOfGhost(350, ghost, 10), false, "350 trails the ghost's estimated 400 after 10 questions");

const timedGhost: GhostRecording = {
  ...ghost,
  perQuestion: [
    { correct: true, seconds: 10 },
    { correct: false, seconds: 20 },
    { correct: true, seconds: 15 },
  ],
};
assert.strictEqual(ghostHasPerQuestionTiming(timedGhost), true, "a recording with per-question results has timing");
assert.deepStrictEqual(
  ghostProgressAtTime(timedGhost, 5, 100),
  { answered: 0, score: 0 },
  "before the first question finishes, the ghost has answered nothing"
);
assert.deepStrictEqual(
  ghostProgressAtTime(timedGhost, 10, 100),
  { answered: 1, score: 100 },
  "at 10s the ghost has answered one question correctly"
);
assert.deepStrictEqual(
  ghostProgressAtTime(timedGhost, 30, 100),
  { answered: 2, score: 100 },
  "at 30s the ghost has answered two questions (one wrong) for 100 points"
);
assert.deepStrictEqual(
  ghostProgressAtTime(timedGhost, 45, 100),
  { answered: 3, score: 200 },
  "at 45s the ghost has finished all three questions for 200 points"
);
assert.strictEqual(
  ghostScoreAfterQuestions(timedGhost, 2, 100),
  100,
  "with per-question results and point values, the ghost score after 2 questions is exact"
);
assert.strictEqual(
  ghostScoreAfterQuestions(timedGhost, 2),
  ghostPaceEstimate(timedGhost, 2),
  "with per-question results but no point values, the estimate is used instead of inventing points"
);

// ---------------------------------------------------------------------------
// Co-Op Relay — turn rotation, handoff, shared team score,
// per-player counts. Everything here is the rule the Arena wires up:
// turns rotate in roster order, a correct answer adds its points to
// the one team total, a wrong answer adds nothing, and the result
// screen counts come from the answers actually recorded.
// ---------------------------------------------------------------------------

// Roster: the lobby's real display names, in join order.
assert.deepStrictEqual(
  buildRelayRoster(["Maya", "Leo", "Ana"], 4),
  ["Maya", "Leo", "Ana"],
  "the relay roster is the lobby players, in join order"
);
assert.deepStrictEqual(
  buildRelayRoster(["  Maya  ", "", "   ", "Leo"], 4),
  ["Maya", "Leo"],
  "roster names are trimmed and blank names are dropped"
);
assert.deepStrictEqual(
  buildRelayRoster([], 4),
  ["Player 1", "Player 2", "Player 3", "Player 4"],
  "with no lobby the team is the local players, Player 1..N"
);
assert.deepStrictEqual(
  buildRelayRoster(["", "  "], 2),
  ["Player 1", "Player 2"],
  "a lobby with only blank names falls back to local players"
);
assert.deepStrictEqual(
  buildRelayRoster([], 0),
  ["Player 1"],
  "a relay team is never empty — at least one player"
);

// Turn rotation: round-robin in roster order, wrapping to the first.
assert.strictEqual(nextRelayTurnIndex(0, 3), 1, "turn passes from player 1 to player 2");
assert.strictEqual(nextRelayTurnIndex(1, 3), 2, "turn passes from player 2 to player 3");
assert.strictEqual(nextRelayTurnIndex(2, 3), 0, "turn wraps from the last player back to the first");
assert.strictEqual(nextRelayTurnIndex(0, 1), 0, "a one-player team has nobody to pass to");
assert.strictEqual(nextRelayTurnIndex(0, 0), 0, "an empty roster stays on turn 0");
assert.strictEqual(nextRelayTurnIndex(3, 4), 0, "turn wraps from player 4 back to player 1 in a 4-player team");

// Full rotation loop: five questions across a three-player team
// visit A, B, C, A, B — the handoff after each answer names the
// next player, never the same player twice in a row.
{
  const roster = ["Asha", "Ben", "Cleo"];
  let turn = 0;
  const order: string[] = [roster[turn]];
  const handoffs: Array<string | null> = [];
  for (let q = 0; q < 4; q++) {
    turn = nextRelayTurnIndex(turn, roster.length);
    order.push(roster[turn]);
    handoffs.push(relayHandoffMessage(roster[turn]));
  }
  assert.deepStrictEqual(
    order,
    ["Asha", "Ben", "Cleo", "Asha", "Ben"],
    "five questions rotate Asha, Ben, Cleo, Asha, Ben"
  );
  assert.deepStrictEqual(
    handoffs,
    [
      "Now it's Ben's turn — pass the device to them.",
      "Now it's Cleo's turn — pass the device to them.",
      "Now it's Asha's turn — pass the device to them.",
      "Now it's Ben's turn — pass the device to them.",
    ],
    "every handoff names the next player explicitly"
  );
}

// Handoff message: names the next player, null when there is none.
assert.strictEqual(
  relayHandoffMessage("Maya"),
  "Now it's Maya's turn — pass the device to them.",
  "the handoff banner names the next player"
);
assert.strictEqual(relayHandoffMessage(null), null, "no next player means no handoff");
assert.strictEqual(relayHandoffMessage("   "), null, "a blank next-player name means no handoff");

// Shared team score: the sum of the members' contributed points.
assert.strictEqual(relayTeamScore([10, 20, 30], 3), 60, "the team score is the sum of all members' points");
assert.strictEqual(relayTeamScore([0, 0, 0], 3), 0, "no correct answers means a zero team score");
assert.strictEqual(relayTeamScore([10, 20, 30, 99], 3), 60, "scores past the roster are never counted");
assert.strictEqual(relayTeamScore([], 3), 0, "no scores yet means a zero team score");

// Shared score accumulation, question by question: a correct answer
// adds its points (base + bonuses, as the Arena awards them) to the
// team total; a wrong answer adds nothing — and the turn still
// passes either way.
{
  const roster = ["Asha", "Ben", "Cleo"];
  const scores = [0, 0, 0];
  let turn = 0;
  // Q1: Asha correct for 100.
  scores[turn] += 100;
  assert.strictEqual(relayTeamScore(scores, roster.length), 100, "Asha's correct answer puts 100 on the team total");
  turn = nextRelayTurnIndex(turn, roster.length);
  // Q2: Ben wrong — nothing added, turn still passes.
  assert.strictEqual(relayTeamScore(scores, roster.length), 100, "Ben's wrong answer adds nothing to the team total");
  turn = nextRelayTurnIndex(turn, roster.length);
  // Q3: Cleo correct for 125 (base + speed + streak bonus).
  scores[turn] += 125;
  assert.strictEqual(relayTeamScore(scores, roster.length), 225, "Cleo's correct answer adds 125 to the team total");
  turn = nextRelayTurnIndex(turn, roster.length);
  // Q4: Asha correct again for 110.
  scores[turn] += 110;
  assert.strictEqual(relayTeamScore(scores, roster.length), 335, "a second correct answer from the same player still adds to the team total");
  assert.deepStrictEqual(scores, [210, 0, 125], "each member's contributed points are kept per player");
}

// Per-player counts: from the answers actually recorded — correct
// and answered per player, plus the points each contributed.
assert.deepStrictEqual(
  relayPlayerResults(
    ["Maya", "Leo"],
    [
      { correct: 3, answered: 5 },
      { correct: 1, answered: 4 },
    ],
    [320, 110]
  ),
  [
    { name: "Maya", correct: 3, answered: 5, points: 320 },
    { name: "Leo", correct: 1, answered: 4, points: 110 },
  ],
  "per-player results list each member's real correct/answered/points"
);
assert.deepStrictEqual(
  relayPlayerResults(["Maya", "Leo"], [{ correct: 0, answered: 0 }], []),
  [
    { name: "Maya", correct: 0, answered: 0, points: 0 },
    { name: "Leo", correct: 0, answered: 0, points: 0 },
  ],
  "a player who never answered shows 0 of 0 — never a guessed count"
);

console.log("multiplayer.test.ts: all assertions passed");
