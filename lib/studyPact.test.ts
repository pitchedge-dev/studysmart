/**
 * Study Pact (Wave 43 Job B) — pure rules + route tests.
 *
 * Pure: friends-only gate, one-open-pact-per-pair, goal presets,
 * progress cap / same-day idempotence, goal-crossing (the one
 * friend-notification moment), streak math (both-complete only,
 * missed day resets, today still open), at-risk timing, dedupe
 * keys, plausible local dates, missing-migration detection.
 *
 * Routes: driven with a mocked Supabase client through the
 * setSupabaseWithTokenClientForTests seam (lib/supabase.ts) —
 * create refuses non-friends and pending friends, accept/decline
 * only by the addressee, re-send after decline, progress +1 per
 * real event with a single friend-completed notification, end
 * notifies the other side, list generates the at-risk alert
 * after 8pm and answers needsMigration before 0063 is applied.
 *
 * Run: npx tsx lib/studyPact.test.ts
 * (Plain node:assert, no network, no live DB.)
 */
import assert from "node:assert";
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  NOT_FRIENDS_MESSAGE,
  areAcceptedFriends,
  canonicalPair,
  computePactStreak,
  crossedGoal,
  PACT_BANNER_KIND_PRIORITY,
  groupPactBannerItems,
  hasOpenPact,
  isMissingStudyPactTable,
  isPlausibleLocalDate,
  nextProgressCount,
  pactBannerGroupHeadline,
  pactNotificationDedupeKey,
  pactNotificationText,
  shouldWarnStreakAtRisk,
  studyPactGoal,
  studyPactGoalLabel,
  toggleExpandedGroup,
} from "./studyPact";
import { setSupabaseWithTokenClientForTests } from "./supabase";
import { POST as createPact } from "../app/api/study-pact/create/route";
import { POST as listPacts } from "../app/api/study-pact/list/route";
import { POST as respondPact } from "../app/api/study-pact/respond/route";
import { POST as endPact } from "../app/api/study-pact/end/route";
import { POST as recordProgress } from "../app/api/study-pact/progress/route";
import { POST as markSeen } from "../app/api/study-pact/notifications/seen/route";

const A = "user-a";
const B = "user-b";
const C = "user-c";

// --- friends-only gate -----------------------------------------------------
assert.equal(
  areAcceptedFriends(
    [{ requester_id: A, addressee_id: B, status: "accepted" }],
    A,
    B
  ),
  true,
  "accepted friendship A->B allows a pact"
);
assert.equal(
  areAcceptedFriends(
    [{ requester_id: B, addressee_id: A, status: "accepted" }],
    A,
    B
  ),
  true,
  "accepted friendship B->A allows a pact (either direction)"
);
assert.equal(
  areAcceptedFriends(
    [{ requester_id: A, addressee_id: B, status: "pending" }],
    A,
    B
  ),
  false,
  "a PENDING friend request is not enough — still a stranger"
);
assert.equal(areAcceptedFriends([], A, B), false, "stranger refused");
assert.equal(
  areAcceptedFriends(
    [{ requester_id: A, addressee_id: A, status: "accepted" }],
    A,
    A
  ),
  false,
  "self-pact refused"
);

// --- one open pact per pair -------------------------------------------------
assert.equal(
  hasOpenPact(
    [{ requester_id: B, addressee_id: A, status: "pending" }],
    A,
    B
  ),
  true,
  "pending pact blocks a second request (either direction)"
);
assert.equal(
  hasOpenPact([{ requester_id: A, addressee_id: B, status: "active" }], A, B),
  true,
  "active pact blocks a second request"
);
assert.equal(
  hasOpenPact(
    [{ requester_id: A, addressee_id: B, status: "declined" }],
    A,
    B
  ),
  false,
  "re-send after decline is allowed"
);
assert.equal(
  hasOpenPact([{ requester_id: A, addressee_id: B, status: "ended" }], A, B),
  false,
  "re-send after end is allowed"
);
assert.deepEqual(canonicalPair(B, A), { low: A, high: B });
assert.deepEqual(canonicalPair(A, B), { low: A, high: B });

