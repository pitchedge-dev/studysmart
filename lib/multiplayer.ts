/**
 * Battle Arena multiplayer — pure logic (no network, no DB, no DOM).
 *
 * Join codes, wager math, sudden-death tiebreaks, boss battles, and
 * ghost-race progress, plus Co-Op Relay turn rotation and the shared
 * team score. Everything here is deterministic given its inputs, so it is tested in lib/multiplayer.test.ts with plain
 * node:assert. The component (components/BattleArena.tsx) owns the
 * Supabase lobby transport and the QR rendering; this file owns the
 * rules, so a rule can never silently drift between the UI and the
 * math.
 *
 * Nothing here invents data: a ghost is only ever built from a
 * recorded arena_scores row (see fetchGhostCandidates in
 * lib/arenaScores.ts), and a wager can only move points the player
 * actually has.
 */

// ---------------------------------------------------------------------------
// Join codes
// ---------------------------------------------------------------------------

/** 6-character codes from unambiguous characters only — no 0/O, 1/I/l,
 *  so a code read off a friend's screen can never be misread. */
export const JOIN_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const JOIN_CODE_LENGTH = 6;

/** A random 6-character join code. `random` is injectable for tests
 *  (defaults to Math.random); it must return a float in [0, 1). */
export function makeJoinCode(random: () => number = Math.random): string {
  let code = "";
  for (let i = 0; i < JOIN_CODE_LENGTH; i++) {
    const idx = Math.floor(random() * JOIN_CODE_ALPHABET.length);
    code += JOIN_CODE_ALPHABET[idx];
  }
  return code;
}

/** True when the string is exactly a 6-character code from the
 *  unambiguous alphabet (case-insensitive input is normalised). */
