/**
 * Wave 33 Job A tests — service-role key role diagnostic + the
 * 42501 grant/key split (lib/w33-job-a.test.ts).
 *
 * Dec 10 live state: POST /api/messages/forward fails at the first
 * admin-client call with 42501 "permission denied for table
 * group_chats" even though SUPABASE_SERVICE_ROLE_KEY was corrected
 * in Vercel — and GET /api/silent-help fails every ~30s with 42501
 * on silent_help_alerts. The 42501 alone cannot tell "the Vercel
 * value is still the anon key" apart from "the table has no GRANT
 * for service_role" (Supabase stopped auto-granting new public
 * tables; group_chats was granted to `authenticated` only in
 * migration 0014, the outbox to nobody in 0052). This file proves:
 *
 *   - decodeSupabaseKeyRole returns ONLY the role claim of a JWT
 *     (service_role / anon / null) — never any part of the key.
 *   - getSupabaseServiceRole logs ONLY that role, once per
 *     instance — the Vercel re-test reads one line to settle which
 *     cause is live.
 *   - the forward route maps an admin-client 42501 to
 *     503 { ok:false, needsServiceRole:true, serviceRoleInvalid:true }
 *     when the key role is "anon" (wrong key value), and to
 *     503 { ok:false, needsServiceRole:true, needsGrant:true }
 *     when the key role IS "service_role" (right key, missing
 *     grant — migration 0054), never the other way round.
 *   - the forward route happy path with a mocked admin client
 *     (mail unconfigured, so NO email is ever sent — rows stay
 *     'pending', exactly the live state): one outbox row per
 *     recipient, none for the sender; toggle OFF → no row; a
 *     repeat trigger → skipped, never re-sent.
 *
 * Run: npx tsx lib/w33-job-a.test.ts
 * (Plain node:assert. next/server imports fine under tsx.)
 */
import assert from "node:assert";
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { POST } from "../app/api/messages/forward/route";
import {
  decodeSupabaseKeyRole,
  getServiceRoleKeyRole,
  getSupabaseServiceRole,
  resetServiceRoleKeyRoleLogForTests,
  setSupabaseServiceRoleClientForTests,
  setSupabaseWithTokenClientForTests,
} from "./supabase";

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

