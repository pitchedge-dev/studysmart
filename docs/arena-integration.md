# Battle Arena integration — Wave 43 D3 + K + S + F

Wires the D1 live rooms, D2 realms, S game spec, K Royale, J endless
stream, and T preload/FPS into `components/BattleArena.tsx` via one
new component file, `components/ArenaLiveRoom.tsx`, plus the pure
glue core `lib/arenaIntegration.ts` (tests:
`lib/arenaIntegration.test.ts`).

## Creation flow (one clear step, before generation)

Turn Into Battle Arena (guide export), Generate Guide Game, Build a
game realm, and Choose your game mode all open the same flow:

1. **How many people are playing?** Solo (AI Boss / Speed Run), Duo
   (Relay / Duel), Small Group 3–6, Full Classroom 7–40+. This
   replaces the old 1/2/3/4 ask (`PLAYER_COUNT_OPTIONS` is no longer
   rendered; the lib helper stays for classic code). Band maps to
   classic mode (1 Player / 2 Player Local / Multiplayer), relay and
   boss flags, `REALM_PACING` seconds, and room `bandPacing`
   leaderboard layout (duo head-to-head, classroom compact
   multi-column). Speed Run tightens the solo clock by 5s.
2. **Question count 10–100** (realm/live flow only; classic modes
   keep their 1–100 picker).
3. **Realm picker OR brainstorm.** Realm choice builds a strict spec
   via `specForRealm` (flavour derived from the realm's real
   mechanics + game title) and must pass `assertArenaLaunch`
   (ideaId + exact count) before launch. Brainstorm locks the picked
   blueprint (existing S path); its spec's mechanic maps back to a
   realm via `realmIdForSpec`. A gate failure blocks launch with a
   plain error — never a generic substitute.

Classic direct paths (Build classic game, 60-Second Blitz, Spot the
Lie, Browse game ideas, saved games, all play modes) are untouched.

## Landing + lobby

- Top of the Arena hub: **Enter Battle Code + Scan QR**
  (`QrCodeScanner`), nickname with the existing profanity filter
  (`checkNameAllowed` client-side; the room server re-checks and
  422s). Join is code → nickname → lobby, mid-game included.
- Join links are `/?arena=ARENA-XXXXXX` (QR + Copy Join Link); the
  legacy `?join=` lobby link is unchanged.
- Lobby: large sticky `ARENA-XXXXXX` banner + QR + Copy Code + Copy
  Join Link, live roster with presence dots, host Start, and honest
  realm preload progress (`arenaPreloadSteps` real steps: QR lib,
  3D world chunk, scene assembly, LRU cache put, first frame;
  failure says the 2D stage will play).
- In game the code banner stays pinned (sticky) so late joiners can
  always enter.

## Live multiplayer

Host creates the room from generated questions (keys server-side,
never in snapshots or the envelope), players join by code, presence
lobby, host start, synced countdown/question from server timestamps
+ clock offset (`remainingMs` + `getArenaClockOffsetMs`), idempotent
answers, reveal, band-shaped leaderboard. Connection status is
always visible (live / reconnecting — score safe / unavailable) with
a Retry; `subscribeArenaRoom` resync preserves score, streak, and
own answered-state across Wi-Fi flickers and tab reopens.

Realm state is host-authoritative in the room's opaque `realmState`
envelope (`lib/arenaIntegration.ts`): each player's answer event
returns in their own answer response; non-hosts broadcast it to the
host (Supabase broadcast channel `arena-live-events:<code>`); the
host applies `applyRealmAnswer` (deduped by player+question),
ticks tycoon generators, and syncs via the version-checked
`realm-state` action (409 → refetch → resend). Power-up
(steal/shield) and tycoon purchase buttons send requests the host
validates through the D2 reducers — a client cannot spend someone
else's charge/coins, and request ids apply at most once. If a
broadcast is missed, reveal reconciliation books the missing events
from leaderboard score deltas (points > 0 = correct; speed estimated
from the speed bonus). Late joiners enter realm state fresh (shared
boss HP / track length do not rescale mid-game). Solo band plays
the realm locally with stage, mechanics, and a pause button that
actually freezes the timer. Duo Relay shows the combined team
score; both players still answer every question (server rule).

## Royale (K)

