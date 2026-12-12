/**
 * Battle Arena live rooms — server logic (Wave 43 Job D1 + F1/F3).
 *
 * All DB work for /api/arena-room/* lives here; the route files only
 * parse the request and shape the HTTP response. Do NOT import this
 * from a client component (it uses the service-role client).
 *
 * SECURITY MODEL:
 *  - Caller identity comes from the Supabase access token
 *    (Authorization: Bearer header or body accessToken, the existing
 *    friends/reviews pattern) verified via auth.getUser.
 *  - Every read/write then goes through the SERVICE-ROLE client with
 *    membership/host checks in code. That is what lets
 *    arena_live_questions have NO client SELECT policy: answer keys
 *    exist only in that table and in this module's memory, and every
 *    payload is built by buildSnapshot()/publicQuestion() which strip
 *    the key until reveal.
 *  - If the service-role key is not configured the routes answer an
 *    honest 503 { needsServiceRole: true } — never a degraded mode
 *    where keys or scores are client-trusted.
 *  - Migration 0064 not applied yet → 503 { needsMigration: true }.
 *
 * PROGRESSION IS SERVER-DRIVEN: advanceIfDue() runs opportunistically
 * on state/answer/action/heartbeat calls. A phase advances when its
 * server timer expires or (question phase) every active player has
 * answered — any member's sync call can drive it, so a host disconnect
 * never freezes the game. Host migration (earliest-joined connected
 * player) runs on the same calls when the host heartbeat goes stale.
 * Phase writes are optimistic-concurrency guarded by rooms.version, so
 * 40 students syncing at once produce exactly one transition.
 *
 * REALM STATE: rooms.realm_state / players.realm are opaque jsonb owned
 * by the D2 realm-mechanics worker. This core never interprets them:
 * the host may replace room realm_state via action=realm-state with an
 * expectedVersion check, and every answer response carries the scored
 * event {correct, points, streak, speedMs} so realm state can be
 * derived server-side by D2 functions at integration time.
 *
 * F1: join/rejoin never resets an existing player row (score, streak,
 * answers intact); leave only flips connected=false. Snapshots always
 * include own.currentAnswer so a reconnect lands mid-question intact.
 * F3: snapshots are O(players), current-question only, versioned for
 * sinceVersion delta replies; no answer history is ever embedded.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceRole, getSupabaseWithToken } from "./supabase";
import { checkNameAllowed, safeDisplayName } from "./nameFilter";
import {
  ARENA_ANSWER_GRACE_MS,
  allActiveAnswered,
  bandPacing,
  createWithUniqueCode,
  finishArenaState,
  formatArenaCode,
  isArenaPhase,
  isArenaPlayerBand,
  isArenaRealmId,
  isHostStale,
  isMissingArenaTable,
  isPhaseExpired,
  isUniqueViolation,
  nextArenaState,
  parseArenaCode,
  phaseDurationMs,
  pickHost,
  publicQuestion,
  resolveArenaSettings,
  resolveJoin,
  scoreAnswer,
  sortLeaderboard,
  validateArenaQuestions,
  type ArenaAnswerEvent,
  type ArenaPhase,
  type ArenaPlayerBand,
  type ArenaPlayerSnapshot,
  type ArenaRealmId,
  type ArenaRoomSettings,
  type ArenaRoomSnapshot,
} from "./arenaRoom";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class ArenaRouteError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(typeof body.error === "string" ? body.error : "Arena room error");
    this.status = status;
    this.body = body;
  }
}

function dbError(context: string, error: { code?: string; message?: string }): never {
  if (isMissingArenaTable(error)) {
    throw new ArenaRouteError(503, {
      error:
        "Live Arena rooms aren't set up yet — please try again later. Nothing was saved.",
      needsMigration: true,
    });
  }
  // Code + message only: PostgREST details can carry row values.
  console.error(`[arena-room] ${context} failed:`, error.code ?? "", error.message ?? "");
  throw new ArenaRouteError(500, {
    error: "Something went wrong with the Arena room. Try again.",
  });
}

export function requireServiceRole(): SupabaseClient {
  const service = getSupabaseServiceRole();
  if (!service) {
    throw new ArenaRouteError(503, {
      error: "Live Arena rooms aren't set up yet — please try again later.",
      needsServiceRole: true,
    });
  }
  return service;
}

/** Resolve the caller from their session token. Null = not signed in. */
export async function authenticateArenaCaller(
  accessToken: unknown
): Promise<{ userId: string } | null> {
  const token =
    typeof accessToken === "string" && accessToken.trim()
      ? accessToken.trim()
      : null;
  if (!token) return null;
  const sb = getSupabaseWithToken(token);
  if (!sb) return null;
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return null;
  return { userId: data.user.id };
}

