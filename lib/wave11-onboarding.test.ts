/**
 * Logic tests for the Wave 11 onboarding fix (Dec 6 2026):
 * detection respects the stored onboarding choice, /complete
 * repairs a missing profile, the 42703 fallback covers the
 * onboarding columns, and the wizard's individual flow saves on
 * "No" without ever trapping the user.
 *
 * Run: npx tsx lib/wave11-onboarding.test.ts
 * (No test runner in package.json; plain node:assert, no network,
 * no DB — the repair + save helpers take injected fakes.)
 */
import assert from "node:assert";
import {
  clearOnboardingChoiceLocally,
  clearOnboardingSkippedLocally,
  clearTrialRoleLocally,
  effectiveSchoolRole,
  localChoiceToCompleteBody,
  markOnboardingSkippedLocally,
  readOnboardingChoiceLocally,
  readTrialRoleLocally,
  resolveSchoolDetectionSource,
  routeForOnboardedSchool,
  saveOnboardingChoice,
  saveOnboardingWithProfileRepair,
  saveOnboardingChoiceLocally,
  saveTrialRoleLocally,
  TRIAL_ROLE_MAX_AGE_MS,
  wasOnboardingSkippedLocally,
  type OnboardingChoiceStorage,
  type OnboardingCompleteStore,
} from "./onboarding";
import { PROFILE_MISSING_COLUMN_PATTERN } from "./supabase";

/** In-memory Storage fake for the local-choice mirror. */
function memoryStorage(): OnboardingChoiceStorage & {
  dump: () => Record<string, string>;
} {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    dump: () => Object.fromEntries(store),
  };
}

const TEST_SCHOOL_ID = "ce19065e-d189-4ede-aa4c-997b86663eb6"; // Test School
const TEST_USER = {
  id: "user-wave11-1",
  email: "grouptest1129@mailinator.com",
  user_metadata: { username: "wave11user", display_name: "Wave 11 User" },
};

// --- (i) + (ii) detection respects the stored choice -----------

// Not loaded yet: detection must wait, not settle, not guess.
assert.deepEqual(
  resolveSchoolDetectionSource({
    onboardingState: undefined,
    userEmail: "grouptest1129@mailinator.com",
  }),
  { kind: "not-loaded" },
  "undefined onboarding state must be not-loaded"
);

// (i) Completed individual choice: the individual home, even
// though @mailinator.com domain-matches Test School.
assert.deepEqual(
  resolveSchoolDetectionSource({
    onboardingState: { completed: true, schoolId: null, role: null },
    userEmail: "grouptest1129@mailinator.com",
  }),
  { kind: "individual" },
  "completed individual choice must beat the domain match"
);

// (ii) Completed school choice: THAT school, not the domain match
// — here the stored school is Test School but the email domain is
// a non-matching one, the case the domain match gets wrong.
assert.deepEqual(
  resolveSchoolDetectionSource({
    onboardingState: {
      completed: true,
      schoolId: TEST_SCHOOL_ID,
      role: "student",
    },
    userEmail: "someone@nomatch-school.org",
  }),
  {
    kind: "onboarded-school",
    schoolId: TEST_SCHOOL_ID,
    role: "student",
  },
  "completed school choice must load the stored school, not the domain match"
);

// Legacy accounts (A/B/C) and skippers: Wave 12 — detection waits
// for the wizard choice instead of domain-matching. The effect
// checks read-only for an existing membership (A/B/C keep their
// school) and otherwise waits; nothing is ever auto-joined.
for (const legacy of [
  { completed: null, schoolId: null, role: null },
  { completed: false, schoolId: null, role: null },
  null,
]) {
  assert.deepEqual(
    resolveSchoolDetectionSource({
      onboardingState: legacy as never,
      userEmail: "grouptest-a1129@mailinator.com",
    }),
    { kind: "waiting-for-choice" },
    "legacy / incomplete onboarding must wait for the wizard choice"
  );
}

// --- routes for onboarded-school users -------------------------

assert.equal(
  routeForOnboardedSchool(null, "student"),
  "school-student",
  "onboarded student loads the school-student home"
);
assert.equal(
  routeForOnboardedSchool(null, "teacher"),
  "/school-admin",
  "onboarded teacher routes to /school-admin"
);
assert.equal(
  routeForOnboardedSchool(null, "administration"),
  "/school-admin/executive",
  "onboarded administration routes to the executive portal"
);
assert.equal(
  routeForOnboardedSchool(null, "tech_department"),
  "/school-admin/tech",
  "onboarded tech routes to the tech portal"
);
assert.equal(
  routeForOnboardedSchool("student", null),
  "school-student",
  "membership student with no onboarding role loads the student home"
);
assert.equal(
  routeForOnboardedSchool("tech_department", null),
  "/school-admin/tech",
  "membership tech_department with no onboarding role routes to tech"
);
assert.equal(
  routeForOnboardedSchool("school_admin", null),
  "/school-admin",
  "legacy school_admin membership still routes to /school-admin"
);
// The onboarding role wins over the membership role when present.
assert.equal(
  routeForOnboardedSchool("student", "teacher"),
  "/school-admin",
  "onboarding role wins when present"
);