- Hub card: **Create Royale room** (topic → 30 generated questions →
  classroom-band room; K state in the envelope, host-authoritative
  exactly like realm state; hearts/elimination/spectator/cheer via
  `answerRoyale`/`cheerRoyale`, smartboard toggle, pinned code +
  QR from `ArenaRoyale`). Late joiners spectate and cheer.
- **Solo vs AI**: labelled AI opponents at a deterministic seeded
  pace; my questions stream from the Job J endless route
  (`/api/infinite-practice`, deduped via `acceptBatch`), tier rises
  with correct count. Smartboard toggle included.

## F2 / S / T details

- `MathText` wraps question/options/correct-answer/explanation in
  `ArenaQuestionPanel`, BattleArena template preview, overtime, and
  main card, the live-room question card, solo realm, and
  `ArenaRoyale`.
- Spec persists on the saved game (`gameSpec` on the game object →
  saved row → restored on load; never guessed).
- 3D stage pause button freezes the per-question timer
  (`onPausedChange` → timer interval guard; unmount unpauses).
- Lobby preload uses the T LRU cache + honest progress (above);
  FPS guard was already hooked in `ArenaWorld3D`.

## Honest limits

- Live rooms need migration 0064 applied + `SUPABASE_SERVICE_ROLE_KEY`
  (see `docs/arena-live-rooms-retest.md`); until then room creation
  shows the plain not-switched-on message and classic/solo play on.
- Realm/Royale sync depends on the host tab being alive to apply
  events; host migration (D1) moves room hosting, and the new host
  adopts the last synced envelope. A missed broadcast is reconciled
  at reveal, but realm effects can lag until reveal in that case.
- Royale rooms run a finite generated set (30 questions), not a
  truly endless per-player stream — per-player endless questions
  exist only in solo-vs-AI (Job J stream). If nobody is eliminated
  by the last question, the host ends the game and the K tie-break
  names the champion.
- Royale pacing buttons update K state; the room question timer is
  fixed at room creation.
- Classroom cap 60 / 40+ rendering is a design bound, not
  load-tested (D1 limit stands).

## Preview script — 2-browser sync (after 0064 + service key)

Two signed-in accounts (A host, B player), two browsers/devices.

1. A: Battle Arena → **Choose your game mode** → Small Group →
   10 questions → Crystal Vault Heist → Build. Game generates, live
   room opens, sticky banner shows `ARENA-XXXXXX` + QR; preload bar
   reaches "Realm ready" (or the honest 2D note).
2. B: top of Arena → type the code lowercase (`arena-xxxxxx`) +
   nickname → Join battle. Both lobbies show both players live, no
   refresh. B rejoins with a profane nickname → plain refusal.
3. A: Start game. Both countdowns agree (±1s); same question, same
   remaining time even with one device clock set wrong.
4. Both answer (one right, one wrong) → reveal fires when both are
   in; correct answer + explanation show; scores match; vault stage
   shows gems/streaks identically on both screens.
5. B double-taps an answer → score unchanged (idempotent).
6. Build a streak of 3 on B → power-up charge appears; B taps
   Steal/Shield on the stage → host validates, both stages update.
7. Mid-question, C (third account or B in a private window) joins
   via the pinned code → lands on the current question, score 0,
   can answer it; realm stage includes C after the next sync.
8. B: airplane mode 30s while A advances → B shows "Reconnecting —
   your score is safe", then resyncs to the current question with
   score/streak/answered-state intact. Close/reopen B's tab and
   rejoin by code → same score.
9. Let a timer expire unanswered → reveal → leaderboard → next
   countdown on both. Finish (or host End game) → identical final
   leaderboard; new join to the finished room is refused plainly.
10. Solo: creation flow → Solo AI Boss → 10 → Dragon's Keep. Local
    game, boss HP drops per correct answer, Pause freezes the
    timer chip and blocks answering until Resume.
11. Royale room: hub card → topic → Create Royale room; B joins by
    code; A starts; B misses 3 → B spectates with cheer buttons,
    cheers appear on A's screen; smartboard toggle renders the
    projector view. Solo vs AI: endless questions, AI hearts drop,
    champion screen at the end.
12. Classroom smoke: Full Classroom band, several joiners;
    leaderboard renders compact multi-column (top 10 + own row).