// --- goal presets ------------------------------------------------------------
assert.equal(studyPactGoal("flashcards")?.count, 15);
assert.equal(studyPactGoal("pomodoro")?.count, 1);
assert.equal(studyPactGoal("guide_module")?.count, 1);
assert.equal(studyPactGoal("questions"), null, "unknown goal refused");
assert.equal(studyPactGoal(15), null);
assert.equal(studyPactGoalLabel("flashcards", 15), "15 flashcards");
assert.equal(studyPactGoalLabel("pomodoro", 1), "1 Pomodoro session");
assert.equal(studyPactGoalLabel("guide_module", 1), "1 Study Guide module");

// --- progress: +1 per event, capped, idempotent ------------------------------
assert.equal(nextProgressCount(0, 15), 1);
assert.equal(nextProgressCount(14, 15), 15);
assert.equal(nextProgressCount(15, 15), 15, "same-day repeats are idempotent");
assert.equal(nextProgressCount(99, 15), 15, "never above the goal");
assert.equal(crossedGoal(14, 15, 15), true, "crossing event notifies");
assert.equal(crossedGoal(13, 14, 15), false);
assert.equal(crossedGoal(15, 15, 15), false, "no re-notify after completion");
assert.equal(crossedGoal(0, 1, 1), true);

// --- streak math ---------------------------------------------------------------
const day = (date: string, mineDone: boolean, friendDone: boolean) => ({
  date,
  mineDone,
  friendDone,
});
// Both complete 3 days ending today.
assert.equal(
  computePactStreak(
    [
      day("2026-12-10", true, true),
      day("2026-12-11", true, true),
      day("2026-12-12", true, true),
    ],
    "2026-12-12"
  ),
  3,
  "both-complete days increment the streak"
);
// Today still open: streak measured through yesterday, not broken.
assert.equal(
  computePactStreak(
    [day("2026-12-10", true, true), day("2026-12-11", true, true)],
    "2026-12-12"
  ),
  2,
  "incomplete today does not break the streak before midnight"
);
// One side missed yesterday: streak resets honestly.
assert.equal(
  computePactStreak(
    [
      day("2026-12-09", true, true),
      day("2026-12-10", true, true),
      day("2026-12-11", true, false),
    ],
    "2026-12-12"
  ),
  0,
  "friend missed yesterday — streak is broken"
);
// Missed day, then both complete today: new streak starts at 1.
assert.equal(
  computePactStreak(
    [day("2026-12-11", false, true), day("2026-12-12", true, true)],
    "2026-12-12"
  ),
  1,
  "after a missed day the next both-complete day restarts at 1"
);
// Only I completed: never counts.
assert.equal(
  computePactStreak([day("2026-12-12", true, false)], "2026-12-12"),
  0,
  "solo completion never builds a pact streak"
);
assert.equal(computePactStreak([], "2026-12-12"), 0);

// --- at-risk timing ------------------------------------------------------------
assert.equal(
  shouldWarnStreakAtRisk({
    localHour: 20,
    myCountToday: 3,
    goalCount: 15,
    streak: 2,
  }),
  true,
  "8pm + incomplete + streak on the line = warn"
);
assert.equal(
  shouldWarnStreakAtRisk({
    localHour: 19,
    myCountToday: 3,
    goalCount: 15,
    streak: 2,
  }),
  false,
  "before 8pm stays quiet"
);
assert.equal(
  shouldWarnStreakAtRisk({
    localHour: 22,
    myCountToday: 15,
    goalCount: 15,
    streak: 2,
  }),
  false,
  "goal already done = no warning"
);
assert.equal(
  shouldWarnStreakAtRisk({
    localHour: 22,
    myCountToday: 0,
    goalCount: 1,
    streak: 0,
  }),
  false,
  "no streak = nothing about to expire = no nag"
);

