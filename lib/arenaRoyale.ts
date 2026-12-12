/**
 * Battle Arena — Endless Multiplayer Royale (Wave 43 Job K).
 *
 * Pure logic only: no React, no network, no DB, no DOM. Every function
 * takes a RoyaleState and returns a NEW state (inputs are never
 * mutated), so the realtime layer (Job D, Supabase Realtime,
 * server-authoritative) can apply the same rules on the server and
 * broadcast the resulting snapshot, and the endless question stream
 * (Job J) only has to supply questions — it never decides hearts,
 * elimination, or the champion.
 *
 * The game: an endless stream of questions. Every player starts with
 * 3 Hearts. A wrong answer (or a time-out, which the caller reports
 * as a wrong answer) costs one Heart. Losing the third Heart
 * eliminates the player: they become a Spectator who watches the
 * leaderboard and sends Cheer reactions, and can no longer answer.
 * The last player still standing is the Final Champion. Survival
 * wins: the champion is the last alive even if an eliminated player
 * banked a higher score.
 *
 * Tier fairness (same rule as Job J's solo Endless): a player's
 * question tier is a function of THEIR OWN correct count only —
 * Level 1 Warmup, then Level 2, Honors, and Boss, stepping up every
 * 10 correct answers. Two players with the same correct count are
 * always on the same tier and earn the same default points for a
 * correct answer, no matter how many questions either has missed or
 * how fast the other is playing. A player who is behind faces the
 * tier their own progress has earned, never the leader's tier.
 *
 * Joining: the join code / QR reuse lib/multiplayer.ts (makeJoinCode,
 * isValidJoinCode, buildJoinUrl — the existing ?join=CODE deep link).
 * Joining in the lobby makes you a player. Joining while the game is
 * live (or finished) makes you a Spectator — you can watch and cheer
 * but never answer, so a late joiner can never ambush the survivors.
 *
 * Reconnect: identity is the player id. Re-joining with an id that is
 * already in the game is a reconnect, not a new seat: hearts, score,
 * role (an eliminated player stays a spectator), seen-question
 * dedupe set, and cheer history all survive. The whole state is
 * plain JSON (serializeRoyaleState / deserializeRoyaleState) so Job D
 * can persist a snapshot per lobby and hand it back on reconnect.
 *
 * Simultaneous elimination: answers that arrive together are applied
 * as one batch (applyRoyaleAnswers) and the champion is settled only
 * after the whole batch. If a batch eliminates every remaining
 * player at once there is no survivor, so the champion is the best
 * of the players eliminated in that final batch, tie-broken by:
 *   1. higher score, then
 *   2. higher correct count, then
 *   3. earlier last-correct answer (reached their total first;
 *      a player with no correct answer ranks behind one who has), then
 *   4. earlier join order (fully deterministic — never a coin flip).
 * The same tie-break picks the champion when the host ends the game
 * early, applied to the players still alive at that moment.
 */

import {
  buildJoinUrl,
  isValidJoinCode,
  makeJoinCode,
  normaliseJoinCode,
} from "./multiplayer";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Hearts every player starts with. The third miss eliminates. */
export const ROYALE_STARTING_HEARTS = 3;

/** A Royale needs at least this many players to start — with one
 *  player there is nobody to outlast. */
export const ROYALE_MIN_PLAYERS = 2;

/** Cap on seated players (a full classroom and then some). Joiners
 *  past the cap spectate instead of being turned away. Spectators
 *  themselves are not capped here — transport limits are Job D's. */
export const ROYALE_MAX_PLAYERS = 60;

/** Default points for a correct answer before the tier multiplier.
 *  Job J may pass its own points (streak/speed bonuses); when it
 *  does not, this table is the whole scoring rule. */
export const ROYALE_BASE_POINTS = 100;

/** Correct answers per tier step (Job J's Endless rule). */
export const ROYALE_CORRECT_PER_TIER = 10;

/** Tier names by step; the last name (Boss) repeats for every
 *  further step while the level number keeps counting. */
export const ROYALE_TIER_NAMES = ["Warmup", "Level 2", "Honors", "Boss"] as const;

/** Default-points multiplier per tier step, capped at the Boss step
 *  so late-game scoring stays bounded no matter how long the stream
 *  runs. Indexed by min(step, length - 1). */
export const ROYALE_TIER_MULTIPLIERS = [1, 1.5, 2, 3] as const;

/** Host pacing presets: seconds allowed per question. The host picks
 *  one (or any value in range); Job D enforces the timer and reports
 *  a time-out as a wrong answer for that question id. */
