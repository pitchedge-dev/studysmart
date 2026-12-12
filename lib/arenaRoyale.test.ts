/**
 * Tests for Endless Multiplayer Royale (Wave 43 Job K):
 *  - lib/arenaRoyale.ts — 3 Hearts, elimination into Spectator/Cheer,
 *    last-standing Final Champion, simultaneous-elimination
 *    tie-break, tier fairness (own correct count only), per-player
 *    question dedupe, late-join spectator, reconnect keeping
 *    hearts/score, cheer rate limit, host controls, leaderboard
 *    order, snapshot serialisation.
 *  - components/ArenaRoyale.tsx — source pins (spectators get no
 *    answering UI, pinned join code, smartboard variant, host-only
 *    controls, no BattleArena coupling).
 * Run: npx tsx lib/arenaRoyale.test.ts
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  activeRoyalePlayers,
  answerRoyale,
  applyRoyaleAnswers,
  canRoyaleAnswer,
  cheerRoyale,
  compareRoyaleTieBreak,
  createRoyale,
  deserializeRoyaleState,
  disconnectRoyale,
  endRoyale,
  joinRoyale,
  recentRoyaleCheers,
  royaleJoinUrl,
  royaleLeaderboard,
  royalePlayer,
  royalePointsForCorrect,
  royaleQuestionRequest,
  royaleTierForCorrect,
  serializeRoyaleState,
  setRoyalePacing,
  startRoyale,
  ROYALE_CHEER_LIMIT,
  ROYALE_CHEER_WINDOW_MS,
  ROYALE_MAX_PLAYERS,
  ROYALE_STARTING_HEARTS,
  type RoyaleState,
} from "./arenaRoyale";
import { isValidJoinCode } from "./multiplayer";

const HERE = dirname(fileURLToPath(import.meta.url));
const COMPONENT = readFileSync(join(HERE, "..", "components", "ArenaRoyale.tsx"), "utf8");
const CORE = readFileSync(join(HERE, "arenaRoyale.ts"), "utf8");

let q = 0;
const qid = () => `q${++q}`;

/** Lobby with host + named guests, started. */
function liveGame(names: string[]): RoyaleState {
  let state = createRoyale({ hostId: "host", hostName: names[0], nowMs: 1 });
  names.slice(1).forEach((name, i) => {
    state = joinRoyale(state, { id: `p${i + 2}`, name, nowMs: 2 }).state;
  });
  const started = startRoyale(state, { byId: "host", nowMs: 3 });
  assert.equal(started.ok, true, started.reason);
  return started.state;
}

function miss(state: RoyaleState, playerId: string): RoyaleState {
  return answerRoyale(state, { playerId, questionId: qid(), correct: false }).state;
}
function hit(state: RoyaleState, playerId: string, points?: number): RoyaleState {
  return answerRoyale(state, { playerId, questionId: qid(), correct: true, points }).state;
}

// --- Create / join codes reuse the existing helpers. ---
{
  const state = createRoyale({ hostId: "host", hostName: "Host", random: () => 0 });
  assert.ok(isValidJoinCode(state.joinCode), "fresh code is a valid join code");
  assert.equal(state.phase, "lobby");
  assert.equal(royalePlayer(state, "host")!.hearts, ROYALE_STARTING_HEARTS);
  // A supplied valid code is kept (normalised); an invalid one is replaced.
  const kept = createRoyale({ hostId: "h", hostName: "H", joinCode: " abc234 " });
  assert.equal(kept.joinCode, "ABC234");
  const replaced = createRoyale({ hostId: "h", hostName: "H", joinCode: "nope!", random: () => 0 });
  assert.ok(isValidJoinCode(replaced.joinCode));
  assert.notEqual(replaced.joinCode, "NOPE!");
  // QR URL is the existing ?join=CODE deep link; bad origins refused.
  assert.equal(
    royaleJoinUrl("https://studysmart.example/some/path", kept),
    "https://studysmart.example/?join=ABC234"
  );
  assert.equal(royaleJoinUrl("not a url", kept), null);
  assert.equal(royaleJoinUrl("javascript:alert(1)", kept), null);
}

