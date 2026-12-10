/**
 * Route-level tests for /api/class-poll (Wave 34 Job E).
 *
 * The route is driven with a mocked Supabase client through the
 * setSupabaseClientForTests seam (lib/supabase.ts), so every path
 * returns the route's documented honest response — without a live
 * database and without storing any real vote.
 *
 * Run: npx tsx lib/classPollRoute.test.ts
 * (Plain node:assert. next/server imports fine under tsx.)
 */
import assert from "node:assert";
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GET, POST } from "../app/api/class-poll/route";
import { setSupabaseClientForTests } from "./supabase";

// --- env: dummy Supabase config, no real client ---------------------------
const savedUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const savedAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon-key";

// --- fake Supabase --------------------------------------------------------
type PgError = { code?: string; message?: string };

class FakeQuery {
  private table: string;
  private rows: Array<{ topic: string }>;
  private insertError: PgError | null;
  private readError: PgError | null;
  private inserted: Array<{ period: string; topic: string }>;
  private kind: "list" | "insert" = "list";
  private payload: unknown = undefined;

  constructor(
    table: string,
    rows: Array<{ topic: string }>,
    opts: {
      insertError?: PgError | null;
      readError?: PgError | null;
      inserted: Array<{ period: string; topic: string }>;
    },
  ) {
    this.table = table;
    this.rows = rows;
    this.insertError = opts.insertError ?? null;
    this.readError = opts.readError ?? null;
    this.inserted = opts.inserted;
  }
  select(_columns?: string): this {
    return this;
  }
  eq(_col: string, _value: unknown): this {
    return this;
  }
  insert(payload: unknown): this {
    this.kind = "insert";
    this.payload = payload;
    return this;
  }
  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    let result: { data?: unknown; error?: PgError | null };
    if (this.kind === "insert") {
      if (this.insertError) {
        result = { data: null, error: this.insertError };
      } else {
        this.inserted.push(this.payload as { period: string; topic: string });
        result = { data: null, error: null };
      }
    } else if (this.readError) {
      result = { data: null, error: this.readError };
    } else {
      result = { data: this.rows, error: null };
    }
    return Promise.resolve(result).then(onfulfilled, onrejected);
  }
}

function makeFakeClient(opts: {
  rows?: Array<{ topic: string }>;
  insertError?: PgError | null;
  readError?: PgError | null;
  inserted?: Array<{ period: string; topic: string }>;
}) {
  const inserted = opts.inserted ?? [];
  const client = {
    from: (table: string) =>
      new FakeQuery(table, opts.rows ?? [], {
        insertError: opts.insertError,
        readError: opts.readError,
        inserted,
      }),
  };
  return { client: client as unknown as SupabaseClient, inserted };
}

function getReq(period: string | null): NextRequest {
  const url =
    period === null
      ? "https://test.local/api/class-poll"
      : `https://test.local/api/class-poll?period=${encodeURIComponent(period)}`;
  return new NextRequest(url);
}