export const ROYALE_PACING_PRESETS = [
  { id: "relaxed", label: "Relaxed", secondsPerQuestion: 30 },
  { id: "standard", label: "Standard", secondsPerQuestion: 20 },
  { id: "turbo", label: "Turbo", secondsPerQuestion: 10 },
] as const;
export const ROYALE_MIN_SECONDS_PER_QUESTION = 5;
export const ROYALE_MAX_SECONDS_PER_QUESTION = 120;
export const ROYALE_DEFAULT_SECONDS_PER_QUESTION = 20;

/** The only reactions a spectator can send. A fixed set, never free
 *  text, so cheering can never become a chat channel. */
export const ROYALE_CHEERS = ["👏", "🔥", "💪", "🎉"] as const;
export type RoyaleCheer = (typeof ROYALE_CHEERS)[number];

/** Cheer rate limit: at most this many cheers per spectator inside
 *  any rolling window. Stops one spectator flooding the smartboard. */
export const ROYALE_CHEER_LIMIT = 5;
export const ROYALE_CHEER_WINDOW_MS = 10_000;

/** Events kept in the snapshot. Older events drop off the front;
 *  elimination/champion events for the current game are recent by
 *  construction, and the full history is Job D's audit concern. */
export const ROYALE_MAX_EVENTS = 200;

// ---------------------------------------------------------------------------
// State shape (plain JSON throughout — see serialize/deserialize)
// ---------------------------------------------------------------------------

export type RoyalePhase = "lobby" | "live" | "finished";

/** "player" = seated and (while hearts remain) answering.
 *  "spectator" = eliminated, or joined after the start. Spectators
 *  watch and cheer; they can never answer. */
export type RoyaleRole = "player" | "spectator";

export type RoyalePlayer = {
  /** Stable identity (account id). Reconnect is keyed on this. */
  id: string;
  name: string;
  role: RoyaleRole;
  /** 0–3. Reaching 0 is elimination. Late-join spectators sit at 0
   *  without ever having played — see `eliminatedAtSeq`. */
  hearts: number;
  score: number;
  correct: number;
  answered: number;
  streak: number;
  /** 0-based order of first joining; final deterministic tie-break. */
  joinOrder: number;
  /** True when this spectator arrived after the game started (never
   *  seated), as opposed to an eliminated player. */
  lateJoin: boolean;
  /** Event sequence number of the elimination, or null while alive
   *  (and for late-join spectators, who were never eliminated). */
  eliminatedAtSeq: number | null;
  /** Event sequence number / wall time of the most recent correct
   *  answer; null until the first one. Drives the tie-break. */
  lastCorrectSeq: number | null;
  lastCorrectAtMs: number | null;
  /** Presence only — disconnecting never costs hearts or score. */
  connected: boolean;
  /** Question ids this player has already answered. The per-player
   *  dedupe set: the same question can never be answered (or charged
   *  as a time-out) twice by the same player. Different players may
   *  of course see the same question. */
  seenQuestionIds: string[];
  /** Wall times of recent cheers, for the rolling rate limit. Pruned
   *  to the window on every cheer attempt. */
  cheerAtMs: number[];
};

export type RoyaleEventType =
  | "joined"
  | "reconnected"
  | "started"
  | "eliminated"
  | "champion"
  | "cheer"
  | "ended";

export type RoyaleEvent = {
  /** Monotonic per-game sequence number (state.seq). */
  seq: number;
  type: RoyaleEventType;
  playerId: string;
  atMs: number;
  /** Cheer reaction, for type "cheer". */
  cheer?: RoyaleCheer;
};

export type RoyaleChampionReason =
  /** Last player standing. */
  | "last-standing"
  /** Everyone left was eliminated in one batch; tie-break decided. */
  | "simultaneous-elimination"
  /** Host ended the game early; tie-break among the living. */
  | "host-ended";

