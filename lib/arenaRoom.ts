/**
 * Battle Arena live rooms — pure logic (Wave 43 Job D1 + F1/F3).
 *
 * Server-authoritative real-time multiplayer core: types, the phase
 * state machine, timer math from SERVER timestamps, idempotent answer
 * application, scoring from the server-received timestamp, leaderboard
 * ordering, reconnect resync merge, host migration, join-code
 * format/parse, and player-band pacing/layout/team balancing.
 *
 * No network, no DB, no DOM, no Date.now() except where a caller passes
 * `nowMs` explicitly — everything is deterministic given its inputs and
 * is tested in lib/arenaRoom.test.ts.
 *
 * Transport lives elsewhere:
 *   - lib/arenaRoomServer.ts  (service-role DB work, snapshot building)
 *   - app/api/arena-room/*    (HTTP endpoints)
 *   - lib/arenaRoomClient.ts  (fetch wrappers + Realtime subscription)
 *   - supabase/migrations/0064_arena_live_rooms.sql (schema/RLS)
 *
 * ANTI-CHEAT INVARIANT: a question's correctIndex exists only in the
 * server-side question row (arena_live_questions, no client SELECT
 * policy) and in host-supplied create input. `publicQuestion()` below is
 * the ONLY shaping function for question payloads and it strips the key
 * until the reveal/leaderboard/finished phases.
 *
 * F1 INVARIANT (late join / reconnect): joining a room you are already
 * a member of NEVER resets score/streak/answers — `resolveJoin()` returns
 * kind "rejoin" and the server returns the existing player row untouched
 * (only connected/last_seen refresh). A snapshot always carries the
 * caller's own answered-state for the current question, so a Wi-Fi
 * flicker rejoins on the same question with the same score.
 *
 * F3 INVARIANT (classroom scale): a snapshot is O(players) with small
 * fixed-size player rows, carries a monotonic `version` for
 * sinceVersion delta checks, contains only the CURRENT question, and
 * never embeds per-answer history. See ArenaRoomSnapshot.
 */

import {
  JOIN_CODE_ALPHABET,
  JOIN_CODE_LENGTH,
  isValidJoinCode,
  makeJoinCode,
} from "./multiplayer";

// ---------------------------------------------------------------------------
// Core unions
// ---------------------------------------------------------------------------

/** "How many people are playing?" — chosen at creation, drives pacing,
 *  capacity, leaderboard layout, and team balancing. */
export type ArenaPlayerBand = "solo" | "duo" | "group" | "classroom";
export const ARENA_PLAYER_BANDS: readonly ArenaPlayerBand[] = [
  "solo",
  "duo",
  "group",
  "classroom",
];
export function isArenaPlayerBand(v: unknown): v is ArenaPlayerBand {
  return (
    v === "solo" || v === "duo" || v === "group" || v === "classroom"
  );
}

/** Realm ids (mechanics live in the D2 realm worker; this core only
 *  carries the id + an opaque realm_state jsonb). */
export type ArenaRealmId =
  | "crystal-vault"
  | "dragons-keep"
  | "cyber-factory"
  | "magma-climb";
export const ARENA_REALM_IDS: readonly ArenaRealmId[] = [
  "crystal-vault",
  "dragons-keep",
  "cyber-factory",
  "magma-climb",
];
export function isArenaRealmId(v: unknown): v is ArenaRealmId {
  return (
    v === "crystal-vault" ||
    v === "dragons-keep" ||
    v === "cyber-factory" ||
    v === "magma-climb"
  );
}

/**
 * Room phases. Normal flow:
 *   lobby → countdown → question → reveal → leaderboard → countdown (next q)
 *   … → finished (after the last question's leaderboard, or host finish)
 */
export type ArenaPhase =
  | "lobby"
  | "countdown"
  | "question"
  | "reveal"
  | "leaderboard"
  | "finished";
export const ARENA_PHASES: readonly ArenaPhase[] = [
  "lobby",
  "countdown",
  "question",
  "reveal",
  "leaderboard",
  "finished",
];
export function isArenaPhase(v: unknown): v is ArenaPhase {
  return (
    v === "lobby" ||
    v === "countdown" ||
    v === "question" ||
    v === "reveal" ||
    v === "leaderboard" ||
    v === "finished"
  );
}

/** Question-count contract: 10–100, zero 5-cap (Wave 43 spec). */
export const ARENA_MIN_QUESTIONS = 10;
export const ARENA_MAX_QUESTIONS = 100;

/** Host is considered gone after this long without a heartbeat. */
export const ARENA_HOST_STALE_MS = 15_000;
/** A player counts as "active" (blocks all-answered advance) while
 *  their last heartbeat is this fresh. Disconnected players never block
 *  progression — the timer is the backstop either way. */
