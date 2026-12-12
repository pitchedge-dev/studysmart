"use client";

/**
 * Wave 43 Job D2 (+F2/F3) — the visual stage for the four Realm
 * Ideas. Renders realm state from lib/arenaRealms.ts; it owns NO
 * game logic — the integration worker feeds answers through the
 * pure reducers, plays the returned effects (sounds/messages), and
 * passes the new state back in. Optional callbacks surface the
 * vault power-up and tycoon shop buttons for the current player.
 *
 *  - Chromebook 1366×768: one compact panel, CSS transitions only,
 *    no images/heavy assets, no flash frames (width/position ease).
 *  - Reduced motion: `reducedMotion` prop wins; otherwise the OS
 *    prefers-reduced-motion setting is honoured.
 *  - F3 classroom perf: the leaderboard renders a top-10 window
 *    plus the current player's own rank (realmLeaderboardWindow),
 *    rows are React.memo components keyed by player, and player
 *    cards/tokens are windowed the same way in classroom band —
 *    a 40-player game never re-renders 40 rows per answer.
 *  - F2 formatting: any question/prompt text passed in renders
 *    through MathText (fractions, exponents, accents, symbols —
 *    never raw x^2 or \frac{1}{2} on a fast game card).
 */
import { memo, useEffect, useMemo, useState } from "react";
import {
  Cog,
  Flame,
  Gem,
  Heart,
  Shield,
  Sparkles,
  Trophy,
  Zap,
} from "lucide-react";
import {
  REALM_BY_ID,
  VAULT_GEMS_PER_CRACK,
  realmLeaderboardWindow,
  tycoonMultiplier,
  tycoonShop,
  type RealmId,
  type RealmState,
  type TycoonPurchaseEvent,
  type VaultPowerUpEvent,
} from "@/lib/arenaRealms";
import MathText from "./MathText";
import { RealmIcon } from "./ArenaRealmPicker";

export { default as RealmPicker } from "./ArenaRealmPicker";

export type ArenaRealmStagePlayer = { id: string; name: string };

const PLAYER_COLORS = [
  "#6366f1", "#f43f5e", "#059669", "#d97706", "#0891b2",
  "#db2777", "#65a30d", "#7c3aed", "#ea580c", "#0d9488",
];