export type RoyaleState = {
  phase: RoyalePhase;
  /** Existing 6-character join code (lib/multiplayer.ts). */
  joinCode: string;
  hostId: string;
  players: RoyalePlayer[];
  /** Monotonic event counter; the next event gets seq + 1. */
  seq: number;
  championId: string | null;
  championReason: RoyaleChampionReason | null;
  /** Host-controlled pacing: seconds allowed per question. */
  secondsPerQuestion: number;
  startedAtMs: number | null;
  finishedAtMs: number | null;
  events: RoyaleEvent[];
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function clonePlayer(p: RoyalePlayer): RoyalePlayer {
  return {
    ...p,
    seenQuestionIds: [...p.seenQuestionIds],
    cheerAtMs: [...p.cheerAtMs],
  };
}

function cloneState(state: RoyaleState): RoyaleState {
  return {
    ...state,
    players: state.players.map(clonePlayer),
    events: state.events.map((e) => ({ ...e })),
  };
}

/** Append an event with the next sequence number; returns its seq. */
function pushEvent(
  state: RoyaleState,
  type: RoyaleEventType,
  playerId: string,
  atMs: number,
  cheer?: RoyaleCheer
): number {
  state.seq += 1;
  const event: RoyaleEvent = { seq: state.seq, type, playerId, atMs };
  if (cheer) event.cheer = cheer;
  state.events.push(event);
  if (state.events.length > ROYALE_MAX_EVENTS) {
    state.events = state.events.slice(-ROYALE_MAX_EVENTS);
  }
  return state.seq;
}

export function royalePlayer(
  state: RoyaleState,
  playerId: string
): RoyalePlayer | null {
  return state.players.find((p) => p.id === playerId) ?? null;
}

/** Players still in the game: seated, with hearts left. */
export function activeRoyalePlayers(state: RoyaleState): RoyalePlayer[] {
  return state.players.filter((p) => p.role === "player" && p.hearts > 0);
}

export function royaleSpectators(state: RoyaleState): RoyalePlayer[] {
  return state.players.filter((p) => p.role === "spectator");
}

/** The one gate the UI and the server both use before accepting an
 *  answer: game live, seated player, hearts left. Spectators —
 *  eliminated or late-join — can never answer. */
export function canRoyaleAnswer(state: RoyaleState, playerId: string): boolean {
  if (state.phase !== "live") return false;
  const p = royalePlayer(state, playerId);
  return !!p && p.role === "player" && p.hearts > 0;
}

// ---------------------------------------------------------------------------
// Tiers (Job J Endless rule, per own correct count)
// ---------------------------------------------------------------------------

export type RoyaleTier = {
  /** 0-based step: floor(correct / 10). */
  step: number;
  /** 1-based level shown to players; keeps counting past Boss. */
  level: number;
  name: (typeof ROYALE_TIER_NAMES)[number];
  /** Default-points multiplier at this tier. */
  multiplier: number;
  /** Correct answers still needed to reach the next tier. */
  correctToNextTier: number;
};

/**
 * The tier for a correct count. A function of the player's OWN
 * correct count and nothing else — that is the fairness rule: same
 * correct count, same tier, same default points, for everyone.
 */
export function royaleTierForCorrect(correct: number): RoyaleTier {
  const c = Math.max(0, Math.floor(correct) || 0);
  const step = Math.floor(c / ROYALE_CORRECT_PER_TIER);
  const capped = Math.min(step, ROYALE_TIER_NAMES.length - 1);
  return {
    step,
    level: step + 1,
    name: ROYALE_TIER_NAMES[capped],
    multiplier: ROYALE_TIER_MULTIPLIERS[capped],
    correctToNextTier: ROYALE_CORRECT_PER_TIER - (c % ROYALE_CORRECT_PER_TIER),
  };
}

/** Default points for a correct answer at this correct count (the
 *  count BEFORE the answer, so the answer that crosses a tier
 *  boundary is still paid at the tier it was asked at). */
export function royalePointsForCorrect(correctBefore: number): number {
  return Math.round(
    ROYALE_BASE_POINTS * royaleTierForCorrect(correctBefore).multiplier
  );
}

/**
 * What Job J's endless stream should fetch next for this player:
 * a question at the player's own tier, excluding everything they
 * have already answered (per-player dedupe). Null when the player
 * cannot answer (spectator, eliminated, game not live) — the stream
 * must never serve a question to a spectator.
 */
export type RoyaleQuestionRequest = {
  playerId: string;
  tier: RoyaleTier;
  excludeQuestionIds: string[];
};

export function royaleQuestionRequest(
  state: RoyaleState,
  playerId: string
): RoyaleQuestionRequest | null {
  if (!canRoyaleAnswer(state, playerId)) return null;
  const p = royalePlayer(state, playerId)!;
  return {
    playerId,
    tier: royaleTierForCorrect(p.correct),
    excludeQuestionIds: [...p.seenQuestionIds],
  };
}

// ---------------------------------------------------------------------------
// Create / join / reconnect / disconnect
// ---------------------------------------------------------------------------

/** Student-facing join code: always ARENA-XXXXXX, whatever form
 *  the stored code is in (bare, prefixed, lowercase). */
export function royaleDisplayCode(joinCode: string): string {
  const bare = normaliseJoinCode(String(joinCode ?? "")).replace(/^ARENA-/, "");
  return bare ? `ARENA-${bare}` : "ARENA-??????";
}

export function createRoyale(input: {
  hostId: string;
  hostName: string;
  /** Supply to reuse a code Job D already minted; otherwise a fresh
   *  code is made with the existing helper. An invalid supplied code
   *  is replaced, never trusted. */
  joinCode?: string;
  random?: () => number;
  nowMs?: number;
}): RoyaleState {
  const supplied = input.joinCode ? normaliseJoinCode(input.joinCode) : "";
  const joinCode = isValidJoinCode(supplied)
    ? supplied
    : makeJoinCode(input.random);
  const nowMs = input.nowMs ?? 0;
  const state: RoyaleState = {
    phase: "lobby",
    joinCode,
    hostId: input.hostId,
    players: [
      {
        id: input.hostId,
        name: input.hostName.trim() || "Host",
        role: "player",
        hearts: ROYALE_STARTING_HEARTS,
        score: 0,
        correct: 0,
        answered: 0,
        streak: 0,
        joinOrder: 0,
        lateJoin: false,
        eliminatedAtSeq: null,
        lastCorrectSeq: null,
        lastCorrectAtMs: null,
        connected: true,
        seenQuestionIds: [],
        cheerAtMs: [],
      },
    ],
    seq: 0,
    championId: null,
    championReason: null,
    secondsPerQuestion: ROYALE_DEFAULT_SECONDS_PER_QUESTION,
    startedAtMs: null,
    finishedAtMs: null,
    events: [],
  };
  pushEvent(state, "joined", input.hostId, nowMs);
  return state;
}

export type RoyaleJoinResult = {
  state: RoyaleState;
  /** Role the joiner ends up with. */
  role: RoyaleRole;
  /** True when this id was already in the game (a reconnect — hearts
   *  and score are whatever they were, never reset). */
  rejoined: boolean;
};

/**
 * Join (or reconnect to) a Royale.
 *  - Known id → reconnect: same seat, same hearts/score/role.
 *  - New id in the lobby → seated player with 3 Hearts (past the
 *    player cap, a spectator instead of a refusal).
 *  - New id while live/finished → spectator (late join): watch and
 *    cheer, never answer.
 */
export function joinRoyale(
  state: RoyaleState,
  input: { id: string; name: string; nowMs?: number }
): RoyaleJoinResult {
  const nowMs = input.nowMs ?? 0;
  const next = cloneState(state);
  const existing = next.players.find((p) => p.id === input.id);
  if (existing) {
    existing.connected = true;
    const name = input.name.trim();
    if (name) existing.name = name;
    pushEvent(next, "reconnected", existing.id, nowMs);
    return { state: next, role: existing.role, rejoined: true };
  }
  const seated = next.players.filter((p) => p.role === "player").length;
  const asPlayer =
    next.phase === "lobby" && seated < ROYALE_MAX_PLAYERS;
  const player: RoyalePlayer = {
    id: input.id,
    name: input.name.trim() || "Player",
    role: asPlayer ? "player" : "spectator",
    hearts: asPlayer ? ROYALE_STARTING_HEARTS : 0,
    score: 0,
    correct: 0,
    answered: 0,
    streak: 0,
    joinOrder: next.players.length,
    lateJoin: !asPlayer && next.phase !== "lobby",
    eliminatedAtSeq: null,
    lastCorrectSeq: null,
    lastCorrectAtMs: null,
    connected: true,
    seenQuestionIds: [],
    cheerAtMs: [],
  };
  next.players.push(player);
  pushEvent(next, "joined", player.id, nowMs);
  return { state: next, role: player.role, rejoined: false };
}

/** Mark a player disconnected. Presence only: hearts, score, role,
 *  and dedupe set are untouched, so a reconnect resumes exactly. */
export function disconnectRoyale(
  state: RoyaleState,
  playerId: string
): RoyaleState {
  const next = cloneState(state);
  const p = next.players.find((x) => x.id === playerId);
  if (p) p.connected = false;
  return next;
}

/** The QR / share URL for this game, via the existing ?join=CODE
 *  deep link. Null when the origin is not a usable http(s) URL — a
 *  QR is never built from a bad origin. */
export function royaleJoinUrl(origin: string, state: RoyaleState): string | null {
  if (!isValidJoinCode(state.joinCode)) return null;
  let cleanOrigin: string;
  try {
    const url = new URL(origin);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    cleanOrigin = url.origin;
  } catch {
    return null;
  }
  return buildJoinUrl(cleanOrigin, state.joinCode);
}

// ---------------------------------------------------------------------------
// Host controls: start, pacing, end
// ---------------------------------------------------------------------------

export type RoyaleControlResult = {
  state: RoyaleState;
  ok: boolean;
  /** Plain reason when ok is false; state is then the input,
   *  unchanged (same reference). */
  reason?: string;
};

function rejected(state: RoyaleState, reason: string): RoyaleControlResult {
  return { state, ok: false, reason };
}

/** Host starts the game. Needs at least ROYALE_MIN_PLAYERS seated
 *  players — a one-player Royale has nobody to outlast. */
export function startRoyale(
  state: RoyaleState,
  input: { byId: string; nowMs?: number }
): RoyaleControlResult {
  if (input.byId !== state.hostId) return rejected(state, "Only the host can start the Royale.");
  if (state.phase !== "lobby") return rejected(state, "The Royale has already started.");
  const seated = state.players.filter((p) => p.role === "player").length;
  if (seated < ROYALE_MIN_PLAYERS) {
    return rejected(
      state,
      `A Royale needs at least ${ROYALE_MIN_PLAYERS} players — share the join code and wait for someone to join.`
    );
  }
  const next = cloneState(state);
  next.phase = "live";
  next.startedAtMs = input.nowMs ?? 0;
  pushEvent(next, "started", input.byId, input.nowMs ?? 0);
  return { state: next, ok: true };
}

/** Host sets the pacing (seconds per question), in the lobby or
 *  mid-game. Values are clamped to the supported range. */
export function setRoyalePacing(
  state: RoyaleState,
  input: { byId: string; secondsPerQuestion: number }
): RoyaleControlResult {
  if (input.byId !== state.hostId) return rejected(state, "Only the host can change the pacing.");
  if (state.phase === "finished") return rejected(state, "The Royale is over.");
  const seconds = Math.round(input.secondsPerQuestion);
  if (!Number.isFinite(seconds)) return rejected(state, "Pacing must be a number of seconds.");
  const next = cloneState(state);
  next.secondsPerQuestion = Math.min(
    ROYALE_MAX_SECONDS_PER_QUESTION,
    Math.max(ROYALE_MIN_SECONDS_PER_QUESTION, seconds)
  );
  return { state: next, ok: true };
}

/**
 * Host ends the game early. The champion is the tie-break best of
 * the players still alive (score, correct, earlier last-correct,
 * join order). If somehow nobody is alive, the best of everyone who
 * was seated. Ending a lobby game just closes it with no champion.
 */
export function endRoyale(
  state: RoyaleState,
  input: { byId: string; nowMs?: number }
): RoyaleControlResult {
  if (input.byId !== state.hostId) return rejected(state, "Only the host can end the Royale.");
  if (state.phase === "finished") return rejected(state, "The Royale is already over.");
  const next = cloneState(state);
  const nowMs = input.nowMs ?? 0;
  next.phase = "finished";
  next.finishedAtMs = nowMs;
  if (state.phase === "live") {
    const alive = activeRoyalePlayers(next);
    const pool = alive.length > 0 ? alive : next.players.filter((p) => !p.lateJoin);
    const champion = bestByTieBreak(pool);
    if (champion) {
      next.championId = champion.id;
      next.championReason = "host-ended";
      pushEvent(next, "champion", champion.id, nowMs);
    }
  }
  pushEvent(next, "ended", input.byId, nowMs);
  return { state: next, ok: true };
}

// ---------------------------------------------------------------------------
// Answering, elimination, champion
// ---------------------------------------------------------------------------

/**
 * The documented tie-break, best first: higher score, higher correct
 * count, earlier last-correct (null = never correct, ranks last),
 * earlier join order. Used for simultaneous elimination and for a
 * host-ended game — never for last-standing, where survival alone
 * decides.
 */
export function compareRoyaleTieBreak(a: RoyalePlayer, b: RoyalePlayer): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.correct !== a.correct) return b.correct - a.correct;
  const aSeq = a.lastCorrectSeq ?? Number.POSITIVE_INFINITY;
  const bSeq = b.lastCorrectSeq ?? Number.POSITIVE_INFINITY;
  if (aSeq !== bSeq) return aSeq - bSeq;
  return a.joinOrder - b.joinOrder;
}