export const ARENA_ACTIVE_WINDOW_MS = 30_000;
/** Answers arriving this long after phase_ends_at still count (network
 *  jitter), scored at zero speed bonus. Beyond it: rejected as late. */
export const ARENA_ANSWER_GRACE_MS = 2_000;

// ---------------------------------------------------------------------------
// Settings + band pacing / layout
// ---------------------------------------------------------------------------

export type ArenaRoomSettings = {
  /** Seconds to answer each question. */
  questionSeconds: number;
  countdownSeconds: number;
  revealSeconds: number;
  leaderboardSeconds: number;
};

export type ArenaBandPacing = ArenaRoomSettings & {
  band: ArenaPlayerBand;
  /** Hard capacity for NEW joiners (existing members always rejoin). */
  maxPlayers: number;
  /** Suggested leaderboard columns for the UI layout. */
  leaderboardColumns: number;
  /** Max leaderboard rows to show before collapsing to "you + top N". */
  leaderboardMaxRows: number;
  /** Team mode the UI should offer for this band. */
  teamMode: "none" | "pairs" | "teams";
  /** Default team count when teamMode is not "none" (0 otherwise). */
  defaultTeamCount: number;
};

const BAND_PACING: Record<ArenaPlayerBand, ArenaBandPacing> = {
  solo: {
    band: "solo",
    questionSeconds: 20,
    countdownSeconds: 3,
    revealSeconds: 4,
    leaderboardSeconds: 4,
    maxPlayers: 1,
    leaderboardColumns: 1,
    leaderboardMaxRows: 1,
    teamMode: "none",
    defaultTeamCount: 0,
  },
  duo: {
    band: "duo",
    questionSeconds: 20,
    countdownSeconds: 3,
    revealSeconds: 4,
    leaderboardSeconds: 5,
    maxPlayers: 2,
    leaderboardColumns: 1,
    leaderboardMaxRows: 2,
    teamMode: "none",
    defaultTeamCount: 0,
  },
  group: {
    band: "group",
    questionSeconds: 25,
    countdownSeconds: 3,
    revealSeconds: 5,
    leaderboardSeconds: 6,
    maxPlayers: 6,
    leaderboardColumns: 2,
    leaderboardMaxRows: 6,
    teamMode: "pairs",
    defaultTeamCount: 2,
  },
  classroom: {
    band: "classroom",
    // 30+ students on school Wi-Fi need the longest window; the
    // leaderboard collapses to top rows + your own row (F3).
    questionSeconds: 30,
    countdownSeconds: 4,
    revealSeconds: 6,
    leaderboardSeconds: 8,
    maxPlayers: 60,
    leaderboardColumns: 3,
    leaderboardMaxRows: 10,
    teamMode: "teams",
    defaultTeamCount: 4,
  },
};

/** Pacing/layout defaults for a band. Returns a copy — safe to mutate. */
export function bandPacing(band: ArenaPlayerBand): ArenaBandPacing {
  return { ...BAND_PACING[band] };
}

/**
 * Resolve effective settings: band defaults with host overrides clamped
 * to sane bounds. Unknown/garbage override values fall back to defaults
 * (never NaN, never zero-length phases that would skip questions).
 */
export function resolveArenaSettings(
  band: ArenaPlayerBand,
  overrides?: Partial<ArenaRoomSettings> | null
): ArenaRoomSettings {
  const base = BAND_PACING[band];
  const clamp = (v: unknown, fallback: number, lo: number, hi: number) =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.min(hi, Math.max(lo, Math.round(v)))
      : fallback;
  return {
    questionSeconds: clamp(overrides?.questionSeconds, base.questionSeconds, 5, 120),
    countdownSeconds: clamp(overrides?.countdownSeconds, base.countdownSeconds, 1, 15),
    revealSeconds: clamp(overrides?.revealSeconds, base.revealSeconds, 2, 30),
    leaderboardSeconds: clamp(
      overrides?.leaderboardSeconds,
      base.leaderboardSeconds,
      2,
      30
    ),
  };
}

