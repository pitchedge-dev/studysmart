# Arena game spec — Job S lock, D1/D3 integration contract

## Root cause (pre-Wave-43)
Concepts were free text (no id/blueprint) → route silently ignored an invalid
`chosenConcept` and built generic from topic → system prompt said "first decide
the game type" → response echoed no concept → 3D theme keyword-guessed
(default adventure) → mechanic never changed (same tile board, generic
Freeze/50/50 labels injected by `conceptGameInstruction`).

## One path
Brainstorm (`step=concepts`, blueprint required) → picker click locks blueprint
(`lockConceptSelection`, lib/arenaConcepts.ts) → `step=full` with
`chosenConcept` + `selectedIdeaId` (invalid/mismatch = 400, no generic
fallback) → route builds strict `BattleArenaGameSpec` (lib/arenaGameSpec.ts)
→ client `assertArenaLaunch` gate (ideaId + exact 10–100) → scene assembler
(lib/arenaSceneAssembler.ts) → ArenaWorld3D / ArenaRealm 2D fallback.

## Job D unification
D2 realms are specs, not a parallel system: crystal-vault =
cyber_vault/mystery_chest_heist, dragons-keep = fantasy_castle/boss_hp_raid
(tower_defense_waves = its defence variant), cyber-factory =
neon_city/factory_tycoon_upgrades, magma-climb =
volcano_island/vertical_race_climb. Adapter: `realmIdForSpec` /
`specForRealm` / `REALM_SPEC_MAP` in lib/arenaGameSpec.ts. D2 math keys off
`mechanicType`; spec-level effect helpers (chest/boss/tower/factory/climb)
are the contract D2 state machines must agree with — do not duplicate.

## BattleArena hook points for D3 (line refs at Job S commit)
- `components/BattleArena.tsx:463` `gameSpec` state — mechanic/HUD source.
- `:1724` `chooseConcept` — blueprint lock; D3 party-size step hooks before
  `runFullGame` here.
- `:1869` launch gate in `runFullGame` — D1: host broadcasts
  `makeSpecBroadcast(spec, count)` after this passes; clients run
  `validateSpecBroadcast` + same gate. Late join: `makeLateJoinPayload`.
- `:5291`-ish ArenaWorld3D / ArenaRealm mounts receive `gameSpec` — D3 wires
  mechanic action state (chest pick, turret, conveyor, climb, boss HP) from
  lib/arenaGameSpec effect helpers + `deriveArenaHud`; pause button in
  ArenaWorld3D must hook the per-question timer here.
- Saved games: `gameSpec` is on GameData but `saveGameToAccount` persistence
  of the spec column is D3/DB work — until then a reloaded saved game is
  classic (no spec), never a guessed spec.

## Perf
Assembler measured ~0.007ms/call (100q/40 players, tsx). Draw calls are an
estimate (instanced prop kinds): ≤ ~53 at 40 players vs 80 budget. Pixel
ratio cap 1.5, three.js lazy via next/dynamic, FPS-guard ladder in scene
config (shadows→particles→pixel-ratio, hysteresis 120 frames). Real
Chromebook fps is a preview measurement, not claimed here.