// --- dedupe keys + copy ---------------------------------------------------------
assert.equal(
  pactNotificationDedupeKey({
    type: "friend_completed",
    pactId: "p1",
    recipientId: B,
    progressDate: "2026-12-12",
  }),
  "friend_completed:p1:user-b:2026-12-12"
);
assert.notEqual(
  pactNotificationDedupeKey({
    type: "friend_completed",
    pactId: "p1",
    recipientId: B,
    progressDate: "2026-12-12",
  }),
  pactNotificationDedupeKey({
    type: "friend_completed",
    pactId: "p1",
    recipientId: B,
    progressDate: "2026-12-13",
  }),
  "a new day may notify again"
);
assert.match(
  pactNotificationText({
    type: "friend_completed",
    actorName: "Maya",
    goalLabel: "15 flashcards",
  }).headline,
  /Maya finished/
);
assert.match(
  pactNotificationText({
    type: "streak_at_risk",
    actorName: "Maya",
    goalLabel: "15 flashcards",
    streak: 4,
  }).body,
  /4-day streak with Maya/
);

// --- plausible local dates -------------------------------------------------------
const serverNow = new Date("2026-12-12T12:00:00Z");
assert.equal(isPlausibleLocalDate("2026-12-12", serverNow), true);
assert.equal(isPlausibleLocalDate("2026-12-11", serverNow), true);
assert.equal(isPlausibleLocalDate("2026-12-13", serverNow), true);
assert.equal(
  isPlausibleLocalDate("2026-12-01", serverNow),
  false,
  "backdating progress to save a streak is refused"
);
assert.equal(isPlausibleLocalDate("not-a-date", serverNow), false);
assert.equal(isPlausibleLocalDate("2026-02-30", serverNow), false);

// --- missing migration detection --------------------------------------------------
assert.equal(
  isMissingStudyPactTable({
    code: "PGRST205",
    message: "Could not find the table 'public.study_pacts' in the schema cache",
  }),
  true
);
assert.equal(
  isMissingStudyPactTable({
    code: "42P01",
    message: 'relation "public.study_pact_progress" does not exist',
  }),
  true
);
assert.equal(
  isMissingStudyPactTable({ code: "42501", message: "permission denied" }),
  false,
  "a grant problem is not reported as missing migration"
);