function bestByTieBreak(players: RoyalePlayer[]): RoyalePlayer | null {
  if (players.length === 0) return null;
  return [...players].sort(compareRoyaleTieBreak)[0];
}

export type RoyaleAnswer = {
  playerId: string;
  questionId: string;
  correct: boolean;
  /** Points for a correct answer, when Job J's stream scores it
   *  (streak/speed bonuses). Omitted → the tier table above. Ignored
   *  for a wrong answer; clamped to a non-negative integer. */
  points?: number;
  nowMs?: number;
};

export type RoyaleAnswerOutcome = {
  playerId: string;
  accepted: boolean;
  /** Why an answer was refused: "not-live", "spectator",
   *  "eliminated", "duplicate-question", or "unknown-player". A
   *  refused answer changes nothing — no heart, no score. */
  reason?: string;
  /** True when this answer cost the player their last Heart. */
  eliminatedNow: boolean;
  /** Points actually awarded (0 for wrong/refused). */
  pointsAwarded: number;
};

export type RoyaleAnswersResult = {
  state: RoyaleState;
  outcomes: RoyaleAnswerOutcome[];
  /** Set when this batch finished the game. */
  championId: string | null;
};

/**
 * Apply a batch of answers that arrived together, then settle the
 * champion once. This is what makes simultaneous elimination fair:
 * if the batch wipes out everyone left, nobody is declared champion
 * mid-batch — the tie-break decides among the batch's eliminated.
 *
 * Per answer: spectators and eliminated players are refused;
 * a question id the player has already answered is refused as a
 * duplicate (so a retried submit or a late time-out can never charge
 * a second Heart for the same question); correct banks points and
 * extends the streak; wrong costs a Heart, and the third miss
 * eliminates the player into a spectator on the spot.
 */
