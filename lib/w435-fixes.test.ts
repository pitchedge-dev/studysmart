/**
 * Wave 43.5 — multiplayer sync (two-screen test, room ARENA-CGTBBA).
 *
 * Findings: joiner lobby showed "2 in", HOST lobby stayed "1 in" for
 * 65s; host reload landed on Study Hub, room gone.
 *
 * Root causes pinned here:
 * 1. Roster truth depended on postgres_changes delivery + a 10s
 *    heartbeat version check; presence sync never refetched the
 *    snapshot; polling only ran while "reconnecting" — a dropped
 *    Realtime event froze the lobby silently. Fix: always-on
 *    sinceVersion poll + presence join/leave/sync refetch.
 * 2. The room code lived only in React state. Fix: persist code
 *    (localStorage + ?section=arena&arena= URL), cold load re-opens
 *    Arena and rejoins by code (server rejoin keeps score/host);
 *    leave / dead-room errors clear both signals; stored codes expire.
 *
 * Run: tsx lib/w435-fixes.test.ts
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ACTIVE_ARENA_ROOM_KEY,
  ACTIVE_ARENA_ROOM_TTL_MS,
  arenaRoomToRestore,
  clearActiveArenaRoom,
  loadActiveArenaRoom,
  saveActiveArenaRoom,
  urlWithActiveArenaRoom,
  urlWithoutActiveArenaRoom,
} from "./arenaRoomRestore";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}
const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

const NOW = 1_700_000_000_000;

check("save/load round-trips a bare code, display form normalised", () => {
  const s = fakeStorage();
  saveActiveArenaRoom(s, "ARENA-CGTBBA", NOW);
  assert.deepEqual(loadActiveArenaRoom(s, NOW + 1000), {
    code: "CGTBBA",
    savedAtMs: NOW,
  });
});

check("invalid codes are never persisted", () => {
  const s = fakeStorage();
  saveActiveArenaRoom(s, "not-a-code!", NOW);
  assert.equal(s.map.has(ACTIVE_ARENA_ROOM_KEY), false);
  assert.equal(loadActiveArenaRoom(s, NOW), null);
});

check("stored code expires after TTL and is dropped", () => {
  const s = fakeStorage();
  saveActiveArenaRoom(s, "CGTBBA", NOW);
  assert.equal(
    loadActiveArenaRoom(s, NOW + ACTIVE_ARENA_ROOM_TTL_MS + 1),
    null
  );
  assert.equal(s.map.has(ACTIVE_ARENA_ROOM_KEY), false);
});

check("corrupt stored value is dropped, never restored", () => {
  const s = fakeStorage();
  s.setItem(ACTIVE_ARENA_ROOM_KEY, "{nope");
  assert.equal(loadActiveArenaRoom(s, NOW), null);
  assert.equal(s.map.has(ACTIVE_ARENA_ROOM_KEY), false);
});

check("clear removes the stored room (leave path)", () => {
  const s = fakeStorage();
  saveActiveArenaRoom(s, "CGTBBA", NOW);
  clearActiveArenaRoom(s);
  assert.equal(loadActiveArenaRoom(s, NOW), null);
});

check("URL mirror carries section + arena, preserves other params", () => {
  const url = urlWithActiveArenaRoom(
    "https://studysmart.example/?q=Cellular",
    "CGTBBA"
  );
  const u = new URL(url);
  assert.equal(u.searchParams.get("section"), "arena");
  assert.equal(u.searchParams.get("arena"), "ARENA-CGTBBA");
  assert.equal(u.searchParams.get("q"), "Cellular");
});

check("leave URL drops arena but keeps section=arena hub", () => {
  const url = urlWithoutActiveArenaRoom(
    "https://studysmart.example/?section=arena&arena=ARENA-CGTBBA"
  );
  const u = new URL(url);
  assert.equal(u.searchParams.get("arena"), null);
  assert.equal(u.searchParams.get("section"), "arena");
});

check("restore decision: URL link wins, stored is fallback, else null", () => {
  const stored = { code: "CGTBBA", savedAtMs: NOW };
  assert.equal(
    arenaRoomToRestore({ urlArenaParam: "ARENA-XYZ234", stored }),
    "XYZ234"
  );
  assert.equal(arenaRoomToRestore({ urlArenaParam: null, stored }), "CGTBBA");
  assert.equal(
    arenaRoomToRestore({ urlArenaParam: "junk", stored: null }),
    null
  );
});

// --- source pins: transport belt-and-suspenders ---------------------------

const client = read("lib/arenaRoomClient.ts");

check("polling is always-on, not reconnect-only", () => {
  assert.match(client, /startPolling\(\);\s*\n\s*void connect\(\);/);
  // SUBSCRIBED must not stop the poll again.
  const subscribed = client.slice(client.indexOf('"SUBSCRIBED"'));
  assert.ok(!subscribed.slice(0, 600).includes("stopPolling()"));
});

check("presence join/leave/sync all schedule a snapshot refetch", () => {
  for (const ev of ["sync", "join", "leave"]) {
    assert.ok(
      client.includes(`next.on("presence", { event: "${ev}" }, onPresenceChange)`),
      `presence ${ev} wired`
    );
  }
  const handler = client.slice(client.indexOf("const onPresenceChange"));
  assert.ok(handler.slice(0, 300).includes("scheduleRefetch()"));
});

check("postgres_changes filters unchanged (rooms by code, players by room_id)", () => {
  assert.ok(client.includes('table: "arena_live_rooms"'));
  assert.ok(client.includes("filter: `code=eq.${code}`"));
  assert.ok(client.includes('table: "arena_live_players"'));
  assert.ok(client.includes("filter: `room_id=eq.${roomId}`"));
});

// --- source pins: restore wiring ------------------------------------------

const liveRoom = read("components/ArenaLiveRoom.tsx");
const battleArena = read("components/BattleArena.tsx");
const page = read("app/page.tsx");

check("ArenaLiveRoom persists code + URL mirror while room open", () => {
  assert.ok(liveRoom.includes("saveActiveArenaRoom(window.localStorage, code"));
  assert.ok(liveRoom.includes("urlWithActiveArenaRoom(window.location.href, code)"));
});

check("leave clears persistence and the arena URL param", () => {
  const leave = liveRoom.slice(liveRoom.indexOf("async function leave()"));
  assert.ok(leave.slice(0, 700).includes("clearActiveArenaRoom"));
  assert.ok(leave.slice(0, 700).includes("urlWithoutActiveArenaRoom"));
});

check("dead-room join errors (404/409) clear stale restore state", () => {
  assert.ok(liveRoom.includes("e.status === 404 || e.status === 409"));
});

check("BattleArena restores from stored room when no ?arena= link", () => {
  assert.ok(battleArena.includes("arenaRoomToRestore({"));
  assert.ok(battleArena.includes("loadActiveArenaRoom(window.localStorage"));
});

check("home cold load opens Arena section for a restore signal", () => {
  assert.ok(page.includes("arenaRoomToRestore({"));
  assert.ok(page.includes('? "arena"'));
});

console.log(`\n${passed} checks passed`);