// --- top-banner batching (Job I2) ---------------------------------------------
{
  const item = (id: string, kind: string, createdAt: string) =>
    ({ id, kind, createdAt }) as {
      id: string;
      kind: "pact_request" | "friend_completed" | "streak_at_risk";
      createdAt: string;
    };
  // Three rapid-fire requests collapse into ONE grouped entry,
  // items preserved in order for per-request Accept/Decline.
  const grouped = groupPactBannerItems([
    item("r1", "pact_request", "2026-12-12T10:00:00Z"),
    item("r2", "pact_request", "2026-12-12T10:05:00Z"),
    item("r3", "pact_request", "2026-12-12T11:00:00Z"),
  ]);
  assert.equal(grouped.length, 1, "rapid-fire requests batch into one entry");
  assert.equal(grouped[0].grouped, true);
  assert.deepEqual(
    grouped[0].items.map((i) => i.id),
    ["r1", "r2", "r3"],
    "every request survives grouping for its own Accept/Decline"
  );
  // A lone alert stays a single ungrouped entry.
  const single = groupPactBannerItems([
    item("r1", "pact_request", "2026-12-12T10:00:00Z"),
  ]);
  assert.equal(single.length, 1);
  assert.equal(single[0].grouped, false);
  // Different kinds never merge, even at the same moment.
  const mixed = groupPactBannerItems([
    item("r1", "pact_request", "2026-12-12T10:00:00Z"),
    item("n1", "friend_completed", "2026-12-12T10:01:00Z"),
    item("n2", "friend_completed", "2026-12-12T10:02:00Z"),
    item("r2", "pact_request", "2026-12-12T10:03:00Z"),
  ]);
  assert.equal(mixed.length, 2, "requests and completions batch separately");
  assert.equal(mixed[0].kind, "pact_request");
  assert.deepEqual(mixed[0].items.map((i) => i.id), ["r1", "r2"]);
  assert.deepEqual(mixed[1].items.map((i) => i.id), ["n1", "n2"]);
  // Outside the 24h chaining window: separate entries, no clutter
  // hiding a stale alert inside a fresh group.
  const spread = groupPactBannerItems([
    item("r1", "pact_request", "2026-12-12T10:00:00Z"),
    item("r2", "pact_request", "2026-12-14T10:00:01Z"),
  ]);
  assert.equal(spread.length, 2, "alerts days apart do not batch");
  assert.ok(spread.every((e) => !e.grouped));
  // Chaining: each gap within the window links the cluster even
  // when first-to-last spans more than the window.
  const chained = groupPactBannerItems([
    item("r1", "pact_request", "2026-12-12T10:00:00Z"),
    item("r2", "pact_request", "2026-12-13T09:00:00Z"),
    item("r3", "pact_request", "2026-12-14T08:00:00Z"),
  ]);
  assert.equal(chained.length, 1, "24h chaining links a steady stream");
  // Unparseable timestamps render singly, never vanish into a group.
  const broken = groupPactBannerItems([
    item("r1", "pact_request", "not-a-date"),
    item("r2", "pact_request", "2026-12-12T10:00:00Z"),
  ]);
  assert.equal(broken.length, 2);

  // Priority (Job T): requests + urgent deadlines first, whatever
  // order the server returned them in; banner stays uncluttered
  // because grouping still collapses each kind.
  assert.ok(
    PACT_BANNER_KIND_PRIORITY.pact_request <
      PACT_BANNER_KIND_PRIORITY.streak_at_risk &&
      PACT_BANNER_KIND_PRIORITY.streak_at_risk <
        PACT_BANNER_KIND_PRIORITY.friend_completed &&
      PACT_BANNER_KIND_PRIORITY.friend_completed <
        PACT_BANNER_KIND_PRIORITY.pact_ended,
    "priority order: requests, urgent expiry, completions, outcomes"
  );
  const prioritized = groupPactBannerItems([
    item("n1", "friend_completed", "2026-12-12T10:00:00Z"),
    item("n2", "friend_completed", "2026-12-12T10:01:00Z"),
    item("x1", "streak_at_risk", "2026-12-12T20:00:00Z"),
    item("r1", "pact_request", "2026-12-12T09:00:00Z"),
    item("r2", "pact_request", "2026-12-12T09:05:00Z"),
  ]);
  assert.deepEqual(
    prioritized.map((e) => e.kind),
    ["pact_request", "streak_at_risk", "friend_completed"],
    "requests first, urgent streak expiry second, completions after"
  );
  assert.ok(
    prioritized[0].grouped && prioritized[2].grouped,
    "priority ordering keeps grouping (expandable, uncluttered)"
  );
  assert.deepEqual(
    prioritized[0].items.map((i) => i.id),
    ["r1", "r2"],
    "per-request items preserved under priority ordering"
  );
  // Headlines + expand/collapse toggle.
  assert.equal(
    pactBannerGroupHeadline("pact_request", 3),
    "3 new Study Pact requests!"
  );
  assert.equal(
    pactBannerGroupHeadline("friend_completed", 2),
    "2 pact friends finished today's goal!"
  );
  const opened = toggleExpandedGroup(new Set(), "g1");
  assert.ok(opened.has("g1"), "expand opens the group");
  const closed = toggleExpandedGroup(opened, "g1");
  assert.ok(!closed.has("g1"), "toggle again collapses it");
  assert.equal(opened.size, 1, "toggle does not mutate the input set");
}

// ===========================================================================
// Route tests with a mocked Supabase
// ===========================================================================

type Row = Record<string, unknown>;
type PgError = { code?: string; message?: string };

class FakeDb {
  tables: Record<string, Row[]> = {
    friendships: [],
    profiles: [],
    study_pacts: [],
    study_pact_progress: [],
    study_pact_notifications: [],
  };
  missing = new Set<string>();
  private seq = 0;
  nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }
}

/** Parse the .or() shapes the routes use:
 *  "requester_id.eq.X,addressee_id.eq.Y" and
 *  "and(requester_id.eq.X,addressee_id.eq.Y),and(...)" */
