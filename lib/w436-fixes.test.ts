/**
 * Wave 43.6 — multiplayer sync DEEP fix (two-screen round 2,
 * room ARENA-SCRU5M).
 *
 * Evidence: host roster froze at "1 in" (poll never delivered),
 * joiner never left the pre-start lobby with a persistent
 * "Reconnecting" banner, host answered Q1 and bounced back to a
 * stale 1-player lobby. Every POST (create/join/start/answer)
 * worked live; the state poll was the ONLY GET (header-only auth)
 * and its failures were swallowed silently. Status only turned
 * "live" on Realtime SUBSCRIBED, so a dead channel meant a
 * permanent banner even with polling running.
 *
 * Fixes pinned here:
 * 1. State poll is POST (same body-token auth as proven actions);
 *    heartbeat carries a snapshot when the caller is behind.
 * 2. Poll/heartbeat success clears "reconnecting"; errors are
 *    logged + exposed via getLastError, never silent; Retry =
 *    subscription.reconnect() (resync + fresh channel).
 * 3. Monotonic snapshot acceptance: stale out-of-order snapshots
 *    (lower version, same room) are dropped everywhere.
 * 4. Realtime setAuth(session token) before subscribing.
 * 5. TWO-CLIENT SIMULATION below: real subscribeArenaRoom logic,
 *    fake server with real version/sinceVersion semantics, dead
 *    Realtime — join/start/answer must propagate via poll alone,
 *    and via heartbeat alone with polling effectively off.
 *
 * Run: tsx lib/w436-fixes.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  arenaSnapshotShapeProblems,
  shouldAcceptArenaSnapshot,
  type ArenaRoomSnapshot,
} from "./arenaRoom";
import { subscribeArenaRoom } from "./arenaRoomClient";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}
const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --- snapshot factory ------------------------------------------------------
function snap(
  version: number,
  phase: ArenaRoomSnapshot["phase"],
  playerIds: string[],
  ownId: string,
  scores: Record<string, number> = {}
): ArenaRoomSnapshot {
  const players = playerIds.map((id, i) => ({
    userId: id,
    displayName: id === "host" ? "Group Test B" : "Group Friend",
    score: scores[id] ?? 0,
    streak: 0,
    correctCount: 0,
    answeredCount: 0,
    connected: true,
    isHost: id === "host",
    joinedAtMs: i,
    realm: {},
  }));
  return {
    code: "SCRU5M",
    displayCode: "ARENA-SCRU5M",
    roomId: "room-1",
    hostId: "host",
    band: "classroom",
    realm: "crystal-vault",
    phase,
    questionIndex: 0,
    questionCount: 30,
    phaseStartedAtMs: Date.now(),
    phaseEndsAtMs: Date.now() + 30_000,
    serverNowMs: Date.now(),
    version,
    settings: {
      questionSeconds: 30,
      countdownSeconds: 3,
      revealSeconds: 5,
      leaderboardSeconds: 5,
    } as ArenaRoomSnapshot["settings"],
    pacing: {} as ArenaRoomSnapshot["pacing"],
    question:
      phase === "lobby"
        ? null
        : {
            index: 0,
            prompt: "What molecule stores energy in cells?",
            choices: ["ATP", "Glucose", "DNA", "Oxygen"],
            correctIndex: phase === "reveal" ? 0 : null,
            explanation: null,
          } as ArenaRoomSnapshot["question"],
    players,
    leaderboard: players.map((p, i) => ({
      ...p,
      rank: i + 1,
    })) as ArenaRoomSnapshot["leaderboard"],
    answeredThisQuestion: phase === "reveal" ? 1 : 0,
    own: {
      userId: ownId,
      score: scores[ownId] ?? 0,
      streak: 0,
      correctCount: 0,
      answeredCount: 0,
      isHost: ownId === "host",
      currentAnswer:
        phase === "reveal" && ownId === "host"
          ? { choiceIndex: 0, correct: true, points: 900 }
          : null,
    },
    realmState: {},
  };
}

// --- fake server: real version/sinceVersion/heartbeat semantics ------------
class FakeServer {
  version = 1;
  phase: ArenaRoomSnapshot["phase"] = "lobby";
  playerIds = ["host"];
  scores: Record<string, number> = {};
  failState = false;

  snapshotFor(userId: string) {
    return snap(this.version, this.phase, this.playerIds, userId, this.scores);
  }
  join(userId: string) {
    if (!this.playerIds.includes(userId)) this.playerIds.push(userId);
    this.version += 1;
  }
  start() {
    this.phase = "question";
    this.version += 1;
  }
  answer(userId: string) {
    this.scores[userId] = 900;
    this.phase = "reveal";
    this.version += 1;
  }
  transportFor(userId: string) {
    return {
      fetchState: async (_code: string, sinceVersion?: number) => {
        if (this.failState) throw new Error("state poll exploded (fake)");
        if (sinceVersion === this.version) {
          return {
            unchanged: true as const,
            version: this.version,
            serverNowMs: Date.now(),
          };
        }
        return {
          unchanged: false as const,
          snapshot: this.snapshotFor(userId),
        };
      },
      heartbeat: async (_code: string, knownVersion?: number) => ({
        serverNowMs: Date.now(),
        version: this.version,
        phase: this.phase,
        hostId: "host",
        isHost: userId === "host",
        ...(knownVersion !== this.version
          ? { snapshot: this.snapshotFor(userId) }
          : {}),
      }),
      getRealtimeClient: () => null, // Realtime DEAD — poll must carry it
    };
  }
}

async function main() {
  // --- pure guards ---------------------------------------------------------
  check("monotonic guard drops stale, accepts equal/newer/other-room", () => {
    const cur = snap(5, "reveal", ["host", "joiner"], "host");
    assert.equal(
      shouldAcceptArenaSnapshot(cur, snap(2, "lobby", ["host"], "host")),
      false,
      "stale lobby snapshot must never bounce the host"
    );
    assert.equal(shouldAcceptArenaSnapshot(cur, cur), true);
    assert.equal(
      shouldAcceptArenaSnapshot(cur, snap(6, "leaderboard", ["host"], "host")),
      true
    );
    assert.equal(shouldAcceptArenaSnapshot(null, cur), true);
    const other = { ...snap(1, "lobby", ["host"], "host"), code: "ZZZZ99" };
    assert.equal(shouldAcceptArenaSnapshot(cur, other), true);
  });

  check("snapshot shape diagnostic pins the wire contract", () => {
    assert.deepEqual(
      arenaSnapshotShapeProblems(snap(1, "lobby", ["host"], "host")),
      []
    );
    assert.ok(arenaSnapshotShapeProblems(null).length > 0);
    assert.ok(arenaSnapshotShapeProblems({ code: "SCRU5M" }).length >= 4);
  });

  // --- source pins -----------------------------------------------------------
  const client = read("lib/arenaRoomClient.ts");
  const server = read("lib/arenaRoomServer.ts");
  const stateRoute = read("app/api/arena-room/state/route.ts");
  const component = read("components/ArenaLiveRoom.tsx");

  check("state poll is POST with body-token auth; route serves POST", () => {
    assert.ok(
      /arenaFetch\("\/api\/arena-room\/state", \{\s*method: "POST"/.test(client),
      "client poll must POST (proven auth path), not GET"
    );
    assert.ok(/export async function POST/.test(stateRoute));
    assert.ok(/knownVersion/.test(server), "heartbeat snapshot-when-behind");
  });

  check("no silent failures: errors logged, banner clears on poll success", () => {
    assert.ok(/state poll failed for/.test(client));
    assert.ok(/getLastError/.test(client));
    assert.ok(
      /lastError = null;\s*\n\s*setStatus\("live"\)/.test(client),
      "poll success must clear reconnecting"
    );
    assert.ok(/realtime\.setAuth\(token\)/.test(client));
    assert.ok(/subRef\.current\?\.reconnect\(\)/.test(component), "Retry reconnects");
    assert.ok(
      /shouldAcceptArenaSnapshot\(prev, next\)/.test(component),
      "component monotonic guard"
    );
  });

  // --- two-client simulation: poll alone, Realtime dead --------------------
  const server1 = new FakeServer();
  const hostSeen: ArenaRoomSnapshot[] = [];
  const joinerSeen: ArenaRoomSnapshot[] = [];
  const hostStatuses: string[] = [];
  const logs: string[] = [];
  const hostSub = subscribeArenaRoom({
    code: "SCRU5M",
    initialSnapshot: server1.snapshotFor("host"),
    onSnapshot: (s) => hostSeen.push(s),
    onStatus: (s) => hostStatuses.push(s),
    pollMs: 20,
    heartbeatMs: 0,
    transport: { ...server1.transportFor("host"), log: (m) => logs.push(m) },
  });
  const joinerSub = subscribeArenaRoom({
    code: "SCRU5M",
    initialSnapshot: null,
    onSnapshot: (s) => joinerSeen.push(s),
    pollMs: 20,
    heartbeatMs: 0,
    transport: { ...server1.transportFor("joiner"), log: (m) => logs.push(m) },
  });
  await sleep(80);
  server1.join("joiner"); // v2 roster
  await sleep(80);
  const hostRoster = hostSeen[hostSeen.length - 1];
  assert.equal(hostRoster?.players.length, 2, "host sees joiner via poll");
  assert.equal(hostRoster?.version, 2);
  server1.start(); // v3 question
  await sleep(80);
  const joinerQ = joinerSeen[joinerSeen.length - 1];
  assert.equal(joinerQ?.phase, "question", "joiner advances to Q1 via poll");
  assert.equal(joinerQ?.question?.prompt, "What molecule stores energy in cells?");
  server1.answer("host"); // v4 reveal + score
  await sleep(80);
  const joinerReveal = joinerSeen[joinerSeen.length - 1];
  assert.equal(joinerReveal?.phase, "reveal", "reveal propagates via poll");
  assert.equal(
    joinerReveal?.players.find((p) => p.userId === "host")?.score,
    900,
    "leaderboard score propagates"
  );
  assert.ok(hostStatuses.includes("live"), "poll success sets live status");
  hostSub.unsubscribe();
  joinerSub.unsubscribe();
  passed += 1;
  console.log("ok - two clients sync join/start/answer via poll alone (Realtime dead)");

  // --- heartbeat alone (poll effectively off) --------------------------------
  const server2 = new FakeServer();
  server2.join("joiner");
  const hbSeen: ArenaRoomSnapshot[] = [];
  const hbSub = subscribeArenaRoom({
    code: "SCRU5M",
    initialSnapshot: server2.snapshotFor("joiner"),
    onSnapshot: (s) => hbSeen.push(s),
    pollMs: 60_000,
    heartbeatMs: 25,
    transport: { ...server2.transportFor("joiner"), log: () => undefined },
  });
  await sleep(60);
  server2.start();
  await sleep(90);
  assert.equal(
    hbSeen[hbSeen.length - 1]?.phase,
    "question",
    "heartbeat-carried snapshot advances joiner without poll"
  );
  hbSub.unsubscribe();
  passed += 1;
  console.log("ok - heartbeat alone propagates start (snapshot rides heartbeat)");

  // --- stale snapshot + loud failure + recovery ------------------------------
  const server3 = new FakeServer();
  server3.join("joiner");
  server3.start();
  server3.answer("host"); // v4 reveal
  const seen3: ArenaRoomSnapshot[] = [];
  const statuses3: string[] = [];
  const logs3: string[] = [];
  let serveStale = false;
  const transport3 = server3.transportFor("host");
  const sub3 = subscribeArenaRoom({
    code: "SCRU5M",
    initialSnapshot: server3.snapshotFor("host"),
    onSnapshot: (s) => seen3.push(s),
    onStatus: (s) => statuses3.push(s),
    pollMs: 20,
    heartbeatMs: 0,
    transport: {
      ...transport3,
      fetchState: async (code: string, since?: number) => {
        if (serveStale) {
          // Out-of-order slow response from before the game started.
          return {
            unchanged: false as const,
            snapshot: snap(1, "lobby", ["host"], "host"),
          };
        }
        return transport3.fetchState(code, since);
      },
      log: (m) => logs3.push(m),
    },
  });
  await sleep(60);
  serveStale = true;
  await sleep(80);
  assert.ok(
    seen3.every((s) => s.version >= 4),
    "stale lobby snapshot never delivered (no host bounce)"
  );
  assert.ok(logs3.some((m) => /dropping stale snapshot/.test(m)));
  serveStale = false;
  server3.failState = true;
  await sleep(80);
  assert.equal(sub3.getStatus(), "reconnecting");
  assert.ok(
    (sub3.getLastError() ?? "").includes("state poll exploded"),
    "poll failure is exposed, not silent"
  );
  assert.ok(logs3.some((m) => /state poll failed/.test(m)));
  server3.failState = false;
  await sub3.reconnect();
  assert.equal(sub3.getStatus(), "live", "reconnect recovers to live");
  assert.equal(sub3.getLastError(), null);
  sub3.unsubscribe();
  passed += 1;
  console.log("ok - stale dropped, failure loud, reconnect recovers");

  console.log(`\nw436-fixes: ${passed} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