export function applyRoyaleAnswers(
  state: RoyaleState,
  answers: RoyaleAnswer[]
): RoyaleAnswersResult {
  const next = cloneState(state);
  const outcomes: RoyaleAnswerOutcome[] = [];
  const eliminatedInBatch: RoyalePlayer[] = [];

  for (const answer of answers) {
    const outcome: RoyaleAnswerOutcome = {
      playerId: answer.playerId,
      accepted: false,
      eliminatedNow: false,
      pointsAwarded: 0,
    };
    outcomes.push(outcome);
    const p = next.players.find((x) => x.id === answer.playerId);
    if (!p) {
      outcome.reason = "unknown-player";
      continue;
    }
    if (next.phase !== "live") {
      outcome.reason = "not-live";
      continue;
    }
    if (p.role !== "player") {
      outcome.reason = p.eliminatedAtSeq !== null ? "eliminated" : "spectator";
      continue;
    }
    if (p.hearts <= 0) {
      outcome.reason = "eliminated";
      continue;
    }
    if (p.seenQuestionIds.includes(answer.questionId)) {
      outcome.reason = "duplicate-question";
      continue;
    }
    const nowMs = answer.nowMs ?? 0;
    p.seenQuestionIds.push(answer.questionId);
    p.answered += 1;
    outcome.accepted = true;
    if (answer.correct) {
      const points =
        answer.points === undefined
          ? royalePointsForCorrect(p.correct)
          : Math.max(0, Math.floor(answer.points) || 0);
      p.score += points;
      p.correct += 1;
      p.streak += 1;
      outcome.pointsAwarded = points;
      // Sequence the correct answer so "earlier last-correct" is a
      // real order even when wall times tie or are absent.
      next.seq += 1;
      p.lastCorrectSeq = next.seq;
      p.lastCorrectAtMs = nowMs;
    } else {
      p.streak = 0;
      p.hearts = Math.max(0, p.hearts - 1);
      if (p.hearts === 0) {
        p.role = "spectator";
        p.eliminatedAtSeq = pushEvent(next, "eliminated", p.id, nowMs);
        outcome.eliminatedNow = true;
        eliminatedInBatch.push(p);
      }
    }
  }

  // Settle the champion once, after the whole batch.
  let championId: string | null = null;
  if (next.phase === "live" && eliminatedInBatch.length > 0) {
    const alive = activeRoyalePlayers(next);
    if (alive.length === 1) {
      championId = alive[0].id;
      next.championReason = "last-standing";
    } else if (alive.length === 0) {
      const champion = bestByTieBreak(eliminatedInBatch);
      if (champion) {
        championId = champion.id;
        next.championReason = "simultaneous-elimination";
      }
    }
    if (championId) {
      next.phase = "finished";
      next.championId = championId;
      const atMs = answers.length > 0 ? answers[answers.length - 1].nowMs ?? 0 : 0;
      next.finishedAtMs = atMs;
      pushEvent(next, "champion", championId, atMs);
    }
  }
  return { state: next, outcomes, championId };
}