assert.equal(
  effectiveSchoolRole("teacher", "student"),
  "teacher",
  "membership role wins for the effective role"
);
assert.equal(
  effectiveSchoolRole(null, "administration"),
  "school_admin",
  "administration maps to school_admin at membership level"
);
assert.equal(
  effectiveSchoolRole(null, null),
  "student",
  "no role at all defaults to student"
);

// --- (iii) /complete repairs a missing profile -----------------

const VALUES = {
  onboarding_completed: true as const,
  onboarding_school_id: null,
  onboarding_school_role: null,
};

async function runRepairTests() {
  // Happy path: profile exists, update lands, no repair.
  let inserts = 0;
  let store: OnboardingCompleteStore = {
    updateOnboarding: async () => ({ status: "updated" }),
    insertProfile: async () => {
      inserts += 1;
      return { ok: true };
    },
  };
  assert.deepEqual(
    await saveOnboardingWithProfileRepair(store, TEST_USER, VALUES),
    { ok: true, repaired: false },
    "existing profile must complete without a repair"
  );
  assert.equal(inserts, 0, "no insert when the update already matched");

  // Missing profile: update matches no row, insert repairs it
  // (id + user_id are the auth user id), update retries and lands.
  let updateCalls = 0;
  const insertedRows: { id: string; user_id: string }[] = [];
  store = {
    updateOnboarding: async () => {
      updateCalls += 1;
      return updateCalls === 1
        ? { status: "no-row" }
        : { status: "updated" };
    },
    insertProfile: async (row) => {
      insertedRows.push(row);
      return { ok: true };
    },
  };
  assert.deepEqual(
    await saveOnboardingWithProfileRepair(store, TEST_USER, VALUES),
    { ok: true, repaired: true },
    "missing profile must be repaired and the update retried"
  );
  assert.equal(updateCalls, 2, "update must run twice: before + after repair");
  assert.equal(insertedRows.length, 1, "one repair insert");
  assert.equal(
    insertedRows[0].id,
    TEST_USER.id,
    "repair insert id must be the auth user id"
  );
  assert.equal(
    insertedRows[0].user_id,
    TEST_USER.id,
    "repair insert user_id must be the auth user id"
  );

  // Username taken: the next candidate is tried, then it lands.
  let insertAttempts = 0;
  let firstUpdate = true;
  store = {
    updateOnboarding: async () => {
      if (firstUpdate) {
        firstUpdate = false;
        return { status: "no-row" };
      }
      return { status: "updated" };
    },
    insertProfile: async () => {
      insertAttempts += 1;
      return insertAttempts === 1
        ? { ok: false, code: "23505", message: "duplicate key" }
        : { ok: true };
    },
  };
  assert.deepEqual(
    await saveOnboardingWithProfileRepair(store, TEST_USER, VALUES),
    { ok: true, repaired: true },
    "a taken username must fall through to the next candidate"
  );
  assert.equal(insertAttempts, 2, "two insert attempts for a taken username");

  // Insert fails for a real reason: honest failure, no fake success.
  store = {
    updateOnboarding: async () => ({ status: "no-row" }),
    insertProfile: async () => ({
      ok: false,
      code: "42501",
      message: "permission denied",
    }),
  };
  const failed = await saveOnboardingWithProfileRepair(
    store,
    TEST_USER,
    VALUES
  );
  assert.equal(failed.ok, false, "a failed repair must fail honestly");

  // Missing columns: reported as needing the migration, never as
  // a repaired profile.
  store = {
    updateOnboarding: async () => ({ status: "missing-columns" }),
    insertProfile: async () => ({ ok: true }),
  };
  const missing = await saveOnboardingWithProfileRepair(
    store,
    TEST_USER,
    VALUES
  );
  assert.equal(missing.ok, false, "missing columns must fail");
  assert.equal(
    (missing as { needsMigration?: boolean }).needsMigration,
    true,
    "missing columns must be flagged as needing the migration"
  );
}

// --- (iv) the fallback regexes cover the onboarding columns ----

assert.ok(
  PROFILE_MISSING_COLUMN_PATTERN.test(
    'column "onboarding_completed" does not exist'
  ),
  "regex must cover onboarding_completed"
);
assert.ok(
  PROFILE_MISSING_COLUMN_PATTERN.test(
    'column "onboarding_school_id" does not exist'
  ),
  "regex must cover onboarding_school_id"
);
assert.ok(
  PROFILE_MISSING_COLUMN_PATTERN.test(
    'column "onboarding_school_role" does not exist'
  ),
  "regex must cover onboarding_school_role"
);
assert.ok(
  !PROFILE_MISSING_COLUMN_PATTERN.test(
    'column "username" does not exist'
  ),
  "regex must not match an unrelated column"
);
assert.ok(
  PROFILE_MISSING_COLUMN_PATTERN.test('column "age_tier" does not exist'),
  "regex must still cover the older columns"
);

// --- (v) the wizard's individual flow saves on "No" ------------