// --- Host controls: start needs host + 2 players; pacing host-only + clamped. ---
{
  let state = createRoyale({ hostId: "host", hostName: "Host" });
  assert.equal(startRoyale(state, { byId: "host" }).ok, false, "solo cannot start");
  state = joinRoyale(state, { id: "p2", name: "Two" }).state;
  const notHost = startRoyale(state, { byId: "p2" });
  assert.equal(notHost.ok, false);
  assert.equal(notHost.state, state, "refused control returns input unchanged");
  assert.equal(startRoyale(state, { byId: "host" }).ok, true);
  assert.equal(startRoyale(startRoyale(state, { byId: "host" }).state, { byId: "host" }).ok, false);

  assert.equal(setRoyalePacing(state, { byId: "p2", secondsPerQuestion: 10 }).ok, false);
  assert.equal(setRoyalePacing(state, { byId: "host", secondsPerQuestion: 1 }).state.secondsPerQuestion, 5);
  assert.equal(setRoyalePacing(state, { byId: "host", secondsPerQuestion: 999 }).state.secondsPerQuestion, 120);
  assert.equal(setRoyalePacing(state, { byId: "host", secondsPerQuestion: 15 }).state.secondsPerQuestion, 15);
}

// --- Elimination: 3 misses = out, spectator transition, no more answering. ---
{
  let state = liveGame(["Host", "Two", "Three"]);
  state = miss(state, "p2");
  assert.equal(royalePlayer(state, "p2")!.hearts, 2);
  assert.equal(royalePlayer(state, "p2")!.role, "player");
  state = miss(state, "p2");
  assert.equal(royalePlayer(state, "p2")!.hearts, 1);
  const killing = answerRoyale(state, { playerId: "p2", questionId: qid(), correct: false });
  state = killing.state;
  assert.equal(killing.outcome.eliminatedNow, true);
  const p2 = royalePlayer(state, "p2")!;
  assert.equal(p2.hearts, 0);
  assert.equal(p2.role, "spectator", "eliminated player becomes spectator");
  assert.ok(p2.eliminatedAtSeq !== null);
  assert.equal(canRoyaleAnswer(state, "p2"), false);
  assert.equal(state.phase, "live", "two players remain, game continues");
  assert.ok(state.events.some((e) => e.type === "eliminated" && e.playerId === "p2"));

  // Spectator answers are refused and change nothing.
  const refused = answerRoyale(state, { playerId: "p2", questionId: qid(), correct: true });
  assert.equal(refused.outcome.accepted, false);
  assert.equal(refused.outcome.reason, "eliminated");
  assert.equal(royalePlayer(refused.state, "p2")!.score, 0);
  assert.equal(royalePlayer(refused.state, "p2")!.answered, 3);

  // Last standing is champion even with a lower score than an
  // eliminated player (survival wins).
  let s2 = liveGame(["Host", "Rich", "Three"]);
  for (let i = 0; i < 5; i++) s2 = hit(s2, "p2"); // Rich banks points
  s2 = miss(miss(miss(s2, "p2"), "p2"), "p2"); // then eliminated
  const final = answerRoyale(s2, { playerId: "p3", questionId: qid(), correct: false });
  // p3 still has hearts; eliminate fully:
  let s3 = miss(miss(final.state, "p3"), "p3");
  assert.equal(s3.phase, "finished");
  assert.equal(s3.championId, "host", "last standing wins over Rich's higher score");
  assert.equal(s3.championReason, "last-standing");
  assert.ok(royalePlayer(s3, "p2")!.score > royalePlayer(s3, "host")!.score);
  assert.ok(s3.events.some((e) => e.type === "champion" && e.playerId === "host"));
  // Answers after the finish are refused.
  assert.equal(
    answerRoyale(s3, { playerId: "host", questionId: qid(), correct: true }).outcome.reason,
    "not-live"
  );
}