/** Token from Authorization header, falling back to body accessToken. */
export function arenaAccessToken(
  authorizationHeader: string | null,
  body?: Record<string, unknown> | null
): string | null {
  if (authorizationHeader?.startsWith("Bearer ")) {
    const token = authorizationHeader.slice("Bearer ".length).trim();
    if (token) return token;
  }
  const fromBody = body?.accessToken;
  return typeof fromBody === "string" && fromBody.trim() ? fromBody.trim() : null;
}

export async function requireArenaCaller(
  authorizationHeader: string | null,
  body?: Record<string, unknown> | null
): Promise<{ userId: string }> {
  const caller = await authenticateArenaCaller(
    arenaAccessToken(authorizationHeader, body)
  );
  if (!caller) {
    throw new ArenaRouteError(401, {
      error: "Sign in first — live Arena rooms need a real account.",
    });
  }
  return caller;
}

// ---------------------------------------------------------------------------
// Row shapes + mappers
// ---------------------------------------------------------------------------

type RoomRow = {
  id: string;
  code: string;
  host_id: string;
  band: string;
  realm: string;
  phase: string;
  question_index: number;
  question_count: number;
  phase_started_at: string | null;
  phase_ends_at: string | null;
  settings: Record<string, unknown> | null;
  realm_state: Record<string, unknown> | null;
  version: number;
};

type PlayerRow = {
  room_id: string;
  user_id: string;
  display_name: string;
  score: number;
  streak: number;
  correct_count: number;
  answered_count: number;
  realm: Record<string, unknown> | null;
  connected: boolean;
  last_seen_at: string;
  joined_at: string;
};

const ROOM_COLUMNS =
  "id, code, host_id, band, realm, phase, question_index, question_count, phase_started_at, phase_ends_at, settings, realm_state, version";
const PLAYER_COLUMNS =
  "room_id, user_id, display_name, score, streak, correct_count, answered_count, realm, connected, last_seen_at, joined_at";

function roomBand(room: RoomRow): ArenaPlayerBand {
  return isArenaPlayerBand(room.band) ? room.band : "group";
}
function roomRealm(room: RoomRow): ArenaRealmId {
  return isArenaRealmId(room.realm) ? room.realm : "crystal-vault";
}
function roomPhase(room: RoomRow): ArenaPhase {
  return isArenaPhase(room.phase) ? room.phase : "lobby";
}
function roomSettings(room: RoomRow): ArenaRoomSettings {
  return resolveArenaSettings(
    roomBand(room),
    (room.settings ?? {}) as Partial<ArenaRoomSettings>
  );
}
function toMs(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}
function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function playerSnapshot(room: RoomRow, p: PlayerRow): ArenaPlayerSnapshot {
  return {
    userId: p.user_id,
    displayName: p.display_name,
    score: p.score,
    streak: p.streak,
    correctCount: p.correct_count,
    answeredCount: p.answered_count,
    connected: p.connected,
    isHost: p.user_id === room.host_id,
    joinedAtMs: toMs(p.joined_at) ?? 0,
    realm: asRecord(p.realm),
  };
}

// ---------------------------------------------------------------------------
// Loads
// ---------------------------------------------------------------------------

async function loadRoomByCode(
  service: SupabaseClient,
  rawCode: unknown
): Promise<RoomRow> {
  const code = parseArenaCode(rawCode);
  if (!code) {
    throw new ArenaRouteError(400, {
      error: "That doesn't look like an Arena code. Check it and try again.",
    });
  }
  const { data, error } = await service
    .from("arena_live_rooms")
    .select(ROOM_COLUMNS)
    .eq("code", code)
    .maybeSingle();
  if (error) dbError("load room", error);
  if (!data) {
    throw new ArenaRouteError(404, {
      error: "No Arena room with that code. Check the code and try again.",
    });
  }
  return data as RoomRow;
}

async function loadRoomById(
  service: SupabaseClient,
  roomId: string
): Promise<RoomRow> {
  const { data, error } = await service
    .from("arena_live_rooms")
    .select(ROOM_COLUMNS)
    .eq("id", roomId)
    .single();
  if (error) dbError("reload room", error);
  return data as RoomRow;
}

async function loadPlayers(
  service: SupabaseClient,
  roomId: string
): Promise<PlayerRow[]> {
  const { data, error } = await service
    .from("arena_live_players")
    .select(PLAYER_COLUMNS)
    .eq("room_id", roomId)
    .order("joined_at", { ascending: true });
  if (error) dbError("load players", error);
  return (data ?? []) as PlayerRow[];
}

function requireMember(players: PlayerRow[], userId: string): PlayerRow {
  const me = players.find((p) => p.user_id === userId);
  if (!me) {
    throw new ArenaRouteError(403, {
      error: "Join this room with its code first.",
    });
  }
  return me;
}

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

/**
 * Build the wire snapshot. The current question is shaped ONLY through
 * publicQuestion() (key stripped until reveal); own.currentAnswer is
 * always included (F1); no answer history (F3).
 */
