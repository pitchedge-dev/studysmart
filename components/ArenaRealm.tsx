"use client";

import { useCallback, useRef } from "react";
import {
  Flag,
  Flame,
  Heart,
  Shield,
  Snowflake,
  Sparkles,
  Timer,
} from "lucide-react";
import {
  powerUpTileKind,
  realmTileForCorrectCount,
  type ArenaConcept,
  type ArenaPowerUpKind,
} from "@/lib/arenaConcepts";
import ArenaQuestionPanel from "./ArenaQuestionPanel";
import { powerUpLabelFor, type BattleArenaGameSpec } from "@/lib/arenaGameSpec";

/**
 * The Arena Realm (Wave 9, item 4): the full world built for the
 * concept the student picked.
 *
 * This is the 2-D realm: an animated serpentine board world — one
 * tile per question, plus START — where every player's avatar token
 * advances one tile per correct answer, power-up tiles grant real
 * power-ups, the current question's tile glows, and the study
 * questions themselves drive every move. Since Wave 17 it is also
 * the honest FALLBACK: when the browser has no WebGL, BattleArena
 * shows this realm instead of the 3D world and labels it as the 2D
 * fallback on screen — never pretending it is 3D. The questions
 * come from the generated game (the existing generation path,
 * grounded in the study material) — never invented here.
 *
 * Multiplayer: the realm is turn-based on the shared device, the
 * same as the Arena's trivia — each player's token is their own
 * colour, the turn banner names whose turn it is, and in a lobby
 * the room's players are the tokens. Two-player works the same as
 * four-player: one token per player, no player cap in the board.
 */

export type ArenaRealmQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
  points: number;
};

/** Token colours, one per player (up to 4 local players). */
const PLAYER_COLORS = ["#6366f1", "#f43f5e", "#059669", "#d97706"];

/** Tiles per board row — the path snakes back and forth. */
const TILES_PER_ROW = 6;

const POWER_UP_LABELS: Record<ArenaPowerUpKind, string> = {
  freeze: "Freeze Opponent's Timer 3s",
  fifty: "50/50",
  shield: "Double Points Shield",
};

function powerUpTileIcon(kind: ArenaPowerUpKind) {
  if (kind === "shield")
    return <Shield className="h-3.5 w-3.5 text-emerald-600" />;
  if (kind === "freeze")
    return <Snowflake className="h-3.5 w-3.5 text-sky-600" />;
  return (
    <span className="text-[10px] font-extrabold text-violet-700">50/50</span>
  );
}