export function isValidJoinCode(input: string): boolean {
  const code = input.trim().toUpperCase();
  if (code.length !== JOIN_CODE_LENGTH) return false;
  for (const ch of code) {
    if (!JOIN_CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}

/** Normalise a typed code (trim + upper-case) for lookup. */
export function normaliseJoinCode(input: string): string {
  return input.trim().toUpperCase();
}

/** The URL a QR code encodes: this site's origin + ?join=CODE, so a
 *  friend scanning it lands straight in the Arena with the code
 *  pre-filled. No third-party QR service is involved anywhere. */
export function buildJoinUrl(origin: string, code: string): string {
  return `${origin.replace(/\/$/, "")}/?join=${normaliseJoinCode(code)}`;
}

// ---------------------------------------------------------------------------
// Wager Mode — bet on the final round, capped at half your points.
// ---------------------------------------------------------------------------

/** A wager can never be more than half of the points the player
 *  actually has right now. */
export const MAX_WAGER_FRACTION = 0.5;

/** Cap a proposed bet at 50% of current points (and at zero — a bet
 *  can never be negative, and a player with no points cannot bet). */
export function capWager(currentPoints: number, proposedBet: number): number {
  const points = Math.max(0, Math.floor(currentPoints));
  const bet = Math.max(0, Math.floor(proposedBet));
  return Math.min(bet, Math.floor(points * MAX_WAGER_FRACTION));
}

/** Settle a wager: win the final round and the bet is added; lose it
 *  and the bet is taken away. The result can never go negative. */
export function applyWager(
  currentPoints: number,
  bet: number,
  won: boolean
): { points: number; delta: number } {
  const capped = capWager(currentPoints, bet);
  const delta = capped === 0 ? 0 : won ? capped : -capped;
  return { points: Math.max(0, currentPoints + delta), delta };
}

// ---------------------------------------------------------------------------
// Sudden Death — a tie at the end goes to overtime tiebreakers.
// ---------------------------------------------------------------------------

/** True when two or more players share the top score. */
export function isTie(scores: number[]): boolean {
  if (scores.length < 2) return false;
  const top = Math.max(...scores);
  return scores.filter((s) => s === top).length > 1;
}

/** Indices of the players tied at the top score, in player order. */
export function tiedPlayerIndices(scores: number[]): number[] {
  const top = Math.max(...scores);
  return scores.map((s, i) => (s === top ? i : -1)).filter((i) => i >= 0);
}

/**
 * Pick overtime tiebreaker questions from the game just played.
 * The questions are shuffled and taken from the front — a tiebreaker
 * is a re-ask of a question from the same game (there are no unseen
 * questions left at the end of a game), and the caller labels them as
 * re-asked so nobody mistakes them for fresh questions. `usedIds`
 * (question texts already used as tiebreakers this overtime) are
 * skipped, so the same question is never asked twice in one overtime.
 * Returns at most `count` questions, fewer when the pool runs out.
 */
export function pickTiebreakerQuestions<T extends { question: string }>(
  pool: T[],
  usedIds: Set<string>,
  count: number,
  random: () => number = Math.random
): T[] {
  const fresh = pool.filter((q) => !usedIds.has(q.question));
  const shuffled = [...fresh];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, Math.max(0, count));
}

/**
 * Resolve one overtime round: every tied player has answered the same
 * tiebreaker question and earned `roundScores` (points this round,
 * per player index). Returns the single leading player index when
 * exactly one tied player now leads, or null when the tie survives
 * (or nobody was tied). The caller keeps playing rounds while this
 * returns null and tiebreaker questions remain.
 */
export function resolveSuddenDeathRound(
  baseScores: number[],
  roundScores: number[]
): number | null {
  const tied = tiedPlayerIndices(baseScores);
  if (tied.length < 2) return null;
  const totals = baseScores.map((s, i) => s + (roundScores[i] ?? 0));
  const leaders = tied.filter((i) => totals[i] === Math.max(...tied.map((j) => totals[j])));
  return leaders.length === 1 ? leaders[0] : null;
}

// ---------------------------------------------------------------------------
// Boss Battles — a real boss entity with HP on both sides.
// ---------------------------------------------------------------------------

export type BossDifficulty = "easy" | "medium" | "hard";

export type BossEntity = {
  name: string;
  difficulty: BossDifficulty;
  maxHp: number;
  hp: number;
};

/** Boss names per difficulty — fixed labels, not invented content:
 *  the boss is a named opponent for the battle, its HP is the game. */
export const BOSS_NAMES: Record<BossDifficulty, string> = {
  easy: "Quizling",
  medium: "Brain Brute",
  hard: "Final Boss: The Examiner",
};

/** Boss HP per difficulty: harder bosses take more correct answers. */
export const BOSS_MAX_HP: Record<BossDifficulty, number> = {
  easy: 50,
  medium: 100,
  hard: 150,
};

/** The player's HP — the same for every difficulty. */
export const PLAYER_MAX_HP = 100;

/** Damage a wrong answer (or a time-out) lets the boss deal. */
export const BOSS_HIT_DAMAGE = 10;

/** Base damage per correct answer; a streak adds +2 per step of
 *  streak beyond the first, so streaks matter against the boss. */
export const BOSS_BASE_DAMAGE = 10;
export const BOSS_STREAK_DAMAGE_PER_STEP = 2;

/** A fresh boss at full HP for the difficulty. */
export function createBoss(difficulty: BossDifficulty): BossEntity {
  const maxHp = BOSS_MAX_HP[difficulty];
  return { name: BOSS_NAMES[difficulty], difficulty, maxHp, hp: maxHp };
}

/** Damage one correct answer deals: base 10 + 2 per streak step
 *  past the first (streak 1 → 10, streak 3 → 14, streak 5 → 18). */
export function damageForCorrectAnswer(streak: number): number {
  return BOSS_BASE_DAMAGE + Math.max(0, streak - 1) * BOSS_STREAK_DAMAGE_PER_STEP;
}

export type BossBattleState = {
  boss: BossEntity;
  playerHp: number;
  playerMaxHp: number;
};

/** A fresh boss battle: full-HP boss, full-HP player. */
export function createBossBattle(difficulty: BossDifficulty): BossBattleState {
  return { boss: createBoss(difficulty), playerHp: PLAYER_MAX_HP, playerMaxHp: PLAYER_MAX_HP };
}

/** Apply a correct answer (current streak AFTER this answer, so a
 *  3-in-a-row deals more than a lone correct answer). */
export function applyBossCorrectAnswer(
  state: BossBattleState,
  streakAfterAnswer: number
): BossBattleState {
  return {
    ...state,
    boss: {
      ...state.boss,
      hp: Math.max(0, state.boss.hp - damageForCorrectAnswer(streakAfterAnswer)),
    },
  };
}

/** Apply a wrong answer or a time-out: the boss hits the player. */
export function applyBossHit(state: BossBattleState): BossBattleState {
  return { ...state, playerHp: Math.max(0, state.playerHp - BOSS_HIT_DAMAGE) };
}

/** The boss is beaten when its HP hits zero. */
export function isBossDefeated(state: BossBattleState): boolean {
  return state.boss.hp <= 0;
}

/** The player is beaten when their HP hits zero. */
export function isPlayerDefeated(state: BossBattleState): boolean {
  return state.playerHp <= 0;
}

// ---------------------------------------------------------------------------
// Ghost Challenges — race a friend's RECORDED result.
// ---------------------------------------------------------------------------

/**
 * A friend's recorded result, as read from arena_scores. The
 * per-question breakdown is present only when the caller actually has
 * it (arena_scores stores aggregates, not per-question timing — see
 * fetchGhostCandidates); without it the ghost runs on an estimated
 * pace, and `hasPerQuestionTiming` says so honestly.
 */
export type GhostRecording = {
  userId: string;
  displayName: string;
  score: number;
  accuracy: number;
  bestStreak: number;
  correct: number;
  answered: number;
  questionCount: number;
  playedAt: string;
  /** Per-question results in play order, when available. */
  perQuestion?: Array<{ correct: boolean; seconds: number }>;
};

export function ghostHasPerQuestionTiming(rec: GhostRecording): boolean {
  return Array.isArray(rec.perQuestion) && rec.perQuestion.length > 0;
}

/**
 * The ghost's score after `answeredCount` questions have been played.
 * With per-question results this is exact (the ghost's real points
 * question by question — each correct answer is worth the game's
 * per-question points only when the caller supplies them; without
 * per-question points the estimate below is used instead). Without
 * per-question timing the ghost's final score is spread evenly over
 * the questions — an ESTIMATE, and the caller must label it as one.
 */
export function ghostScoreAfterQuestions(
  rec: GhostRecording,
  answeredCount: number,
  pointsPerQuestion?: number
): number {
  const n = Math.max(0, Math.min(answeredCount, rec.questionCount));
  if (rec.perQuestion && rec.perQuestion.length > 0) {
    const perQ = pointsPerQuestion ?? 0;
    let score = 0;
    for (let i = 0; i < Math.min(n, rec.perQuestion.length); i++) {
      if (rec.perQuestion[i].correct) score += perQ;
    }
    // Without per-question point values the exact total is unknown;
    // fall back to the proportional estimate rather than inventing
    // points.
    if (perQ <= 0) return ghostPaceEstimate(rec, n);
    return score;
  }
  return ghostPaceEstimate(rec, n);
}

/** Proportional pace: the ghost's final score spread evenly across
 *  the questions. Explicitly an estimate — never presented as the
 *  ghost's real per-question progress. */
export function ghostPaceEstimate(rec: GhostRecording, answeredCount: number): number {
  if (rec.questionCount <= 0) return 0;
  const n = Math.max(0, Math.min(answeredCount, rec.questionCount));
  return Math.round((rec.score * n) / rec.questionCount);
}

/**
 * The ghost's exact progress at time `tSeconds` into the game, from
 * per-question results with real timings: how many questions the
 * friend had answered by then, and their score at that moment
 * (correct answers × pointsPerQuestion). Returns null when the
 * recording has no per-question timing — there is no honest
 * time-based answer without it.
 */
export function ghostProgressAtTime(
  rec: GhostRecording,
  tSeconds: number,
  pointsPerQuestion: number
): { answered: number; score: number } | null {
  if (!rec.perQuestion || rec.perQuestion.length === 0) return null;
  let elapsed = 0;
  let answered = 0;
  let score = 0;
  for (const q of rec.perQuestion) {
    if (elapsed + q.seconds > tSeconds) break;
    elapsed += q.seconds;
    answered += 1;
    if (q.correct) score += pointsPerQuestion;
  }
  return { answered, score };
}

/** Is the player ahead of the ghost after `answeredCount` questions? */
export function isAheadOfGhost(
  playerScore: number,
  rec: GhostRecording,
  answeredCount: number,
  pointsPerQuestion?: number
): boolean {
  return playerScore > ghostScoreAfterQuestions(rec, answeredCount, pointsPerQuestion);
}

// ---------------------------------------------------------------------------
// Co-Op Relay — one team, taking turns, one shared score.
// ---------------------------------------------------------------------------
//
// A relay game is a lobby game with mode=relay: the team is the
// lobby's player list (joined via the existing join-code / QR flow),
// and teammates take turns answering questions on the device where
// the game was started — pass the device to whoever's turn it is.
// There is no live cross-device turn sync (the lobby is a waiting
// room; each device plays its own copy — see migration 0023), so the
// copy in the Arena says so plainly instead of claiming teammates
// answer live from their own devices.
//
// Rules, all pure here so they are tested in multiplayer.test.ts:
//  - turns rotate through the roster in join order, one question per
//    turn, wrapping to the first player after the last;
//  - every correct answer adds its points (the Arena's normal award:
//    base + speed + streak bonus, exactly as solo play awards them)
//    to the ONE team score — the team score is the sum of the
//    members' contributed points, never a separate invented number;
//  - a wrong answer or a time-out adds nothing and still passes the
//    turn (the existing per-question timer is the per-turn timer);
//  - per-player correct/answered counts come from the real answers
//    recorded during play, and the result screen shows them per
//    player next to the team total.

/** One teammate's real contribution to the relay, for the result
 *  screen. All four numbers come from play — nothing is estimated. */
export type RelayPlayerResult = {
  name: string;
  correct: number;
  answered: number;
  points: number;
};

/**
 * The relay roster, in turn order: the lobby players' real display
 * names when the game started from a lobby, trimmed, with blank
 * names dropped. With no lobby (or an empty lobby list) the team is
 * the local players, "Player 1" … "Player N" — the same labels the
 * Arena already uses for local play. A roster is never empty: at
 * least one player is always on the team.
 */
export function buildRelayRoster(
  lobbyDisplayNames: string[],
  fallbackCount: number
): string[] {
  const names = lobbyDisplayNames
    .map((n) => (n ?? "").trim())
    .filter((n) => n.length > 0);
  if (names.length > 0) return names;
  const count = Math.max(1, Math.floor(fallbackCount));
  return Array.from({ length: count }, (_, i) => `Player ${i + 1}`);
}

/** The next turn after `currentIndex`, wrapping to the first player
 *  after the last. A one-player (or empty) roster always stays on
 *  turn 0 — there is nobody to pass to. */
export function nextRelayTurnIndex(
  currentIndex: number,
  playerCount: number
): number {
  const count = Math.max(0, Math.floor(playerCount));
  if (count <= 1) return 0;
  return (Math.max(0, Math.floor(currentIndex)) + 1) % count;
}

/**
 * The shared team score: the sum of the first `playerCount`
 * members' contributed points. A correct answer adds its points to
 * the contributor's total and so to the team total; a wrong answer
 * adds nothing. Scores past the roster are never counted.
 */
export function relayTeamScore(scores: number[], playerCount: number): number {
  const count = Math.max(0, Math.floor(playerCount));
  let total = 0;
  for (let i = 0; i < count; i++) {
    total += Math.max(0, scores[i] ?? 0);
  }
  return total;
}

/**
 * The visible handoff line for the next turn — the banner the Arena
 * shows when the turn passes, so the switch is never silent. Null
 * when there is nobody to hand off to (no next player).
 */
export function relayHandoffMessage(nextName: string | null): string | null {
  const name = (nextName ?? "").trim();
  if (!name) return null;
  return `Now it's ${name}'s turn — pass the device to them.`;
}

/** Per-player results for the team result screen, from the answers
 *  actually recorded during play (`stats` and `scores` are the
 *  Arena's own per-player arrays, indexed the same as the roster).
 *  A player who never answered shows 0 correct of 0 — never a
 *  guessed count. */
export function relayPlayerResults(
  roster: string[],
  stats: Array<{ correct: number; answered: number }>,
  scores: number[]
): RelayPlayerResult[] {
  return roster.map((name, i) => ({
    name,
    correct: Math.max(0, stats[i]?.correct ?? 0),
    answered: Math.max(0, stats[i]?.answered ?? 0),
    points: Math.max(0, scores[i] ?? 0),
  }));
}
