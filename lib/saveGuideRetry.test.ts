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
  ensureSessionForSave,
  isAuthDeniedError,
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

/* ---- Fake auth client ---- */

class FakeAuth implements SaveAuthClient {
  sessionUserId: string | null;
  /** User id a refresh restores (null = restores nothing); "throw" = the refresh itself fails. */
  refreshRestoresTo: string | null | "throw";
  getSessionCalls = 0;
  refreshCalls = 0;

  constructor(
    sessionUserId: string | null,
    refreshRestoresTo: string | null | "throw" = null
  ) {
    this.sessionUserId = sessionUserId;
    this.refreshRestoresTo = refreshRestoresTo;
  }

  private session() {
    return this.sessionUserId
      ? { user: { id: this.sessionUserId } }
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

  /* ---- saveGuideToAccount through the real function ---- */

  const user = {
    id: "user-1",
    user_metadata: { display_name: "Group Test B" },
  } as unknown as AppUser;

  type InsertError = { code?: string; message?: string } | null;
  class FakeGuidesTable {
    insertErrors: InsertError[];
    inserts: Array<Record<string, unknown>> = [];
    constructor(insertErrors: InsertError[]) {
      this.insertErrors = [...insertErrors];
    }
    insert(row: Record<string, unknown>) {
      this.inserts.push({ ...row });
      const error = this.insertErrors.shift() ?? null;
      return {
        select: () => ({
          single: async () =>
            error
              ? { data: null, error }
              : { data: { ...row, id: "guide-1" }, error: null },
        }),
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

  // Supabase unconfigured: null, exactly as before.
  setSupabaseClientForTests(null);
  assert.equal(await saveGuideToAccount(baseArgs), null);

  setSupabaseClientForTests(undefined);
  console.log("saveGuideRetry.test: OK");
}

void main();
