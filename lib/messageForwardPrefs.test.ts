/**
 * Tests for the message-email-forward preference (Wave 28 Job C).
 * Run: npx tsx lib/messageForwardPrefs.test.ts
 * (Plain node:assert, no network, no live sends — the Supabase
 * client is a fake behind the lib/supabase.ts test seam.)
 *
 * The pref lives on profiles.email_forward_messages (migration
 * 0052, Job A) and defaults to ON: a null profile, a null or
 * missing field, or a row read before the column exists all mean
 * forwarding is on, so a user is never silently opted out by a
 * missing migration. A write against a database where 0052 is not
 * applied yet must report needsMigration — never throw, never
 * pretend it saved.
 */
import assert from "node:assert";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getProfileEmailForward,
  PROFILE_COLUMNS,
  PROFILE_MISSING_COLUMN_PATTERN,
  setSupabaseClientForTests,
  shouldForwardMessageEmail,
  updateProfileEmailForward,
  type Profile,
} from "./supabase";

/* ---- getProfileEmailForward: default ON, stored value respected ---- */

assert.equal(getProfileEmailForward(null), true, "no profile means on");
assert.equal(
  getProfileEmailForward({} as Profile),
  true,
  "field never read means on"
);
assert.equal(
  getProfileEmailForward({
    user_id: "u1",
    username: "a",
    display_name: "A",
    email_forward_messages: null,
  }),
  true,
  "null field means on"
);
assert.equal(
  getProfileEmailForward({
    user_id: "u1",
    username: "a",
    display_name: "A",
    email_forward_messages: undefined,
  }),
  true,
  "undefined field means on"
);
assert.equal(
  getProfileEmailForward({
    user_id: "u1",
    username: "a",
    display_name: "A",
    email_forward_messages: false,
  }),
  false,
  "stored false is respected"
);
assert.equal(
  getProfileEmailForward({
    user_id: "u1",
    username: "a",
    display_name: "A",
    email_forward_messages: true,
  }),
  true,
  "stored true is respected"
);

/* ---- shouldForwardMessageEmail: the shared forward decision ---- */

assert.equal(shouldForwardMessageEmail(null), true, "no profile forwards");
assert.equal(
  shouldForwardMessageEmail({
    user_id: "u1",
    username: "a",
    display_name: "A",
    email_forward_messages: false,
  }),
  false,
  "pref off means no forward"
);
assert.equal(
  shouldForwardMessageEmail({
    user_id: "u1",
    username: "a",
    display_name: "A",
    email_forward_messages: true,
  }),
  true,
  "pref on means forward"
);

/* ---- The read path selects the column, and the missing-column
 *  pattern knows it — otherwise getMyProfile would report the
 *  profile as missing instead of degrading when 0052 is not
 *  applied live yet. ---- */

assert.ok(
  PROFILE_COLUMNS.includes("email_forward_messages"),
  "PROFILE_COLUMNS selects email_forward_messages"
);
assert.ok(
  PROFILE_MISSING_COLUMN_PATTERN.test("email_forward_messages"),
  "missing-column pattern names email_forward_messages"
);
assert.ok(
  PROFILE_MISSING_COLUMN_PATTERN.test(
    'column "email_forward_messages" does not exist'
  ),
  "missing-column pattern matches the Postgres message"
);

/* ---- Fake profiles table for the write path ---- */

type UpdateError = { code?: string; message?: string } | null;

class FakeProfilesTable {
  updates: Array<{
    values: Record<string, unknown>;
    col: string;
    val: string;
  }> = [];
  nextError: UpdateError;
  constructor(nextError: UpdateError) {
    this.nextError = nextError;
  }
  update(values: Record<string, unknown>) {
    const self = this;
    return {
      eq(col: string, val: string) {
        self.updates.push({ values: { ...values }, col, val });
        return Promise.resolve({ data: null, error: self.nextError });
      },
    };
  }
}

function fakeClient(table: FakeProfilesTable) {
  return {
    from: (name: string) => {
      assert.equal(name, "profiles");
      return table;
    },
  } as unknown as SupabaseClient;
}

async function main() {
  // A successful write stores exactly the boolean on the user's row.
  {
    const table = new FakeProfilesTable(null);
    setSupabaseClientForTests(fakeClient(table));
    const res = await updateProfileEmailForward("user-1", false);
    assert.deepEqual(res, { ok: true });
    assert.equal(table.updates.length, 1);
    assert.deepEqual(table.updates[0].values, {
      email_forward_messages: false,
    });
    assert.equal(table.updates[0].col, "user_id");
    assert.equal(table.updates[0].val, "user-1");
  }

  // Turning it back on writes true, same shape.
  {
    const table = new FakeProfilesTable(null);
    setSupabaseClientForTests(fakeClient(table));
    const res = await updateProfileEmailForward("user-1", true);
    assert.deepEqual(res, { ok: true });
    assert.deepEqual(table.updates[0].values, {
      email_forward_messages: true,
    });
  }

  // Migration 0052 not applied live yet: Postgres 42703 — the
  // helper reports needsMigration and never throws, so the UI can
  // say "not set up yet" honestly instead of pretending it saved.
  {
    const table = new FakeProfilesTable({
      code: "42703",
      message: 'column "email_forward_messages" does not exist',
    });
    setSupabaseClientForTests(fakeClient(table));
    let res;
    try {
      res = await updateProfileEmailForward("user-1", false);
    } catch {
      assert.fail("missing-column write must never throw");
    }
    assert.deepEqual(res, { ok: false, needsMigration: true });
    // The write was still attempted — only the outcome differs.
    assert.equal(table.updates.length, 1);
  }

  // A missing column named only in the message (no code) is the
  // same honest outcome.
  {
    const table = new FakeProfilesTable({
      message: 'column "email_forward_messages" does not exist',
    });
    setSupabaseClientForTests(fakeClient(table));
    const res = await updateProfileEmailForward("user-1", true);
    assert.deepEqual(res, { ok: false, needsMigration: true });
  }

  // A different failure (e.g. RLS refusal) is a plain failure —
  // not a migration problem, so the UI must not blame the update.
  {
    const table = new FakeProfilesTable({
      code: "42501",
      message: "new row violates row-level security policy",
    });
    setSupabaseClientForTests(fakeClient(table));
    const res = await updateProfileEmailForward("user-1", false);
    assert.deepEqual(res, { ok: false });
    assert.equal(res.needsMigration, undefined);
  }

  // Supabase unconfigured: false, exactly like the other
  // profile-write helpers — never a crash, never a fake success.
  setSupabaseClientForTests(null);
  assert.deepEqual(await updateProfileEmailForward("user-1", false), {
    ok: false,
  });

  setSupabaseClientForTests(undefined);
  console.log("messageForwardPrefs.test: OK");
}

void main();
