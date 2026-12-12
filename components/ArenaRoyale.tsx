"use client";

/**
 * Endless Multiplayer Royale (Wave 43 Job K) — standalone view.
 *
 * This component is deliberately dumb: it renders a RoyaleState from
 * props and reports intent through callbacks. All rules live in
 * lib/arenaRoyale.ts (pure, tested). Integration (Job D realtime +
 * Job J endless stream) owns transport and questions:
 *   - Job D holds the authoritative RoyaleState, applies
 *     answerRoyale / cheerRoyale / host controls server-side, and
 *     broadcasts snapshots; this view re-renders from each snapshot.
 *   - Job J supplies `currentQuestion` for the local player (fetched
 *     via royaleQuestionRequest: own tier, dedupe exclusions) and
 *     grades the option the player picks; onAnswer only reports the
 *     pick. A time-out is reported by the integrator as a wrong
 *     answer for that question id.
 *
 * Spectators (eliminated or late-join) get the leaderboard and Cheer
 * buttons and NO answering UI — the question panel is gated on
 * canRoyaleAnswer, the same gate the server applies.
 *
 * `smartboard` renders the projector view: black background, very
 * large high-contrast type, leaderboard + pinned join code + cheers,
 * no controls. It is the same component so the board can never drift
 * from what players see.
 */

import { useEffect, useState } from "react";
import { Copy, Crown, Eye, Heart, Play, Square, Trophy, Users } from "lucide-react";
import {
  activeRoyalePlayers,
  canRoyaleAnswer,
  recentRoyaleCheers,
  royaleDisplayCode,
  royaleLeaderboard,
  royalePlayer,
  ROYALE_CHEERS,
  ROYALE_MIN_PLAYERS,
  ROYALE_PACING_PRESETS,
  ROYALE_STARTING_HEARTS,
  type RoyaleCheer,
  type RoyaleState,
} from "@/lib/arenaRoyale";
import MathText from "./MathText";

export type ArenaRoyaleQuestion = {
  id: string;
  question: string;
  options: string[];
};

export type ArenaRoyaleProps = {
  state: RoyaleState;
  /** The local viewer's player id. On a smartboard this can be the
   *  host id (or any id); controls only show for the host, and only
   *  when not in smartboard mode. */
  meId: string;
  /** Join URL for the QR (royaleJoinUrl(origin, state)). Null hides
   *  the QR; the pinned code still shows. */
  joinUrl?: string | null;
  /** Projector view: big, high-contrast, no controls. */
  smartboard?: boolean;
  /** The local player's current question from Job J's stream. Only
   *  rendered when the local player may answer. */
  currentQuestion?: ArenaRoyaleQuestion | null;
  onAnswer?: (questionId: string, option: string) => void;
  onCheer?: (cheer: RoyaleCheer) => void;
  onStart?: () => void;
  onEnd?: () => void;
  onPacingChange?: (secondsPerQuestion: number) => void;
  onCopyCode?: () => void;
};

function Hearts({ hearts, big }: { hearts: number; big?: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-0.5"
      aria-label={`${hearts} of ${ROYALE_STARTING_HEARTS} hearts left`}
    >
      {Array.from({ length: ROYALE_STARTING_HEARTS }, (_, i) => (
        <Heart
          key={i}
          className={big ? "h-7 w-7" : "h-4 w-4"}
          fill={i < hearts ? "#e11d48" : "none"}
          color={i < hearts ? "#e11d48" : "#94a3b8"}
          aria-hidden
        />
      ))}
    </span>
  );
}