/** Duration of a timed phase in ms; lobby/finished are untimed (null). */
export function phaseDurationMs(
  phase: ArenaPhase,
  settings: ArenaRoomSettings
): number | null {
  switch (phase) {
    case "countdown":
      return settings.countdownSeconds * 1000;
    case "question":
      return settings.questionSeconds * 1000;
    case "reveal":
      return settings.revealSeconds * 1000;
    case "leaderboard":
      return settings.leaderboardSeconds * 1000;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Team balancing (group / classroom)
// ---------------------------------------------------------------------------

export type ArenaTeamPlayer = {
  userId: string;
  score: number;
  joinedAtMs: number;
};

export type ArenaTeamAssignment = {
  userId: string;
  teamIndex: number;
};

/**
 * Snake-draft team balancing: players sorted by score (desc, join order
 * tiebreak) are dealt 0,1,…,n-1,n-1,…,1,0,… so team totals stay close.
 * Pre-game (all scores 0) this is a deterministic round-robin in join
 * order. Pure and stable — same input, same teams, on every device.
 */
export function balanceTeams(
  players: ArenaTeamPlayer[],
  teamCount: number
): ArenaTeamAssignment[] {
  const teams = Math.max(1, Math.floor(teamCount) || 1);
  const sorted = [...players].sort(
    (a, b) => b.score - a.score || a.joinedAtMs - b.joinedAtMs
  );
  return sorted.map((p, i) => {
    const round = Math.floor(i / teams);
    const pos = i % teams;
    const teamIndex = round % 2 === 0 ? pos : teams - 1 - pos;
    return { userId: p.userId, teamIndex };
  });
}

/** Team score totals from assignments + player scores. */
export function teamTotals(
  players: ArenaTeamPlayer[],
  assignments: ArenaTeamAssignment[],
  teamCount: number
): number[] {
  const byId = new Map(players.map((p) => [p.userId, p.score]));
  const totals = Array.from({ length: Math.max(1, teamCount) }, () => 0);
  for (const a of assignments) {
    if (a.teamIndex >= 0 && a.teamIndex < totals.length) {
      totals[a.teamIndex] += Math.max(0, byId.get(a.userId) ?? 0);
    }
  }
  return totals;
}

// ---------------------------------------------------------------------------
// Join codes — 6-char unambiguous (lib/multiplayer.ts), displayed
// ARENA-XXXXXX, parsed forgivingly (prefix/spaces/case/hyphens).
// ---------------------------------------------------------------------------

export { JOIN_CODE_ALPHABET, JOIN_CODE_LENGTH, makeJoinCode };

/** Display form pinned in the lobby/in-game banner: "ARENA-XXXXXX". */
export function formatArenaCode(code: string): string {
  return `ARENA-${code.trim().toUpperCase()}`;
}

/**
 * Parse anything a player might type/paste/scan into the bare 6-char
 * code, or null when it cannot be a code. Accepts: "ABC234",
 * "arena-abc234", "ARENA ABC234", " arena - abc 234 ", mixed case.
 * Rejects wrong length and ambiguous characters (0/O/1/I/L) — those are
 * never in a real code, so accepting them would only mask a typo.
 */
export function parseArenaCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let s = input.trim().toUpperCase().replace(/[\s-]+/g, "");
  if (s.startsWith("ARENA")) s = s.slice("ARENA".length);
  if (!isValidJoinCode(s)) return null;
  return s;
}

/**
 * Create-with-unique-code retry: the DB unique constraint on
 * arena_live_rooms.code is the authority; on a unique violation we mint
 * a fresh code and try again (bounded). `attempt` performs the insert;
 * `isUniqueViolation` recognises the DB error shape. Non-unique errors
 * propagate immediately — retrying them would only hide real failures.
 */
export async function createWithUniqueCode<T>(args: {
  attempt: (code: string) => Promise<T>;
  isUniqueViolation: (error: unknown) => boolean;
  maxAttempts?: number;
  random?: () => number;
}): Promise<{ code: string; value: T; attempts: number }> {
  const max = Math.max(1, Math.floor(args.maxAttempts ?? 8));
  let lastError: unknown = null;
  for (let i = 1; i <= max; i++) {
    const code = makeJoinCode(args.random);
    try {
      const value = await args.attempt(code);
      return { code, value, attempts: i };
    } catch (error) {
      lastError = error;
      if (!args.isUniqueViolation(error)) throw error;
    }
  }
  throw lastError ?? new Error("Could not mint a unique arena code.");
}

// ---------------------------------------------------------------------------
// Questions — host input validation + key stripping
// ---------------------------------------------------------------------------

/** Normalized server-side question (key included — NEVER sent raw). */
export type ArenaQuestion = {
  prompt: string;
  choices: string[];
  correctIndex: number;
  explanation: string | null;
};

/** Client-safe question. correctIndex present ONLY at/after reveal. */
export type ArenaPublicQuestion = {
  index: number;
  prompt: string;
  choices: string[];
  correctIndex: number | null;
  explanation: string | null;
};

export function validateQuestionCount(count: unknown): string | null {
  if (typeof count !== "number" || !Number.isInteger(count)) {
    return `Pick between ${ARENA_MIN_QUESTIONS} and ${ARENA_MAX_QUESTIONS} questions.`;
  }
  if (count < ARENA_MIN_QUESTIONS || count > ARENA_MAX_QUESTIONS) {
    return `Pick between ${ARENA_MIN_QUESTIONS} and ${ARENA_MAX_QUESTIONS} questions.`;
  }
  return null;
}

function normalizeForMatch(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Validate + normalize the host-supplied question set. Accepts both the
 * arena-room shape {prompt, choices, correctIndex} and the existing
 * generation shape {question, options, correctAnswer} (ArenaQuestionLike)
 * so the integration worker can pass generated games straight through.
 * A correctAnswer that matches no option (exact, then normalized) is an
 * ERROR — the key is never guessed. Count must be 10–100.
 */
export function validateArenaQuestions(
  input: unknown
): { ok: true; questions: ArenaQuestion[] } | { ok: false; error: string } {
  if (!Array.isArray(input)) {
    return { ok: false, error: "Send the question set for this room." };
  }
  const countError = validateQuestionCount(input.length);
  if (countError) return { ok: false, error: countError };

  const questions: ArenaQuestion[] = [];
  for (let i = 0; i < input.length; i++) {
    const raw = input[i] as Record<string, unknown> | null;
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: `Question ${i + 1} is missing.` };
    }
    const promptRaw =
      typeof raw.prompt === "string"
        ? raw.prompt
        : typeof raw.question === "string"
          ? raw.question
          : "";
    const prompt = promptRaw.trim();
    if (!prompt || prompt.length > 2000) {
      return { ok: false, error: `Question ${i + 1} needs a prompt.` };
    }
    const choicesRaw = Array.isArray(raw.choices)
      ? raw.choices
      : Array.isArray(raw.options)
        ? raw.options
        : null;
    if (!choicesRaw || choicesRaw.length < 2 || choicesRaw.length > 6) {
      return {
        ok: false,
        error: `Question ${i + 1} needs 2–6 answer choices.`,
      };
    }
    const choices = choicesRaw.map((c) =>
      typeof c === "string" ? c.trim() : ""
    );
    if (choices.some((c) => !c || c.length > 500)) {
      return { ok: false, error: `Question ${i + 1} has a blank choice.` };
    }
    let correctIndex = -1;
    if (typeof raw.correctIndex === "number") {
      correctIndex = raw.correctIndex;
    } else if (typeof raw.correctAnswer === "string") {
      const answer = raw.correctAnswer.trim();
      correctIndex = choices.findIndex((c) => c === answer);
      if (correctIndex < 0) {
        const wanted = normalizeForMatch(answer);
        correctIndex = choices.findIndex(
          (c) => normalizeForMatch(c) === wanted
        );
      }
      if (correctIndex < 0) {
        return {
          ok: false,
          error: `Question ${i + 1}'s correct answer is not one of its choices.`,
        };
      }
    }
    if (
      !Number.isInteger(correctIndex) ||
      correctIndex < 0 ||
      correctIndex >= choices.length
    ) {
      return {
        ok: false,
        error: `Question ${i + 1} needs a valid correct answer.`,
      };
    }
    const explanation =
      typeof raw.explanation === "string" && raw.explanation.trim()
        ? raw.explanation.trim().slice(0, 1000)
        : null;
    questions.push({ prompt, choices, correctIndex, explanation });
  }
  return { ok: true, questions };
}