export async function buildSnapshot(
  service: SupabaseClient,
  room: RoomRow,
  players: PlayerRow[],
  userId: string,
  serverNowMs: number
): Promise<ArenaRoomSnapshot> {
  const phase = roomPhase(room);
  const band = roomBand(room);
  const settings = roomSettings(room);

  let question: ArenaRoomSnapshot["question"] = null;
  let answeredThisQuestion = 0;
  let ownAnswer: ArenaRoomSnapshot["own"]["currentAnswer"] = null;

  if (phase !== "lobby") {
    const { data: qRow, error: qError } = await service
      .from("arena_live_questions")
      .select("prompt, choices, correct_index, explanation")
      .eq("room_id", room.id)
      .eq("idx", room.question_index)
      .maybeSingle();
    if (qError) dbError("load question", qError);
    if (qRow) {
      const row = qRow as {
        prompt: string;
        choices: unknown;
        correct_index: number;
        explanation: string | null;
      };
      question = publicQuestion(
        {
          prompt: row.prompt,
          choices: Array.isArray(row.choices)
            ? row.choices.map((c) => String(c))
            : [],
          correctIndex: row.correct_index,
          explanation: row.explanation,
        },
        room.question_index,
        phase
      );
    }
    const { data: answers, error: aError } = await service
      .from("arena_live_answers")
      .select("user_id, choice_index, correct, points")
      .eq("room_id", room.id)
      .eq("question_idx", room.question_index);
    if (aError) dbError("load answers", aError);
    const rows = (answers ?? []) as Array<{
      user_id: string;
      choice_index: number;
      correct: boolean;
      points: number;
    }>;
    answeredThisQuestion = rows.length;
    const mine = rows.find((r) => r.user_id === userId);
    if (mine) {
      ownAnswer = {
        choiceIndex: mine.choice_index,
        correct: mine.correct,
        points: mine.points,
      };
    }
  }

  const me = players.find((p) => p.user_id === userId);
  const snapshots = players.map((p) => playerSnapshot(room, p));
  return {
    code: room.code,
    displayCode: formatArenaCode(room.code),
    roomId: room.id,
    hostId: room.host_id,
    band,
    realm: roomRealm(room),
    phase,
    questionIndex: room.question_index,
    questionCount: room.question_count,
    phaseStartedAtMs: toMs(room.phase_started_at),
    phaseEndsAtMs: toMs(room.phase_ends_at),
    serverNowMs,
    version: room.version,
    settings,
    pacing: bandPacing(band),
    question,
    players: snapshots,
    leaderboard: sortLeaderboard(snapshots),
    answeredThisQuestion,
    own: {
      userId,
      score: me?.score ?? 0,
      streak: me?.streak ?? 0,
      correctCount: me?.correct_count ?? 0,
      answeredCount: me?.answered_count ?? 0,
      isHost: room.host_id === userId,
      currentAnswer: ownAnswer,
    },
    realmState: asRecord(room.realm_state),
  };
}

// ---------------------------------------------------------------------------
// Mutations: version-guarded room updates, transitions, host migration
// ---------------------------------------------------------------------------

/**
 * Apply a room update guarded by the version we read. Returns the
 * updated row, or null when another writer won the race (caller
 * reloads — the transition still happened exactly once).
 */
async function updateRoomVersioned(
  service: SupabaseClient,
  room: RoomRow,
  patch: Record<string, unknown>,
  serverNowMs: number
): Promise<RoomRow | null> {
  const { data, error } = await service
    .from("arena_live_rooms")
    .update({
      ...patch,
      version: room.version + 1,
      updated_at: new Date(serverNowMs).toISOString(),
    })
    .eq("id", room.id)
    .eq("version", room.version)
    .select(ROOM_COLUMNS)
    .maybeSingle();
  if (error) dbError("update room", error);
  return (data as RoomRow | null) ?? null;
}

/** Stamp a phase transition with server timestamps. */
async function applyPhase(
  service: SupabaseClient,
  room: RoomRow,
  next: { phase: ArenaPhase; questionIndex: number },
  serverNowMs: number
): Promise<RoomRow | null> {
  const duration = phaseDurationMs(next.phase, roomSettings(room));
  return updateRoomVersioned(
    service,
    room,
    {
      phase: next.phase,
      question_index: next.questionIndex,
      phase_started_at: new Date(serverNowMs).toISOString(),
      phase_ends_at:
        duration === null
          ? null
          : new Date(serverNowMs + duration).toISOString(),
    },
    serverNowMs
  );
}

/** Bump version without a phase change (join/leave/answer visibility
 *  for sinceVersion delta checks). Best-effort: a lost race just means
 *  the other writer's bump already covers this change. */
async function bumpRoomVersion(
  service: SupabaseClient,
  room: RoomRow,
  serverNowMs: number
): Promise<RoomRow> {
  const updated = await updateRoomVersioned(service, room, {}, serverNowMs);
  return updated ?? loadRoomById(service, room.id);
}