/** Single-answer convenience over applyRoyaleAnswers (a batch of 1). */
export function answerRoyale(
  state: RoyaleState,
  answer: RoyaleAnswer
): { state: RoyaleState; outcome: RoyaleAnswerOutcome; championId: string | null } {
  const result = applyRoyaleAnswers(state, [answer]);
  return { state: result.state, outcome: result.outcomes[0], championId: result.championId };
}

// ---------------------------------------------------------------------------
// Cheering (spectators only, rate-limited)
// ---------------------------------------------------------------------------

export type RoyaleCheerResult = {
  state: RoyaleState;
  accepted: boolean;
  /** "not-spectator", "unknown-player", "unknown-cheer",
   *  "rate-limited", or "not-live" (cheering is for a running game;
   *  the champion screen has its own celebration). */
  reason?: string;
  /** When rate-limited, ms until the oldest in-window cheer expires. */
  retryAfterMs?: number;
};

/**
 * A spectator cheers. Only spectators (eliminated or late-join) may
 * cheer — a player still answering cannot, so cheers can never be
 * used to signal answers. Rate limit: ROYALE_CHEER_LIMIT cheers per
 * rolling ROYALE_CHEER_WINDOW_MS per spectator.
 */
export function cheerRoyale(
  state: RoyaleState,
  input: { playerId: string; cheer: string; nowMs: number }
): RoyaleCheerResult {
  const p0 = royalePlayer(state, input.playerId);
  if (!p0) return { state, accepted: false, reason: "unknown-player" };
  if (!(ROYALE_CHEERS as readonly string[]).includes(input.cheer)) {
    return { state, accepted: false, reason: "unknown-cheer" };
  }
  if (state.phase !== "live") return { state, accepted: false, reason: "not-live" };
  if (p0.role !== "spectator") return { state, accepted: false, reason: "not-spectator" };

  const next = cloneState(state);
  const p = next.players.find((x) => x.id === input.playerId)!;
  const windowStart = input.nowMs - ROYALE_CHEER_WINDOW_MS;
  p.cheerAtMs = p.cheerAtMs.filter((t) => t > windowStart);
  if (p.cheerAtMs.length >= ROYALE_CHEER_LIMIT) {
    const oldest = Math.min(...p.cheerAtMs);
    // Keep the pruned window even on refusal so the snapshot stays
    // small; nothing else changes.
    return {
      state: next,
      accepted: false,
      reason: "rate-limited",
      retryAfterMs: Math.max(0, oldest + ROYALE_CHEER_WINDOW_MS - input.nowMs),
    };
  }
  p.cheerAtMs.push(input.nowMs);
  pushEvent(next, "cheer", p.id, input.nowMs, input.cheer as RoyaleCheer);
  return { state: next, accepted: true };
}

