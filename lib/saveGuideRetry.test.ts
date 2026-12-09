/**
 * Tests for the save race fix (Wave 21 Job B).
 * Run: npx tsx lib/saveGuideRetry.test.ts
 * (Plain node:assert, no network — the Supabase client is a fake
 * behind the lib/supabase.ts test seam.)
 *
 * The bug: the Dec 8 re-test's FIRST generation as B showed
 * "Generated, but could not save it to your account" while signed
 * in, and the second identical generation saved fine. The insert
 * into study_guides is refused by RLS unless the request carries a
 * live JWT for that user (auth.uid() = user_id), and the browser
 * client can hold a stale session when the save runs — an access
 * token that expired since the page loaded, or a session that had
 * not finished restoring. saveGuideToAccount used to insert blind
 * and never retry, so one stale-token failure lost the save. Now
 * it ensures a live session before inserting, and retries once
 * after a refresh when the insert is refused for auth reasons
 * (the row was definitely not written then, so the retry cannot
 * create a duplicate).
 */
import assert from "node:assert";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  deepEqualJson,
  ensureSessionForSave,
  isAuthDeniedError,
  isTransientSaveError,
  refreshSessionForSave,
  saveGuideToAccount,
  setSupabaseClientForTests,
  type AppUser,
  type SaveAuthClient,
} from "./supabase";

/* ---- isAuthDeniedError: only auth refusals may retry ---- */

assert.equal(isAuthDeniedError(null), false);
assert.equal(isAuthDeniedError(undefined), false);
assert.equal(isAuthDeniedError({}), false);
assert.equal(isAuthDeniedError({ code: "42501" }), true, "RLS denial");
assert.equal(
  isAuthDeniedError({ code: "42501", message: "new row violates row-level security policy" }),
  true
);
assert.equal(isAuthDeniedError({ status: 401 }), true);
assert.equal(isAuthDeniedError({ status: 403 }), true);
assert.equal(isAuthDeniedError({ status: 500 }), false);
assert.equal(isAuthDeniedError({ message: "JWT expired" }), true);
assert.equal(isAuthDeniedError({ message: "invalid token" }), true);
assert.equal(isAuthDeniedError({ message: "permission denied" }), true);
// A missing column is NOT an auth refusal — retrying it after a
// refresh would be the wrong path (and a network drop after commit
// must never retry either: the row may already exist).
assert.equal(
  isAuthDeniedError({ code: "42703", message: 'column "course" does not exist' }),
  false
);
assert.equal(
  isAuthDeniedError({ code: "23505", message: "duplicate key value" }),
  false
);
assert.equal(isAuthDeniedError({ message: "network error" }), false);

/* ---- isTransientSaveError: only never-answered failures retry ---- */

assert.equal(isTransientSaveError(null), false);
assert.equal(isTransientSaveError({ message: "Failed to fetch" }), true);
assert.equal(isTransientSaveError({ message: "network error" }), true);
assert.equal(isTransientSaveError({ status: 502 }), true);
assert.equal(isTransientSaveError({ status: 503 }), true);
assert.equal(isTransientSaveError({ status: 504 }), true);
assert.equal(isTransientSaveError({ status: 500 }), false, "a bare 500 is not provably transient");
assert.equal(
  isTransientSaveError({ code: "42501", message: "new row violates row-level security policy" }),
  false
);
assert.equal(
  isTransientSaveError({ code: "23505", message: "duplicate key value" }),
  false
);

/* ---- deepEqualJson: key order irrelevant, array order is not ---- */

assert.equal(deepEqualJson({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 }), true);
assert.equal(deepEqualJson({ a: 1 }, { a: 1, b: 2 }), false);
assert.equal(deepEqualJson([1, 2], [2, 1]), false);
assert.equal(deepEqualJson(null, null), true);
assert.equal(deepEqualJson(null, 0), false);
assert.equal(deepEqualJson("x", "x"), true);
assert.equal(deepEqualJson({ a: undefined }, {}), false, "a present-but-undefined key still counts");

/* ---- Fake auth client ---- */