/**
 * If the host heartbeat is stale, hand hosting to the earliest-joined
 * connected player. Returns the (possibly updated) room. No-op when
 * the host is fresh or nobody is connected (room dormant, not dead).
 */
async function maybeMigrateHost(
  service: SupabaseClient,
  room: RoomRow,
  players: PlayerRow[],
  serverNowMs: number
): Promise<RoomRow> {
  const host = players.find((p) => p.user_id === room.host_id);
  const hostCandidate = host
    ? {
        userId: host.user_id,
        connected: host.connected,
        lastSeenAtMs: toMs(host.last_seen_at) ?? 0,
        joinedAtMs: toMs(host.joined_at) ?? 0,
      }
    : null;
  if (!isHostStale({ host: hostCandidate, serverNowMs })) return room;
  const nextHostId = pickHost(
    players.map((p) => ({
      userId: p.user_id,
      connected: p.connected,
      lastSeenAtMs: toMs(p.last_seen_at) ?? 0,
      joinedAtMs: toMs(p.joined_at) ?? 0,
    })),
    serverNowMs
  );
  if (!nextHostId || nextHostId === room.host_id) return room;
  const updated = await updateRoomVersioned(
    service,
    room,
    { host_id: nextHostId },
    serverNowMs
  );
  return updated ?? loadRoomById(service, room.id);
}

/**
 * Server-driven progression: advance while the current phase is due
 * (timer expired, or question phase with every active player answered).
 * Bounded loop — a room nobody touched for an hour catches up at most
 * a few phases per call and never skips a question silently: each step
 * restamps phase times from NOW, so players always get a full window
 * on the phase they land in. Returns fresh room + players.
 */
export async function advanceIfDue(
  service: SupabaseClient,
  roomIn: RoomRow,
  playersIn: PlayerRow[],
  serverNowMs: number
): Promise<{ room: RoomRow; players: PlayerRow[]; advanced: boolean }> {
  let room = await maybeMigrateHost(service, roomIn, playersIn, serverNowMs);
  let players = playersIn;
  let advanced = false;

  for (let step = 0; step < 4; step++) {
    const phase = roomPhase(room);
    if (phase === "lobby" || phase === "finished") break;
    let due = isPhaseExpired({
      phaseEndsAtMs: toMs(room.phase_ends_at),
      serverNowMs,
    });
    if (!due && phase === "question") {
      const { data, error } = await service
        .from("arena_live_answers")
        .select("user_id")
        .eq("room_id", room.id)
        .eq("question_idx", room.question_index);
      if (error) dbError("load answered set", error);
      due = allActiveAnswered({
        players: players.map((p) => ({
          userId: p.user_id,
          connected: p.connected,
          lastSeenAtMs: toMs(p.last_seen_at) ?? 0,
        })),
        answeredUserIds: ((data ?? []) as Array<{ user_id: string }>).map(
          (r) => r.user_id
        ),
        serverNowMs,
      });
    }
    if (!due) break;
    const next = nextArenaState({
      phase,
      questionIndex: room.question_index,
      questionCount: room.question_count,
    });
    if (!next.ok) break;
    const updated = await applyPhase(service, room, next, serverNowMs);
    advanced = true;
    if (!updated) {
      // Another member's sync won the race — reload and stop; the
      // transition happened exactly once.
      room = await loadRoomById(service, room.id);
      players = await loadPlayers(service, room.id);
      break;
    }
    room = updated;
  }
  return { room, players, advanced };
}

// ---------------------------------------------------------------------------
// Display names (filtered server-side; client filter is only UX)
// ---------------------------------------------------------------------------

async function resolveDisplayName(
  service: SupabaseClient,
  userId: string,
  supplied: unknown
): Promise<string> {
  if (typeof supplied === "string" && supplied.trim()) {
    const name = supplied.trim().slice(0, 40);
    const check = checkNameAllowed(name);
    if (!check.ok) {
      throw new ArenaRouteError(422, {
        error: check.message ?? "Pick a different name for the Arena.",
      });
    }
    return name;
  }
  try {
    const { data } = await service
      .from("profiles")
      .select("display_name, username")
      .eq("user_id", userId)
      .maybeSingle();
    const row = data as { display_name?: unknown; username?: unknown } | null;
    const candidate =
      typeof row?.display_name === "string" && row.display_name.trim()
        ? row.display_name
        : typeof row?.username === "string"
          ? row.username
          : null;
    return safeDisplayName(candidate).slice(0, 40);
  } catch {
    return "Anonymous";
  }
}

// ---------------------------------------------------------------------------
// Endpoint logic (routes are thin wrappers over these)
// ---------------------------------------------------------------------------

export type CreateArenaRoomInput = {
  band: unknown;
  realm: unknown;
  questions: unknown;
  displayName?: unknown;
  settings?: unknown;
};

