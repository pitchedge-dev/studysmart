/**
 * Route-level tests for message-to-email forwarding
 * (app/api/messages/forward/route.ts) — Wave 31 Job B.
 *
 * The Dec 10 combined re-test came back NOT ready to merge because
 * the outbox stayed empty: B's DM and group message are in
 * group_chat_messages but SELECT * FROM message_email_forwards
 * returns 0 rows. This file imports the REAL route handler and
 * drives it with a mocked Supabase client (new test seams in
 * lib/supabase.ts: setSupabaseWithTokenClientForTests /
 * setSupabaseServiceRoleClientForTests), so every failure mode
 * returns the route's documented honest response — without a live
 * database, without a browser, and without sending any email
 * (RESEND_API_KEY / OUTREACH_FROM_EMAIL are deleted in this
 * process, so the sender short-circuits to { queued: true } and
 * rows stay 'pending', exactly the live state).
 *
 * Run: npx tsx lib/messageForwardRoute.test.ts
 * (Plain node:assert. next/server imports fine under tsx.)
 */
import assert from "node:assert";
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { POST } from "../app/api/messages/forward/route";
import {
  setSupabaseServiceRoleClientForTests,
  setSupabaseWithTokenClientForTests,
} from "./supabase";
import { isServiceRoleAuthError } from "./messageForward";

// --- env: dummy Supabase config, NO mail, NO real service key -----------
const savedUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const savedAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const savedServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const savedResendKey = process.env.RESEND_API_KEY;
const savedFrom = process.env.OUTREACH_FROM_EMAIL;
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.RESEND_API_KEY;
delete process.env.OUTREACH_FROM_EMAIL;

// --- fake Supabase --------------------------------------------------------
type PgError = { code?: string; message?: string };
type QueryCall = {
  table: string;
  kind: "maybeSingle" | "list" | "upsert" | "update";
  filters: Array<{ col: string; op: string; value: unknown }>;
  payload?: unknown;
  columns?: string;
};
type QueryResult = { data?: unknown; error?: PgError | null };

class FakeQuery {
  private table: string;
  private handler: (call: QueryCall) => QueryResult;
  private filters: QueryCall["filters"] = [];
  private kind: QueryCall["kind"] = "list";
  private payload: unknown = undefined;
  private columns: string | undefined = undefined;

  constructor(table: string, handler: (call: QueryCall) => QueryResult) {
    this.table = table;
    this.handler = handler;
  }
  select(columns?: string): this {
    this.columns = columns;
    return this;
  }
  eq(col: string, value: unknown): this {
    this.filters.push({ col, op: "eq", value });
    return this;
  }
  in(col: string, values: unknown[]): this {
    this.filters.push({ col, op: "in", value: values });
    return this;
  }
  upsert(payload: unknown, _opts?: unknown): this {
    this.kind = "upsert";
    this.payload = payload;
    return this;
  }
  update(payload: unknown): this {
    this.kind = "update";
    this.payload = payload;
    return this;
  }
  async maybeSingle(): Promise<QueryResult> {
    return this.handler({
      table: this.table,
      kind: "maybeSingle",
      filters: this.filters,
      payload: this.payload,
      columns: this.columns,
    });
  }
  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(
      this.handler({
        table: this.table,
        kind: this.kind,
        filters: this.filters,
        payload: this.payload,
        columns: this.columns,
      })
    ).then(onfulfilled, onrejected);
  }
}

type Scenario = {
  /** null = signed-out / bad token (auth.getUser returns no user). */
  user?: { id: string; user_metadata?: Record<string, unknown> } | null;
  message?: Record<string, unknown> | null;
  messageError?: PgError | null;
  membership?: Record<string, unknown> | null;
  memberError?: PgError | null;
  group?: Record<string, unknown> | null;
  groupError?: PgError | null;
  /** Error the CALLER client (not the service client) gets on the
   *  group load — Wave 32 Job A pinning test: the route must use
   *  the service client for the group load, so a caller-only 42501
   *  must not stop the happy path. */
  groupErrorCaller?: PgError | null;
  members?: Array<{ user_id: string }>;
  membersError?: PgError | null;
  senderProfile?: Record<string, unknown> | null;
  prefs?: Array<{ user_id: string; email_forward_messages?: boolean | null }>;
  prefError?: PgError | null;
  /** Upsert result; default echoes the payload back as inserted rows. */
  upsert?: (rows: Array<Record<string, unknown>>) => QueryResult;
  emails?: Record<string, string>;
  emailError?: PgError | null;
};