/** Phases where revealing the key is the point of the phase. */
export function phaseRevealsKey(phase: ArenaPhase): boolean {
  return phase === "reveal" || phase === "leaderboard" || phase === "finished";
}

/**
 * THE key-stripping gate. Every question payload that leaves the server
 * is built here: correctIndex + explanation are null until reveal.
 */
export function publicQuestion(
  question: ArenaQuestion,
  index: number,
  phase: ArenaPhase
): ArenaPublicQuestion {
  const reveal = phaseRevealsKey(phase);
  return {
    index,
    prompt: question.prompt,
    choices: [...question.choices],
    correctIndex: reveal ? question.correctIndex : null,
    explanation: reveal ? question.explanation : null,
  };
}

// ---------------------------------------------------------------------------
// State machine
// ---------------------------------------------------------------------------

/** Legal phase transitions. `finished` is terminal. Host "finish" is
 *  legal from any live phase (end early / cancel from lobby). */
export const ARENA_LEGAL_TRANSITIONS: Record<ArenaPhase, readonly ArenaPhase[]> = {
  lobby: ["countdown", "finished"],
  countdown: ["question", "finished"],
  question: ["reveal", "finished"],
  reveal: ["leaderboard", "finished"],
  leaderboard: ["countdown", "finished"],
  finished: [],
};