function useReducedMotion(prop: boolean | undefined): boolean {
  const [osPrefers, setOsPrefers] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setOsPrefers(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setOsPrefers(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return prop ?? osPrefers;
}

const LeaderboardRow = memo(function LeaderboardRow({
  rank,
  name,
  score,
  isCurrent,
  color,
}: {
  rank: number;
  name: string;
  score: number;
  isCurrent: boolean;
  color: string;
}) {
  return (
    <li
      className={`flex items-center gap-2 rounded-lg px-2 py-1 text-sm ${
        isCurrent ? "bg-white/25 font-extrabold" : "bg-white/10"
      }`}
      aria-current={isCurrent ? "true" : undefined}
    >
      <span className="w-7 shrink-0 text-xs font-bold opacity-80">#{rank}</span>
      <span
        className="h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ background: color }}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="shrink-0 font-bold tabular-nums">{score}</span>
    </li>
  );
});

export default function ArenaRealmStage({
  realm,
  state,
  players,
  currentPlayerId,
  reducedMotion,
  prompt,
  onPowerUp,
  onPurchase,
}: {
  realm: RealmId;
  state: RealmState;
  players: ArenaRealmStagePlayer[];
  currentPlayerId?: string;
  reducedMotion?: boolean;
  /** Current question/prompt text — rendered via MathText (F2). */
  prompt?: string;
  onPowerUp?: (event: VaultPowerUpEvent) => void;
  onPurchase?: (event: TycoonPurchaseEvent) => void;
}) {
  const still = useReducedMotion(reducedMotion);
  const catalog = REALM_BY_ID[realm];
  const nameOf = useMemo(() => {
    const map = new Map(players.map((p) => [p.id, p.name]));
    return (id: string) => map.get(id) ?? "Player";
  }, [players]);
  const colorOf = (id: string) =>
    PLAYER_COLORS[Math.max(0, state.playerIds.indexOf(id)) % PLAYER_COLORS.length];

  const board = useMemo(
    () => realmLeaderboardWindow(state, currentPlayerId, 10),
    [state, currentPlayerId]
  );
  const compact = state.band === "classroom" || players.length > 6;
  // Windowed player list for cards/tokens: leaderboard order, top 10
  // + current player — same window as the leaderboard (F3).
  const visibleIds = board.rows.map((r) => r.playerId);
  const transition = still ? "none" : "all 600ms ease";

  return (
    <section
      aria-label={`${catalog.name} stage`}
      className="rounded-3xl p-4 shadow-lg"
      style={{
        background: `linear-gradient(160deg, ${catalog.theme.background}, ${catalog.theme.primary}66)`,
        color: catalog.theme.text,
      }}
    >
      <header className="flex flex-wrap items-center gap-2.5">
        <span
          className="flex h-9 w-9 items-center justify-center rounded-xl"
          style={{ background: catalog.theme.primary }}
        >
          <RealmIcon icon={catalog.icon} className="h-5 w-5 text-white" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-extrabold leading-tight">{catalog.name}</h3>
          <p className="truncate text-xs font-semibold opacity-80">{catalog.tagline}</p>
        </div>
        {state.finished && (
          <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-1 text-xs font-extrabold">
            <Trophy className="h-3.5 w-3.5" aria-hidden="true" /> Finished
          </span>
        )}
      </header>

      <p className="mt-2 rounded-xl bg-black/25 px-3 py-1.5 text-xs font-semibold">
        2D realm stage — live and solo realm games run this synced 2D
        stage so every screen matches; the 3D world plays in classic
        Realm games.
      </p>
      {prompt && (
        <p className="mt-3 rounded-xl bg-white/10 px-3 py-2 text-base font-bold leading-relaxed">
          <MathText text={prompt} />
        </p>
      )}

      <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_240px]">
        <div className="min-w-0">
          {state.realm === "crystal-vault" && (
            <div>
              <div className={`grid gap-2 ${compact ? "sm:grid-cols-2" : "sm:grid-cols-2 xl:grid-cols-3"}`}>
                {visibleIds.map((id) => {
                  const gems = state.gemsTotal[id] ?? 0;
                  const toCrack = gems % VAULT_GEMS_PER_CRACK;
                  return (
                    <div key={id} className="rounded-2xl bg-white/10 p-3" aria-label={`${nameOf(id)} vault`}>
                      <p className="flex items-center gap-1.5 text-sm font-extrabold">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorOf(id) }} aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{nameOf(id)}</span>
                        {state.shieldUp[id] && (
                          <Shield className="h-4 w-4 text-emerald-300" aria-label="Shield up" />
                        )}
                      </p>
                      <p className="mt-1 flex items-center gap-1 text-sm font-bold">
                        <Gem className="h-4 w-4" style={{ color: catalog.theme.secondary }} aria-hidden="true" />
                        {gems} gems · {state.vaultsCracked[id] ?? 0} vaults cracked
                      </p>
                      <div
                        className="mt-1.5 h-2 overflow-hidden rounded-full bg-black/30"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={VAULT_GEMS_PER_CRACK}
                        aria-valuenow={toCrack}
                        aria-label={`Progress to next vault crack for ${nameOf(id)}`}
                      >
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${(toCrack / VAULT_GEMS_PER_CRACK) * 100}%`,
                            background: catalog.theme.secondary,
                            transition,
                          }}
                        />
                      </div>
                      <p className="mt-1 flex items-center gap-1 text-xs font-semibold opacity-90">
                        <Zap className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                        {state.powerUpCharges[id] ?? 0} power-up charge
                        {(state.powerUpCharges[id] ?? 0) === 1 ? "" : "s"}
                      </p>
                    </div>
                  );
                })}
              </div>
              {state.playerIds.length === 1 && (
                <p className="mt-2 rounded-xl bg-black/25 px-3 py-2 text-sm font-bold">
                  AI vault pool: {state.aiVaultPool} points
                  {state.aiShieldUp ? " (shielded)" : ""} — earn a charge and steal from it.
                </p>
              )}
              {onPowerUp && currentPlayerId && (state.powerUpCharges[currentPlayerId] ?? 0) > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="rounded-full bg-white px-3 py-1.5 text-sm font-extrabold text-slate-900"
                    onClick={() => {
                      const target = board.rows.find((r) => r.playerId !== currentPlayerId);
                      onPowerUp({
                        playerId: currentPlayerId,
                        kind: "steal",
                        targetId: state.playerIds.length === 1 ? undefined : target?.playerId,
                      });
                    }}
                  >
                    Steal points
                  </button>
                  <button
                    type="button"
                    className="rounded-full bg-white/20 px-3 py-1.5 text-sm font-extrabold"
                    onClick={() => onPowerUp({ playerId: currentPlayerId, kind: "shield" })}
                  >
                    Raise shield
                  </button>
                </div>
              )}
            </div>
          )}

          {state.realm === "dragons-keep" && (
            <div>
              <div className="flex items-end justify-center gap-3 py-2" aria-hidden="true">
                <Flame
                  className={compact ? "h-16 w-16" : "h-24 w-24"}
                  style={{
                    color: state.enraged ? "#facc15" : catalog.theme.primary,
                    opacity: 0.35 + 0.65 * (state.bossHp / Math.max(1, state.bossMaxHp)),
                    transition,
                  }}
                />
              </div>
              <p className="flex items-center justify-center gap-1.5 text-sm font-extrabold">
                <Heart className="h-4 w-4 text-rose-300" aria-hidden="true" />
                Dragon HP {state.bossHp} / {state.bossMaxHp}
                {state.enraged && state.outcome === "fighting" && (
                  <span className="rounded-full bg-amber-400 px-2 py-0.5 text-xs font-extrabold text-amber-950">
                    Enraged — hits deal 25% more
                  </span>
                )}
              </p>
              <div
                className="mt-1.5 h-4 overflow-hidden rounded-full bg-black/40"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={state.bossMaxHp}
                aria-valuenow={state.bossHp}
                aria-label="Dragon health"
              >
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${(state.bossHp / Math.max(1, state.bossMaxHp)) * 100}%`,
                    background: `linear-gradient(90deg, ${catalog.theme.primary}, ${catalog.theme.secondary})`,
                    transition,
                  }}
                />
              </div>
              {state.outcome !== "fighting" && (
                <p className="mt-2 text-center text-base font-extrabold" role="status">
                  {state.outcome === "won"
                    ? "The dragon is defeated — raid won!"
                    : "Out of questions — the dragon survives this time."}
                </p>
              )}
              <ul className="mt-2 grid gap-1 sm:grid-cols-2" aria-label="Damage dealt by each player">
                {visibleIds.map((id) => (
                  <li key={id} className="flex items-center gap-2 rounded-lg bg-white/10 px-2 py-1 text-sm">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorOf(id) }} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate font-semibold">{nameOf(id)}</span>
                    <span className="font-bold tabular-nums">{state.damageBy[id] ?? 0} dmg</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {state.realm === "cyber-factory" && (
            <div className={`grid gap-2 ${compact ? "sm:grid-cols-2" : "sm:grid-cols-2 xl:grid-cols-3"}`}>
              {visibleIds.map((id) => {
                const level = state.generatorLevel[id] ?? 0;
                return (
                  <div key={id} className="rounded-2xl bg-white/10 p-3" aria-label={`${nameOf(id)} factory`}>
                    <p className="flex items-center gap-1.5 text-sm font-extrabold">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorOf(id) }} aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{nameOf(id)}</span>
                      <span
                        className="rounded-full px-2 py-0.5 text-xs font-extrabold text-slate-900"
                        style={{ background: catalog.theme.secondary }}
                      >
                        x{tycoonMultiplier(state, id)}
                      </span>
                    </p>
                    <p className="mt-1 text-sm font-bold tabular-nums">
                      {state.coins[id] ?? 0} coins
                    </p>
                    <p className="mt-1 flex items-center gap-1" aria-label={`${level} generators online`}>
                      {level === 0 ? (
                        <span className="text-xs font-semibold opacity-80">No generators yet</span>
                      ) : (
                        Array.from({ length: level }, (_, i) => (
                          <Cog
                            key={i}
                            className="h-5 w-5"
                            style={{ color: catalog.theme.secondary }}
                            aria-hidden="true"
                          />
                        ))
                      )}
                      {level > 0 && (
                        <span className="text-xs font-semibold opacity-90">
                          +{tycoonShop(state, id).generator.payPerQuestion}/question
                        </span>
                      )}
                    </p>
                    {onPurchase && id === currentPlayerId && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          className="rounded-full bg-white px-2.5 py-1 text-xs font-extrabold text-slate-900 disabled:opacity-50"
                          disabled={
                            tycoonShop(state, id).multiplier.cost === null ||
                            (state.coins[id] ?? 0) < (tycoonShop(state, id).multiplier.cost ?? Infinity)
                          }
                          onClick={() => onPurchase({ playerId: id, item: "multiplier" })}
                        >
                          Multiplier{" "}
                          {tycoonShop(state, id).multiplier.cost === null
                            ? "maxed"
                            : `· ${tycoonShop(state, id).multiplier.cost} coins`}
                        </button>
                        <button
                          type="button"
                          className="rounded-full bg-white/20 px-2.5 py-1 text-xs font-extrabold disabled:opacity-50"
                          disabled={
                            tycoonShop(state, id).generator.cost === null ||
                            (state.coins[id] ?? 0) < (tycoonShop(state, id).generator.cost ?? Infinity)
                          }
                          onClick={() => onPurchase({ playerId: id, item: "generator" })}
                        >
                          Generator{" "}
                          {tycoonShop(state, id).generator.cost === null
                            ? "maxed"
                            : `· ${tycoonShop(state, id).generator.cost} coins`}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {state.realm === "magma-climb" && (
            <div>
              <div
                className="relative overflow-hidden rounded-2xl bg-black/30"
                style={{ height: compact ? 240 : 320 }}
                role="img"
                aria-label={`Magma Climb track. ${visibleIds
                  .map(
                    (id) =>
                      `${nameOf(id)} is ${Math.round(((state.position[id] ?? 0) / state.trackLength) * 100)}% up`
                  )
                  .join(". ")}`}
              >
                <div
                  className="absolute inset-x-0 top-0 flex items-center justify-center gap-1 py-1 text-xs font-extrabold"
                  style={{ background: catalog.theme.primary }}
                  aria-hidden="true"
                >
                  <Sparkles className="h-3.5 w-3.5" /> Summit
                </div>
                {visibleIds.map((id, lane) => {
                  const pct = Math.min(
                    100,
                    ((state.position[id] ?? 0) / Math.max(1, state.trackLength)) * 100
                  );
                  return (
                    <div
                      key={id}
                      className="absolute flex -translate-x-1/2 flex-col items-center"
                      style={{
                        left: `${((lane + 0.5) / Math.max(1, visibleIds.length)) * 100}%`,
                        bottom: `calc(${pct}% )`,
                        transition: still ? "none" : "bottom 600ms ease",
                      }}
                      aria-hidden="true"
                    >
                      <span
                        className="flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-extrabold text-white ring-2 ring-white/70"
                        style={{ background: colorOf(id) }}
                      >
                        {nameOf(id).slice(0, 2).toUpperCase()}
                      </span>
                      {state.recovering[id] && (
                        <span className="mt-0.5 rounded-full bg-amber-400 px-1.5 text-[10px] font-extrabold text-amber-950">
                          Recovery!
                        </span>
                      )}
                    </div>
                  );
                })}
                {state.aiPosition >= 0 && (
                  <div
                    className="absolute right-2 flex flex-col items-center"
                    style={{
                      bottom: `calc(${Math.min(100, (state.aiPosition / Math.max(1, state.trackLength)) * 100)}%)`,
                      transition: still ? "none" : "bottom 600ms ease",
                    }}
                    aria-hidden="true"
                  >
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-700 text-[10px] font-extrabold text-white ring-2 ring-white/70">
                      AI
                    </span>
                  </div>
                )}
              </div>
              <p className="mt-1.5 text-xs font-semibold opacity-90">
                {state.finishOrder.length > 0
                  ? `Summit reached by ${state.finishOrder.map(nameOf).join(", ")}.`
                  : "First to the summit wins — a miss starts a recovery challenge."}
              </p>
            </div>
          )}
          {compact && board.total > visibleIds.length && (
            <p className="mt-2 text-xs font-semibold opacity-80">
              Showing the top {Math.min(10, board.total)} of {board.total} players
              {board.ownRank ? ` — you are #${board.ownRank}` : ""}.
            </p>
          )}
        </div>

        <div>
          <h4 className="text-xs font-extrabold uppercase tracking-wide opacity-80">
            Leaderboard
          </h4>
          <ol className="mt-1.5 grid gap-1" aria-label="Realm leaderboard">
            {board.rows.map((row) => (
              <LeaderboardRow
                key={row.playerId}
                rank={row.rank}
                name={nameOf(row.playerId)}
                score={row.score}
                isCurrent={row.playerId === currentPlayerId}
                color={colorOf(row.playerId)}
              />
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