// --- Simultaneous elimination tie-break: score, correct, earlier
//     last-correct, join order. ---
{
  // Two players left, both on 1 heart, both miss in one batch.
  let state = liveGame(["Host", "Two"]);
  state = hit(state, "host"); // host 100
  state = hit(state, "p2");
  state = hit(state, "p2"); // p2 200 — higher score
  state = miss(miss(state, "host"), "host");
  state = miss(miss(state, "p2"), "p2");
  const batch = applyRoyaleAnswers(state, [
    { playerId: "host", questionId: qid(), correct: false },
    { playerId: "p2", questionId: qid(), correct: false },
  ]);
  assert.equal(batch.state.phase, "finished");
  assert.equal(batch.championId, "p2", "higher score wins simultaneous elimination");
  assert.equal(batch.state.championReason, "simultaneous-elimination");
  assert.equal(batch.outcomes.filter((o) => o.eliminatedNow).length, 2);

  // Equal score, more correct wins (points supplied by the stream).
  let s = liveGame(["Host", "Two"]);
  s = hit(s, "host", 300); // 1 correct, 300
  s = hit(s, "p2", 100);
  s = hit(s, "p2", 100);
  s = hit(s, "p2", 100); // 3 correct, 300
  s = miss(miss(s, "host"), "host");
  s = miss(miss(s, "p2"), "p2");
  const b2 = applyRoyaleAnswers(s, [
    { playerId: "host", questionId: qid(), correct: false },
    { playerId: "p2", questionId: qid(), correct: false },
  ]);
  assert.equal(b2.championId, "p2", "equal score: higher correct count wins");

  // Equal score and correct: earlier last-correct wins.
  let t = liveGame(["Host", "Two"]);
  t = hit(t, "p2"); // p2 correct first
  t = hit(t, "host"); // host correct later
  t = miss(miss(t, "host"), "host");
  t = miss(miss(t, "p2"), "p2");
  const b3 = applyRoyaleAnswers(t, [
    { playerId: "host", questionId: qid(), correct: false },
    { playerId: "p2", questionId: qid(), correct: false },
  ]);
  assert.equal(b3.championId, "p2", "equal score+correct: earlier last-correct wins");

  // No correct answers at all: deterministic join order.
  let u = liveGame(["Host", "Two"]);
  u = miss(miss(u, "host"), "host");
  u = miss(miss(u, "p2"), "p2");
  const b4 = applyRoyaleAnswers(u, [
    { playerId: "p2", questionId: qid(), correct: false },
    { playerId: "host", questionId: qid(), correct: false },
  ]);
  assert.equal(b4.championId, "host", "fully tied: earlier join order, never a coin flip");

  // compareRoyaleTieBreak is a total order consistent with the above.
  const players = b4.state.players;
  assert.ok(compareRoyaleTieBreak(players[0], players[1]) < 0);
}

// --- A batch that leaves one alive crowns the survivor, and a batch
//     mid-game with survivors left does not finish the game. ---
{
  let state = liveGame(["Host", "Two", "Three"]);
  state = miss(miss(miss(state, "host"), "host"), "host"); // host out first
  state = miss(miss(state, "p2"), "p2"); // p2 on 1 heart
  const batch = applyRoyaleAnswers(state, [
    { playerId: "p2", questionId: qid(), correct: false },
    { playerId: "p3", questionId: qid(), correct: true },
  ]);
  assert.equal(batch.state.phase, "finished");
  assert.equal(batch.championId, "p3", "sole survivor of the batch is champion");
  assert.equal(batch.state.championReason, "last-standing");
  assert.equal(royalePlayer(batch.state, "p2")!.role, "spectator");
}

// --- Tier fairness: tier + default points depend only on own correct. ---
{
  assert.deepEqual(
    [0, 9, 10, 19, 20, 29, 30, 40].map((c) => royaleTierForCorrect(c).name),
    ["Warmup", "Warmup", "Level 2", "Level 2", "Honors", "Honors", "Boss", "Boss"]
  );
  assert.equal(royaleTierForCorrect(40).level, 5, "level keeps counting past Boss");
  assert.equal(royaleTierForCorrect(0).correctToNextTier, 10);
  assert.equal(royaleTierForCorrect(9).correctToNextTier, 1);
  assert.equal(royalePointsForCorrect(0), 100);
  assert.equal(royalePointsForCorrect(10), 150);
  assert.equal(royalePointsForCorrect(20), 200);
  assert.equal(royalePointsForCorrect(30), 300);
  assert.equal(royalePointsForCorrect(100), 300, "Boss multiplier caps scoring");

  // Two players, same correct count, wildly different misses/score:
  // same tier, same next-question request tier.
  let state = liveGame(["Host", "Two", "Three"]);
  for (let i = 0; i < 10; i++) state = hit(state, "host");
  for (let i = 0; i < 10; i++) state = hit(state, "p2");
  state = miss(miss(state, "p2"), "p2"); // p2 nearly out, same correct
  const hostReq = royaleQuestionRequest(state, "host")!;
  const p2Req = royaleQuestionRequest(state, "p2")!;
  assert.deepEqual(hostReq.tier, p2Req.tier, "same correct count = same tier");
  assert.equal(hostReq.tier.name, "Level 2");
  // The player behind is NOT pushed to the leader's tier.
  assert.equal(royaleQuestionRequest(state, "p3")!.tier.name, "Warmup");
}