export function canTransition(from: ArenaPhase, to: ArenaPhase): boolean {
  return ARENA_LEGAL_TRANSITIONS[from].includes(to);
}

export type ArenaRoomCoreState = {
  phase: ArenaPhase;
  questionIndex: number;
  questionCount: number;
};

export type ArenaTransitionResult =
  | { ok: true; phase: ArenaPhase; questionIndex: number }
  | { ok: false; error: string };

/**
 * The next state when a phase completes (timer expired, all answered,
 * or host advance). Pure: the server stamps phase_started_at/ends_at
 * from its own clock when it applies the result.
 */
export function nextArenaState(state: ArenaRoomCoreState): ArenaTransitionResult {
  const { phase, questionIndex, questionCount } = state;
  switch (phase) {
    case "lobby":
      return { ok: true, phase: "countdown", questionIndex: 0 };
    case "countdown":
      return { ok: true, phase: "question", questionIndex };
    case "question":
      return { ok: true, phase: "reveal", questionIndex };
    case "reveal":
      return { ok: true, phase: "leaderboard", questionIndex };
    case "leaderboard":
      if (questionIndex + 1 < questionCount) {
        return { ok: true, phase: "countdown", questionIndex: questionIndex + 1 };
      }
      return { ok: true, phase: "finished", questionIndex };
    case "finished":
      return { ok: false, error: "This game is already finished." };
  }
}

/** Host-initiated finish (legal from any non-finished phase). */
export function finishArenaState(state: ArenaRoomCoreState): ArenaTransitionResult {
  if (state.phase === "finished") {
    return { ok: false, error: "This game is already finished." };
  }
  return { ok: true, phase: "finished", questionIndex: state.questionIndex };
}

// ---------------------------------------------------------------------------
// Timer math — server timestamps + client clock offset
// ---------------------------------------------------------------------------

/**
 * Estimate (serverClock − clientClock) from one round trip: the server
 * stamped `serverNowMs` somewhere between client send and receive; the
 * midpoint is the standard unbiased estimate. Clients keep the estimate
 * with the smallest round trip (see arenaRoomClient).
 */
export function estimateClockOffsetMs(args: {
  serverNowMs: number;
  clientSentAtMs: number;
  clientReceivedAtMs: number;
}): number {
  const midpoint = (args.clientSentAtMs + args.clientReceivedAtMs) / 2;
  return Math.round(args.serverNowMs - midpoint);
}

/** Client's best estimate of server time right now. */
export function serverNowEstimateMs(clientNowMs: number, offsetMs: number): number {
  return clientNowMs + offsetMs;
}

/**
 * Milliseconds left in the current phase, from the SERVER's
 * phaseEndsAt. `clientNowMs + offsetMs` estimates server now, so a
 * device clock that is minutes wrong still counts down in sync.
 * Null when the phase is untimed (lobby/finished).
 */
export function remainingMs(args: {
  phaseEndsAtMs: number | null;
  clientNowMs: number;
  offsetMs?: number;
}): number | null {
  if (args.phaseEndsAtMs === null) return null;
  const serverNow = serverNowEstimateMs(args.clientNowMs, args.offsetMs ?? 0);
  return Math.max(0, args.phaseEndsAtMs - serverNow);
}

export function isPhaseExpired(args: {
  phaseEndsAtMs: number | null;
  serverNowMs: number;
}): boolean {
  return args.phaseEndsAtMs !== null && args.serverNowMs >= args.phaseEndsAtMs;
}

// ---------------------------------------------------------------------------
// Scoring — base + speed (server-received timestamp) + streak bonus
// ---------------------------------------------------------------------------

export const ARENA_BASE_POINTS = 500;
export const ARENA_MAX_SPEED_BONUS = 500;
export const ARENA_STREAK_BONUS_PER_STEP = 25;
export const ARENA_STREAK_BONUS_CAP_STEPS = 8;

export type ArenaAnswerEvent = {
  questionIndex: number;
  choiceIndex: number;
  correct: boolean;
  points: number;
  /** Streak AFTER this answer (0 when wrong). Realm mechanics (D2)
   *  derive their state from this event server-side. */
  streak: number;
  /** Server-measured ms from question start to answer receipt. */
  speedMs: number;
};

/**
 * Score one answer. Speed is measured between SERVER timestamps
 * (question phase start → answer receipt), so a fast device clock or a
 * forged client timestamp gains nothing. Wrong = 0 points, streak reset.
 */