export function ArenaRoyale({
  state,
  meId,
  joinUrl,
  smartboard = false,
  currentQuestion,
  onAnswer,
  onCheer,
  onStart,
  onEnd,
  onPacingChange,
  onCopyCode,
}: ArenaRoyaleProps) {
  const me = royalePlayer(state, meId);
  const isHost = meId === state.hostId;
  const iCanAnswer = canRoyaleAnswer(state, meId);
  const iAmSpectator = me?.role === "spectator";
  const board = royaleLeaderboard(state);
  const cheers = recentRoyaleCheers(state);
  const aliveCount = activeRoyalePlayers(state).length;
  const champion = state.championId ? royalePlayer(state, state.championId) : null;

  // QR drawn client-side from the join URL with the qrcode package —
  // the same approach as the existing lobby QR; no third-party QR
  // service. A failure just leaves no QR image; the code still shows.
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!joinUrl) {
      setQrDataUrl(null);
      return;
    }
    (async () => {
      try {
        const QRCode = (await import("qrcode")).default;
        const url = await QRCode.toDataURL(joinUrl, {
          width: smartboard ? 320 : 200,
          margin: 1,
        });
        if (!cancelled) setQrDataUrl(url);
      } catch {
        if (!cancelled) setQrDataUrl(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [joinUrl, smartboard]);

  // Local tap guard so a double-tap does not burn the server-side
  // cheer budget; the real rate limit is in lib/arenaRoyale.ts.
  const [cheerCooling, setCheerCooling] = useState(false);
  function handleCheer(cheer: RoyaleCheer) {
    if (cheerCooling || !onCheer) return;
    setCheerCooling(true);
    onCheer(cheer);
    window.setTimeout(() => setCheerCooling(false), 600);
  }

  const shell = smartboard
    ? "min-h-full bg-black p-8 text-white"
    : "rounded-3xl border border-slate-200 bg-white p-5 text-slate-900 shadow-sm";
  const muted = smartboard ? "text-slate-300" : "text-slate-500";
  const rowBase = smartboard
    ? "flex items-center gap-4 rounded-2xl border-2 px-5 py-3 text-3xl font-bold"
    : "flex items-center gap-3 rounded-2xl border px-4 py-2.5";

  return (
    <section className={shell} aria-label="Endless Multiplayer Royale">
      {/* Pinned join code + QR: visible in the lobby, during play,
          and on the champion screen, so late joiners (spectators)
          can always find their way in. */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className={smartboard ? "text-5xl font-black" : "text-2xl font-black"}>
            Endless Royale
          </h2>
          <p className={`${muted} ${smartboard ? "mt-2 text-2xl" : "mt-1 text-sm"}`}>
            {state.phase === "lobby" &&
              "3 Hearts each. Last one standing is the Final Champion."}
            {state.phase === "live" &&
              `${aliveCount} still standing · ${state.secondsPerQuestion}s per question`}
            {state.phase === "finished" && "The Royale is over."}
          </p>
          <div
            className={`mt-3 inline-flex items-center gap-3 rounded-2xl ${
              smartboard
                ? "border-4 border-amber-300 bg-slate-900 px-6 py-3"
                : "border border-amber-300 bg-amber-50 px-4 py-2"
            }`}
          >
            <span className={smartboard ? "text-2xl font-bold" : "text-sm font-semibold"}>
              Join code
            </span>
            <span
              className={`font-mono font-black tracking-[0.2em] ${
                smartboard ? "text-6xl text-amber-300" : "text-3xl text-amber-700"
              }`}
            >
              {royaleDisplayCode(state.joinCode)}
            </span>
            {!smartboard && onCopyCode && (
              <button
                type="button"
                onClick={onCopyCode}
                className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-sm font-semibold text-slate-700 shadow-sm"
              >
                <Copy className="h-4 w-4" aria-hidden /> Copy
              </button>
            )}
          </div>
          {state.phase === "live" && (
            <p className={`${muted} mt-2 ${smartboard ? "text-xl" : "text-xs"}`}>
              Joining now? You will spectate and cheer — players are already in.
            </p>
          )}
        </div>
        {qrDataUrl && state.phase !== "finished" && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={qrDataUrl}
            alt={`QR code to join Royale ${royaleDisplayCode(state.joinCode)}`}
            className={smartboard ? "h-56 w-56 rounded-2xl bg-white p-2" : "h-32 w-32 rounded-2xl border"}
          />
        )}
      </div>

      {/* Final Champion */}
      {state.phase === "finished" && champion && (
        <div
          className={`mt-6 rounded-3xl text-center ${
            smartboard
              ? "border-4 border-amber-300 bg-slate-900 px-8 py-10"
              : "border border-amber-300 bg-amber-50 px-6 py-8"
          }`}
        >
          <Crown
            className={`mx-auto ${smartboard ? "h-20 w-20" : "h-12 w-12"}`}
            color="#f59e0b"
            fill="#f59e0b"
            aria-hidden
          />
          <p className={`${muted} mt-2 font-bold uppercase tracking-widest ${smartboard ? "text-2xl" : "text-xs"}`}>
            Final Champion
          </p>
          <p className={smartboard ? "text-7xl font-black text-amber-300" : "text-4xl font-black text-amber-700"}>
            {champion.name}
          </p>
          <p className={`${muted} mt-2 ${smartboard ? "text-2xl" : "text-sm"}`}>
            {champion.score} points · {champion.correct} correct
            {state.championReason === "simultaneous-elimination" &&
              " · won the simultaneous-elimination tie-break"}
            {state.championReason === "host-ended" && " · host ended the game"}
          </p>
        </div>
      )}
      {state.phase === "finished" && !champion && (
        <p className={`${muted} mt-6 ${smartboard ? "text-3xl" : "text-sm"}`}>
          This Royale ended before it started — no champion.
        </p>
      )}

      {/* Lobby roster + host start */}
      {state.phase === "lobby" && (
        <div className="mt-6">
          <p className={`inline-flex items-center gap-2 font-bold ${smartboard ? "text-3xl" : "text-base"}`}>
            <Users className={smartboard ? "h-8 w-8" : "h-5 w-5"} aria-hidden />
            {board.filter((r) => !r.lateJoin).length} in the lobby
          </p>
          {!smartboard && isHost && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onStart}
                disabled={aliveCount < ROYALE_MIN_PLAYERS}
                className="inline-flex items-center gap-2 rounded-full bg-rose-600 px-5 py-2.5 font-bold text-white disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                <Play className="h-5 w-5" aria-hidden /> Start Royale
              </button>
              {aliveCount < ROYALE_MIN_PLAYERS && (
                <span className="text-sm text-slate-500">
                  You are the only player so far — a Royale needs at least{" "}
                  {ROYALE_MIN_PLAYERS} players to start. Share the code or QR
                  above; Start unlocks as soon as someone joins. Playing
                  alone? Use solo vs AI instead.
                </span>
              )}
            </div>
          )}
          {!smartboard && !isHost && (
            <p className="mt-4 text-sm text-slate-500">
              Waiting for the host to start… The host can start once at
              least {ROYALE_MIN_PLAYERS} players are in the lobby.
            </p>
          )}
        </div>
      )}

      {/* Host controls during play: pacing + end. Host only, never on
          the smartboard. */}
      {!smartboard && isHost && state.phase !== "finished" && (
        <div className="mt-5 flex flex-wrap items-center gap-2" aria-label="Host controls">
          <span className="text-sm font-semibold text-slate-500">Pacing:</span>
          {ROYALE_PACING_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onPacingChange?.(preset.secondsPerQuestion)}
              className={`rounded-full px-3 py-1 text-sm font-semibold ${
                state.secondsPerQuestion === preset.secondsPerQuestion
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-700"
              }`}
            >
              {preset.label} · {preset.secondsPerQuestion}s
            </button>
          ))}
          {state.phase === "live" && (
            <button
              type="button"
              onClick={onEnd}
              className="ml-auto inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-rose-700"
            >
              <Square className="h-4 w-4" aria-hidden /> End game
            </button>
          )}
        </div>
      )}

      {/* Question panel — answering players only. Spectators never
          see options, so there is nothing to tap and nothing to leak. */}
      {!smartboard && state.phase === "live" && iCanAnswer && currentQuestion && (
        <div className="mt-6 rounded-3xl border border-slate-200 bg-slate-50 p-5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-bold uppercase tracking-widest text-slate-500">
              {me ? `${me.correct} correct · streak ${me.streak}` : ""}
            </p>
            {me && <Hearts hearts={me.hearts} />}
          </div>
          <p className="mt-3 text-xl font-bold">
            <MathText text={currentQuestion.question} />
          </p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {currentQuestion.options.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => onAnswer?.(currentQuestion.id, option)}
                className="rounded-2xl border border-slate-300 bg-white px-4 py-3 text-left font-semibold hover:border-rose-400"
              >
                <MathText text={option} />
              </button>
            ))}
          </div>
        </div>
      )}
      {!smartboard && state.phase === "live" && iCanAnswer && !currentQuestion && (
        <p className="mt-6 text-sm text-slate-500">Next question coming up…</p>
      )}

      {/* Spectator view: watch + cheer, no answering. */}
      {!smartboard && state.phase === "live" && iAmSpectator && (
        <div className="mt-6 rounded-3xl border border-violet-200 bg-violet-50 p-5">
          <p className="inline-flex items-center gap-2 font-black text-violet-900">
            <Eye className="h-5 w-5" aria-hidden />
            {me?.eliminatedAtSeq !== null && me?.eliminatedAtSeq !== undefined
              ? "You're out — spectating"
              : "You're spectating"}
          </p>
          <p className="mt-1 text-sm text-violet-800">
            Watch the leaderboard and cheer for the players still standing.
          </p>
          <div className="mt-3 flex gap-2" aria-label="Cheer reactions">
            {ROYALE_CHEERS.map((cheer) => (
              <button
                key={cheer}
                type="button"
                disabled={cheerCooling}
                onClick={() => handleCheer(cheer)}
                className="rounded-full bg-white px-4 py-2 text-2xl shadow-sm disabled:opacity-50"
                aria-label={`Cheer ${cheer}`}
              >
                {cheer}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Leaderboard — same order everywhere; smartboard just makes
          it projector-sized and high-contrast. */}
      <ol className={`mt-6 grid ${smartboard ? "gap-3" : "gap-2"}`} aria-label="Royale leaderboard">
        {board.map((row) => (
          <li
            key={row.playerId}
            className={`${rowBase} ${
              row.isChampion
                ? smartboard
                  ? "border-amber-300 bg-slate-900 text-amber-300"
                  : "border-amber-300 bg-amber-50"
                : row.eliminated || row.lateJoin
                  ? smartboard
                    ? "border-slate-700 bg-slate-950 text-slate-400"
                    : "border-slate-200 bg-slate-50 text-slate-500"
                  : smartboard
                    ? "border-slate-600 bg-slate-900 text-white"
                    : "border-slate-200 bg-white"
            } ${row.playerId === meId && !smartboard ? "ring-2 ring-rose-400" : ""}`}
          >
            <span className={smartboard ? "w-16 font-black" : "w-8 font-black"}>
              {row.placement}.
            </span>
            <span className="min-w-0 flex-1 truncate font-bold">
              {row.name}
              {row.isChampion && (
                <Trophy className="ml-2 inline h-5 w-5" color="#f59e0b" aria-hidden />
              )}
              {!row.connected && (
                <span className={`${muted} ml-2 font-normal ${smartboard ? "text-xl" : "text-xs"}`}>
                  reconnecting…
                </span>
              )}
            </span>
            {row.lateJoin ? (
              <span className={smartboard ? "text-2xl" : "text-xs font-semibold"}>spectating</span>
            ) : row.eliminated ? (
              <span className={smartboard ? "text-2xl" : "text-xs font-semibold"}>eliminated</span>
            ) : (
              <Hearts hearts={row.hearts} big={smartboard} />
            )}
            <span className={muted + (smartboard ? " text-2xl" : " text-xs")}>
              {row.tier.name}
              {row.tier.step >= 3 ? ` Lv${row.tier.level}` : ""}
            </span>
            <span className={`font-black tabular-nums ${smartboard ? "text-4xl" : ""}`}>
              {row.score}
            </span>
          </li>
        ))}
      </ol>

      {/* Cheer feed */}
      {cheers.length > 0 && (
        <div
          className={`mt-5 flex flex-wrap gap-2 ${smartboard ? "text-3xl" : "text-base"}`}
          aria-label="Recent cheers"
        >
          {cheers.map((c) => (
            <span
              key={c.seq}
              className={`rounded-full ${smartboard ? "bg-slate-900 px-4 py-1" : "bg-violet-50 px-3 py-1 text-sm"}`}
            >
              {c.cheer} {c.name}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