/**
 * POST /api/arena-room/create — host creates a room from a generated
 * question set (10–100). Keys are stored server-side only; the response
 * snapshot contains no key material.
 */
export async function createArenaRoom(
  userId: string,
  input: CreateArenaRoomInput
): Promise<{ snapshot: ArenaRoomSnapshot }> {
  const service = requireServiceRole();
  if (!isArenaPlayerBand(input.band)) {
    throw new ArenaRouteError(400, {
      error: "Pick how many people are playing: solo, duo, group, or classroom.",
    });
  }
  if (!isArenaRealmId(input.realm)) {
    throw new ArenaRouteError(400, { error: "Pick a realm for this game." });
  }
  const validated = validateArenaQuestions(input.questions);
  if (!validated.ok) {
    throw new ArenaRouteError(400, { error: validated.error });
  }
  const band = input.band;
  const settings = resolveArenaSettings(
    band,
    asRecord(input.settings) as Partial<ArenaRoomSettings>
  );
  const displayName = await resolveDisplayName(service, userId, input.displayName);
  const now = Date.now();

  const { value: room } = await createWithUniqueCode({
    isUniqueViolation: (e) =>
      isUniqueViolation(e as { code?: string; message?: string }),
    attempt: async (code) => {
      const { data, error } = await service
        .from("arena_live_rooms")
        .insert({
          code,
          host_id: userId,
          band,
          realm: input.realm,
          phase: "lobby",
          question_index: 0,
          question_count: validated.questions.length,
          settings,
          realm_state: {},
        })
        .select(ROOM_COLUMNS)
        .single();
      if (error) throw error;
      return data as RoomRow;
    },
  }).catch((error: { code?: string; message?: string }) => {
    dbError("create room", error);
    throw error; // unreachable — dbError throws
  });

  try {
    const { error: qError } = await service.from("arena_live_questions").insert(
      validated.questions.map((q, idx) => ({
        room_id: room.id,
        idx,
        prompt: q.prompt,
        choices: q.choices,
        correct_index: q.correctIndex,
        explanation: q.explanation,
      }))
    );
    if (qError) dbError("store questions", qError);
    const { error: pError } = await service.from("arena_live_players").insert({
      room_id: room.id,
      user_id: userId,
      display_name: displayName,
      connected: true,
      last_seen_at: new Date(now).toISOString(),
    });
    if (pError) dbError("seat host", pError);
  } catch (error) {
    // Never leave a half-created room behind (cascade removes children).
    await service.from("arena_live_rooms").delete().eq("id", room.id);
    throw error;
  }

  const players = await loadPlayers(service, room.id);
  return { snapshot: await buildSnapshot(service, room, players, userId, now) };
}

/**
 * POST /api/arena-room/join — join by code, or REJOIN (F1): an existing
 * member gets their exact row back — score/streak/answers untouched,
 * current question + own answered-state in the snapshot — whether they
 * were 30s late, flickered off Wi-Fi, or the room filled up meanwhile.
 * A brand-new player may late-join mid-game (score 0, current question).
 */
export async function joinArenaRoom(
  userId: string,
  input: { code: unknown; displayName?: unknown }
): Promise<{ snapshot: ArenaRoomSnapshot; rejoined: boolean; lateJoin: boolean }> {
  const service = requireServiceRole();
  const now = Date.now();
  let room = await loadRoomByCode(service, input.code);
  let players = await loadPlayers(service, room.id);
  // Catch the room up first so a late joiner lands on the live phase,
  // not a stale one (F1: current question intact).
  ({ room, players } = await advanceIfDue(service, room, players, now));

  const existing = players.find((p) => p.user_id === userId);
  const resolution = resolveJoin({
    isExistingMember: Boolean(existing),
    phase: roomPhase(room),
    playerCount: players.length,
    band: roomBand(room),
  });
  if (resolution.kind === "finished" || resolution.kind === "full") {
    throw new ArenaRouteError(409, { error: resolution.error });
  }

  if (resolution.kind === "rejoin" && existing) {
    // F1 score preservation: refresh presence ONLY. score/streak/counts
    // are deliberately absent from this update — a rejoin can never
    // reset progress. (Pinned in lib/arenaRoom.test.ts.)
    const { error } = await service
      .from("arena_live_players")
      .update({ connected: true, last_seen_at: new Date(now).toISOString() })
      .eq("room_id", room.id)
      .eq("user_id", userId);
    if (error) dbError("rejoin player", error);
    players = await loadPlayers(service, room.id);
    room = await maybeMigrateHost(service, room, players, now);
    return {
      snapshot: await buildSnapshot(service, room, players, userId, now),
      rejoined: true,
      lateJoin: false,
    };
  }

  const displayName = await resolveDisplayName(service, userId, input.displayName);
  const { error: insertError } = await service
    .from("arena_live_players")
    .insert({
      room_id: room.id,
      user_id: userId,
      display_name: displayName,
      connected: true,
      last_seen_at: new Date(now).toISOString(),
    });
  if (insertError) {
    if (isUniqueViolation(insertError)) {
      // Raced a duplicate join (double-tap / two tabs): treat as rejoin.
      players = await loadPlayers(service, room.id);
      return {
        snapshot: await buildSnapshot(service, room, players, userId, now),
        rejoined: true,
        lateJoin: false,
      };
    }
    dbError("join player", insertError);
  }
  players = await loadPlayers(service, room.id);
  room = await bumpRoomVersion(service, room, now);
  return {
    snapshot: await buildSnapshot(service, room, players, userId, now),
    rejoined: false,
    lateJoin: roomPhase(room) !== "lobby",
  };
}