export function scoreAnswer(args: {
  correct: boolean;
  questionIndex: number;
  choiceIndex: number;
  questionStartedAtMs: number;
  answeredAtMs: number;
  questionSeconds: number;
  streakBefore: number;
}): ArenaAnswerEvent {
  const speedMs = Math.max(0, args.answeredAtMs - args.questionStartedAtMs);
  if (!args.correct) {
    return {
      questionIndex: args.questionIndex,
      choiceIndex: args.choiceIndex,
      correct: false,
      points: 0,
      streak: 0,
      speedMs,
    };
  }
  const windowMs = Math.max(1, args.questionSeconds * 1000);
  const fractionLeft = Math.min(1, Math.max(0, 1 - speedMs / windowMs));
  const speedBonus = Math.round(ARENA_MAX_SPEED_BONUS * fractionLeft);
  const streak = Math.max(0, Math.floor(args.streakBefore)) + 1;
  const streakBonus =
    ARENA_STREAK_BONUS_PER_STEP *
    Math.min(ARENA_STREAK_BONUS_CAP_STEPS, streak - 1);
  return {
    questionIndex: args.questionIndex,
    choiceIndex: args.choiceIndex,
    correct: true,
    points: ARENA_BASE_POINTS + speedBonus + streakBonus,
    streak,
    speedMs,
  };
}

// ---------------------------------------------------------------------------
// Idempotent answer application (one per player per question)
// ---------------------------------------------------------------------------

export type ArenaRecordedAnswer = ArenaAnswerEvent & {
  userId: string;
  answeredAtMs: number;
};

/**
 * Apply an answer to a player's recorded set. A second answer for the
 * same question (double-tap, retry, reconnect resend) returns the
 * EXISTING record with applied=false — never double-scored, never
 * changed. The DB unique(room_id,user_id,question_idx) is the hard
 * backstop; this is the same rule in pure form.
 */
export function applyAnswerIdempotent(
  existing: ArenaRecordedAnswer[],
  candidate: ArenaRecordedAnswer
): { applied: boolean; answer: ArenaRecordedAnswer; answers: ArenaRecordedAnswer[] } {
  const prior = existing.find(
    (a) => a.userId === candidate.userId && a.questionIndex === candidate.questionIndex
  );
  if (prior) return { applied: false, answer: prior, answers: existing };
  return { applied: true, answer: candidate, answers: [...existing, candidate] };
}

/** True when every ACTIVE player has answered the current question —
 *  the server may reveal early instead of waiting out the timer.
 *  Disconnected/stale players do not block (F1: a flickering Wi-Fi
 *  player rejoins to the reveal/leaderboard, score intact). */
export function allActiveAnswered(args: {
  players: Array<{ userId: string; connected: boolean; lastSeenAtMs: number }>;
  answeredUserIds: ReadonlySet<string> | readonly string[];
  serverNowMs: number;
  activeWindowMs?: number;
}): boolean {
  const answered =
    args.answeredUserIds instanceof Set
      ? args.answeredUserIds
      : new Set(args.answeredUserIds);
  const window = args.activeWindowMs ?? ARENA_ACTIVE_WINDOW_MS;
  const active = args.players.filter(
    (p) => p.connected && args.serverNowMs - p.lastSeenAtMs <= window
  );
  if (active.length === 0) return false;
  return active.every((p) => answered.has(p.userId));
}

// ---------------------------------------------------------------------------
// Players, leaderboard, host migration
// ---------------------------------------------------------------------------

export type ArenaPlayerSnapshot = {
  userId: string;
  displayName: string;
  score: number;
  streak: number;
  correctCount: number;
  answeredCount: number;
  connected: boolean;
  isHost: boolean;
  joinedAtMs: number;
  /** Opaque per-player realm state (D2-owned shape), {} when unset. */
  realm: Record<string, unknown>;
};

export type ArenaLeaderboardRow = ArenaPlayerSnapshot & {
  /** Competition rank: tied scores share a rank (1, 2, 2, 4). */
  rank: number;
};

/**
 * Leaderboard order: score desc, then correctCount desc, then earliest
 * joiner first (deterministic on every device). Ranks tie on score.
 */
export function sortLeaderboard(
  players: ArenaPlayerSnapshot[]
): ArenaLeaderboardRow[] {
  const sorted = [...players].sort(
    (a, b) =>
      b.score - a.score ||
      b.correctCount - a.correctCount ||
      a.joinedAtMs - b.joinedAtMs
  );
  let rank = 0;
  let lastScore: number | null = null;
  return sorted.map((p, i) => {
    if (lastScore === null || p.score !== lastScore) {
      rank = i + 1;
      lastScore = p.score;
    }
    return { ...p, rank };
  });
}

export type ArenaHostCandidate = {
  userId: string;
  connected: boolean;
  lastSeenAtMs: number;
  joinedAtMs: number;
};