/** Recent cheers for the spectator/smartboard feed, newest last. */
export function recentRoyaleCheers(
  state: RoyaleState,
  limit = 12
): Array<{ playerId: string; name: string; cheer: RoyaleCheer; seq: number }> {
  const names = new Map(state.players.map((p) => [p.id, p.name]));
  return state.events
    .filter((e) => e.type === "cheer" && e.cheer)
    .slice(-Math.max(0, limit))
    .map((e) => ({
      playerId: e.playerId,
      name: names.get(e.playerId) ?? "Spectator",
      cheer: e.cheer!,
      seq: e.seq,
    }));
}

// ---------------------------------------------------------------------------
// Leaderboard (smartboard order)
// ---------------------------------------------------------------------------

export type RoyaleLeaderboardRow = {
  /** 1-based placement. */
  placement: number;
  playerId: string;
  name: string;
  role: RoyaleRole;
  hearts: number;
  score: number;
  correct: number;
  answered: number;
  streak: number;
  tier: RoyaleTier;
  connected: boolean;
  isChampion: boolean;
  /** Eliminated (was seated, lost all Hearts) vs late-join spectator. */
  eliminated: boolean;
  lateJoin: boolean;
};

/**
 * Smartboard order. Survival outranks score: players still alive
 * come first (by score, then correct, then hearts, then join
 * order), then eliminated players by how long they lasted (later
 * elimination = higher placement), then late-join spectators, who
 * never played and so hold no placement over anyone who did. The
 * champion, once decided, is pinned to placement 1.
 */
export function royaleLeaderboard(state: RoyaleState): RoyaleLeaderboardRow[] {
  const alive = state.players.filter((p) => p.role === "player" && p.hearts > 0);
  const eliminated = state.players.filter((p) => p.eliminatedAtSeq !== null);
  const lateJoiners = state.players.filter(
    (p) => p.role === "spectator" && p.eliminatedAtSeq === null
  );
  alive.sort(
    (a, b) =>
      b.score - a.score ||
      b.correct - a.correct ||
      b.hearts - a.hearts ||
      a.joinOrder - b.joinOrder
  );
  eliminated.sort(
    (a, b) =>
      (b.eliminatedAtSeq ?? 0) - (a.eliminatedAtSeq ?? 0) ||
      compareRoyaleTieBreak(a, b)
  );
  lateJoiners.sort((a, b) => a.joinOrder - b.joinOrder);

  let ordered = [...alive, ...eliminated, ...lateJoiners];
  if (state.championId) {
    const champ = ordered.find((p) => p.id === state.championId);
    if (champ) ordered = [champ, ...ordered.filter((p) => p.id !== champ.id)];
  }
  return ordered.map((p, i) => ({
    placement: i + 1,
    playerId: p.id,
    name: p.name,
    role: p.role,
    hearts: p.hearts,
    score: p.score,
    correct: p.correct,
    answered: p.answered,
    streak: p.streak,
    tier: royaleTierForCorrect(p.correct),
    connected: p.connected,
    isChampion: state.championId === p.id,
    eliminated: p.eliminatedAtSeq !== null,
    lateJoin: p.lateJoin,
  }));
}

