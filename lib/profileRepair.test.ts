/**
 * Logic tests for profile self-repair (lib/profileRepair.ts) and the
 * shared profile-columns constant (lib/supabase.ts, Wave 7).
 *
 * Run: npx tsx lib/profileRepair.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.
 * The Supabase client is a hand-rolled fake; nothing here touches
 * the live database. Async checks live in main(), like the other
 * async lib tests, because tsx here does not support top-level
 * await.)
 *
 * Covered: the shared column set carries site_version +
 * version_toggle_unlocked (regression pin against re-narrowing);
 * ensureProfile reads through that shared set on both the load and
 * the insert, retries with the older sets on a 42703 missing-column
 * error, and drops age_tier from the insert when that column is
 * the missing one; the store-level repair (username taken -> next
 * candidate, other failures -> null); username sanitising and
 * identity derivation.
 */
import assert from "node:assert";
import {
  deriveProfileIdentity,
  ensureProfile,
  ensureProfileWithDeps,
  sanitizeUsername,
  usernameCandidates,
} from "./profileRepair";
import { PROFILE_COLUMNS, PROFILE_SELECTS, type Profile } from "./supabase";

// ---------------------------------------------------------------------------
// The shared profile-columns constant (Wave 7, bug (b))
// ---------------------------------------------------------------------------

// The one shared set carries the version columns — pin it, so a
// future edit that narrows the select (as the old ensureProfile
// did: "user_id, username, display_name, created_at") fails loudly
// here instead of silently hiding the unlock on the main app.
const sharedColumns = PROFILE_COLUMNS.split(",").map((c) => c.trim());
for (const column of [
  "user_id",
  "username",
  "display_name",
  "age_tier",
  "avatar_choice",
  "site_version",
  "version_toggle_unlocked",
  "created_at",
]) {
  assert.ok(sharedColumns.includes(column), `PROFILE_COLUMNS has ${column}`);
}
// The newest fallback set IS the shared set, and every older set
// genuinely predates the version columns.
assert.equal(PROFILE_SELECTS[0], PROFILE_COLUMNS);
for (const older of PROFILE_SELECTS.slice(1)) {
  const cols = older.split(",").map((c) => c.trim());
  assert.ok(!cols.includes("site_version"), `older set has no site_version: ${older}`);
  assert.ok(
    !cols.includes("version_toggle_unlocked"),
    `older set has no version_toggle_unlocked: ${older}`,
  );
}

// ---------------------------------------------------------------------------
// Fake Supabase client for ensureProfile
// ---------------------------------------------------------------------------

type QueryResult = {
  data: unknown;
  error: { code?: string; message?: string } | null;
};

/** Minimal stand-in for the Supabase query builder: scripted
 *  responses per call, recording which columns each select named
 *  and which rows each insert carried. */
function fakeClient(script: { load: QueryResult[]; insert: QueryResult[] }) {
  const selectedColumns: string[] = [];
  const insertedRows: Array<Record<string, unknown>> = [];
  let loadCall = 0;
  let insertCall = 0;
  const client = {
    from(_table: string) {
      return {
        select(columns: string) {
          selectedColumns.push(columns);
          return {
            eq(_col: string, _val: string) {
              return {
                maybeSingle: async () =>
                  script.load[loadCall++] ?? { data: null, error: null },
              };
            },
          };
        },
        insert(row: Record<string, unknown>) {
          insertedRows.push(row);
          return {
            select(columns: string) {
              selectedColumns.push(columns);
              return {
                single: async () =>
                  script.insert[insertCall++] ?? { data: null, error: null },
              };
            },
          };
        },
      };
    },
  };
  return {
    client: client as unknown as Parameters<typeof ensureProfile>[0],
    selectedColumns,
    insertedRows,
  };
}

const testUser = {
  id: "user-1",
  email: "test@example.com",
  user_metadata: {
    username: "testuser",
    display_name: "Test User",
    age_tier: "middle",
  },
} as unknown as Parameters<typeof ensureProfile>[1];