/**
 * Host migration pick: the earliest-joined player who is currently
 * connected (fresh heartbeat). Null when nobody is connected — the room
 * is dormant, not dead; progression resumes on the next sync/heartbeat.
 */
export function pickHost(
  players: ArenaHostCandidate[],
  serverNowMs: number,
  staleMs: number = ARENA_HOST_STALE_MS
): string | null {
  const connected = players
    .filter((p) => p.connected && serverNowMs - p.lastSeenAtMs <= staleMs)
    .sort((a, b) => a.joinedAtMs - b.joinedAtMs);
  return connected.length > 0 ? connected[0].userId : null;
}

/** True when the current host has gone quiet long enough to migrate. */
export function isHostStale(args: {
  host: ArenaHostCandidate | null | undefined;
  serverNowMs: number;
  staleMs?: number;
}): boolean {
  if (!args.host) return true;
  const staleMs = args.staleMs ?? ARENA_HOST_STALE_MS;
  return (
    !args.host.connected || args.serverNowMs - args.host.lastSeenAtMs > staleMs
  );
}

// ---------------------------------------------------------------------------
// Join resolution (F1: rejoin preserves everything)
// ---------------------------------------------------------------------------

export type ArenaJoinResolution =
  | { kind: "rejoin"; preserveScore: true }
  | { kind: "new" }
  | { kind: "full"; error: string }
  | { kind: "finished"; error: string };

/**
 * Decide what a join means BEFORE touching the DB:
 *  - existing member → "rejoin": return their row exactly as it stands
 *    (score/streak/answers intact), whatever the phase — even finished
 *    (they can see final results) and even when the room is full.
 *  - new player + finished room → refused (results are final).
 *  - new player + at band capacity → refused as full.
 *  - otherwise → "new" (including mid-game late join: they enter on the
 *    current question with score 0; earlier questions are not theirs to
 *    answer).
 */
export function resolveJoin(args: {
  isExistingMember: boolean;
  phase: ArenaPhase;
  playerCount: number;
  band: ArenaPlayerBand;
}): ArenaJoinResolution {
  if (args.isExistingMember) return { kind: "rejoin", preserveScore: true };
  if (args.phase === "finished") {
    return { kind: "finished", error: "This game has already finished." };
  }
  if (args.playerCount >= bandPacing(args.band).maxPlayers) {
    return { kind: "full", error: "This room is full." };
  }
  return { kind: "new" };
}

// ---------------------------------------------------------------------------
// Snapshot (the wire contract) + resync merge
// ---------------------------------------------------------------------------

/** The caller's own state — always present so reconnect/late-join can
 *  render "you already answered / your score" without extra calls. */
export type ArenaOwnState = {
  userId: string;
  score: number;
  streak: number;
  correctCount: number;
  answeredCount: number;
  isHost: boolean;
  /** Own answer for the CURRENT question, or null if not answered yet.
   *  This is what makes a reconnect land intact mid-question (F1). */
  currentAnswer: {
    choiceIndex: number;
    correct: boolean;
    points: number;
  } | null;
};

/**
 * Delta-friendly snapshot (F3): `version` increments on every room
 * mutation; clients pass sinceVersion and the server replies
 * {unchanged:true} instead of re-sending. Payload is O(players) with
 * fixed-size rows + the current question only — no answer history, so a
 * 40-student classroom snapshot stays a few KB and a per-answer
 * broadcast never re-sends history.
 */
export type ArenaRoomSnapshot = {
  code: string;
  displayCode: string;
  roomId: string;
  hostId: string;
  band: ArenaPlayerBand;
  realm: ArenaRealmId;
  phase: ArenaPhase;
  questionIndex: number;
  questionCount: number;
  /** Server epoch ms when the current phase started / ends (null =
   *  untimed phase). Clients count down with their clock offset. */
  phaseStartedAtMs: number | null;
  phaseEndsAtMs: number | null;
  /** Server epoch ms at snapshot build — clock-offset estimation. */
  serverNowMs: number;
  version: number;
  settings: ArenaRoomSettings;
  pacing: ArenaBandPacing;
  /** Current question, key-stripped until reveal; null in lobby. */
  question: ArenaPublicQuestion | null;
  players: ArenaPlayerSnapshot[];
  leaderboard: ArenaLeaderboardRow[];
  /** How many players have answered the current question (count only —
   *  never who picked what, pre-reveal). */
  answeredThisQuestion: number;
  own: ArenaOwnState;
  /** Opaque room-level realm state (D2-owned shape). */
  realmState: Record<string, unknown>;
};