type Log = {
  upserted: Array<Record<string, unknown>>;
  updates: Array<{ id: string; patch: Record<string, unknown> }>;
  emailLookups: string[];
};

function buildHandler(scenario: Scenario, log: Log, isAdmin: boolean) {
  return (call: QueryCall): QueryResult => {
    const { table, kind } = call;
    if (table === "group_chat_messages" && kind === "maybeSingle") {
      return { data: scenario.message ?? null, error: scenario.messageError ?? null };
    }
    if (table === "group_chat_members" && kind === "maybeSingle") {
      return { data: scenario.membership ?? null, error: scenario.memberError ?? null };
    }
    if (table === "group_chats" && kind === "maybeSingle") {
      // The caller client and the service client are different
      // fakes: only the caller sees groupErrorCaller, so a test
      // can prove which client the route used for this load.
      if (!isAdmin && scenario.groupErrorCaller) {
        return { data: null, error: scenario.groupErrorCaller };
      }
      return { data: scenario.group ?? null, error: scenario.groupError ?? null };
    }
    if (table === "group_chat_members" && kind === "list") {
      return { data: scenario.members ?? [], error: scenario.membersError ?? null };
    }
    if (table === "profiles" && kind === "maybeSingle") {
      return { data: scenario.senderProfile ?? null, error: null };
    }
    if (table === "profiles" && kind === "list") {
      return { data: scenario.prefs ?? [], error: scenario.prefError ?? null };
    }
    if (table === "message_email_forwards" && kind === "upsert") {
      const rows = (call.payload ?? []) as Array<Record<string, unknown>>;
      log.upserted.push(...rows);
      if (scenario.upsert) return scenario.upsert(rows);
      return {
        data: rows.map((r, i) => ({
          id: `row-${i + 1}`,
          message_id: r.message_id,
          recipient_id: r.recipient_id,
        })),
        error: null,
      };
    }
    if (table === "message_email_forwards" && kind === "update") {
      const idFilter = call.filters.find((f) => f.col === "id");
      log.updates.push({
        id: String(idFilter?.value ?? ""),
        patch: (call.payload ?? {}) as Record<string, unknown>,
      });
      return { data: null, error: null };
    }
    throw new Error(`fake Supabase: unexpected query ${table} ${kind}`);
  };
}

function makeFakeClient(scenario: Scenario, log: Log, isAdmin: boolean) {
  const handler = buildHandler(scenario, log, isAdmin);
  const client = {
    auth: {
      getUser: async (_token?: string) => {
        if (!scenario.user) return { data: { user: null }, error: { message: "bad token" } };
        return { data: { user: scenario.user }, error: null };
      },
      admin: {
        getUserById: async (id: string) => {
          log.emailLookups.push(id);
          if (scenario.emailError) return { data: { user: null }, error: scenario.emailError };
          const email = scenario.emails?.[id] ?? null;
          return { data: { user: email ? { email } : null }, error: null };
        },
      },
    },
    from: (table: string) => new FakeQuery(table, handler),
  };
  return client as unknown as SupabaseClient;
}