/**
 * GET /api/arena-room/state?code=&sinceVersion= — member-only snapshot.
 * Runs advanceIfDue first (server-driven progression). With
 * sinceVersion equal to the current version, replies the tiny
 * { unchanged: true, version, serverNowMs } delta stub (F3).
 */
export async function getArenaRoomState(
  userId: string,
  input: { code: unknown; sinceVersion?: unknown }
): Promise<
  | { unchanged: true; version: number; serverNowMs: number }
  | { unchanged: false; snapshot: ArenaRoomSnapshot }
> {
  const service = requireServiceRole();
  const now = Date.now();
  let room = await loadRoomByCode(service, input.code);
  let players = await loadPlayers(service, room.id);
  requireMember(players, userId);
  ({ room, players } = await advanceIfDue(service, room, players, now));
  const since =
    typeof input.sinceVersion === "number"
      ? input.sinceVersion
      : typeof input.sinceVersion === "string"
        ? Number(input.sinceVersion)
        : NaN;
  if (Number.isFinite(since) && since === room.version) {
    return { unchanged: true, version: room.version, serverNowMs: now };
  }
  return {
    unchanged: false,
    snapshot: await buildSnapshot(service, room, players, userId, now),
  };
}

export type ArenaRoomAction =
  | "start"
  | "advance"
  | "sync"
  | "finish"
  | "realm-state";

/**
 * POST /api/arena-room/action — host-only start/advance/finish/
 * realm-state; sync is callable by ANY member (timer/all-answered
 * progression + host migration, so a dead host never freezes a room).
 */
export async function arenaRoomAction(
  userId: string,
  input: {
    code: unknown;
    action: unknown;
    realmState?: unknown;
    expectedVersion?: unknown;
  }
): Promise<{ snapshot: ArenaRoomSnapshot; advanced: boolean }> {
  const service = requireServiceRole();
  const now = Date.now();
  const action = input.action;
  if (
    action !== "start" &&
    action !== "advance" &&
    action !== "sync" &&
    action !== "finish" &&
    action !== "realm-state"
  ) {
    throw new ArenaRouteError(400, { error: "Unknown Arena room action." });
  }
  let room = await loadRoomByCode(service, input.code);
  let players = await loadPlayers(service, room.id);
  requireMember(players, userId);

  if (action === "sync") {
    const result = await advanceIfDue(service, room, players, now);
    return {
      snapshot: await buildSnapshot(
        service,
        result.room,
        result.players,
        userId,
        now
      ),
      advanced: result.advanced,
    };
  }

  // Host-only actions: migrate first in case the host went stale and
  // the caller is the rightful successor.
  room = await maybeMigrateHost(service, room, players, now);
  if (room.host_id !== userId) {
    throw new ArenaRouteError(403, {
      error: "Only the host can do that. Ask the host, or wait — hosting moves automatically if they disconnect.",
    });
  }

  if (action === "realm-state") {
    const expected =
      typeof input.expectedVersion === "number" ? input.expectedVersion : NaN;
    if (!Number.isFinite(expected) || expected !== room.version) {
      throw new ArenaRouteError(409, {
        error: "The room changed underneath you — resync and retry.",
        version: room.version,
      });
    }
    const updated = await updateRoomVersioned(
      service,
      room,
      { realm_state: asRecord(input.realmState) },
      now
    );
    if (!updated) {
      const fresh = await loadRoomById(service, room.id);
      throw new ArenaRouteError(409, {
        error: "The room changed underneath you — resync and retry.",
        version: fresh.version,
      });
    }
    return {
      snapshot: await buildSnapshot(service, updated, players, userId, now),
      advanced: false,
    };
  }

  const phase = roomPhase(room);
  let next: { phase: ArenaPhase; questionIndex: number };
  if (action === "start") {
    if (phase !== "lobby") {
      throw new ArenaRouteError(409, { error: "This game already started." });
    }
    next = { phase: "countdown", questionIndex: 0 };
  } else if (action === "finish") {
    const result = finishArenaState({
      phase,
      questionIndex: room.question_index,
      questionCount: room.question_count,
    });
    if (!result.ok) throw new ArenaRouteError(409, { error: result.error });
    next = result;
  } else {
    // advance: force the next phase now (skip remaining timer).
    if (phase === "lobby") {
      throw new ArenaRouteError(409, { error: "Start the game first." });
    }
    const result = nextArenaState({
      phase,
      questionIndex: room.question_index,
      questionCount: room.question_count,
    });
    if (!result.ok) throw new ArenaRouteError(409, { error: result.error });
    next = result;
  }

  const updated = await applyPhase(service, room, next, now);
  if (!updated) {
    // Lost a race with a member sync — return the fresh state instead
    // of erroring; the game still moved exactly once.
    room = await loadRoomById(service, room.id);
    players = await loadPlayers(service, room.id);
    return {
      snapshot: await buildSnapshot(service, room, players, userId, now),
      advanced: true,
    };
  }
  return {
    snapshot: await buildSnapshot(service, updated, players, userId, now),
    advanced: true,
  };
}

