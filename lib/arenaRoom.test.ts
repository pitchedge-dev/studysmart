/**
 * Logic + source-pin tests for Battle Arena live rooms
 * (lib/arenaRoom.ts pure core, lib/arenaRoomServer.ts,
 * lib/arenaRoomClient.ts, app/api/arena-room/*, migration 0064).
 * Wave 43 Job D1 + F1 (late-join/reconnect score preservation) +
 * F3 (classroom-scale batched snapshots).
 *
 * Run: npx tsx lib/arenaRoom.test.ts
 * (Plain node:assert, no network, no DB.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ARENA_MAX_QUESTIONS,
  ARENA_MIN_QUESTIONS,
  allActiveAnswered,
  applyAnswerIdempotent,
  balanceTeams,
  bandPacing,
  canTransition,
  createWithUniqueCode,
  estimateClockOffsetMs,
  finishArenaState,
  formatArenaCode,
  isHostStale,
  isMissingArenaTable,
  isPhaseExpired,
  mergeResyncSnapshot,
  nextArenaState,
  parseArenaCode,
  phaseRevealsKey,
  pickHost,
  publicQuestion,
  remainingMs,
  resolveArenaSettings,
  resolveJoin,
  scoreAnswer,
  sortLeaderboard,
  teamTotals,
  validateArenaQuestions,
  validateQuestionCount,
  type ArenaPhase,
  type ArenaPlayerSnapshot,
  type ArenaRecordedAnswer,
  type ArenaRoomSnapshot,
} from "./arenaRoom";

const ROOT = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

// ---------------------------------------------------------------------------
// Join codes: ARENA-XXXXXX display, forgiving parse, unambiguous alphabet
// ---------------------------------------------------------------------------
assert.equal(formatArenaCode("abc234"), "ARENA-ABC234");
assert.equal(parseArenaCode("ABC234"), "ABC234");
assert.equal(parseArenaCode("arena-abc234"), "ABC234");
assert.equal(parseArenaCode("ARENA ABC234"), "ABC234");
assert.equal(parseArenaCode("  arena - abc 234 "), "ABC234");
assert.equal(parseArenaCode("AbC234"), "ABC234");
// Ambiguous characters are never in a real code — reject, don't guess.
assert.equal(parseArenaCode("ABC230"), null, "0 is not in the alphabet");
assert.equal(parseArenaCode("ABCO23"), null, "O is not in the alphabet");
assert.equal(parseArenaCode("ABC231"), null, "1 is not in the alphabet");
assert.equal(parseArenaCode("ABC23"), null, "too short");
assert.equal(parseArenaCode("ABC2345"), null, "too long");
assert.equal(parseArenaCode(""), null);
assert.equal(parseArenaCode(null), null);
assert.equal(parseArenaCode(123456), null);

// Unique-code retry: collisions mint a fresh code; real errors propagate.
async function codeRetryTests() {
  let calls = 0;
  const seen = new Set<string>();
  const result = await createWithUniqueCode({
    isUniqueViolation: (e) => (e as { code?: string }).code === "23505",
    attempt: async (code) => {
      calls += 1;
      if (calls < 3) throw { code: "23505", message: "duplicate key" };
      assert.ok(!seen.has(code) || calls > 1);
      seen.add(code);
      return `room:${code}`;
    },
  });
  assert.equal(result.attempts, 3);
  assert.equal(result.value, `room:${result.code}`);
  assert.equal(parseArenaCode(result.code), result.code);

  await assert.rejects(
    createWithUniqueCode({
      isUniqueViolation: () => false,
      attempt: async () => {
        throw new Error("boom");
      },
    }),
    /boom/,
    "non-unique errors are never retried away"
  );
  await assert.rejects(
    createWithUniqueCode({
      isUniqueViolation: () => true,
      maxAttempts: 2,
      attempt: async () => {
        throw { code: "23505" };
      },
    }),
    "bounded retries give up honestly"
  );
}

// ---------------------------------------------------------------------------
// Question count 10–100, zero 5-cap; both input shapes; key never guessed
// ---------------------------------------------------------------------------
assert.equal(ARENA_MIN_QUESTIONS, 10);
assert.equal(ARENA_MAX_QUESTIONS, 100);
assert.ok(validateQuestionCount(5), "5 questions refused (no 5-cap, 10 floor)");
assert.ok(validateQuestionCount(9));
assert.equal(validateQuestionCount(10), null);
assert.equal(validateQuestionCount(100), null);
assert.ok(validateQuestionCount(101));
assert.ok(validateQuestionCount(10.5));

const makeQuestions = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    prompt: `Question ${i + 1}?`,
    choices: ["Alpha", "Beta", "Gamma", "Delta"],
    correctIndex: i % 4,
  }));
assert.equal(validateArenaQuestions(makeQuestions(10)).ok, true);
assert.equal(validateArenaQuestions(makeQuestions(100)).ok, true);
assert.equal(validateArenaQuestions(makeQuestions(9)).ok, false);
assert.equal(validateArenaQuestions(makeQuestions(101)).ok, false);
assert.equal(validateArenaQuestions("nope").ok, false);

// Generation shape {question, options, correctAnswer} passes through.
const genShape = Array.from({ length: 10 }, (_, i) => ({
  question: `Generated ${i + 1}?`,
  options: ["One", "Two", "Three"],
  correctAnswer: "Two",
  explanation: "Because two.",
}));
const genResult = validateArenaQuestions(genShape);
assert.equal(genResult.ok, true);
if (genResult.ok) {
  assert.equal(genResult.questions[0].correctIndex, 1);
  assert.equal(genResult.questions[0].prompt, "Generated 1?");
}
// A correctAnswer matching no option is an error — never guessed.
const badKey = genShape.map((q, i) =>
  i === 0 ? { ...q, correctAnswer: "Four" } : q
);
assert.equal(validateArenaQuestions(badKey).ok, false);
const badIndex = makeQuestions(10).map((q, i) =>
  i === 0 ? { ...q, correctIndex: 9 } : q
);
assert.equal(validateArenaQuestions(badIndex).ok, false);

// ---------------------------------------------------------------------------
// Anti-cheat: publicQuestion strips the key until reveal
// ---------------------------------------------------------------------------
const secret = {
  prompt: "2+2?",
  choices: ["3", "4"],
  correctIndex: 1,
  explanation: "Math.",
};
for (const phase of ["lobby", "countdown", "question"] as const) {
  const pub = publicQuestion(secret, 0, phase);
  assert.equal(pub.correctIndex, null, `key stripped in ${phase}`);
  assert.equal(pub.explanation, null, `explanation stripped in ${phase}`);
  assert.equal(phaseRevealsKey(phase), false);
}
for (const phase of ["reveal", "leaderboard", "finished"] as const) {
  const pub = publicQuestion(secret, 0, phase);
  assert.equal(pub.correctIndex, 1, `key revealed in ${phase}`);
  assert.equal(phaseRevealsKey(phase), true);
}

// ---------------------------------------------------------------------------
// State machine: legal flow + illegal transitions refused
// ---------------------------------------------------------------------------
assert.equal(canTransition("lobby", "countdown"), true);
assert.equal(canTransition("lobby", "question"), false, "no skipping countdown");
assert.equal(canTransition("question", "leaderboard"), false, "reveal comes first");
assert.equal(canTransition("finished", "lobby"), false, "finished is terminal");

let state: { phase: ArenaPhase; questionIndex: number; questionCount: number } = {
  phase: "lobby",
  questionIndex: 0,
  questionCount: 10,
};
const flow: string[] = [];
for (let i = 0; i < 45; i++) {
  const next = nextArenaState(state);
  assert.equal(next.ok, true);
  if (!next.ok) break;
  flow.push(`${next.phase}@${next.questionIndex}`);
  state = { ...state, phase: next.phase, questionIndex: next.questionIndex };
  if (next.phase === "finished") break;
}
assert.deepEqual(flow.slice(0, 6), [
  "countdown@0",
  "question@0",
  "reveal@0",
  "leaderboard@0",
  "countdown@1",
  "question@1",
]);
assert.equal(flow[flow.length - 1], "finished@9", "ends after last leaderboard");
assert.equal(nextArenaState(state).ok, false, "no transition out of finished");
assert.deepEqual(
  finishArenaState({ phase: "question", questionIndex: 3, questionCount: 10 }),
  { ok: true, phase: "finished", questionIndex: 3 },
  "host can finish early"
);
assert.equal(
  finishArenaState({ phase: "finished", questionIndex: 9, questionCount: 10 }).ok,
  false
);

// ---------------------------------------------------------------------------
// Timer math from server timestamps + clock offset
// ---------------------------------------------------------------------------
// Client clock is 60s BEHIND the server; round trip 200ms.
const offset = estimateClockOffsetMs({
  serverNowMs: 1_000_000,
  clientSentAtMs: 939_900,
  clientReceivedAtMs: 940_100,
});
assert.equal(offset, 60_000);
// Phase ends at server t=1_010_000; client clock reads 945_000 →
// server-now estimate 1_005_000 → 5s left, despite the wrong clock.
assert.equal(
  remainingMs({ phaseEndsAtMs: 1_010_000, clientNowMs: 945_000, offsetMs: offset }),
  5_000
);
assert.equal(
  remainingMs({ phaseEndsAtMs: 1_010_000, clientNowMs: 999_999_999, offsetMs: 0 }),
  0,
  "remaining never goes negative"
);
assert.equal(remainingMs({ phaseEndsAtMs: null, clientNowMs: 0 }), null);
assert.equal(isPhaseExpired({ phaseEndsAtMs: 100, serverNowMs: 100 }), true);
assert.equal(isPhaseExpired({ phaseEndsAtMs: 100, serverNowMs: 99 }), false);
assert.equal(isPhaseExpired({ phaseEndsAtMs: null, serverNowMs: 10 ** 12 }), false);

// ---------------------------------------------------------------------------
// Scoring: base + speed from server timestamps + streak; wrong = 0/reset
// ---------------------------------------------------------------------------
const instant = scoreAnswer({
  correct: true, questionIndex: 0, choiceIndex: 1,
  questionStartedAtMs: 10_000, answeredAtMs: 10_000,
  questionSeconds: 20, streakBefore: 0,
});
assert.equal(instant.points, 1000, "instant correct = 500 base + 500 speed");
assert.equal(instant.streak, 1);
assert.equal(instant.speedMs, 0);
const halfWay = scoreAnswer({
  correct: true, questionIndex: 0, choiceIndex: 1,
  questionStartedAtMs: 10_000, answeredAtMs: 20_000,
  questionSeconds: 20, streakBefore: 2,
});
assert.equal(halfWay.points, 500 + 250 + 50, "half window + streak-3 bonus");
assert.equal(halfWay.streak, 3);
const atBuzzer = scoreAnswer({
  correct: true, questionIndex: 0, choiceIndex: 1,
  questionStartedAtMs: 10_000, answeredAtMs: 30_000,
  questionSeconds: 20, streakBefore: 0,
});
assert.equal(atBuzzer.points, 500, "buzzer correct keeps base points");
const wrong = scoreAnswer({
  correct: false, questionIndex: 0, choiceIndex: 0,
  questionStartedAtMs: 10_000, answeredAtMs: 11_000,
  questionSeconds: 20, streakBefore: 7,
});
assert.deepEqual(
  { points: wrong.points, streak: wrong.streak, correct: wrong.correct },
  { points: 0, streak: 0, correct: false }
);

// ---------------------------------------------------------------------------
// Idempotent answers: duplicate returns existing, never double-scores
// ---------------------------------------------------------------------------
const first: ArenaRecordedAnswer = {
  userId: "u1", questionIndex: 0, choiceIndex: 1, correct: true,
  points: 900, streak: 1, speedMs: 2_000, answeredAtMs: 12_000,
};
const applied = applyAnswerIdempotent([], first);
assert.equal(applied.applied, true);
const duplicate = applyAnswerIdempotent(applied.answers, {
  ...first, choiceIndex: 0, points: 0, answeredAtMs: 13_000,
});
assert.equal(duplicate.applied, false, "second answer for same question refused");
assert.equal(duplicate.answer.choiceIndex, 1, "original choice stands");
assert.equal(duplicate.answer.points, 900, "original points stand");
assert.equal(duplicate.answers.length, 1, "no double record");
const otherPlayer = applyAnswerIdempotent(applied.answers, {
  ...first, userId: "u2",
});
assert.equal(otherPlayer.applied, true, "another player answering is fine");
const nextQuestion = applyAnswerIdempotent(applied.answers, {
  ...first, questionIndex: 1,
});
assert.equal(nextQuestion.applied, true, "next question is a fresh answer");

// All-active-answered: disconnected players never block progression.
const roster = [
  { userId: "a", connected: true, lastSeenAtMs: 100_000 },
  { userId: "b", connected: true, lastSeenAtMs: 100_000 },
  { userId: "c", connected: false, lastSeenAtMs: 0 },
];
assert.equal(
  allActiveAnswered({ players: roster, answeredUserIds: ["a"], serverNowMs: 100_000 }),
  false
);
assert.equal(
  allActiveAnswered({ players: roster, answeredUserIds: ["a", "b"], serverNowMs: 100_000 }),
  true,
  "disconnected c does not block the reveal"
);
assert.equal(
  allActiveAnswered({ players: roster, answeredUserIds: [], serverNowMs: 10 ** 9 }),
  false,
  "nobody active → timer decides, not instant reveal"
);

// ---------------------------------------------------------------------------
// Leaderboard sort + tied ranks; band pacing/layout; team balancing
// ---------------------------------------------------------------------------
const player = (
  userId: string, score: number, correctCount: number, joinedAtMs: number
): ArenaPlayerSnapshot => ({
  userId, displayName: userId, score, streak: 0, correctCount,
  answeredCount: correctCount, connected: true, isHost: false,
  joinedAtMs, realm: {},
});
const board = sortLeaderboard([
  player("late", 900, 3, 300),
  player("top", 1200, 4, 200),
  player("tied-a", 900, 3, 100),
  player("low", 100, 1, 50),
]);
assert.deepEqual(board.map((r) => r.userId), ["top", "tied-a", "late", "low"]);
assert.deepEqual(board.map((r) => r.rank), [1, 2, 2, 4], "competition ranks");

assert.equal(bandPacing("solo").maxPlayers, 1);
assert.equal(bandPacing("duo").maxPlayers, 2);
assert.equal(bandPacing("group").maxPlayers, 6);
assert.ok(bandPacing("classroom").maxPlayers >= 40, "classroom fits 40+");
assert.ok(
  bandPacing("classroom").questionSeconds > bandPacing("solo").questionSeconds,
  "classroom gets a longer answer window"
);
assert.ok(bandPacing("classroom").leaderboardColumns > 1);
const clamped = resolveArenaSettings("group", {
  questionSeconds: 9999, countdownSeconds: 0,
});
assert.equal(clamped.questionSeconds, 120, "host overrides clamped");
assert.equal(clamped.countdownSeconds, 1, "no zero-length phases");
assert.equal(
  resolveArenaSettings("duo", { questionSeconds: NaN }).questionSeconds,
  bandPacing("duo").questionSeconds,
  "garbage override falls back to band default"
);

const teamPlayers = [
  { userId: "p1", score: 100, joinedAtMs: 1 },
  { userId: "p2", score: 90, joinedAtMs: 2 },
  { userId: "p3", score: 80, joinedAtMs: 3 },
  { userId: "p4", score: 70, joinedAtMs: 4 },
];
const assignments = balanceTeams(teamPlayers, 2);
const totals = teamTotals(teamPlayers, assignments, 2);
assert.deepEqual([...totals].sort((a, b) => a - b), [170, 170], "snake draft balances");
assert.deepEqual(
  balanceTeams(teamPlayers, 2),
  assignments,
  "deterministic — same teams on every device"
);

// ---------------------------------------------------------------------------
// Host migration: earliest-joined connected player; stale detection
// ---------------------------------------------------------------------------
const now = 1_000_000;
const candidates = [
  { userId: "host", connected: false, lastSeenAtMs: now - 60_000, joinedAtMs: 1 },
  { userId: "second", connected: true, lastSeenAtMs: now - 1_000, joinedAtMs: 2 },
  { userId: "third", connected: true, lastSeenAtMs: now - 500, joinedAtMs: 3 },
];
assert.equal(pickHost(candidates, now), "second", "earliest joined connected wins");
assert.equal(
  pickHost(candidates.map((c) => ({ ...c, connected: false })), now),
  null,
  "nobody connected → dormant, not a fake host"
);
assert.equal(isHostStale({ host: candidates[0], serverNowMs: now }), true);
assert.equal(
  isHostStale({
    host: { userId: "h", connected: true, lastSeenAtMs: now - 1_000, joinedAtMs: 1 },
    serverNowMs: now,
  }),
  false
);
assert.equal(isHostStale({ host: null, serverNowMs: now }), true);

// ---------------------------------------------------------------------------
// F1: join resolution — rejoin preserves, late join allowed, full/finished
// ---------------------------------------------------------------------------
assert.deepEqual(
  resolveJoin({ isExistingMember: true, phase: "question", playerCount: 40, band: "classroom" }),
  { kind: "rejoin", preserveScore: true },
  "existing member mid-question rejoins with score preserved"
);
assert.equal(
  resolveJoin({ isExistingMember: true, phase: "finished", playerCount: 2, band: "duo" }).kind,
  "rejoin",
  "existing member can rejoin a finished room to see results"
);
assert.equal(
  resolveJoin({ isExistingMember: true, phase: "question", playerCount: 2, band: "duo" }).kind,
  "rejoin",
  "full room never locks out an existing member (Wi-Fi flicker)"
);
assert.equal(
  resolveJoin({ isExistingMember: false, phase: "question", playerCount: 5, band: "group" }).kind,
  "new",
  "30s-late new joiner enters mid-game"
);
assert.equal(
  resolveJoin({ isExistingMember: false, phase: "question", playerCount: 6, band: "group" }).kind,
  "full"
);
assert.equal(
  resolveJoin({ isExistingMember: false, phase: "finished", playerCount: 1, band: "group" }).kind,
  "finished"
);

// ---------------------------------------------------------------------------
// F1: resync merge — server wins, score/question intact, pending reconciled
// ---------------------------------------------------------------------------
const snapshot = (over: Partial<ArenaRoomSnapshot>): ArenaRoomSnapshot => ({
  code: "ABC234", displayCode: "ARENA-ABC234", roomId: "r1", hostId: "host",
  band: "classroom", realm: "crystal-vault", phase: "question",
  questionIndex: 4, questionCount: 10, phaseStartedAtMs: now,
  phaseEndsAtMs: now + 30_000, serverNowMs: now, version: 42,
  settings: resolveArenaSettings("classroom"), pacing: bandPacing("classroom"),
  question: { index: 4, prompt: "Q5?", choices: ["A", "B"], correctIndex: null, explanation: null },
  players: [], leaderboard: [], answeredThisQuestion: 3,
  own: {
    userId: "me", score: 2_450, streak: 3, correctCount: 3, answeredCount: 4,
    isHost: false, currentAnswer: { choiceIndex: 1, correct: true, points: 870 },
  },
  realmState: {},
  ...over,
});
// Wi-Fi flicker: local snapshot is stale (question 3, lower score);
// server snapshot is question 4 with the real score + own answer.
const staleLocal = snapshot({
  questionIndex: 3, version: 30,
  own: {
    userId: "me", score: 1_580, streak: 2, correctCount: 2, answeredCount: 3,
    isHost: false, currentAnswer: null,
  },
});
const flicker = mergeResyncSnapshot({
  local: staleLocal,
  server: snapshot({}),
  pendingAnswer: { questionIndex: 4, choiceIndex: 1 },
});
assert.equal(flicker.snapshot.own.score, 2_450, "reconnect keeps existing score");
assert.equal(flicker.snapshot.questionIndex, 4, "reconnect lands on current question");
assert.equal(flicker.snapshot.own.currentAnswer?.choiceIndex, 1, "own answered state intact");
assert.equal(flicker.pending, "confirmed");

const stillPending = mergeResyncSnapshot({
  local: staleLocal,
  server: snapshot({
    own: {
      userId: "me", score: 1_580, streak: 2, correctCount: 2, answeredCount: 3,
      isHost: false, currentAnswer: null,
    },
  }),
  pendingAnswer: { questionIndex: 4, choiceIndex: 0 },
});
assert.equal(stillPending.pending, "still-pending", "safe to resend (idempotent)");
assert.equal(stillPending.snapshot.own.score, 1_580, "score preserved while pending");

const dropped = mergeResyncSnapshot({
  local: staleLocal,
  server: snapshot({ phase: "reveal" }),
  pendingAnswer: { questionIndex: 3, choiceIndex: 0 },
});
assert.equal(dropped.pending, "dropped", "game moved past it — said honestly");
assert.equal(
  mergeResyncSnapshot({ local: null, server: snapshot({}) }).pending,
  "none"
);

// ---------------------------------------------------------------------------
// Missing-table detection (needsMigration honesty)
// ---------------------------------------------------------------------------
assert.equal(isMissingArenaTable({ code: "42P01", message: "relation \"arena_live_rooms\" does not exist" }), true);
assert.equal(isMissingArenaTable({ code: "PGRST205", message: "Could not find the table 'public.arena_live_players' in the schema cache" }), true);
assert.equal(isMissingArenaTable({ code: "42P01", message: "relation \"other_table\" does not exist" }), false);
assert.equal(isMissingArenaTable({ code: "23505", message: "duplicate key" }), false);
assert.equal(isMissingArenaTable(null), false);

// ---------------------------------------------------------------------------
// Source pins — migration 0064 (RLS / grants / publication / key table)
// ---------------------------------------------------------------------------
const migration = read("supabase/migrations/0064_arena_live_rooms.sql");
for (const table of [
  "arena_live_rooms", "arena_live_players",
  "arena_live_questions", "arena_live_answers",
]) {
  assert.ok(migration.includes(`create table if not exists public.${table}`), table);
  assert.ok(
    migration.includes(`alter table public.${table} enable row level security`),
    `RLS on ${table}`
  );
  assert.ok(
    migration.includes(`grant select, insert, update, delete on public.${table} to service_role`),
    `service_role grant on ${table}`
  );
}
assert.ok(migration.includes("code text not null unique"), "code unique in DB");
assert.ok(migration.includes("unique (room_id, user_id)"), "one player row per room+user");
assert.ok(
  migration.includes("unique (room_id, user_id, question_idx)"),
  "idempotent answers enforced by DB"
);
assert.ok(migration.includes("question_count >= 10 and question_count <= 100"));
assert.ok(migration.includes("version bigint"), "optimistic concurrency version");
assert.ok(migration.includes("phase_ends_at timestamptz"), "server phase timestamps");
// Anti-cheat: questions table has NO client grant and NO client policy.
assert.ok(
  !/grant[^;]*arena_live_questions[^;]*to (anon|authenticated)/.test(migration),
  "no client grant on arena_live_questions"
);
assert.ok(
  !/create policy[^;]*on public\.arena_live_questions/.test(migration),
  "no client SELECT policy on arena_live_questions"
);
assert.ok(!/grant[^;]*to anon/.test(migration), "anon gets nothing");
// Member-scoped reads via the non-recursive helper.
assert.ok(migration.includes("is_arena_live_member"));
assert.ok(migration.includes("security definer"));
// Realtime publication, idempotent.
assert.ok(migration.includes("pg_publication_tables"));
assert.ok(migration.includes("alter publication supabase_realtime add table public.arena_live_rooms"));
assert.ok(migration.includes("alter publication supabase_realtime add table public.arena_live_players"));
assert.ok(
  !migration.includes("add table public.arena_live_questions"),
  "keys are never published to realtime"
);
assert.ok(migration.includes("notify pgrst, 'reload schema'"));

// ---------------------------------------------------------------------------
// Source pins — server (auth, key stripping, F1 preservation, progression)
// ---------------------------------------------------------------------------
const server = read("lib/arenaRoomServer.ts");
assert.ok(server.includes("getSupabaseServiceRole"), "writes via service role");
assert.ok(server.includes("needsServiceRole"), "honest 503 without service key");
assert.ok(server.includes("needsMigration"), "honest needsMigration");
assert.ok(server.includes("auth.getUser"), "caller verified from token");
assert.ok(server.includes("publicQuestion("), "snapshots strip keys via publicQuestion");
assert.ok(server.includes("checkNameAllowed"), "display names filtered server-side");
assert.ok(server.includes("createWithUniqueCode"), "code uniqueness retry");
assert.ok(server.includes("advanceIfDue"), "server-driven progression");
assert.ok(server.includes("maybeMigrateHost"), "host migration");
assert.ok(server.includes("resolveJoin"), "join resolution incl. F1 rejoin");
// F1: the rejoin update touches presence ONLY — no score/streak reset.
const rejoinBlock = server.slice(
  server.indexOf('resolution.kind === "rejoin"'),
  server.indexOf('resolution.kind === "rejoin"') + 700
);
assert.ok(rejoinBlock.includes("connected: true"), "rejoin refreshes presence");
assert.ok(!/score\s*:/.test(rejoinBlock), "rejoin NEVER writes score");
assert.ok(!/streak\s*:/.test(rejoinBlock), "rejoin NEVER writes streak");
// Leave keeps the row (no delete of players anywhere in the server lib).
assert.ok(
  !/from\("arena_live_players"\)\s*\n?\s*\.delete/.test(server),
  "player rows are never deleted on leave"
);
// Answer path: duplicate returns recorded event; unique backstop handled.
assert.ok(server.includes("duplicate: true"));
assert.ok(server.includes("isUniqueViolation(insertError)"));
// F3: sinceVersion delta stub.
assert.ok(server.includes("unchanged: true"));

// ---------------------------------------------------------------------------
// Source pins — routes exist, thin, auth-first; client reconnect contract
// ---------------------------------------------------------------------------
for (const route of ["create", "join", "state", "action", "answer", "heartbeat", "leave"]) {
  const src = read(`app/api/arena-room/${route}/route.ts`);
  assert.ok(src.includes("requireArenaCaller"), `${route} authenticates first`);
  assert.ok(src.includes('dynamic = "force-dynamic"'), `${route} force-dynamic`);
  assert.ok(!src.includes("correct_index"), `${route} never touches the key directly`);
}
const client = read("lib/arenaRoomClient.ts");
assert.ok(client.includes("arena-live:${code}"), "presence channel name");
assert.ok(client.includes('"postgres_changes"'), "realtime row events");
assert.ok(client.includes("arena_live_rooms") && client.includes("arena_live_players"));
assert.ok(!client.includes("arena_live_questions"), "client never subscribes to keys");
assert.ok(client.includes("RECONNECT_MAX_MS"), "backoff reconnect");
assert.ok(client.includes("visibilitychange"), "resync on tab visible");
assert.ok(client.includes('"online"'), "resync on back-online");
assert.ok(client.includes("sinceVersion"), "delta-friendly refetch (F3)");
assert.ok(client.includes("scheduleRefetch"), "coalesced refetch (F3)");
assert.ok(client.includes('"reconnecting"') && client.includes('"unavailable"'),
  "connection status is never silently frozen");
assert.ok(client.includes("mergeResyncSnapshot"), "pending answer reconciled (F1)");
// The pure core must stay pure: no DB/network imports.
const pure = read("lib/arenaRoom.ts");
assert.ok(!pure.includes("@supabase"), "pure core has no Supabase import");
assert.ok(!pure.includes("fetch("), "pure core has no network");

// Wave 57 distractor alignment: every screen in a live room must see the
// SAME choices (distractors included) in the SAME order. The host's set is
// validated once, stored, and served via publicQuestion — pin that neither
// step reshuffles, drops, or rewrites a choice.
{
  const hostSet = Array.from({ length: 10 }, (_, i) => ({
    question: `Aligned ${i + 1}?`,
    options: [`Right ${i}`, `Tempting wrong ${i}`, `Other wrong ${i}`, `Far wrong ${i}`],
    correctAnswer: `Right ${i}`,
    explanation: "Because.",
  }));
  const validated = validateArenaQuestions(hostSet);
  assert.equal(validated.ok, true);
  if (validated.ok) {
    validated.questions.forEach((q, i) => {
      assert.deepEqual(q.choices, hostSet[i].options, `choices preserved Q${i + 1}`);
      const screenA = publicQuestion(q, i, "question");
      const screenB = publicQuestion(q, i, "question");
      assert.deepEqual(screenA.choices, screenB.choices, `screens aligned Q${i + 1}`);
      assert.deepEqual(screenA.choices, hostSet[i].options, `distractors aligned Q${i + 1}`);
    });
  }
}

codeRetryTests()
  .then(() => console.log("arenaRoom.test.ts: all assertions passed"))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