const fullProfile: Profile = {
  user_id: "user-1",
  username: "testuser",
  display_name: "Test User",
  age_tier: "middle",
  avatar_choice: null,
  site_version: "teacher",
  version_toggle_unlocked: true,
  created_at: "2026-12-06T00:00:00Z",
};

async function main(): Promise<void> {
  // -------------------------------------------------------------------------
  // ensureProfile — the real store, against the fake client
  // -------------------------------------------------------------------------

  // An existing profile is returned as-is, and the load selected the
  // shared set — including the version columns — on the first try.
  {
    const fake = fakeClient({
      load: [{ data: fullProfile, error: null }],
      insert: [],
    });
    const profile = await ensureProfile(fake.client, testUser);
    assert.deepEqual(profile, fullProfile);
    assert.deepEqual(fake.selectedColumns, [PROFILE_COLUMNS]);
    assert.equal(fake.insertedRows.length, 0, "no insert for an existing profile");
  }

  // A missing profile is repaired: the insert carries id === user_id
  // (the live table's foreign-key rule) and selects the shared set,
  // so the created row comes back with the version columns.
  {
    const fake = fakeClient({
      load: [{ data: null, error: null }],
      insert: [{ data: fullProfile, error: null }],
    });
    const profile = await ensureProfile(fake.client, testUser);
    assert.deepEqual(profile, fullProfile);
    assert.deepEqual(fake.selectedColumns, [PROFILE_COLUMNS, PROFILE_COLUMNS]);
    assert.equal(fake.insertedRows.length, 1);
    assert.equal(fake.insertedRows[0].id, "user-1");
    assert.equal(fake.insertedRows[0].user_id, "user-1");
  }

  // Migration 0035 not applied live yet: the first load fails with
  // 42703 naming site_version, and the load retries with the older
  // set instead of reporting the profile as missing.
  {
    const olderProfile = {
      user_id: "user-1",
      username: "testuser",
      display_name: "Test User",
      age_tier: "middle",
      created_at: "2026-12-06T00:00:00Z",
    };
    const fake = fakeClient({
      load: [
        {
          data: null,
          error: { code: "42703", message: 'column "site_version" does not exist' },
        },
        { data: olderProfile, error: null },
      ],
      insert: [],
    });
    const profile = await ensureProfile(fake.client, testUser);
    assert.deepEqual(profile, olderProfile);
    assert.deepEqual(fake.selectedColumns, [PROFILE_COLUMNS, PROFILE_SELECTS[1]]);
  }

  // Migration 0020 not applied live yet: the insert fails on age_tier,
  // and the repair retries the insert without it.
  {
    const fake = fakeClient({
      load: [{ data: null, error: null }],
      insert: [
        {
          data: null,
          error: { code: "42703", message: 'column "age_tier" does not exist' },
        },
        { data: fullProfile, error: null },
      ],
    });
    const profile = await ensureProfile(fake.client, testUser);
    assert.deepEqual(profile, fullProfile);
    assert.equal(fake.insertedRows.length, 2);
    assert.ok("age_tier" in fake.insertedRows[0]);
    assert.ok(!("age_tier" in fake.insertedRows[1]), "retry drops age_tier");
  }

  // Migration 0035 not applied live yet on the insert side: the
  // insert fails on site_version, and the repair retries with the
  // oldest column set.
  {
    const fake = fakeClient({
      load: [{ data: null, error: null }],
      insert: [
        {
          data: null,
          error: { code: "42703", message: 'column "site_version" does not exist' },
        },
        { data: fullProfile, error: null },
      ],
    });
    const profile = await ensureProfile(fake.client, testUser);
    assert.deepEqual(profile, fullProfile);
    assert.deepEqual(fake.selectedColumns, [
      PROFILE_COLUMNS,
      PROFILE_COLUMNS,
      PROFILE_SELECTS[PROFILE_SELECTS.length - 1],
    ]);
  }

  // A non-migration load failure is still just a missing profile —
  // and, as before Wave 7, a null load still attempts the repair
  // insert (which here returns nothing, so the result is null).
  {
    const fake = fakeClient({
      load: [{ data: null, error: { code: "42501", message: "permission denied" } }],
      insert: [],
    });
    const profile = await ensureProfile(fake.client, testUser);
    assert.equal(profile, null);
    assert.equal(fake.insertedRows.length, 1, "repair insert still attempted");
  }

  // -------------------------------------------------------------------------
  // ensureProfileWithDeps — store-level repair, fake store
  // -------------------------------------------------------------------------

  // Existing profile returned untouched.
  {
    const profile = await ensureProfileWithDeps(
      {
        loadProfile: async () => fullProfile,
        insertProfile: async () => {
          throw new Error("must not insert when a profile exists");
        },
      },
      testUser,
    );
    assert.deepEqual(profile, fullProfile);
  }

  // Username taken (23505) -> next candidate tried, then success.
  {
    const attempted: string[] = [];
    const profile = await ensureProfileWithDeps(
      {
        loadProfile: async () => null,
        insertProfile: async (row) => {
          attempted.push(row.username);
          if (row.username === "testuser") {
            return { ok: false, code: "23505", message: "duplicate key" };
          }
          return { ok: true, profile: { ...fullProfile, username: row.username } };
        },
      },
      testUser,
    );
    assert.deepEqual(attempted, ["testuser", "testuser2"]);
    assert.equal(profile?.username, "testuser2");
  }

  // Any other insert failure -> null, no retry loop.
  {
    const profile = await ensureProfileWithDeps(
      {
        loadProfile: async () => null,
        insertProfile: async () => ({
          ok: false,
          code: "42501",
          message: "permission denied",
        }),
      },
      testUser,
    );
    assert.equal(profile, null);
  }

  // Inserted but no row returned -> reload once.
  {
    let loads = 0;
    const profile = await ensureProfileWithDeps(
      {
        loadProfile: async () => {
          loads += 1;
          return loads === 1 ? null : fullProfile;
        },
        insertProfile: async () => ({ ok: true, profile: null }),
      },
      testUser,
    );
    assert.deepEqual(profile, fullProfile);
    assert.equal(loads, 2);
  }

  // -------------------------------------------------------------------------
  // Username sanitising + identity derivation
  // -------------------------------------------------------------------------

  assert.equal(sanitizeUsername("Test User!"), "test_user");
  assert.equal(sanitizeUsername("ab"), "userab");
  assert.equal(sanitizeUsername(""), "student");
  assert.equal(sanitizeUsername("a".repeat(25)), "a".repeat(20));
  assert.deepEqual(usernameCandidates("testuser"), [
    "testuser",
    "testuser2",
    "testuser3",
    "testuser4",
    "testuser5",
  ]);
  assert.deepEqual(usernameCandidates("a".repeat(20)), [
    "a".repeat(20),
    "a".repeat(19) + "2",
    "a".repeat(19) + "3",
    "a".repeat(19) + "4",
    "a".repeat(19) + "5",
  ]);

  assert.deepEqual(deriveProfileIdentity(testUser), {
    username: "testuser",
    displayName: "Test User",
    ageTier: "middle",
  });
  assert.deepEqual(
    deriveProfileIdentity({ email: "Someone@Example.com", user_metadata: {} }),
    { username: "someone", displayName: "someone", ageTier: "middle" },
  );
  assert.deepEqual(
    deriveProfileIdentity({ email: null, user_metadata: null }),
    { username: "student", displayName: "student", ageTier: "middle" },
  );
  assert.deepEqual(
    deriveProfileIdentity({
      email: "x@y.com",
      user_metadata: { username: "Kid", display_name: "  ", age_tier: "high" },
    }),
    { username: "kid", displayName: "kid", ageTier: "high" },
  );

  console.log("profileRepair: all assertions passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