// --- Per-player dedupe: same question twice never double-charges;
//     another player may answer the same question. ---
{
  let state = liveGame(["Host", "Two"]);
  const shared = qid();
  state = answerRoyale(state, { playerId: "host", questionId: shared, correct: false }).state;
  assert.equal(royalePlayer(state, "host")!.hearts, 2);
  const dup = answerRoyale(state, { playerId: "host", questionId: shared, correct: false });
  assert.equal(dup.outcome.accepted, false);
  assert.equal(dup.outcome.reason, "duplicate-question");
  assert.equal(royalePlayer(dup.state, "host")!.hearts, 2, "retry/time-out cannot charge twice");
  const other = answerRoyale(state, { playerId: "p2", questionId: shared, correct: true });
  assert.equal(other.outcome.accepted, true, "dedupe is per player");
  // The stream request excludes everything already answered.
  const req = royaleQuestionRequest(other.state, "host")!;
  assert.ok(req.excludeQuestionIds.includes(shared));
  // Spectators get no question request at all.
  let s = liveGame(["Host", "Two", "Three"]);
  s = miss(miss(miss(s, "p2"), "p2"), "p2");
  assert.equal(royaleQuestionRequest(s, "p2"), null);
  assert.equal(royaleQuestionRequest(s, "nobody"), null);
}

// --- Late join: lobby = player, live/finished = spectator. ---
{
  let lobby = createRoyale({ hostId: "host", hostName: "Host" });
  const early = joinRoyale(lobby, { id: "p2", name: "Two" });
  assert.equal(early.role, "player");
  assert.equal(royalePlayer(early.state, "p2")!.hearts, 3);

  let state = liveGame(["Host", "Two"]);
  const late = joinRoyale(state, { id: "late", name: "Late" });
  assert.equal(late.role, "spectator");
  const lateP = royalePlayer(late.state, "late")!;
  assert.equal(lateP.lateJoin, true);
  assert.equal(lateP.eliminatedAtSeq, null, "late joiner was never eliminated");
  assert.equal(canRoyaleAnswer(late.state, "late"), false);
  assert.equal(
    answerRoyale(late.state, { playerId: "late", questionId: qid(), correct: true }).outcome.reason,
    "spectator"
  );
  // Late joiner does not affect who is still standing.
  assert.equal(activeRoyalePlayers(late.state).length, 2);

  // Player cap: past ROYALE_MAX_PLAYERS seated, joiners spectate.
  let big = createRoyale({ hostId: "host", hostName: "Host" });
  for (let i = 0; i < ROYALE_MAX_PLAYERS; i++) {
    big = joinRoyale(big, { id: `s${i}`, name: `S${i}` }).state;
  }
  const overflow = joinRoyale(big, { id: "overflow", name: "Overflow" });
  assert.equal(overflow.role, "spectator");
  assert.equal(royalePlayer(overflow.state, "overflow")!.lateJoin, false);
}

// --- Reconnect keeps hearts/score/role; disconnect is presence only. ---
{
  let state = liveGame(["Host", "Two", "Three"]);
  state = hit(hit(state, "p2"), "p2");
  state = miss(state, "p2"); // 2 hearts, 200 points
  state = disconnectRoyale(state, "p2");
  assert.equal(royalePlayer(state, "p2")!.connected, false);
  const back = joinRoyale(state, { id: "p2", name: "Two" });
  assert.equal(back.rejoined, true);
  const p2 = royalePlayer(back.state, "p2")!;
  assert.equal(p2.hearts, 2, "reconnect keeps hearts");
  assert.equal(p2.score, 200, "reconnect keeps score");
  assert.equal(p2.connected, true);
  assert.equal(back.state.players.length, 3, "reconnect is not a new seat");

  // Eliminated stays eliminated across reconnect.
  let s = miss(miss(back.state, "p2"), "p2");
  assert.equal(royalePlayer(s, "p2")!.role, "spectator");
  const back2 = joinRoyale(disconnectRoyale(s, "p2"), { id: "p2", name: "Two" });
  assert.equal(back2.role, "spectator");
  assert.equal(royalePlayer(back2.state, "p2")!.hearts, 0);
}