// --- fake JWTs ------------------------------------------------------------
// A real-shaped Supabase JWT: header.payload.signature, payload is
// base64url JSON carrying the role claim. The signature segment is
// opaque filler — the decoder must never need it, return it, or log it.
function fakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" })
  ).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.fake-signature-segment-never-log-this`;
}

const SERVICE_PAYLOAD = {
  iss: "https://test.supabase.co/auth/v1",
  ref: "test-ref",
  role: "service_role",
  iat: 1700000000,
  exp: 9999999999,
};
const ANON_PAYLOAD = {
  iss: "https://test.supabase.co/auth/v1",
  ref: "test-ref",
  role: "anon",
  iat: 1700000000,
  exp: 9999999999,
};
const FAKE_SERVICE_KEY = fakeJwt(SERVICE_PAYLOAD);
const FAKE_ANON_KEY = fakeJwt(ANON_PAYLOAD);

// --- console capture ------------------------------------------------------
function captureConsole(
  method: "log" | "error"
): { lines: string[]; restore: () => void } {
  const lines: string[] = [];
  const original = console[method];
  console[method] = (...args: unknown[]) => {
    lines.push(
      args
        .map((a) => (typeof a === "string" ? a : JSON.stringify(a)))
        .join(" ")
    );
  };
  return {
    lines,
    restore: () => {
      console[method] = original;
    },
  };
}

/** No part of the key may appear in captured output — not the full
 *  value, not the payload segment, not the signature segment. */
function assertNoKeyMaterial(lines: string[], key: string, label: string): void {
  const joined = lines.join("\n");
  assert.ok(!joined.includes(key), `${label}: log leaked the full key`);
  for (const segment of key.split(".")) {
    assert.ok(
      !joined.includes(segment),
      `${label}: log leaked a key segment (${segment.slice(0, 12)}…)`
    );
  }
}

// --- fake Supabase (same shape as lib/messageForwardRoute.test.ts) --------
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
  user?: { id: string; user_metadata?: Record<string, unknown> } | null;
  message?: Record<string, unknown> | null;
  membership?: Record<string, unknown> | null;
  group?: Record<string, unknown> | null;
  groupError?: PgError | null;
  members?: Array<{ user_id: string }>;
  membersError?: PgError | null;
  senderProfile?: Record<string, unknown> | null;
  prefs?: Array<{ user_id: string; email_forward_messages?: boolean | null }>;
  prefError?: PgError | null;
  upsert?: (rows: Array<Record<string, unknown>>) => QueryResult;
  emails?: Record<string, string>;
};

type Log = {
  upserted: Array<Record<string, unknown>>;
  updates: Array<{ id: string; patch: Record<string, unknown> }>;
  emailLookups: string[];
};

function buildHandler(scenario: Scenario, log: Log) {
  return (call: QueryCall): QueryResult => {
    const { table, kind } = call;
    if (table === "group_chat_messages" && kind === "maybeSingle") {
      return { data: scenario.message ?? null, error: null };
    }
    if (table === "group_chat_members" && kind === "maybeSingle") {
      return { data: scenario.membership ?? null, error: null };
    }
    if (table === "group_chats" && kind === "maybeSingle") {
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

function makeFakeClient(scenario: Scenario, log: Log) {
  const handler = buildHandler(scenario, log);
  const client = {
    auth: {
      getUser: async (_token?: string) => {
        if (!scenario.user) return { data: { user: null }, error: { message: "bad token" } };
        return { data: { user: scenario.user }, error: null };
      },
      admin: {
        getUserById: async (id: string) => {
          log.emailLookups.push(id);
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
      content: "Wave33 DM test from B to A",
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

/** Install fakes for one call; `admin` null = no service-role client. */
function install(scenario: Scenario, log: Log, admin: boolean | null = true) {
  setSupabaseWithTokenClientForTests(makeFakeClient(scenario, log));
  setSupabaseServiceRoleClientForTests(
    admin === null ? null : makeFakeClient(scenario, log)
  );
}

function clearSeams() {
  setSupabaseWithTokenClientForTests(undefined);
  setSupabaseServiceRoleClientForTests(undefined);
}

async function main(): Promise<void> {
  // --- 1. the role-claim decoder -----------------------------------------
  // Real-shaped JWTs: only the role comes back, never key material.
  assert.equal(decodeSupabaseKeyRole(FAKE_SERVICE_KEY), "service_role");
  assert.equal(decodeSupabaseKeyRole(FAKE_ANON_KEY), "anon");
  assert.equal(
    decodeSupabaseKeyRole(fakeJwt({ role: "authenticated" })),
    "authenticated"
  );
  // A payload carrying other fields proves the decoder returns
  // EXACTLY the role string — a decoy secret in the same payload
  // must not leak into the result.
  assert.equal(
    decodeSupabaseKeyRole(
      fakeJwt({ role: "service_role", secret: "DO-NOT-LEAK-12345" })
    ),
    "service_role"
  );
  // Not a JWT / no role → null, never a throw, never a guess.
  assert.equal(decodeSupabaseKeyRole(null), null);
  assert.equal(decodeSupabaseKeyRole(undefined), null);
  assert.equal(decodeSupabaseKeyRole(""), null);
  assert.equal(decodeSupabaseKeyRole("not-a-jwt"), null);
  assert.equal(decodeSupabaseKeyRole("only.two"), null);
  assert.equal(decodeSupabaseKeyRole("a.b.c.d"), null);
  assert.equal(decodeSupabaseKeyRole(fakeJwt({})), null);
  assert.equal(decodeSupabaseKeyRole(fakeJwt({ role: 42 })), null);
  assert.equal(decodeSupabaseKeyRole(fakeJwt({ role: "" })), null);
  // Bad base64 / bad JSON in the payload segment → null.
  const header = FAKE_SERVICE_KEY.split(".")[0];
  assert.equal(decodeSupabaseKeyRole(`${header}.!!!not-base64!!!.sig`), null);
  assert.equal(
    decodeSupabaseKeyRole(
      `${header}.${Buffer.from("this is not json").toString("base64url")}.sig`
    ),
    null
  );
  // Base64url characters (- and _) decode correctly.
  const trickyPayload = Buffer.from(
    JSON.stringify({ role: "service_role", note: "a?b>c~d" })
  ).toString("base64url");
  assert.equal(
    decodeSupabaseKeyRole(`${header}.${trickyPayload}.sig`),
    "service_role"
  );

  // getServiceRoleKeyRole reads the env var and returns only the role.
  process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SERVICE_KEY;
  assert.equal(getServiceRoleKeyRole(), "service_role");
  process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_ANON_KEY;
  assert.equal(getServiceRoleKeyRole(), "anon");
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  assert.equal(getServiceRoleKeyRole(), null);

  // --- 2. the role log: ONLY the role string, never key material --------
  {
    resetServiceRoleKeyRoleLogForTests();
    process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_ANON_KEY;
    const captured = captureConsole("log");
    try {
      const client = getSupabaseServiceRole();
      assert.ok(client !== null, "a key is set, so a client is built");
    } finally {
      captured.restore();
    }
    assert.deepEqual(captured.lines, [
      "[supabase] service-role key role: anon",
    ]);
    assertNoKeyMaterial(captured.lines, FAKE_ANON_KEY, "anon role log");
  }
  {
    resetServiceRoleKeyRoleLogForTests();
    process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SERVICE_KEY;
    const captured = captureConsole("log");
    try {
      const client = getSupabaseServiceRole();
      assert.ok(client !== null);
    } finally {
      captured.restore();
    }
    assert.deepEqual(captured.lines, [
      "[supabase] service-role key role: service_role",
    ]);
    assertNoKeyMaterial(captured.lines, FAKE_SERVICE_KEY, "service role log");
  }
  {
    // Absent key → "(not configured)", and the log fires once per
    // instance: a second call in the same process logs nothing.
    resetServiceRoleKeyRoleLogForTests();
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const captured = captureConsole("log");
    try {
      assert.equal(getSupabaseServiceRole(), null);
      assert.equal(getSupabaseServiceRole(), null);
    } finally {
      captured.restore();
    }
    assert.deepEqual(captured.lines, [
      "[supabase] service-role key role: (not configured)",
    ]);
  }
  {
    // Present but undecodable (e.g. a truncated field-fill value)
    // → "(invalid key format)", never the value itself.
    resetServiceRoleKeyRoleLogForTests();
    process.env.SUPABASE_SERVICE_ROLE_KEY = "truncated-value-not-a-jwt";
    const captured = captureConsole("log");
    try {
      assert.ok(getSupabaseServiceRole() !== null);
    } finally {
      captured.restore();
    }
    assert.deepEqual(captured.lines, [
      "[supabase] service-role key role: (invalid key format)",
    ]);
    assertNoKeyMaterial(
      captured.lines,
      "truncated-value-not-a-jwt",
      "invalid-format log"
    );
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  }

  // --- 3. 42501 → 503 mapping, split by the decoded role ----------------
  {
    // The Dec 10 live case, key still the anon key: the group load
    // fails 42501 and the route answers the distinguishable 503
    // serviceRoleInvalid — never a bare 404, never a silent 0-row
    // success. The failure log carries the role, never key material.
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      groupError: {
        code: "42501",
        message: 'permission denied for table "group_chats"',
      },
    });
    process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_ANON_KEY;
    install(scenario, log);
    const captured = captureConsole("error");
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.needsServiceRole, true);
      assert.equal(body.serviceRoleInvalid, true);
      assert.equal(body.needsGrant, undefined);
      assert.equal(log.upserted.length, 0);
    } finally {
      captured.restore();
      clearSeams();
    }
    assert.ok(
      captured.lines.some((l) => l.includes("(key role: anon)")),
      "failure log must carry the decoded role"
    );
    assertNoKeyMaterial(captured.lines, FAKE_ANON_KEY, "anon 42501 log");
  }
  {
    // Same 42501, but the key IS a genuine service key: the cause
    // is a missing table GRANT, not a bad key — the route must say
    // needsGrant, and must NOT set serviceRoleInvalid (reporting
    // a genuine key as invalid sent Dec 10 after the wrong fix).
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      groupError: {
        code: "42501",
        message: 'permission denied for table "group_chats"',
      },
    });
    process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SERVICE_KEY;
    install(scenario, log);
    const captured = captureConsole("error");
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.needsServiceRole, true);
      assert.equal(body.needsGrant, true);
      assert.equal(body.serviceRoleInvalid, undefined);
      assert.equal(log.upserted.length, 0);
    } finally {
      captured.restore();
      clearSeams();
    }
    assert.ok(
      captured.lines.some((l) => l.includes("(key role: service_role)")),
      "failure log must carry the decoded role"
    );
    assertNoKeyMaterial(captured.lines, FAKE_SERVICE_KEY, "grant 42501 log");
  }
  {
    // 42501 at the OUTBOX insert with a genuine service key
    // (migration 0052 granted the outbox to nobody): same
    // needsGrant split, at the later failure site.
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      upsert: () => ({
        data: null,
        error: {
          code: "42501",
          message: 'permission denied for table "message_email_forwards"',
        },
      }),
    });
    process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SERVICE_KEY;
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.needsServiceRole, true);
      assert.equal(body.needsGrant, true);
      assert.equal(body.serviceRoleInvalid, undefined);
    } finally {
      clearSeams();
    }
  }
  {
    // 42501 at the outbox insert with the ANON key in the service
    // slot: serviceRoleInvalid, as before.
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      upsert: () => ({
        data: null,
        error: {
          code: "42501",
          message: 'permission denied for table "message_email_forwards"',
        },
      }),
    });
    process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_ANON_KEY;
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.needsServiceRole, true);
      assert.equal(body.serviceRoleInvalid, true);
      assert.equal(body.needsGrant, undefined);
    } finally {
      clearSeams();
    }
  }
  {
    // Missing service key entirely (no admin client): the insert
    // is refused by RLS as the caller → needsServiceRole WITHOUT
    // serviceRoleInvalid — unchanged from before.
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      upsert: () => ({
        data: null,
        error: {
          code: "42501",
          message:
            'new row violates row-level security policy for table "message_email_forwards"',
        },
      }),
    });
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    install(scenario, log, null);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.needsServiceRole, true);
      assert.equal(body.serviceRoleInvalid, undefined);
      assert.equal(body.needsGrant, undefined);
    } finally {
      clearSeams();
    }
  }

  // --- 4. happy path with a mocked admin client (no email sent) ---------
  {
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario();
    process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SERVICE_KEY;
    install(scenario, log);
    try {
      const { status, body } = await postJson(
        post({ groupId: "group-1", messageId: "msg-1" })
      );
      assert.equal(status, 200);
      assert.deepEqual(body, { ok: true, forwarded: 0, pending: 2, skipped: 0 });
      // One row per recipient, none for the sender.
      assert.equal(log.upserted.length, 2);
      assert.deepEqual(
        log.upserted.map((r) => r.recipient_id),
        ["user-b", "user-c"]
      );
      assert.ok(log.upserted.every((r) => r.sender_id === "user-a"));
      assert.ok(log.upserted.every((r) => r.chat_name === "Test Group ABC"));
      assert.ok(log.upserted.every((r) => r.status === "pending"));
      // Mail unconfigured: each new row is left pending with the
      // sender's reason — never marked sent.
      assert.equal(log.updates.length, 2);
      assert.ok(log.updates.every((u) => u.patch.status === "pending"));
      assert.ok(
        log.updates.every((u) =>
          String(u.patch.error ?? "").includes("RESEND_API_KEY")
        )
      );
      assert.deepEqual(log.emailLookups, ["user-b", "user-c"]);
    } finally {
      clearSeams();
    }
  }
  {
    // Toggle OFF: no row at all for that recipient.
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      prefs: [
        { user_id: "user-b", email_forward_messages: true },
        { user_id: "user-c", email_forward_messages: false },
      ],
    });
    process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SERVICE_KEY;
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
  {
    // Repeat trigger: upsert returns nothing (rows already exist)
    // → skipped, never re-sent.
    const log: Log = { upserted: [], updates: [], emailLookups: [] };
    const scenario = baseScenario({
      upsert: () => ({ data: [], error: null }),
    });
    process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SERVICE_KEY;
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

  console.log("w33-job-a: all checks passed");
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