function post(body: unknown, token: string | null = "token-user-a"): NextRequest {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new NextRequest("http://localhost/api/messages/forward", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

async function postJson(req: NextRequest) {
  const res = await POST(req);
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

function baseScenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    user: { id: "user-a", user_metadata: {} },
    message: {
      id: "msg-1",
      group_id: "group-1",
      sender_id: "user-a",
      message_type: "text",
      content: "Wave28 DM test from B to A",
      guide_snapshot: null,
    },
    membership: { user_id: "user-a" },
    group: { id: "group-1", name: "Test Group ABC" },
    members: [{ user_id: "user-a" }, { user_id: "user-b" }, { user_id: "user-c" }],
    senderProfile: { display_name: "Aarav", username: "aarav" },
    prefs: [
      { user_id: "user-b", email_forward_messages: true },
      { user_id: "user-c", email_forward_messages: true },
    ],
    emails: { "user-b": "b@example.com", "user-c": "c@example.com" },
    ...overrides,
  };
}

/** Install fakes for one call: admin client present unless `admin` is null. */
function install(scenario: Scenario, log: Log, admin: boolean | null = true) {
  setSupabaseWithTokenClientForTests(makeFakeClient(scenario, log, false));
  setSupabaseServiceRoleClientForTests(
    admin === null ? null : makeFakeClient(scenario, log, true)
  );
}

function clearSeams() {
  setSupabaseWithTokenClientForTests(undefined);
  setSupabaseServiceRoleClientForTests(undefined);
}

async function main(): Promise<void> {
  // --- isServiceRoleAuthError: the detector itself -----------------------
  // Wave 32 Job A: 42501 IS a service-role auth error — but only
  // when it came from the admin client (the route gates every use
  // on `admin &&`): a genuine service key bypasses RLS and can
  // never get a 42501, so a 42501 from the admin client proves the
  // key in use is the anon key, not a service key. A 42501 from
  // the caller's own client is still an ordinary RLS refusal —
  // the detector cannot tell which client produced the error, so
  // the gate lives at the call sites, not here.
  assert.equal(isServiceRoleAuthError({ code: "", message: "Invalid API key" }), true);
  assert.equal(isServiceRoleAuthError({ code: "PGRST301", message: "JWT expired" }), true);
  assert.equal(isServiceRoleAuthError({ message: "JWT expired" }), true);
  assert.equal(isServiceRoleAuthError({ message: "Invalid JWT" }), true);
  assert.equal(isServiceRoleAuthError({ code: "42501", message: 'permission denied for table "group_chats"' }), true);
  assert.equal(isServiceRoleAuthError({ code: "42501", message: "new row violates row-level security policy" }), true);
  assert.equal(isServiceRoleAuthError({ message: 'permission denied for table "group_chats"' }), true);
  assert.equal(isServiceRoleAuthError({ message: "new row violates row-level security policy" }), true);
  assert.equal(isServiceRoleAuthError({ code: "42P01", message: 'relation "public.message_email_forwards" does not exist' }), false);
  assert.equal(isServiceRoleAuthError(null), false);
  assert.equal(isServiceRoleAuthError(undefined), false);

  // --- happy path: 2 recipients, pending rows, sender gets none ---------
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario();
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 200);
      assert.deepEqual(body, { ok: true, forwarded: 0, pending: 2, skipped: 0 });
      assert.equal(log.upserted.length, 2);
      assert.deepEqual(
        log.upserted.map((r) => r.recipient_id),
        ["user-b", "user-c"]
      );
      assert.ok(log.upserted.every((r) => r.sender_id === "user-a"));
      assert.ok(log.upserted.every((r) => r.sender_name === "Aarav"));
      assert.ok(log.upserted.every((r) => r.chat_name === "Test Group ABC"));
      assert.ok(
        log.upserted.every((r) => r.content === "Wave28 DM test from B to A")
      );
      assert.ok(log.upserted.every((r) => r.message_id === "msg-1"));
      assert.ok(log.upserted.every((r) => r.status === "pending"));
      assert.ok(log.upserted.every((r) => r.attempts === 0));
      assert.ok(log.upserted.every((r) => r.chat_kind === "group"));
      // Mail unconfigured: each new row is left pending with the
      // sender's reason — never marked sent.
      assert.equal(log.updates.length, 2);
      assert.ok(log.updates.every((u) => u.patch.status === "pending"));
      assert.ok(
        log.updates.every((u) => String(u.patch.error ?? "").includes("RESEND_API_KEY"))
      );
      assert.deepEqual(log.emailLookups, ["user-b", "user-c"]);
    } finally {
      clearSeams();
    }
  }

  // --- DM equivalent: 2-person group → exactly one row -------------------
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      group: { id: "group-1", name: "A and B" },
      members: [{ user_id: "user-a" }, { user_id: "user-b" }],
      prefs: [{ user_id: "user-b", email_forward_messages: true }],
      emails: { "user-b": "b@example.com" },
    });
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 200);
      assert.deepEqual(body, { ok: true, forwarded: 0, pending: 1, skipped: 0 });
      assert.equal(log.upserted.length, 1);
      assert.equal(log.upserted[0].recipient_id, "user-b");
      assert.equal(log.upserted[0].chat_name, "A and B");
    } finally {
      clearSeams();
    }
  }

  // --- repeat trigger: upsert returns nothing → skipped, never re-sent --
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      upsert: () => ({ data: [], error: null }),
    });
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 200);
      assert.deepEqual(body, { ok: true, forwarded: 0, pending: 0, skipped: 2 });
      assert.equal(log.emailLookups.length, 0, "a repeat trigger must not re-send");
      assert.equal(log.updates.length, 0);
    } finally {
      clearSeams();
    }
  }

  // --- toggle OFF: no row at all for that recipient ----------------------
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      prefs: [
        { user_id: "user-b", email_forward_messages: true },
        { user_id: "user-c", email_forward_messages: false },
      ],
    });
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 200);
      assert.deepEqual(body, { ok: true, forwarded: 0, pending: 1, skipped: 1 });
      assert.equal(log.upserted.length, 1);
      assert.equal(log.upserted[0].recipient_id, "user-b");
      assert.deepEqual(log.emailLookups, ["user-b"]);
    } finally {
      clearSeams();
    }
  }

  // --- missing service key: RLS refuses the insert → needsServiceRole ---
  // This is the Dec 10 re-test state (0 outbox rows): the route
  // answers honestly instead of recording nothing silently.
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      upsert: () => ({
        data: null,
        error: {
          code: "42501",
          message: "new row violates row-level security policy for table \"message_email_forwards\"",
        },
      }),
    });
    install(scenario, log, null); // no service-role client at all
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.needsServiceRole, true);
      assert.equal(body.serviceRoleInvalid, undefined);
      // The upsert WAS attempted (and refused by RLS) — but no row
      // was recorded and no send was attempted for it.
      assert.equal(log.upserted.length, 2);
      assert.equal(log.updates.length, 0);
      assert.equal(log.emailLookups.length, 0);
    } finally {
      clearSeams();
    }
  }

  // --- mistyped service key, group load: NOT a bare 404 ------------------
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      groupError: { code: "", message: "Invalid API key" },
    });
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.needsServiceRole, true);
      assert.equal(body.serviceRoleInvalid, true);
      assert.equal(log.upserted.length, 0);
    } finally {
      clearSeams();
    }
  }

  // --- Wave 32 Job A: the Dec 10 live case -------------------------------
  // B's DM and group message sent fine in-app, but the outbox stayed
  // at 0 rows and Vercel logged "load group failed: permission denied
  // for table group_chats" (42501) at 07:53–07:56. The anon key pasted
  // as SUPABASE_SERVICE_ROLE_KEY runs as role `anon`, which has no
  // grant on group_chats (migration 0014 grants `authenticated`
  // only), so the FIRST admin-client call fails with 42501 instead
  // of a 401 — and a genuine service key bypasses RLS, so a 42501
  // from the admin client proves the key in use is not a service
  // key. The route must answer the distinguishable 503
  // serviceRoleInvalid, never a bare 404 and never a silent 0-row
  // success.
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      groupError: {
        code: "42501",
        message: 'permission denied for table "group_chats"',
      },
    });
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.needsServiceRole, true);
      assert.equal(body.serviceRoleInvalid, true);
      assert.equal(log.upserted.length, 0);
    } finally {
      clearSeams();
    }
  }

  // --- 42501 at the members load: same flag -------------------------------
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      membersError: {
        code: "42501",
        message: 'permission denied for table "group_chat_members"',
      },
    });
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.needsServiceRole, true);
      assert.equal(body.serviceRoleInvalid, true);
      assert.equal(log.upserted.length, 0);
    } finally {
      clearSeams();
    }
  }

  // --- 42501 at the outbox insert WITH a service client: the key is
  // wrong, not missing — serviceRoleInvalid, unlike the no-key case
  // above (admin null), which stays needsServiceRole only. --------
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      upsert: () => ({
        data: null,
        error: {
          code: "42501",
          message: 'new row violates row-level security policy for table "message_email_forwards"',
        },
      }),
    });
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.needsServiceRole, true);
      assert.equal(body.serviceRoleInvalid, true);
    } finally {
      clearSeams();
    }
  }

  // --- the group load uses the SERVICE client, not the caller client -----
  // The caller client alone would fail this load with 42501 (role
  // `anon` has no grant on group_chats) — but the route loads the
  // group through the admin client, so the caller-only failure
  // must not stop the happy path: 200 with 2 pending rows. If the
  // route ever regressed to the caller client here, this test
  // would answer 503 serviceRoleInvalid instead of 200.
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      groupErrorCaller: {
        code: "42501",
        message: 'permission denied for table "group_chats"',
      },
    });
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 200);
      assert.deepEqual(body, { ok: true, forwarded: 0, pending: 2, skipped: 0 });
      assert.equal(log.upserted.length, 2);
      assert.deepEqual(
        log.upserted.map((r) => r.recipient_id),
        ["user-b", "user-c"]
      );
    } finally {
      clearSeams();
    }
  }

  // --- mistyped service key, insert: same flag, not a generic 502 -------
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      upsert: () => ({ data: null, error: { code: "", message: "Invalid API key" } }),
    });
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.needsServiceRole, true);
      assert.equal(body.serviceRoleInvalid, true);
    } finally {
      clearSeams();
    }
  }

  // --- expired service-role JWT (PGRST301) at the members load -----------
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      membersError: { code: "PGRST301", message: "JWT expired" },
    });
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.needsServiceRole, true);
      assert.equal(body.serviceRoleInvalid, true);
    } finally {
      clearSeams();
    }
  }

  // --- migration 0052 not applied → needsMigration -----------------------
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      upsert: () => ({
        data: null,
        error: {
          code: "42P01",
          message: 'relation "public.message_email_forwards" does not exist',
        },
      }),
    });
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.needsMigration, true);
    } finally {
      clearSeams();
    }
  }

  // --- request validation + auth -----------------------------------------
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    install(baseScenario(), log);
    try {
      // Missing ids → 400.
      const bad = await postJson(post({ groupId: "group-1" }));
      assert.equal(bad.status, 400);
      assert.equal(bad.body.ok, false);
      // No token → 401.
      const noToken = await postJson(post({ groupId: "group-1", messageId: "msg-1" }, null));
      assert.equal(noToken.status, 401);
      // Baseline sender call still passes (the non-sender 404 is
      // covered in the next block).
      const baseline = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(baseline.status, 200);
    } finally {
      clearSeams();
    }
  }
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    install(
      baseScenario({
        message: {
          id: "msg-1",
          group_id: "group-1",
          sender_id: "user-someone-else",
          message_type: "text",
          content: "not mine",
          guide_snapshot: null,
        },
      }),
      log
    );
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 404);
      assert.equal(body.ok, false);
      assert.equal(log.upserted.length, 0);
    } finally {
      clearSeams();
    }
  }
  {
    // Empty text message → 422, nothing queued.
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    install(
      baseScenario({
        message: {
          id: "msg-1",
          group_id: "group-1",
          sender_id: "user-a",
          message_type: "text",
          content: "   ",
          guide_snapshot: null,
        },
      }),
      log
    );
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 422);
      assert.equal(body.ok, false);
      assert.equal(log.upserted.length, 0);
    } finally {
      clearSeams();
    }
  }

  // --- guide share: one row, guide title carried -------------------------
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      message: {
        id: "msg-2",
        group_id: "group-1",
        sender_id: "user-a",
        message_type: "guide",
        content: "",
        guide_snapshot: { topic: "Cell Division" },
      },
      members: [{ user_id: "user-a" }, { user_id: "user-b" }],
      prefs: [{ user_id: "user-b", email_forward_messages: true }],
      emails: { "user-b": "b@example.com" },
    });
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-2" })
      );
      assert.equal(status, 200);
      assert.deepEqual(body, { ok: true, forwarded: 0, pending: 1, skipped: 0 });
      assert.equal(log.upserted.length, 1);
      assert.equal(log.upserted[0].message_type, "guide");
      assert.equal(log.upserted[0].guide_title, "Cell Division");
    } finally {
      clearSeams();
    }
  }

  console.log("messageForwardRoute: all checks passed");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => {
    clearSeams();
    if (savedUrl !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = savedUrl;
    else delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (savedAnon !== undefined) process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = savedAnon;
    else delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (savedServiceKey !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = savedServiceKey;
    else delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (savedResendKey !== undefined) process.env.RESEND_API_KEY = savedResendKey;
    else delete process.env.RESEND_API_KEY;
    if (savedFrom !== undefined) process.env.OUTREACH_FROM_EMAIL = savedFrom;
    else delete process.env.OUTREACH_FROM_EMAIL;
  });