class FakeAuth implements SaveAuthClient {
  sessionUserId: string | null;
  /** User id a refresh restores (null = restores nothing); "throw" = the refresh itself fails. */
  refreshRestoresTo: string | null | "throw";
  /** Access-token expiry, seconds since epoch (null = the session
   *  carries no expiry, trusted exactly as before). */
  expiresAt: number | null;
  getSessionCalls = 0;
  refreshCalls = 0;

  constructor(
    sessionUserId: string | null,
    refreshRestoresTo: string | null | "throw" = null,
    expiresAt: number | null = null
  ) {
    this.sessionUserId = sessionUserId;
    this.refreshRestoresTo = refreshRestoresTo;
    this.expiresAt = expiresAt;
  }

  private session() {
    return this.sessionUserId
      ? { user: { id: this.sessionUserId }, expires_at: this.expiresAt }
      : null;
  }

  async getSession() {
    this.getSessionCalls += 1;
    return { data: { session: this.session() } };
  }

  async refreshSession() {
    this.refreshCalls += 1;
    if (this.refreshRestoresTo === "throw") throw new Error("refresh failed");
    if (this.refreshRestoresTo) this.sessionUserId = this.refreshRestoresTo;
    return { data: { session: this.session() } };
  }
}

async function main() {
  // ensureSessionForSave: a live session for the user needs no refresh.
  const healthy = new FakeAuth("user-1");
  assert.equal(await ensureSessionForSave(healthy, "user-1"), true);
  assert.equal(healthy.refreshCalls, 0, "no refresh when the session is live");

  // No session, refresh restores it: one refresh, then true.
  const stale = new FakeAuth(null, "user-1");
  assert.equal(await ensureSessionForSave(stale, "user-1"), true);
  assert.equal(stale.refreshCalls, 1);

  // No session, refresh restores nothing: false — do not attempt the write.
  const gone = new FakeAuth(null, null);
  assert.equal(await ensureSessionForSave(gone, "user-1"), false);

  // No session, refresh itself fails: false, never throws.
  const broken = new FakeAuth(null, "throw");
  assert.equal(await ensureSessionForSave(broken, "user-1"), false);

  // A session for a DIFFERENT user is not a session for this user —
  // and a refresh that still returns the other user stays false, so
  // a save is never attempted under the wrong account.
  const other = new FakeAuth("user-2", "user-2");
  assert.equal(await ensureSessionForSave(other, "user-1"), false);
  assert.equal(other.refreshCalls, 1);

  // refreshSessionForSave forces one refresh (the retry path after
  // an auth-denied insert): it does not re-read the session first,
  // because that would just return the same stale session the
  // insert already refused.
  const forced = new FakeAuth("user-1");
  assert.equal(await refreshSessionForSave(forced, "user-1"), true);
  assert.equal(forced.refreshCalls, 1);
  assert.equal(forced.getSessionCalls, 0, "the forced refresh never re-reads first");
  const forcedGone = new FakeAuth(null, "throw");
  assert.equal(await refreshSessionForSave(forcedGone, "user-1"), false);
  const forcedOther = new FakeAuth("user-2", "user-2");
  assert.equal(await refreshSessionForSave(forcedOther, "user-1"), false);

  // Wave 22 Job A — an EXPIRED access token is not a live session:
  // getSession() returns the stored session as-is even after its
  // token expired, so the old check trusted a dead token and the
  // insert burned its retry on a 401. An expired token refreshes
  // FIRST, before any insert is attempted.
  const expired = new FakeAuth(
    "user-1",
    "user-1",
    Math.floor(Date.now() / 1000) - 3600
  );
  assert.equal(await ensureSessionForSave(expired, "user-1"), true);
  assert.equal(
    expired.refreshCalls,
    1,
    "an expired token must refresh before the insert"
  );
  assert.equal(expired.getSessionCalls, 1);

  // A token still valid needs no refresh — the common path is unchanged.
  const fresh = new FakeAuth(
    "user-1",
    "user-1",
    Math.floor(Date.now() / 1000) + 3600
  );
  assert.equal(await ensureSessionForSave(fresh, "user-1"), true);
  assert.equal(fresh.refreshCalls, 0);
  // No expiry carried (old sessions, other fakes): trusted as before.
  const noExpiry = new FakeAuth("user-1");
  assert.equal(await ensureSessionForSave(noExpiry, "user-1"), true);
  assert.equal(noExpiry.refreshCalls, 0);

  /* ---- saveGuideToAccount through the real function ---- */

  const user = {
    id: "user-1",
    user_metadata: { display_name: "Group Test B" },
  } as unknown as AppUser;

  type InsertError = { code?: string; message?: string } | null;
  class FakeGuidesTable {
    insertErrors: InsertError[];
    inserts: Array<Record<string, unknown>> = [];
    /** Rows that actually landed (successful inserts only, plus
     *  rows a test seeds directly) — what the verify step reads. */
    rows: Array<Record<string, unknown>> = [];
    nextId = 1;
    constructor(insertErrors: InsertError[]) {
      this.insertErrors = [...insertErrors];
    }
    insert(row: Record<string, unknown>) {
      this.inserts.push({ ...row });
      const error = this.insertErrors.shift() ?? null;
      const self = this;
      return {
        select: () => ({
          single: async () => {
            if (error) return { data: null, error };
            const savedRow = {
              ...row,
              id: `guide-${self.nextId++}`,
              created_at: new Date().toISOString(),
            };
            self.rows.push(savedRow);
            return { data: savedRow, error: null };
          },
        }),
      };
    }
    /** The verify step's chain: latest row for this user + topic.
     *  Wave 25 Job C: the dedupe read's chain is supported too —
     *  latest rows for this user created since a cutoff
     *  (eq(user) → gte(created_at) → order → limit). */
    select(_cols: string) {
      const self = this;
      const newestFirst = (rows: Array<Record<string, unknown>>) =>
        [...rows].sort((a, b) =>
          String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
        );
      return {
        eq(_col: string, userId: string) {
          const byUser = self.rows.filter((r) => r.user_id === userId);
          return {
            eq(_col2: string, topic: string) {
              return {
                order(_col3: string, _opts: { ascending: boolean }) {
                  return {
                    limit(_n: number) {
                      const found = newestFirst(
                        byUser.filter((r) => r.topic === topic)
                      ).slice(0, 1);
                      return Promise.resolve({ data: found, error: null });
                    },
                  };
                },
              };
            },
            gte(_col2: string, since: string) {
              const recent = byUser.filter(
                (r) => String(r.created_at ?? "") >= since
              );
              return {
                order(_col3: string, _opts: { ascending: boolean }) {
                  return {
                    limit(_n: number) {
                      return Promise.resolve({
                        data: newestFirst(recent).slice(0, _n),
                        error: null,
                      });
                    },
                  };
                },
              };
            },
          };
        },
      };
    }
  }

  function fakeClient(auth: FakeAuth, table: FakeGuidesTable) {
    return {
      auth,
      from: (name: string) => {
        assert.equal(name, "study_guides");
        return table;
      },
    } as unknown as SupabaseClient;
  }

  const baseArgs = {
    user,
    profile: null,
    topic: "Water Cycle",
    educationLevel: "",
    testTiming: "",
    guide: { guideTitle: "The Water Cycle Study Guide", modules: [] },
    quiz: [],
    kind: "guide" as const,
  };

  // Healthy path, unchanged: one insert, no refresh.
  {
    const auth = new FakeAuth("user-1");
    const table = new FakeGuidesTable([null]);
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount(baseArgs);
    assert.equal(saved?.id, "guide-1");
    assert.equal(table.inserts.length, 1);
    assert.equal(auth.refreshCalls, 0, "a live session needs no refresh");
    assert.equal(table.inserts[0].user_id, "user-1");
    assert.equal(table.inserts[0].author_name, "Group Test B");
  }

  // THE re-test bug: the first insert is refused for auth reasons
  // (stale token), the refresh restores the session, the retry
  // saves — the first generation saves instead of reporting
  // "could not save it to your account".
  {
    const auth = new FakeAuth("user-1");
    const table = new FakeGuidesTable([
      { code: "42501", message: "new row violates row-level security policy" },
      null,
    ]);
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount(baseArgs);
    assert.equal(saved?.id, "guide-1", "the retry after refresh must save the guide");
    assert.equal(table.inserts.length, 2, "exactly one retry after the auth refusal");
    assert.equal(auth.refreshCalls, 1);
  }

  // No session at save time, refresh restores it: the pre-check
  // refreshes and the single insert succeeds.
  {
    const auth = new FakeAuth(null, "user-1");
    const table = new FakeGuidesTable([null]);
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount(baseArgs);
    assert.equal(saved?.id, "guide-1");
    assert.equal(table.inserts.length, 1);
    assert.equal(auth.refreshCalls, 1);
  }

  // No session and the refresh fails: no insert is attempted at
  // all — the honest "could not save" path, not a doomed RLS refusal.
  {
    const auth = new FakeAuth(null, "throw");
    const table = new FakeGuidesTable([null]);
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount(baseArgs);
    assert.equal(saved, null);
    assert.equal(table.inserts.length, 0, "no doomed insert without a session");
  }

  // A session for another user: no insert, never under the wrong account.
  {
    const auth = new FakeAuth("user-2", "user-2");
    const table = new FakeGuidesTable([null]);
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount(baseArgs);
    assert.equal(saved, null);
    assert.equal(table.inserts.length, 0);
  }

  // Auth refusal AND the retry still refused: null after exactly
  // two attempts — no retry loop.
  {
    const auth = new FakeAuth("user-1");
    const table = new FakeGuidesTable([
      { code: "42501", message: "new row violates row-level security policy" },
      { code: "42501", message: "new row violates row-level security policy" },
    ]);
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount(baseArgs);
    assert.equal(saved, null);
    assert.equal(table.inserts.length, 2);
  }

  // Wave 22 Job A — transient network failure: the insert never
  // got an answer, the verify proves no row landed, exactly one
  // retry runs and saves. (The Dec 9 re-test's one-off "could not
  // save" while signed in is this class: Wave 21's retry only
  // covered auth refusals.)
  {
    const auth = new FakeAuth("user-1");
    const table = new FakeGuidesTable([{ message: "Failed to fetch" }, null]);
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount(baseArgs);
    assert.equal(saved?.id, "guide-1", "the transient retry must save the guide");
    assert.equal(table.inserts.length, 2);
  }

  // Transient failure on BOTH attempts: null after exactly two
  // inserts — no retry loop, and the verify never invents a row.
  {
    const auth = new FakeAuth("user-1");
    const table = new FakeGuidesTable([
      { message: "Failed to fetch" },
      { message: "Failed to fetch" },
    ]);
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount(baseArgs);
    assert.equal(saved, null);
    assert.equal(table.inserts.length, 2);
  }

  // Wave 22 Job A — the insert errored but the row LANDED (response
  // lost after commit): the verify returns the landed row instead
  // of a false "could not save", and no second insert runs — so no
  // duplicate is created.
  {
    const auth = new FakeAuth("user-1");
    const table = new FakeGuidesTable([
      { code: "500", message: "boom" },
    ]);
    table.rows.push({
      user_id: "user-1",
      topic: "Water Cycle",
      guide: { guideTitle: "The Water Cycle Study Guide", modules: [] },
      created_at: new Date().toISOString(),
      id: "guide-landed",
    });
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount(baseArgs);
    assert.equal(saved?.id, "guide-landed", "the landed row is the save");
    assert.equal(
      table.inserts.length,
      1,
      "no retry once the verify proves the row landed"
    );
  }

  // The verify matches CONTENT, not just the topic: a recent row
  // for the same topic with different guide content is NOT this
  // save — the failure is reported honestly instead of handing
  // back the older guide.
  {
    const auth = new FakeAuth("user-1");
    const table = new FakeGuidesTable([
      { code: "500", message: "boom" },
    ]);
    table.rows.push({
      user_id: "user-1",
      topic: "Water Cycle",
      guide: { guideTitle: "A Different Guide", modules: [] },
      created_at: new Date().toISOString(),
      id: "guide-other",
    });
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount(baseArgs);
    assert.equal(saved, null);
    assert.equal(table.inserts.length, 1);
  }

  // The existing missing-course-column fallback still works
  // alongside the new code: a 42703 naming course retries without
  // the column (and is NOT treated as an auth refusal).
  {
    const auth = new FakeAuth("user-1");
    const table = new FakeGuidesTable([
      { code: "42703", message: 'column "course" of relation "study_guides" does not exist' },
      null,
    ]);
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount({ ...baseArgs, course: "Biology" });
    assert.equal(saved?.id, "guide-1");
    assert.equal(table.inserts.length, 2);
    assert.equal(table.inserts[0].course, "Biology");
    assert.equal(
      table.inserts[1].course,
      undefined,
      "the retry drops the missing column"
    );
    assert.equal(auth.refreshCalls, 0, "a column error must not trigger a refresh");
  }

  // Wave 25 Job C — import dedupe (the flashcard-route duplicate):
  // a re-import regenerates different guide content, so the
  // content-match verify above cannot catch it — but the same
  // topic saved within the window IS the same import run twice,
  // and the save must return that row instead of inserting a
  // second one. The Dec 9 re-test ended with two "Photosynthesis
  // Study Guide" rows; this is the check that would have caught
  // the second save.
  {
    const auth = new FakeAuth("user-1");
    const table = new FakeGuidesTable([null]);
    // Same topic, saved minutes ago, DIFFERENT guide content —
    // a regenerated re-import, not the verify path's identical
    // content.
    table.rows.push({
      user_id: "user-1",
      topic: "Water Cycle",
      guide: { guideTitle: "A Regenerated Water Cycle Guide", modules: [] },
      created_at: new Date().toISOString(),
      id: "guide-first-import",
    });
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount({
      ...baseArgs,
      dedupeTopicWindowMs: 60 * 60 * 1000,
    });
    assert.equal(
      saved?.id,
      "guide-first-import",
      "a same-topic import inside the window must reuse the first row"
    );
    assert.equal(
      table.inserts.length,
      0,
      "the dedupe must not insert a second row"
    );
  }

  // The title match: a re-import pasted from a slightly different
  // excerpt keeps the generated title ("Photosynthesis Study
  // Guide") while the topic column (the pasted text) differs —
  // topic alone would miss it.
  {
    const auth = new FakeAuth("user-1");
    const table = new FakeGuidesTable([null]);
    table.rows.push({
      user_id: "user-1",
      topic: "A longer pasted excerpt about the water cycle…",
      guide: { guideTitle: "The Water Cycle Study Guide", modules: [] },
      created_at: new Date().toISOString(),
      id: "guide-first-import",
    });
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount({
      ...baseArgs,
      dedupeTopicWindowMs: 60 * 60 * 1000,
    });
    assert.equal(
      saved?.id,
      "guide-first-import",
      "a same-title import inside the window must reuse the first row"
    );
    assert.equal(table.inserts.length, 0);
  }

  // Outside the window the same topic saves fresh — an hour-old
  // guide is not this import.
  {
    const auth = new FakeAuth("user-1");
    const table = new FakeGuidesTable([null]);
    table.rows.push({
      user_id: "user-1",
      topic: "Water Cycle",
      guide: { guideTitle: "The Water Cycle Study Guide", modules: [] },
      created_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      id: "guide-old",
    });
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount({
      ...baseArgs,
      dedupeTopicWindowMs: 60 * 60 * 1000,
    });
    assert.equal(saved?.id, "guide-1", "an out-of-window row must not dedupe");
    assert.equal(table.inserts.length, 1);
  }

  // Without the dedupe option nothing changes: the normal
  // generate form still gets a fresh guide for the same topic,
  // even minutes later — a deliberate regeneration is not an
  // import re-run.
  {
    const auth = new FakeAuth("user-1");
    const table = new FakeGuidesTable([null]);
    table.rows.push({
      user_id: "user-1",
      topic: "Water Cycle",
      guide: { guideTitle: "The Water Cycle Study Guide", modules: [] },
      created_at: new Date().toISOString(),
      id: "guide-first",
    });
    setSupabaseClientForTests(fakeClient(auth, table));
    const saved = await saveGuideToAccount(baseArgs);
    assert.equal(saved?.id, "guide-1", "no dedupe option means a fresh save");
    assert.equal(table.inserts.length, 1);
  }

  // Supabase unconfigured: null, exactly as before.
  setSupabaseClientForTests(null);
  assert.equal(await saveGuideToAccount(baseArgs), null);

  setSupabaseClientForTests(undefined);
  console.log("saveGuideRetry.test: OK");
}

void main();