// ---------------------------------------------------------------------------
// Snapshot serialisation (Job D persistence / reconnect)
// ---------------------------------------------------------------------------

/** The state is already plain JSON; this is the explicit contract
 *  point so Job D persists snapshots through one door. */
export function serializeRoyaleState(state: RoyaleState): string {
  return JSON.stringify(state);
}

/**
 * Parse and validate a persisted snapshot. Returns null for anything
 * that is not a recognisable Royale state — a corrupt snapshot must
 * fail honestly, never resurrect a half-game. Numbers are clamped to
 * their legal ranges and duplicate player ids keep the first seat.
 */
export function deserializeRoyaleState(json: string): RoyaleState | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.phase !== "lobby" && r.phase !== "live" && r.phase !== "finished") return null;
  if (typeof r.joinCode !== "string" || !isValidJoinCode(r.joinCode)) return null;
  if (typeof r.hostId !== "string" || !r.hostId) return null;
  if (!Array.isArray(r.players) || r.players.length === 0) return null;

  const num = (v: unknown, fallback = 0): number =>
    typeof v === "number" && Number.isFinite(v) ? v : fallback;
  const players: RoyalePlayer[] = [];
  const seenIds = new Set<string>();
  for (const entry of r.players) {
    if (!entry || typeof entry !== "object") return null;
    const p = entry as Record<string, unknown>;
    if (typeof p.id !== "string" || !p.id || seenIds.has(p.id)) continue;
    seenIds.add(p.id);
    const role: RoyaleRole = p.role === "spectator" ? "spectator" : "player";
    players.push({
      id: p.id,
      name: typeof p.name === "string" && p.name.trim() ? p.name : "Player",
      role,
      hearts: Math.min(
        ROYALE_STARTING_HEARTS,
        Math.max(0, Math.floor(num(p.hearts, ROYALE_STARTING_HEARTS)))
      ),
      score: Math.max(0, Math.floor(num(p.score))),
      correct: Math.max(0, Math.floor(num(p.correct))),
      answered: Math.max(0, Math.floor(num(p.answered))),
      streak: Math.max(0, Math.floor(num(p.streak))),
      joinOrder: Math.max(0, Math.floor(num(p.joinOrder, players.length))),
      lateJoin: p.lateJoin === true,
      eliminatedAtSeq:
        typeof p.eliminatedAtSeq === "number" ? p.eliminatedAtSeq : null,
      lastCorrectSeq:
        typeof p.lastCorrectSeq === "number" ? p.lastCorrectSeq : null,
      lastCorrectAtMs:
        typeof p.lastCorrectAtMs === "number" ? p.lastCorrectAtMs : null,
      connected: p.connected === true,
      seenQuestionIds: Array.isArray(p.seenQuestionIds)
        ? p.seenQuestionIds.filter((x): x is string => typeof x === "string")
        : [],
      cheerAtMs: Array.isArray(p.cheerAtMs)
        ? p.cheerAtMs.filter((x): x is number => typeof x === "number")
        : [],
    });
  }
  if (players.length === 0 || !seenIds.has(r.hostId)) return null;

  const events: RoyaleEvent[] = Array.isArray(r.events)
    ? (r.events as unknown[])
        .filter(
          (e): e is RoyaleEvent =>
            !!e &&
            typeof e === "object" &&
            typeof (e as RoyaleEvent).seq === "number" &&
            typeof (e as RoyaleEvent).type === "string" &&
            typeof (e as RoyaleEvent).playerId === "string"
        )
        .slice(-ROYALE_MAX_EVENTS)
    : [];

  return {
    phase: r.phase,
    joinCode: normaliseJoinCode(r.joinCode),
    hostId: r.hostId,
    players,
    seq: Math.max(0, Math.floor(num(r.seq))),
    championId: typeof r.championId === "string" ? r.championId : null,
    championReason:
      r.championReason === "last-standing" ||
      r.championReason === "simultaneous-elimination" ||
      r.championReason === "host-ended"
        ? r.championReason
        : null,
    secondsPerQuestion: Math.min(
      ROYALE_MAX_SECONDS_PER_QUESTION,
      Math.max(
        ROYALE_MIN_SECONDS_PER_QUESTION,
        Math.round(num(r.secondsPerQuestion, ROYALE_DEFAULT_SECONDS_PER_QUESTION))
      )
    ),
    startedAtMs: typeof r.startedAtMs === "number" ? r.startedAtMs : null,
    finishedAtMs: typeof r.finishedAtMs === "number" ? r.finishedAtMs : null,
    events,
  };
}