function orMatcher(expr: string): (row: Row) => boolean {
  const cond = (part: string) => {
    const m = part.match(/^([a-z_]+)\.eq\.(.+)$/);
    if (!m) throw new Error(`fake or(): unsupported ${part}`);
    return (row: Row) => String(row[m[1]]) === m[2];
  };
  if (expr.startsWith("and(")) {
    const groups = expr.match(/and\([^)]+\)/g) ?? [];
    const matchers = groups.map((g) => {
      const parts = g.slice(4, -1).split(",").map(cond);
      return (row: Row) => parts.every((p) => p(row));
    });
    return (row) => matchers.some((m) => m(row));
  }
  const parts = expr.split(",").map(cond);
  return (row) => parts.some((p) => p(row));
}

class FakeQuery {
  private filters: Array<(row: Row) => boolean> = [];
  private kind: "select" | "insert" | "update" = "select";
  private payload: Row | null = null;
  private insertedRow: Row | null = null;
  private limitN: number | null = null;

  constructor(
    private db: FakeDb,
    private table: string
  ) {}

  select(): this {
    return this;
  }
  eq(col: string, value: unknown): this {
    this.filters.push((row) => row[col] === value);
    return this;
  }
  in(col: string, values: unknown[]): this {
    this.filters.push((row) => values.includes(row[col]));
    return this;
  }
  is(col: string, value: unknown): this {
    this.filters.push((row) => (row[col] ?? null) === value);
    return this;
  }
  gte(col: string, value: string): this {
    this.filters.push((row) => String(row[col]) >= value);
    return this;
  }
  or(expr: string): this {
    this.filters.push(orMatcher(expr));
    return this;
  }
  order(): this {
    return this;
  }
  limit(n: number): this {
    this.limitN = n;
    return this;
  }
  insert(payload: Row): this {
    this.kind = "insert";
    this.payload = payload;
    return this;
  }
  update(payload: Row): this {
    this.kind = "update";
    this.payload = payload;
    return this;
  }

  private missingError(): PgError | null {
    if (!this.db.missing.has(this.table)) return null;
    return {
      code: "PGRST205",
      message: `Could not find the table 'public.${this.table}' in the schema cache`,
    };
  }

  private run(): { data: unknown; error: PgError | null } {
    const missing = this.missingError();
    if (missing) return { data: null, error: missing };
    const rows = this.db.tables[this.table] ?? [];
    if (this.kind === "insert") {
      const row: Row = { ...(this.payload ?? {}) };
      // Unique constraints the routes rely on.
      if (this.table === "study_pact_notifications") {
        if (rows.some((r) => r.dedupe_key === row.dedupe_key)) {
          return { data: null, error: { code: "23505", message: "duplicate" } };
        }
      }
      if (this.table === "study_pact_progress") {
        if (
          rows.some(
            (r) =>
              r.pact_id === row.pact_id &&
              r.user_id === row.user_id &&
              r.progress_date === row.progress_date
          )
        ) {
          return { data: null, error: { code: "23505", message: "duplicate" } };
        }
      }
      if (this.table === "study_pacts") {
        const open = rows.some(
          (r) =>
            (r.status === "pending" || r.status === "active") &&
            ((r.requester_id === row.requester_id &&
              r.addressee_id === row.addressee_id) ||
              (r.requester_id === row.addressee_id &&
                r.addressee_id === row.requester_id))
        );
        if (open && (row.status === "pending" || row.status === "active")) {
          return { data: null, error: { code: "23505", message: "duplicate" } };
        }
      }
      if (!row.id) row.id = this.db.nextId(this.table);
      if (!row.created_at) row.created_at = "2026-12-12T12:00:00Z";
      if (this.table === "study_pact_notifications" && !("seen_at" in row)) {
        row.seen_at = null;
      }
      rows.push(row);
      this.db.tables[this.table] = rows;
      this.insertedRow = row;
      return { data: [row], error: null };
    }
    const matched = rows.filter((row) =>
      this.filters.every((f) => f(row))
    );
    if (this.kind === "update") {
      for (const row of matched) Object.assign(row, this.payload ?? {});
      return { data: null, error: null };
    }
    const limited =
      this.limitN !== null ? matched.slice(0, this.limitN) : matched;
    return { data: limited.map((r) => ({ ...r })), error: null };
  }