function postReq(body: unknown): NextRequest {
  return new NextRequest("https://test.local/api/class-poll", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function run() {
  // --- GET: counts rows per topic ---------------------------------------
  {
    const { client } = makeFakeClient({
      rows: [
        { topic: "Photosynthesis" },
        { topic: "Photosynthesis" },
        { topic: "Cell Division" },
      ],
    });
    setSupabaseClientForTests(client);
    const res = await GET(getReq("Period 2 — Biology"));
    const body = (await res.json()) as { ok?: boolean; counts?: Record<string, number> };
    assert.strictEqual(res.status, 200);
    assert.strictEqual(body.ok, true);
    assert.deepStrictEqual(body.counts, { Photosynthesis: 2, "Cell Division": 1 });
  }

  // --- GET: missing period → 400, never a count -------------------------
  {
    const { client } = makeFakeClient({ rows: [] });
    setSupabaseClientForTests(client);
    const res = await GET(getReq(null));
    assert.strictEqual(res.status, 400);
    const res2 = await GET(getReq("   "));
    assert.strictEqual(res2.status, 400);
  }

  // --- GET: table missing (read error) → honest 503 poll_unavailable --
  {
    const { client } = makeFakeClient({
      rows: [],
      readError: { code: "42P01", message: 'relation "public.class_poll_votes" does not exist' },
    });
    setSupabaseClientForTests(client);
    const res = await GET(getReq("Period 2"));
    assert.strictEqual(res.status, 503);
    const body = (await res.json()) as { error?: string };
    assert.strictEqual(body.error, "poll_unavailable");
  }

  // --- POST: inserts the vote, returns fresh counts ---------------------
  {
    const { client, inserted } = makeFakeClient({
      rows: [
        { topic: "Photosynthesis" },
        { topic: "Photosynthesis" },
        { topic: "Cell Division" },
      ],
    });
    setSupabaseClientForTests(client);
    const res = await POST(postReq({ period: "Period 2", topic: "Photosynthesis" }));
    const body = (await res.json()) as { ok?: boolean; counts?: Record<string, number> };
    assert.strictEqual(res.status, 200);
    assert.strictEqual(body.ok, true);
    assert.deepStrictEqual(inserted, [{ period: "Period 2", topic: "Photosynthesis" }]);
    // Fresh counts come from the re-read (the fake returns the same
    // rows the GET would — the route counts what the table holds).
    assert.deepStrictEqual(body.counts, { Photosynthesis: 2, "Cell Division": 1 });
  }

  // --- POST: bad body → 400, nothing inserted ---------------------------
  {
    const { client, inserted } = makeFakeClient({ rows: [] });
    setSupabaseClientForTests(client);
    for (const bad of [
      {},
      { period: "Period 2" },
      { topic: "Photosynthesis" },
      { period: "", topic: "Photosynthesis" },
      { period: "Period 2", topic: "" },
      { period: "Period 2", topic: "x".repeat(201) },
    ]) {
      const res = await POST(postReq(bad));
      assert.strictEqual(res.status, 400, JSON.stringify(bad));
    }
    assert.deepStrictEqual(inserted, []);
  }

  // --- POST: insert refused (table missing) → honest 503 ----------------
  {
    const { client, inserted } = makeFakeClient({
      rows: [],
      insertError: { code: "42P01", message: "relation does not exist" },
    });
    setSupabaseClientForTests(client);
    const res = await POST(postReq({ period: "Period 2", topic: "Photosynthesis" }));
    assert.strictEqual(res.status, 503);
    const body = (await res.json()) as { error?: string };
    assert.strictEqual(body.error, "poll_unavailable");
    assert.deepStrictEqual(inserted, []);
  }

  // --- POST: vote lands but re-read fails → ok with counts: null --------
  {
    const { client, inserted } = makeFakeClient({
      rows: [],
      readError: { code: "42501", message: "permission denied" },
    });
    setSupabaseClientForTests(client);
    const res = await POST(postReq({ period: "Period 2", topic: "Photosynthesis" }));
    const body = (await res.json()) as { ok?: boolean; counts?: unknown };
    assert.strictEqual(res.status, 200);
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.counts, null);
    assert.deepStrictEqual(inserted, [{ period: "Period 2", topic: "Photosynthesis" }]);
  }

  // --- No Supabase configured → 503, never a fake count -----------------
  {
    setSupabaseClientForTests(null);
    const res = await GET(getReq("Period 2"));
    assert.strictEqual(res.status, 503);
    const body = (await res.json()) as { error?: string };
    assert.strictEqual(body.error, "poll_unavailable");
    const res2 = await POST(postReq({ period: "Period 2", topic: "X" }));
    assert.strictEqual(res2.status, 503);
  }

  setSupabaseClientForTests(undefined);
  if (savedUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = savedUrl;
  if (savedAnon === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = savedAnon;

  console.log("classPollRoute: all assertions passed");
}

void run().catch((err) => {
  console.error(err);
  process.exit(1);
});