export type ArenaPendingAnswer = {
  questionIndex: number;
  choiceIndex: number;
};

export type ArenaResyncResult = {
  snapshot: ArenaRoomSnapshot;
  /** What happened to a locally-pending (unconfirmed) own answer:
   *  confirmed — server has it; still-pending — server has not recorded
   *  it and the question is still live (safe to resend, idempotent);
   *  dropped — the game moved past that question without it. */
  pending: "none" | "confirmed" | "still-pending" | "dropped";
};

/**
 * Monotonic snapshot acceptance (Wave 43.6, two-screen round 2):
 * the host answered Q1 and bounced back to a stale 1-player lobby —
 * a slow/out-of-order state response (poll started before start/
 * answer, delivered after) overwrote newer state. Room `version`
 * only ever increases server-side, so a snapshot for the SAME room
 * with a LOWER version than the one already rendered is stale by
 * definition and must never be accepted, whatever transport
 * delivered it. Equal version is fine (idempotent re-delivery);
 * a different room code always wins (new room).
 */
export function shouldAcceptArenaSnapshot(
  current: ArenaRoomSnapshot | null,
  next: ArenaRoomSnapshot
): boolean {
  if (!current) return true;
  if (current.code !== next.code) return true;
  return next.version >= current.version;
}

/**
 * Wire-shape diagnostic (Wave 43.6): pin the snapshot contract the
 * client depends on, so a malformed/partial state response is
 * detected and logged instead of silently rendering stale UI.
 * Returns a list of problems; empty = shape is sound.
 */
export function arenaSnapshotShapeProblems(value: unknown): string[] {
  const problems: string[] = [];
  if (!value || typeof value !== "object") return ["snapshot is not an object"];
  const snap = value as Record<string, unknown>;
  for (const key of ["code", "displayCode", "roomId", "hostId", "phase"]) {
    if (typeof snap[key] !== "string" || !(snap[key] as string)) {
      problems.push(`${key} missing/not a string`);
    }
  }
  for (const key of ["questionIndex", "questionCount", "serverNowMs", "version"]) {
    if (typeof snap[key] !== "number" || !Number.isFinite(snap[key] as number)) {
      problems.push(`${key} missing/not a finite number`);
    }
  }
  if (!Array.isArray(snap.players)) problems.push("players missing/not an array");
  if (!Array.isArray(snap.leaderboard)) problems.push("leaderboard missing/not an array");
  const own = snap.own as Record<string, unknown> | null;
  if (!own || typeof own !== "object" || typeof own.userId !== "string") {
    problems.push("own.userId missing");
  }
  if (!snap.realmState || typeof snap.realmState !== "object") {
    problems.push("realmState missing/not an object");
  }
  return problems;
}

/**
 * Reconnect resync merge: the server snapshot ALWAYS wins (it is the
 * authority); the only local state reconciled is the caller's own
 * pending answer, classified against the snapshot so the UI can show
 * confirmed / resend / honestly-dropped instead of guessing.
 */
export function mergeResyncSnapshot(args: {
  local: ArenaRoomSnapshot | null;
  server: ArenaRoomSnapshot;
  pendingAnswer?: ArenaPendingAnswer | null;
}): ArenaResyncResult {
  const { server, pendingAnswer } = args;
  if (!pendingAnswer) return { snapshot: server, pending: "none" };
  const own = server.own.currentAnswer;
  if (
    server.questionIndex === pendingAnswer.questionIndex &&
    own !== null &&
    own.choiceIndex === pendingAnswer.choiceIndex
  ) {
    return { snapshot: server, pending: "confirmed" };
  }
  if (
    server.phase === "question" &&
    server.questionIndex === pendingAnswer.questionIndex &&
    own === null
  ) {
    return { snapshot: server, pending: "still-pending" };
  }
  return { snapshot: server, pending: "dropped" };
}

/** Missing-table detection (42P01 / PGRST205), mirroring
 *  lib/reviews.ts isMissingReviewsTable: needsMigration, never a fake
 *  room. The table-name check keeps unrelated missing tables honest. */
const ARENA_TABLE_NAME_RE = /arena_live_(rooms|players|questions|answers)/i;
export function isMissingArenaTable(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const message = error.message ?? "";
  if (error.code === "42P01" || error.code === "PGRST205") {
    return !message || ARENA_TABLE_NAME_RE.test(message);
  }
  if (!ARENA_TABLE_NAME_RE.test(message)) return false;
  return (
    /relation .* does not exist/i.test(message) ||
    /could not find the table .* in the schema cache/i.test(message)
  );
}

export function isUniqueViolation(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  return error.code === "23505" || /duplicate key|unique constraint/i.test(error.message ?? "");
}
