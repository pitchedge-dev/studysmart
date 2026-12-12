# Battle Arena live rooms — contract + preview re-test script (Wave 43 D1/F1/F3)

Server-authoritative real-time sync core. UI integration (BattleArena)
builds on this contract; realm mechanics (D2) plug into the answer event
+ opaque `realmState`.

## Files

- `lib/arenaRoom.ts` — pure core (types, state machine, timers, scoring,
  idempotent answers, leaderboard, resync merge, host migration, code
  format/parse, band pacing/layout/teams, question validation, key strip).
- `lib/arenaRoomServer.ts` — all DB logic (service role), snapshot builder.
- `lib/arenaRoomClient.ts` — fetch wrappers + `subscribeArenaRoom()`.
- `app/api/arena-room/{create,join,state,action,answer,heartbeat,leave}/route.ts`
- `supabase/migrations/0064_arena_live_rooms.sql` — **apply live before
  re-test** (SQL editor, after 0063; idempotent). Until applied every
  endpoint answers `503 { needsMigration: true }`. Also requires
  `SUPABASE_SERVICE_ROLE_KEY` in the deployment env, else
  `503 { needsServiceRole: true }`.

## Contract

Auth: signed-in only. `Authorization: Bearer <token>` header or body
`accessToken`. Errors: `{ error: string, ...flags }` with HTTP status.

| Endpoint | Body / query | Returns |
|---|---|---|
| POST create | `{band, realm, questions[10–100], displayName?, settings?}` — questions `{prompt,choices,correctIndex}` or generation shape `{question,options,correctAnswer}` | `{snapshot}` (code in `snapshot.code`, display `snapshot.displayCode` = `ARENA-XXXXXX`) |
| POST join | `{code, displayName?}` — code parse forgiving (`arena-abc234`, spaces, case) | `{snapshot, rejoined, lateJoin}` |
| GET state | `?code=&sinceVersion=` member-only | `{unchanged:false, snapshot}` or `{unchanged:true, version, serverNowMs}` |
| POST action | `{code, action}` — `start`/`advance`/`finish`/`realm-state` host-only; `sync` any member. realm-state: `{realmState, expectedVersion}` | `{snapshot, advanced}` |
| POST answer | `{code, questionIndex, choiceIndex}` idempotent | `{event:{questionIndex,choiceIndex,correct,points,streak,speedMs}, duplicate, snapshot}` |
| POST heartbeat | `{code}` (~10s cadence) | `{serverNowMs, version, phase, hostId, isHost}` |
| POST leave | `{code}` — row kept, rejoin restores everything | `{ok, hostId}` |

Snapshot (`ArenaRoomSnapshot` in lib/arenaRoom.ts): `code, displayCode,
roomId, hostId, band, realm, phase, questionIndex, questionCount,
phaseStartedAtMs, phaseEndsAtMs, serverNowMs, version, settings, pacing,
question (key-stripped until reveal), players[], leaderboard[],
answeredThisQuestion, own{score,streak,correctCount,answeredCount,isHost,
currentAnswer}, realmState`. Phases: `lobby → countdown → question →
reveal → leaderboard → countdown(next) … → finished`. Bands:
`solo|duo|group|classroom` (caps 1/2/6/60, pacing in `snapshot.pacing`).
Realms: `crystal-vault|dragons-keep|cyber-factory|magma-climb`.

Client: `createArenaRoom / joinArenaRoom / fetchArenaRoomState /
arenaRoomAction / submitArenaAnswer / heartbeatArenaRoom / leaveArenaRoom`
+ `subscribeArenaRoom({code, initialSnapshot, onSnapshot, onStatus,
onPresence, getPendingAnswer, onPendingReconciled})` →
`{unsubscribe, resync, getSnapshot, getStatus, getClockOffsetMs}`.
Status: `live | reconnecting | unavailable` — never silently frozen;
polling fallback runs while reconnecting. Countdowns:
`remainingMs({phaseEndsAtMs, clientNowMs: Date.now(), offsetMs:
getArenaClockOffsetMs()})` from lib/arenaRoom.ts.

Realm hook (D2): server never interprets `realmState`/`players[].realm`.
Host replaces room realm state via `action=realm-state` with
`expectedVersion` (409 on conflict). Answer responses carry the scored
event so realm state can derive server-side at integration.

## Scaling (F3, 30+ classroom)

- Snapshot is O(players), fixed-size rows, current question only, **no
  answer history** — a 40-student snapshot is a few KB.
- `version` bumps on every room mutation; `sinceVersion` unchanged reply
  is ~60 bytes. Realtime row events trigger a **coalesced** refetch
  (≥750ms apart, trailing edge), so 40 answers/sec ≈ 1 fetch/client.
- Heartbeat 10s, returns no snapshot; client refetches only when
  `version` moves. Questions/answers tables are not in the realtime
  publication (keys + per-answer traffic stay server-side).
- Phase transitions are version-guarded: N simultaneous syncs = 1 write.

## Preview re-test script (after 0064 applied + service key present)

Two signed-in accounts (A host, B player), two browsers/devices.

1. A creates group room, 10 questions → code shows `ARENA-XXXXXX`;
   response JSON contains **no** `correctIndex` anywhere.
2. B joins typing `arena-xxxxxx` lowercase → both see lobby roster live
   (no manual refresh). B joins again with a profane nickname → 422.
3. A starts → both countdown in sync; question appears on both with the
   same remaining time (±1s) even if one device clock is wrong.
4. Both answer → reveal fires early (all answered) with correctIndex
   now present; scores match server points; leaderboard order same on both.
5. B double-submits an answer (double-tap / resend) → `duplicate:true`,
   score unchanged.
6. **F1 late join:** C joins mid-question via the pinned code → lands on
   the current question, score 0, can answer it.
7. **F1 Wi-Fi flicker / score preservation:** B answers, note B's score;
   B goes offline 30s (airplane mode), game advances; B reconnects →
   rejoins automatically (status `reconnecting` → `live`), **same score
   and streak, current question shown, own answered-state intact** —
   never kicked home, never reset. Repeat with B closing/reopening the
   tab and rejoining by code → `rejoined:true`, score identical.
8. Host disconnect: A closes tab mid-question → within ~15s+heartbeat,
   hosting migrates to earliest-joined connected player; phases keep
   advancing on timer via other members' sync; new host can advance.
9. Let a question timer expire with nobody answering → reveal →
   leaderboard → next countdown automatically on all devices.
10. Play to the end (or host finish) → `finished`, final leaderboard
    identical everywhere; existing member rejoining sees results;
    brand-new join to finished room → 409.
11. Classroom smoke (if feasible): band=classroom, several joiners;
    state payload stays small; `GET state?sinceVersion=<current>`
    returns the unchanged stub.
12. Signed-out calls → 401. Non-member state call → 403. Non-host
    start/advance → 403.

## Honest limits

- Max players untested beyond small groups; classroom cap 60 is a
  design bound, not a load-tested number. Free-tier realtime/DB limits
  apply.
- Host migration needs a surviving member's heartbeat/sync/state call to
  trigger (no cron); a room with everyone gone is dormant, not dead —
  it resumes on the next join/sync.
- Answer insert + player score update are two writes; a crash between
  them records the answer without the points (duplicate resend returns
  the recorded event). No observed path; documented, not hidden.
- Solo band is a 1-player room (sync core reuse); solo realm modes may
  prefer local play at integration.