/**
 * POST /api/arena-room/answer — idempotent, server-scored. The unique
 * (room,user,question) constraint is the backstop: a duplicate submit
 * (double-tap, retry, reconnect resend) returns the ORIGINAL event with
 * duplicate=true and never double-scores. Response carries the scored
 * event for realm derivation (D2) plus a fresh snapshot.
 */
export async function submitArenaAnswer(
  userId: string,
  input: { code: unknown; questionIndex: unknown; choiceIndex: unknown }
): Promise<{
  event: ArenaAnswerEvent;
  duplicate: boolean;
  snapshot: ArenaRoomSnapshot;
}> {
  const service = requireServiceRole();
  const now = Date.now();
  let room = await loadRoomByCode(service, input.code);
  let players = await loadPlayers(service, room.id);
  const me = requireMember(players, userId);

  const questionIndex =
    typeof input.questionIndex === "number" ? input.questionIndex : NaN;
  const choiceIndex =
    typeof input.choiceIndex === "number" ? input.choiceIndex : NaN;
  if (!Number.isInteger(questionIndex) || !Number.isInteger(choiceIndex)) {
    throw new ArenaRouteError(400, { error: "Pick an answer choice." });
  }

  // Catch up non-question phases (an expired countdown becomes the live
  // question). Deliberately NOT advanceIfDue during the question phase:
  // it would reveal at phase_ends_at and kill the answer grace window
  // below. Expired-beyond-grace is handled after the duplicate check.
  if (roomPhase(room) !== "question") {
    ({ room, players } = await advanceIfDue(service, room, players, now));
  }

  // Duplicate first: if this player already answered this question,
  // return the recorded event whatever the phase now is (a reconnect
  // resend after reveal must confirm, not error — F1).
  const { data: prior, error: priorError } = await service
    .from("arena_live_answers")
    .select("choice_index, correct, points, speed_ms")
    .eq("room_id", room.id)
    .eq("user_id", userId)
    .eq("question_idx", questionIndex)
    .maybeSingle();
  if (priorError) dbError("check prior answer", priorError);
  if (prior) {
    const row = prior as {
      choice_index: number;
      correct: boolean;
      points: number;
      speed_ms: number;
    };
    ({ room, players } = await advanceIfDue(service, room, players, now));
    const freshMe = players.find((p) => p.user_id === userId) ?? me;
    return {
      event: {
        questionIndex,
        choiceIndex: row.choice_index,
        correct: row.correct,
        points: row.points,
        streak: freshMe.streak,
        speedMs: row.speed_ms,
      },
      duplicate: true,
      snapshot: await buildSnapshot(service, room, players, userId, now),
    };
  }

  if (roomPhase(room) !== "question" || questionIndex !== room.question_index) {
    throw new ArenaRouteError(409, {
      error: "That question isn't live right now — resync to the current question.",
    });
  }
  const endsAt = toMs(room.phase_ends_at);
  if (endsAt !== null && now > endsAt + ARENA_ANSWER_GRACE_MS) {
    // Beyond grace: drive the reveal for everyone, then refuse honestly.
    await advanceIfDue(service, room, players, now);
    throw new ArenaRouteError(409, {
      error: "Time's up for that question.",
      late: true,
    });
  }

  const { data: qRow, error: qError } = await service
    .from("arena_live_questions")
    .select("choices, correct_index")
    .eq("room_id", room.id)
    .eq("idx", questionIndex)
    .maybeSingle();
  if (qError) dbError("load answer key", qError);
  if (!qRow) {
    throw new ArenaRouteError(500, { error: "That question is missing." });
  }
  const choices = (qRow as { choices: unknown }).choices;
  const choiceCount = Array.isArray(choices) ? choices.length : 0;
  if (choiceIndex < 0 || choiceIndex >= choiceCount) {
    throw new ArenaRouteError(400, { error: "Pick one of the answer choices." });
  }
  const correct =
    choiceIndex === (qRow as { correct_index: number }).correct_index;
  const settings = roomSettings(room);
  const event = scoreAnswer({
    correct,
    questionIndex,
    choiceIndex,
    questionStartedAtMs: toMs(room.phase_started_at) ?? now,
    answeredAtMs: now,
    questionSeconds: settings.questionSeconds,
    streakBefore: me.streak,
  });

  const { error: insertError } = await service
    .from("arena_live_answers")
    .insert({
      room_id: room.id,
      user_id: userId,
      question_idx: questionIndex,
      choice_index: choiceIndex,
      correct: event.correct,
      points: event.points,
      speed_ms: event.speedMs,
      answered_at: new Date(now).toISOString(),
    });
  if (insertError) {
    if (isUniqueViolation(insertError)) {
      // Simultaneous duplicate won the insert; recurse once to return
      // the recorded event through the duplicate path above.
      return submitArenaAnswer(userId, input);
    }
    dbError("record answer", insertError);
  }

  const { error: playerError } = await service
    .from("arena_live_players")
    .update({
      score: me.score + event.points,
      streak: event.streak,
      correct_count: me.correct_count + (event.correct ? 1 : 0),
      answered_count: me.answered_count + 1,
      connected: true,
      last_seen_at: new Date(now).toISOString(),
    })
    .eq("room_id", room.id)
    .eq("user_id", userId);
  if (playerError) dbError("update player score", playerError);

  players = await loadPlayers(service, room.id);
  room = await bumpRoomVersion(service, room, now);
  // Everyone answered → reveal now instead of waiting out the timer.
  ({ room, players } = await advanceIfDue(service, room, players, now));

  return {
    event,
    duplicate: false,
    snapshot: await buildSnapshot(service, room, players, userId, now),
  };
}