  async maybeSingle(): Promise<{ data: unknown; error: PgError | null }> {
    const result = this.run();
    if (result.error) return { data: null, error: result.error };
    if (this.kind === "insert") {
      return { data: this.insertedRow, error: null };
    }
    const rows = result.data as Row[];
    return { data: rows[0] ?? null, error: null };
  }

  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.run()).then(onfulfilled, onrejected);
  }
}

function makeClient(db: FakeDb): SupabaseClient {
  const client = {
    auth: {
      // The test token IS the user id.
      getUser: async (token: string) =>
        token
          ? { data: { user: { id: token } }, error: null }
          : { data: { user: null }, error: { message: "no token" } },
    },
    from: (table: string) => new FakeQuery(db, table),
  };
  return client as unknown as SupabaseClient;
}

function req(path: string, body: unknown): NextRequest {
  return new NextRequest(`https://test.local${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function seedDb(): FakeDb {
  const db = new FakeDb();
  db.tables.profiles = [
    { user_id: A, username: "ada", display_name: "Ada", avatar_choice: null },
    { user_id: B, username: "maya", display_name: "Maya", avatar_choice: null },
    { user_id: C, username: "noah", display_name: "Noah", avatar_choice: null },
  ];
  db.tables.friendships = [
    // A <-> B accepted friends; A -> C still pending.
    { id: "f1", requester_id: A, addressee_id: B, status: "accepted" },
    { id: "f2", requester_id: A, addressee_id: C, status: "pending" },
  ];
  return db;
}

async function run() {
  const today = new Date().toISOString().slice(0, 10);

  // --- create: friends-only -------------------------------------------------
  {
    const db = seedDb();
    setSupabaseWithTokenClientForTests(makeClient(db));

    // Stranger / pending friend: plain 403, nothing inserted.
    let res: Response = await createPact(
      req("/api/study-pact/create", {
        friendId: C,
        goalKind: "flashcards",
        accessToken: A,
      })
    );
    assert.equal(res.status, 403, "pending friend cannot receive a pact");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let body: Record<string, any> = (await res.json()) as { message?: string };
    assert.equal(body.message, NOT_FRIENDS_MESSAGE);
    assert.equal(db.tables.study_pacts.length, 0);

    // Accepted friend: pending pact, server-derived goal count.
    res = await createPact(
      req("/api/study-pact/create", {
        friendId: B,
        goalKind: "flashcards",
        goalCount: 1, // client trying to shrink the goal — ignored
        accessToken: A,
      })
    );
    assert.equal(res.status, 200);
    body = (await res.json()) as { ok?: boolean };
    assert.equal(body.ok, true);
    assert.equal(db.tables.study_pacts.length, 1);
    assert.equal(db.tables.study_pacts[0].status, "pending");
    assert.equal(
      db.tables.study_pacts[0].goal_count,
      15,
      "goal count is the server preset, never client-supplied"
    );

    // Second open pact for the pair (either direction): 409.
    res = await createPact(
      req("/api/study-pact/create", {
        friendId: A,
        goalKind: "pomodoro",
        accessToken: B,
      })
    );
    assert.equal(res.status, 409, "one open pact per pair");

    const pactId = String(db.tables.study_pacts[0].id);

    // --- respond: only the addressee ---------------------------------------
    res = await respondPact(
      req("/api/study-pact/respond", {
        pactId,
        accept: true,
        accessToken: A, // requester cannot accept their own request
      })
    );
    assert.equal(res.status, 403);
    assert.equal(db.tables.study_pacts[0].status, "pending");

    res = await respondPact(
      req("/api/study-pact/respond", {
        pactId,
        accept: true,
        accessToken: B,
      })
    );
    assert.equal(res.status, 200);
    assert.equal(db.tables.study_pacts[0].status, "active");
    // Requester notified in the banner.
    assert.equal(db.tables.study_pact_notifications.length, 1);
    assert.equal(db.tables.study_pact_notifications[0].type, "pact_accepted");
    assert.equal(db.tables.study_pact_notifications[0].recipient_id, A);

    // --- progress: +1 per real event, crossing notifies once ----------------
    for (let i = 0; i < 14; i++) {
      res = await recordProgress(
        req("/api/study-pact/progress", {
          kind: "flashcards",
          localDate: today,
          accessToken: A,
        })
      );
      assert.equal(res.status, 200);
    }
    assert.equal(db.tables.study_pact_progress[0].count, 14);
    assert.equal(
      db.tables.study_pact_notifications.filter(
        (n) => n.type === "friend_completed"
      ).length,
      0,
      "no friend notification before the goal is finished"
    );
    // 15th card crosses the goal.
    res = await recordProgress(
      req("/api/study-pact/progress", {
        kind: "flashcards",
        localDate: today,
        accessToken: A,
      })
    );
    assert.equal(res.status, 200);
    assert.equal(db.tables.study_pact_progress[0].count, 15);
    assert.ok(db.tables.study_pact_progress[0].completed_at);
    const completions = db.tables.study_pact_notifications.filter(
      (n) => n.type === "friend_completed"
    );
    assert.equal(completions.length, 1, "friend notified on completion");
    assert.equal(completions[0].recipient_id, B);
    // Extra cards: capped, idempotent, no second notification.
    await recordProgress(
      req("/api/study-pact/progress", {
        kind: "flashcards",
        localDate: today,
        accessToken: A,
      })
    );
    assert.equal(db.tables.study_pact_progress[0].count, 15);
    assert.equal(
      db.tables.study_pact_notifications.filter(
        (n) => n.type === "friend_completed"
      ).length,
      1
    );
    // Wrong activity kind for this pact: clean no-op.
    res = await recordProgress(
      req("/api/study-pact/progress", {
        kind: "pomodoro",
        localDate: today,
        accessToken: A,
      })
    );
    body = (await res.json()) as { recorded?: number };
    assert.equal(body.recorded, 0);

    // --- list: both dashboards see progress; at-risk after 8pm --------------
    // Seed yesterday both-complete so a streak is on the line for B.
    const yesterday = new Date(Date.now() - 86_400_000)
      .toISOString()
      .slice(0, 10);
    db.tables.study_pact_progress.push(
      {
        id: "pp1",
        pact_id: pactId,
        user_id: A,
        progress_date: yesterday,
        count: 15,
        completed_at: `${yesterday}T18:00:00Z`,
      },
      {
        id: "pp2",
        pact_id: pactId,
        user_id: B,
        progress_date: yesterday,
        count: 15,
        completed_at: `${yesterday}T18:00:00Z`,
      }
    );
    // B at 7pm: no at-risk alert yet.
    res = await listPacts(
      req("/api/study-pact/list", {
        accessToken: B,
        localDate: today,
        localHour: 19,
      })
    );
    body = (await res.json()) as {
      pacts: Array<{ streak: number; today: { mine: number; friend: number } }>;
      notifications: Array<{ type: string }>;
    };
    assert.equal(body.pacts[0].streak, 1, "yesterday both-complete = streak 1");
    assert.equal(body.pacts[0].today.friend, 15, "B sees A's progress");
    assert.equal(body.pacts[0].today.mine, 0);
    assert.ok(
      body.notifications.some((n: { type: string }) => n.type === "friend_completed"),
      "B's banner carries the friend-finished alert"
    );
    assert.ok(
      !body.notifications.some((n: { type: string }) => n.type === "streak_at_risk"),
      "no at-risk alert before 8pm"
    );
    // B at 8pm, own goal incomplete: at-risk alert generated once.
    res = await listPacts(
      req("/api/study-pact/list", {
        accessToken: B,
        localDate: today,
        localHour: 20,
      })
    );
    body = (await res.json()) as { notifications: Array<{ type: string }> };
    assert.ok(
      body.notifications.some((n: { type: string }) => n.type === "streak_at_risk"),
      "at-risk alert appears after 8pm"
    );
    await listPacts(
      req("/api/study-pact/list", {
        accessToken: B,
        localDate: today,
        localHour: 21,
      })
    );
    assert.equal(
      db.tables.study_pact_notifications.filter(
        (n) => n.type === "streak_at_risk"
      ).length,
      1,
      "at-risk alert is generated once per day (dedupe)"
    );

    // --- seen: only your own notifications -----------------------------------
    const bNotif = db.tables.study_pact_notifications.find(
      (n) => n.recipient_id === B && n.type === "friend_completed"
    );
    assert.ok(bNotif);
    await markSeen(
      req("/api/study-pact/notifications/seen", {
        notificationId: bNotif.id,
        accessToken: A, // not the recipient — must not dismiss B's alert
      })
    );
    assert.equal(bNotif.seen_at, null);
    await markSeen(
      req("/api/study-pact/notifications/seen", {
        notificationId: bNotif.id,
        accessToken: B,
      })
    );
    assert.ok(bNotif.seen_at, "recipient dismisses their own alert");

    // --- end: either side, other notified -------------------------------------
    res = await endPact(
      req("/api/study-pact/end", { pactId, accessToken: B })
    );
    assert.equal(res.status, 200);
    assert.equal(db.tables.study_pacts[0].status, "ended");
    assert.ok(
      db.tables.study_pact_notifications.some(
        (n) => n.type === "pact_ended" && n.recipient_id === A
      ),
      "the other person is told the pact ended"
    );
  }

  // --- decline, then re-send --------------------------------------------------
  {
    const db = seedDb();
    setSupabaseWithTokenClientForTests(makeClient(db));
    await createPact(
      req("/api/study-pact/create", {
        friendId: B,
        goalKind: "pomodoro",
        accessToken: A,
      })
    );
    const pactId = String(db.tables.study_pacts[0].id);
    let res: Response = await respondPact(
      req("/api/study-pact/respond", {
        pactId,
        accept: false,
        accessToken: B,
      })
    );
    assert.equal(res.status, 200);
    assert.equal(db.tables.study_pacts[0].status, "declined");
    assert.ok(
      db.tables.study_pact_notifications.some(
        (n) => n.type === "pact_declined" && n.recipient_id === A
      )
    );
    res = await createPact(
      req("/api/study-pact/create", {
        friendId: B,
        goalKind: "guide_module",
        accessToken: A,
      })
    );
    assert.equal(res.status, 200, "re-send after decline works");
    assert.equal(db.tables.study_pacts.length, 2);
  }


  // --- accept after unfriending: still friends-only ---------------------------
  {
    const db = seedDb();
    setSupabaseWithTokenClientForTests(makeClient(db));
    await createPact(
      req("/api/study-pact/create", {
        friendId: B,
        goalKind: "flashcards",
        accessToken: A,
      })
    );
    const pactId = String(db.tables.study_pacts[0].id);
    // The friendship is removed before B answers.
    db.tables.friendships = db.tables.friendships.filter(
      (f) => f.id !== "f1"
    );
    let res: Response = await respondPact(
      req("/api/study-pact/respond", {
        pactId,
        accept: true,
        accessToken: B,
      })
    );
    assert.equal(res.status, 403, "cannot accept a pact from a non-friend");
    assert.equal(db.tables.study_pacts[0].status, "pending");
    // Declining still works.
    res = await respondPact(
      req("/api/study-pact/respond", {
        pactId,
        accept: false,
        accessToken: B,
      })
    );
    assert.equal(res.status, 200);
    assert.equal(db.tables.study_pacts[0].status, "declined");
  }

  // --- migration not applied: honest needsMigration ----------------------------
  {
    const db = seedDb();
    db.missing.add("study_pacts");
    db.missing.add("study_pact_progress");
    db.missing.add("study_pact_notifications");
    setSupabaseWithTokenClientForTests(makeClient(db));

    let res: Response = await listPacts(
      req("/api/study-pact/list", {
        accessToken: A,
        localDate: today,
        localHour: 12,
      })
    );
    assert.equal(res.status, 200);
    let body: Record<string, any> = await res.json();
    assert.equal(body.needsMigration, true);
    assert.equal(body.pacts.length, 0, "no fake pacts before 0063");

    res = await createPact(
      req("/api/study-pact/create", {
        friendId: B,
        goalKind: "flashcards",
        accessToken: A,
      })
    );
    assert.equal(res.status, 503);
    body = (await res.json()) as { message?: string; needsMigration?: boolean };
    assert.match(body.message ?? "", /aren't set up yet/);
    assert.equal(body.needsMigration, true);
  }

  setSupabaseWithTokenClientForTests(undefined);
  console.log("studyPact.test.ts: all assertions passed");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