async function runSaveTests() {
  const storage = memoryStorage();

  // Server saves it: no mirror left behind.
  let posts = 0;
  let result = await saveOnboardingChoice(
    async () => {
      posts += 1;
      return { ok: true };
    },
    storage,
    { individual: true }
  );
  assert.deepEqual(result, { saved: "server" }, "server save must report server");
  assert.equal(posts, 1, "one POST for the individual choice");
  assert.deepEqual(storage.dump(), {}, "no mirror after a server save");

  // Server refuses (503): the choice is mirrored on this device
  // and the caller still proceeds — never trapped.
  result = await saveOnboardingChoice(
    async () => ({ ok: false, reason: "503 — try again later" }),
    storage,
    { individual: true }
  );
  assert.equal(result.saved, "device", "failed server save must fall back to device");
  assert.deepEqual(
    readOnboardingChoiceLocally(storage),
    { individual: true },
    "the individual choice must be mirrored on this device"
  );

  // Network down (throw): same device fallback.
  clearOnboardingChoiceLocally(storage);
  result = await saveOnboardingChoice(
    async () => {
      throw new Error("network down");
    },
    storage,
    { individual: true }
  );
  assert.equal(result.saved, "device", "a thrown POST must fall back to device");
  assert.deepEqual(
    readOnboardingChoiceLocally(storage),
    { individual: true },
    "the choice must be mirrored even when the POST throws"
  );

  // School choice mirrors too, and converts back to a /complete
  // body verbatim for the retry.
  clearOnboardingChoiceLocally(storage);
  result = await saveOnboardingChoice(
    async () => ({ ok: false }),
    storage,
    { schoolId: TEST_SCHOOL_ID, role: "student" }
  );
  assert.equal(result.saved, "device", "school choice must mirror on failure");
  const mirrored = readOnboardingChoiceLocally(storage);
  assert.deepEqual(
    mirrored,
    { schoolId: TEST_SCHOOL_ID, role: "student" },
    "school choice must round-trip through the mirror"
  );
  assert.deepEqual(
    localChoiceToCompleteBody(mirrored!),
    { schoolId: TEST_SCHOOL_ID, role: "student" },
    "mirrored school choice must convert back to a /complete body"
  );

  // Tampered storage reads as null, never as a fake choice.
  saveOnboardingChoiceLocally(
    storage,
    { schoolId: TEST_SCHOOL_ID, role: "student" }
  );
  storage.setItem(
    "studysmart:onboarding-choice",
    JSON.stringify({ schoolId: TEST_SCHOOL_ID, role: "superintendent" })
  );
  assert.equal(
    readOnboardingChoiceLocally(storage),
    null,
    "an invalid role in the mirror must read as null"
  );
  storage.setItem("studysmart:onboarding-choice", "not json at all");
  assert.equal(
    readOnboardingChoiceLocally(storage),
    null,
    "unparseable mirror content must read as null"
  );
}

async function main() {
  await runRepairTests();
  await runSaveTests();
  runTrialRoleAndSkipTests();
  console.log("wave11-onboarding: all assertions passed");
}

/** Wave 16 Job D(b)/(d): the trial-role handoff and the skip flag. */
function runTrialRoleAndSkipTests() {
  // Trial role: round-trips, is consumed on read-and-clear, and a
  // stale (>24h) handoff reads as absent — an abandoned sign-up
  // must not preselect a role for a later unrelated sign-up.
  {
    const storage = memoryStorage();
    assert.equal(readTrialRoleLocally(storage), null);
    saveTrialRoleLocally(storage, "teacher");
    assert.equal(readTrialRoleLocally(storage), "teacher");
    clearTrialRoleLocally(storage);
    assert.equal(readTrialRoleLocally(storage), null);
    storage.setItem(
      "studysmart:trial-role",
      JSON.stringify({ role: "teacher", at: Date.now() - TRIAL_ROLE_MAX_AGE_MS - 1000 })
    );
    assert.equal(readTrialRoleLocally(storage), null);
    storage.setItem("studysmart:trial-role", JSON.stringify({ role: "not-a-role", at: Date.now() }));
    assert.equal(readTrialRoleLocally(storage), null);
    assert.equal(readTrialRoleLocally(null), null);
  }
  // Skip: per-account, never shared across accounts, and clearing
  // it re-shows the wizard. A missing user id never counts as
  // skipped — the gate must not hide the wizard from a stranger.
  {
    const storage = memoryStorage();
    assert.equal(wasOnboardingSkippedLocally(storage, "user-a"), false);
    assert.equal(wasOnboardingSkippedLocally(storage, null), false);
    markOnboardingSkippedLocally(storage, "user-a");
    assert.equal(wasOnboardingSkippedLocally(storage, "user-a"), true);
    assert.equal(wasOnboardingSkippedLocally(storage, "user-b"), false);
    clearOnboardingSkippedLocally(storage, "user-a");
    assert.equal(wasOnboardingSkippedLocally(storage, "user-a"), false);
    markOnboardingSkippedLocally(null, "user-a");
    markOnboardingSkippedLocally(storage, null);
    assert.equal(wasOnboardingSkippedLocally(null, "user-a"), false);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