export default function ArenaRealm({
  concept,
  gameSpec = null,
  questions,
  current,
  turn,
  playerLabels,
  scores,
  correctCounts,
  lives,
  streaks,
  powerUps,
  shieldActive,
  removedOptions,
  selected,
  timedOut,
  timeLeft,
  timedSeconds,
  lastAward,
  relayActive,
  relayHandoff,
  relayNextName,
  isLastQuestion,
  onPick,
  onNext,
  onUsePowerUp,
  onAskTutor,
  /** Wave 26 Job B — fired with the question panel's node on
   *  mount (and null on unmount): BattleArena holds the
   *  per-question timer until the panel is actually displayed —
   *  the 2D fallback used to start the timer with no panel check
   *  at all. */
  onQuestionPanelReady,
}: {
  /** The concept this realm was built for (null = a plain game opened
   *  in the realm from the play-mode toggle). */
  concept: ArenaConcept | null;
  /** Wave 43 Job S locked spec: labels/currency derive from flavour. */
  gameSpec?: BattleArenaGameSpec | null;
  /** The generated game's questions — the realm plays through them
   *  in order, one tile per question. */
  questions: ArenaRealmQuestion[];
  /** Index of the question on screen. */
  current: number;
  /** Index of the player whose turn it is. */
  turn: number;
  /** One label per player (relay roster names, or "Player 1"…). */
  playerLabels: string[];
  scores: number[];
  /** Correct-answer count per player — each token's tile. */
  correctCounts: number[];
  lives: number;
  streaks: number[];
  powerUps: ArenaPowerUpKind[];
  shieldActive: boolean;
  removedOptions: string[];
  selected: string | null;
  timedOut: boolean;
  timeLeft: number | null;
  timedSeconds?: number;
  lastAward: {
    base: number;
    speed: number;
    combo: number;
    total: number;
  } | null;
  relayActive: boolean;
  relayHandoff: string | null;
  relayNextName: string | null;
  isLastQuestion: boolean;
  onPick: (option: string) => void;
  onNext: () => void;
  onUsePowerUp: (kind: ArenaPowerUpKind) => void;
  onAskTutor: () => void;
  onQuestionPanelReady?: (node: HTMLDivElement | null) => void;
}) {
  /** Wave 26 Job B — the question panel's mount ref (stable
   *  identity, so React calls it only on mount/unmount). */
  const onQuestionPanelReadyRef = useRef(onQuestionPanelReady);
  onQuestionPanelReadyRef.current = onQuestionPanelReady;
  const questionPanelRef = useCallback((node: HTMLDivElement | null) => {
    onQuestionPanelReadyRef.current?.(node);
  }, []);
  const total = questions.length;
  const question = questions[current];
  const playerCount = Math.max(1, playerLabels.length);
  /** Token tile per player: correct answers = tiles advanced. */
  const tokenTiles = correctCounts.map((c) =>
    realmTileForCorrectCount(c, total)
  );
  /** Board tiles: 0 = START, 1..total = the questions. */
  const tileCount = total + 1;
  const rows: number[] = [];
  for (let start = 0; start < tileCount; start += TILES_PER_ROW) {
    rows.push(start);
  }
  const currentTile = current + 1;
  if (!question) return null;

  return (
    <div className="arena-slide-in mt-4 space-y-4">
      {/* The world itself: serpentine board, one tile per question. */}
      <div className="rounded-2xl border border-ink-100 bg-gradient-to-br from-brand-50 via-white to-accent-50 p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="flex items-center gap-1.5 text-base font-extrabold tracking-tight">
              <Sparkles className="h-4 w-4 text-brand-600" />
              {concept ? `${concept.name} Realm` : "Battle Realm"}
            </h4>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-400">
              {concept
                ? `${concept.pitch} ${concept.realmLook || ""}`
                : "Answer correctly to move your token — first to the finish wins."}
            </p>
          </div>
          <span className="chip">
            {concept ? `${concept.mechanic} · ` : ""}
            {total} tiles to the finish
          </span>
        </div>

        <div className="mt-3 space-y-1.5">
          {rows.map((rowStart, rowIdx) => {
            const rowTiles = Array.from(
              { length: Math.min(TILES_PER_ROW, tileCount - rowStart) },
              (_, k) => rowStart + k
            );
            // Serpentine: odd rows run right-to-left.
            const ordered = rowIdx % 2 === 1 ? [...rowTiles].reverse() : rowTiles;
            return (
              <div key={rowStart} className="flex gap-1.5">
                {ordered.map((tile) => {
                  const isStart = tile === 0;
                  const isFinish = tile === total;
                  const kind = !isStart ? powerUpTileKind(tile - 1) : null;
                  const isCurrent = tile === currentTile && !selected;
                  const tokensHere = tokenTiles
                    .map((t, i) => (t === tile ? i : -1))
                    .filter((i) => i >= 0);
                  return (
                    <div
                      key={tile}
                      className={`relative flex min-h-12 flex-1 flex-col items-center justify-center rounded-lg border px-1 py-1.5 text-center ${
                        isCurrent
                          ? "border-brand-500 bg-brand-100 ring-2 ring-brand-300"
                          : isStart
                            ? "border-ink-300 bg-white"
                            : isFinish
                              ? "border-amber-400 bg-amber-50"
                              : kind
                                ? "border-violet-300 bg-violet-50"
                                : "border-ink-100 bg-white"
                      }`}
                      title={
                        isStart
                          ? "START — every player begins here"
                          : isFinish
                            ? "FINISH — the last question's tile"
                            : kind
                              ? `Power-up tile — a correct answer here earns: ${POWER_UP_LABELS[kind]}`
                              : `Question ${tile}`
                      }
                    >
                      <span className="text-[10px] font-extrabold uppercase tracking-wide text-ink-400">
                        {isStart ? (
                          <Flag className="h-3.5 w-3.5 text-ink-500" />
                        ) : isFinish ? (
                          "Finish"
                        ) : (
                          `Q${tile}`
                        )}
                      </span>
                      {kind && (
                        <span className="mt-0.5 flex items-center">
                          {powerUpTileIcon(kind)}
                        </span>
                      )}
                      {tokensHere.length > 0 && (
                        <span className="mt-0.5 flex flex-wrap items-center justify-center gap-0.5">
                          {tokensHere.map((pi) => (
                            <span
                              key={`${pi}-${tokenTiles[pi]}`}
                              className="arena-pop flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-extrabold text-white shadow-sm"
                              style={{
                                backgroundColor:
                                  PLAYER_COLORS[pi % PLAYER_COLORS.length],
                              }}
                              title={`${playerLabels[pi] ?? `Player ${pi + 1}`} — ${correctCounts[pi] ?? 0} correct`}
                            >
                              {pi + 1}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {playerLabels.map((label, i) => (
            <span
              key={`${label}-${i}`}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${
                i === turn
                  ? "bg-gradient-to-b from-brand-500 to-brand-600 text-white shadow-glow"
                  : "bg-ink-100 text-ink-700"
              }`}
              title={`${label} — ${correctCounts[i] ?? 0} correct, tile ${tokenTiles[i] ?? 0} of ${total}`}
            >
              <span
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: PLAYER_COLORS[i % PLAYER_COLORS.length] }}
              />
              {relayActive ? label : `Player ${i + 1}`}: {scores[i] ?? 0} pts
              {i === turn ? " · your turn" : ""}
            </span>
          ))}
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700 ring-1 ring-inset ring-rose-100">
            <Heart className="h-3.5 w-3.5 fill-rose-500 text-rose-500" />{" "}
            {lives} {lives === 1 ? "life" : "lives"}
          </span>
          {streaks[turn] !== undefined && streaks[turn] >= 2 && (
            <span className="chip-amber">
              <Flame className="h-3.5 w-3.5" /> {streaks[turn]} in a row —
              combo bonus!
            </span>
          )}
          {timedSeconds && timeLeft !== null && (
            <span
              className={
                timeLeft <= 5
                  ? "inline-flex animate-pulse items-center gap-1 rounded-full bg-rose-100 px-3 py-1 text-xs font-bold text-rose-700 ring-1 ring-inset ring-rose-200"
                  : "chip-amber"
              }
            >
              <Timer className="h-3.5 w-3.5" /> {timeLeft}s left
            </span>
          )}
        </div>

        {(powerUps.length > 0 || shieldActive) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {shieldActive && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 ring-1 ring-inset ring-emerald-200">
                <Shield className="h-3.5 w-3.5" /> {powerUpLabelFor(gameSpec, "shield", "Double Points Shield")} armed
                — next correct answer scores double
              </span>
            )}
            {(["freeze", "fifty", "shield"] as ArenaPowerUpKind[]).map(
              (kind) => {
                const count = powerUps.filter((p) => p === kind).length;
                if (count === 0) return null;
                const disabled =
                  !!selected || (kind === "freeze" && playerCount < 2);
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => onUsePowerUp(kind)}
                    disabled={disabled}
                    title={
                      kind === "freeze" && playerCount < 2
                        ? "Freeze needs an opponent (2+ players)"
                        : POWER_UP_LABELS[kind]
                    }
                    className="inline-flex items-center gap-1.5 rounded-full bg-violet-100 px-3 py-1.5 text-xs font-bold text-violet-800 ring-1 ring-inset ring-violet-200 transition hover:bg-violet-200 disabled:opacity-50"
                  >
                    {powerUpLabelFor(gameSpec, kind, POWER_UP_LABELS[kind])}
                    {count > 1 ? ` ×${count}` : ""}
                  </button>
                );
              }
            )}
          </div>
        )}

        {relayActive && relayHandoff && (
          <p className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-900 ring-1 ring-inset ring-emerald-200">
            🤝 {relayHandoff}
          </p>
        )}
      </div>

      {/* The question driving this tile — shared with the 3D
          world (ArenaQuestionPanel), so both realms ask the same
          questions the same way. The wrapper carries the mount ref
          (Wave 26 Job B): the per-question timer waits until this
          panel is displayed. */}
      <div ref={questionPanelRef}>
        <ArenaQuestionPanel
          question={question}
          current={current}
          total={total}
          removedOptions={removedOptions}
          selected={selected}
          timedOut={timedOut}
          lastAward={lastAward}
          relayActive={relayActive}
          relayNextName={relayNextName}
          isLastQuestion={isLastQuestion}
          onPick={onPick}
          onNext={onNext}
          onAskTutor={onAskTutor}
        />
      </div>
    </div>
  );
}