// --- Cheering: spectators only, fixed set, rolling rate limit. ---
{
  let state = liveGame(["Host", "Two", "Three"]);
  // Alive players cannot cheer (no signalling answers).
  assert.equal(cheerRoyale(state, { playerId: "host", cheer: "👏", nowMs: 1000 }).reason, "not-spectator");
  state = miss(miss(miss(state, "p2"), "p2"), "p2");
  assert.equal(cheerRoyale(state, { playerId: "p2", cheer: "free text", nowMs: 1000 }).reason, "unknown-cheer");
  assert.equal(cheerRoyale(state, { playerId: "ghost", cheer: "👏", nowMs: 1000 }).reason, "unknown-player");

  let s = state;
  for (let i = 0; i < ROYALE_CHEER_LIMIT; i++) {
    const r = cheerRoyale(s, { playerId: "p2", cheer: "🔥", nowMs: 1000 + i });
    assert.equal(r.accepted, true, `cheer ${i + 1} within limit`);
    s = r.state;
  }
  const blocked = cheerRoyale(s, { playerId: "p2", cheer: "🔥", nowMs: 2000 });
  assert.equal(blocked.accepted, false);
  assert.equal(blocked.reason, "rate-limited");
  assert.ok((blocked.retryAfterMs ?? 0) > 0);
  // After the window slides past, cheering works again.
  const later = cheerRoyale(blocked.state, {
    playerId: "p2",
    cheer: "🎉",
    nowMs: 1000 + ROYALE_CHEER_WINDOW_MS + 1,
  });
  assert.equal(later.accepted, true);
  const feed = recentRoyaleCheers(later.state);
  assert.equal(feed[feed.length - 1].cheer, "🎉");
  assert.equal(feed[feed.length - 1].name, "Two");

  // No cheering once the game is over.
  let done = miss(miss(miss(later.state, "p3"), "p3"), "p3");
  assert.equal(done.phase, "finished");
  assert.equal(cheerRoyale(done, { playerId: "p2", cheer: "👏", nowMs: 99999 }).reason, "not-live");
}

// --- Host ends early: champion from the living by tie-break. ---
{
  let state = liveGame(["Host", "Two", "Three"]);
  state = hit(hit(state, "p3"), "p3"); // p3 leads on score
  state = miss(miss(miss(state, "p2"), "p2"), "p2"); // p2 out
  assert.equal(endRoyale(state, { byId: "p3" }).ok, false, "only host ends");
  const ended = endRoyale(state, { byId: "host", nowMs: 5000 });
  assert.equal(ended.ok, true);
  assert.equal(ended.state.phase, "finished");
  assert.equal(ended.state.championId, "p3");
  assert.equal(ended.state.championReason, "host-ended");
  assert.equal(endRoyale(ended.state, { byId: "host" }).ok, false);
  assert.equal(setRoyalePacing(ended.state, { byId: "host", secondsPerQuestion: 10 }).ok, false);

  // Ending a lobby closes it with no champion.
  const lobby = createRoyale({ hostId: "host", hostName: "Host" });
  const closed = endRoyale(lobby, { byId: "host" });
  assert.equal(closed.state.phase, "finished");
  assert.equal(closed.state.championId, null);
}

// --- Leaderboard: alive by score, then eliminated by survival,
//     then late joiners; champion pinned first. ---
{
  let state = liveGame(["Host", "Two", "Three", "Four"]);
  state = hit(state, "p2"); // Two 100
  state = hit(hit(state, "p3"), "p3"); // Three 200, then eliminated first
  state = miss(miss(miss(state, "p3"), "p3"), "p3");
  state = miss(miss(miss(state, "p4"), "p4"), "p4"); // Four out second
  state = joinRoyale(state, { id: "late", name: "Late" }).state;
  const board = royaleLeaderboard(state);
  assert.deepEqual(
    board.map((r) => r.name),
    ["Two", "Host", "Four", "Three", "Late"],
    "alive by score; eliminated by survival (Four lasted longer); late joiner last"
  );
  assert.deepEqual(board.map((r) => r.placement), [1, 2, 3, 4, 5]);
  assert.equal(board[4].lateJoin, true);
  assert.equal(board[2].eliminated, true);

  // Champion pinned to placement 1 even though eliminated Three
  // outscored them.
  state = miss(miss(miss(state, "p2"), "p2"), "p2");
  assert.equal(state.championId, "host");
  const finalBoard = royaleLeaderboard(state);
  assert.equal(finalBoard[0].name, "Host");
  assert.equal(finalBoard[0].isChampion, true);
}