/**
 * POST /api/arena-room/heartbeat — presence refresh (throttled
 * client-side to ~10s; F3). Also drives host migration + due-phase
 * progression, and returns a light status (no snapshot) so 40 students
 * heartbeating stays cheap. Clients fetch the snapshot when `version`
 * moves past what they have.
 */
export async function arenaHeartbeat(
  userId: string,
  input: { code: unknown; knownVersion?: unknown }
): Promise<{
  serverNowMs: number;
  version: number;
  phase: ArenaPhase;
  hostId: string;
  isHost: boolean;
  snapshot?: ArenaRoomSnapshot;
}> {
  const service = requireServiceRole();
  const now = Date.now();
  let room = await loadRoomByCode(service, input.code);
  let players = await loadPlayers(service, room.id);
  requireMember(players, userId);
  const { error } = await service
    .from("arena_live_players")
    .update({ connected: true, last_seen_at: new Date(now).toISOString() })
    .eq("room_id", room.id)
    .eq("user_id", userId);
  if (error) dbError("heartbeat", error);
  players = players.map((p) =>
    p.user_id === userId
      ? { ...p, connected: true, last_seen_at: new Date(now).toISOString() }
      : p
  );
  const advanced = await advanceIfDue(service, room, players, now);
  room = advanced.room;
  players = advanced.players;
  // Wave 43.6: when the caller's knownVersion is behind, the full
  // snapshot rides this heartbeat response — roster/start/reveal
  // propagate on the proven POST path even if the state poll and
  // Realtime both fail (two-screen round 2: joiner never advanced).
  const known =
    typeof input.knownVersion === "number"
      ? input.knownVersion
      : typeof input.knownVersion === "string"
        ? Number(input.knownVersion)
        : NaN;
  const behind = !Number.isFinite(known) || known !== room.version;
  return {
    serverNowMs: now,
    version: room.version,
    phase: roomPhase(room),
    hostId: room.host_id,
    isHost: room.host_id === userId,
    ...(behind
      ? { snapshot: await buildSnapshot(service, room, players, userId, now) }
      : {}),
  };
}

/**
 * POST /api/arena-room/leave — mark disconnected, keep the row (F1:
 * rejoining later restores score/question; nothing is deleted). Host
 * leaving migrates hosting immediately to the next connected player.
 */
export async function leaveArenaRoom(
  userId: string,
  input: { code: unknown }
): Promise<{ ok: true; hostId: string }> {
  const service = requireServiceRole();
  const now = Date.now();
  let room = await loadRoomByCode(service, input.code);
  let players = await loadPlayers(service, room.id);
  requireMember(players, userId);
  const { error } = await service
    .from("arena_live_players")
    .update({ connected: false, last_seen_at: new Date(now).toISOString() })
    .eq("room_id", room.id)
    .eq("user_id", userId);
  if (error) dbError("leave room", error);
  players = players.map((p) =>
    p.user_id === userId ? { ...p, connected: false } : p
  );
  room = await maybeMigrateHost(service, room, players, now);
  room = await bumpRoomVersion(service, room, now);
  return { ok: true, hostId: room.host_id };
}