// --- Snapshot serialisation round-trip + honest rejection. ---
{
  let state = liveGame(["Host", "Two", "Three"]);
  state = hit(state, "p2");
  state = miss(state, "p2");
  const restored = deserializeRoyaleState(serializeRoyaleState(state));
  assert.deepEqual(restored, state, "snapshot round-trips exactly");
  // Reconnect from a restored snapshot keeps hearts/score.
  const back = joinRoyale(restored!, { id: "p2", name: "Two" });
  assert.equal(royalePlayer(back.state, "p2")!.hearts, 2);
  assert.equal(royalePlayer(back.state, "p2")!.score, 100);

  assert.equal(deserializeRoyaleState("not json"), null);
  assert.equal(deserializeRoyaleState("{}"), null);
  assert.equal(deserializeRoyaleState(JSON.stringify({ ...state, joinCode: "bad!" })), null);
  assert.equal(deserializeRoyaleState(JSON.stringify({ ...state, players: [] })), null);
  // Out-of-range numbers are clamped, not trusted.
  const tampered = JSON.parse(serializeRoyaleState(state));
  tampered.players[1].hearts = 99;
  tampered.secondsPerQuestion = 9999;
  const clamped = deserializeRoyaleState(JSON.stringify(tampered))!;
  assert.equal(royalePlayer(clamped, "p2")!.hearts, ROYALE_STARTING_HEARTS);
  assert.equal(clamped.secondsPerQuestion, 120);
}

// --- Purity: inputs are never mutated. ---
{
  const state = liveGame(["Host", "Two"]);
  const before = serializeRoyaleState(state);
  answerRoyale(state, { playerId: "host", questionId: qid(), correct: false });
  joinRoyale(state, { id: "late", name: "Late" });
  cheerRoyale(state, { playerId: "host", cheer: "👏", nowMs: 1 });
  endRoyale(state, { byId: "host" });
  assert.equal(serializeRoyaleState(state), before, "core functions never mutate input");
}

// --- Component source pins. ---
{
  // Standalone: no coupling to the shared BattleArena component.
  assert.ok(!COMPONENT.includes("BattleArena"), "component must not import/edit BattleArena");
  assert.ok(!CORE.includes("BattleArena"), "core must not depend on BattleArena");
  // Question panel gated on the same canRoyaleAnswer gate as the server.
  assert.ok(COMPONENT.includes("canRoyaleAnswer(state, meId)"));
  assert.ok(COMPONENT.includes("iCanAnswer && currentQuestion"));
  // Spectator branch: cheer buttons, no answer callback.
  assert.ok(COMPONENT.includes("iAmSpectator"));
  assert.ok(COMPONENT.includes("ROYALE_CHEERS.map"));
  assert.ok(COMPONENT.includes("onCheer"));
  // Pinned join code + QR from the existing join URL, no third-party QR.
  assert.ok(COMPONENT.includes("state.joinCode"));
  assert.ok(COMPONENT.includes('import("qrcode")'));
  assert.ok(!/api\.qr|qrserver|googleapis.*chart/i.test(COMPONENT), "no third-party QR service");
  // Smartboard variant: black, huge, high-contrast; controls hidden.
  assert.ok(COMPONENT.includes("smartboard"));
  assert.ok(COMPONENT.includes("bg-black"));
  assert.ok(COMPONENT.includes("text-6xl"), "pinned code is projector-sized on smartboard");
  assert.ok(COMPONENT.includes("!smartboard && isHost"), "host controls never on smartboard");
  // Host controls + champion + lobby states all render.
  for (const needle of ["Start Royale", "End game", "Final Champion", "spectating", "ROYALE_PACING_PRESETS"]) {
    assert.ok(COMPONENT.includes(needle), `component renders: ${needle}`);
  }
  // Core reuses the existing join-code helpers rather than minting its own.
  assert.ok(CORE.includes('from "./multiplayer"'));
  assert.ok(CORE.includes("makeJoinCode"));
  assert.ok(CORE.includes("buildJoinUrl"));
}

console.log("arenaRoyale: all tests passed");
