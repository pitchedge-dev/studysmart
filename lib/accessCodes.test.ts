/**
 * Logic tests for the access codes + version toggle (lib/accessCodes.ts).
 *
 * Run: npx tsx lib/accessCodes.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered: the four codes are distinct and non-trivial, code
 * validation (exact / case-insensitive / whitespace-tolerant /
 * wrong codes rejected / near-misses rejected), version transitions
 * (each version code resolves to its own version and its route),
 * and toggle-unlock logic (unlock code unlocks without switching,
 * a version code is never also an unlock, invalid input is invalid).
 */
import assert from "node:assert";
import {
  ACCESS_CODES_BY_VERSION,
  ACCESS_CODE_FREE,
  ACCESS_CODE_STUDENT,
  ACCESS_CODE_TEACHER,
  SITE_VERSIONS,
  SITE_VERSION_STORAGE_KEY,
  VERSION_TOGGLE_UNLOCKED_STORAGE_KEY,
  VERSION_TOGGLE_UNLOCK_CODE,
  constantTimeEqual,
  isSiteVersion,
  isToggleUnlockCode,
  resolveEffectiveSiteVersion,
  resolveEffectiveToggleUnlocked,
  resolveEnteredCode,
  resolveSiteVersion,
  routeAfterVersionSwitch,
  routeForVersion,
  siteVersionForRole,
  versionForAccessCode,
  type SiteVersion,
} from "./accessCodes";

// ---------------------------------------------------------------------------
// The four codes
// ---------------------------------------------------------------------------

// All four codes exist, are distinct, and are non-trivial (no empty
// code, no "1234"-style placeholder, no two codes sharing a value).
const allCodes = [
  ACCESS_CODE_TEACHER,
  ACCESS_CODE_STUDENT,
  ACCESS_CODE_FREE,
  VERSION_TOGGLE_UNLOCK_CODE,
];
assert.equal(new Set(allCodes).size, 4, "the four codes are distinct");
for (const code of allCodes) {
  assert.ok(code.length >= 10, `${code} is non-trivial`);
  assert.ok(
    /^[A-Z]+-[A-Z]+-\d{4}$/.test(code),
    `${code} follows the WORD-WORD-4DIGITS style`,
  );
}

// The per-version map covers exactly the three versions, each with
// its own code constant.
assert.deepEqual(
  Object.keys(ACCESS_CODES_BY_VERSION).sort(),
  ["free", "student", "teacher"],
  "one code per version",
);
assert.equal(ACCESS_CODES_BY_VERSION.teacher, ACCESS_CODE_TEACHER);
assert.equal(ACCESS_CODES_BY_VERSION.student, ACCESS_CODE_STUDENT);
assert.equal(ACCESS_CODES_BY_VERSION.free, ACCESS_CODE_FREE);
assert.deepEqual(
  [...SITE_VERSIONS],
  ["student", "teacher", "free"],
  "switcher order is student, teacher, free",
);

// ---------------------------------------------------------------------------
// constantTimeEqual
// ---------------------------------------------------------------------------

assert.equal(constantTimeEqual("ABC", "ABC"), true);
assert.equal(constantTimeEqual("ABC", "ABD"), false);
assert.equal(constantTimeEqual("ABC", "ABCD"), false, "length mismatch");
assert.equal(constantTimeEqual("", ""), true);
assert.equal(constantTimeEqual("a", "A"), false, "case matters at compare time");

// ---------------------------------------------------------------------------
// Code validation — version codes
// ---------------------------------------------------------------------------

// Exact match, each code to its own version.
assert.equal(versionForAccessCode(ACCESS_CODE_TEACHER), "teacher");
assert.equal(versionForAccessCode(ACCESS_CODE_STUDENT), "student");
assert.equal(versionForAccessCode(ACCESS_CODE_FREE), "free");

// Case-insensitive and whitespace-tolerant: a phone keyboard that
// lowercases or capitalises must still work.
assert.equal(versionForAccessCode("teach-rocket-4821"), "teacher");
assert.equal(versionForAccessCode("  LEARN-ORBIT-7395  "), "student");
assert.equal(versionForAccessCode("Free-Comet-2618"), "free");

// Wrong codes are rejected, including near-misses that differ in
// exactly one character or one digit.
assert.equal(versionForAccessCode("TEACH-ROCKET-4822"), null);
assert.equal(versionForAccessCode("TEACH-ROCKET-482"), null);
assert.equal(versionForAccessCode("TEACH-ROCKET-48210"), null);
assert.equal(versionForAccessCode("TEACH-ROCKET"), null);
assert.equal(versionForAccessCode("TEACH-OWL-4821"), null);
assert.equal(versionForAccessCode("WRONG-CODE-0000"), null);
assert.equal(versionForAccessCode(""), null);
assert.equal(versionForAccessCode("   "), null);

// The unlock code is NOT a version code.
assert.equal(versionForAccessCode(VERSION_TOGGLE_UNLOCK_CODE), null);

// ---------------------------------------------------------------------------
// Toggle-unlock logic
// ---------------------------------------------------------------------------

assert.equal(isToggleUnlockCode(VERSION_TOGGLE_UNLOCK_CODE), true);
assert.equal(isToggleUnlockCode("switch-key-9054"), true);
assert.equal(isToggleUnlockCode(` ${VERSION_TOGGLE_UNLOCK_CODE} `), true);
assert.equal(isToggleUnlockCode("SWITCH-KEY-9055"), false);
assert.equal(isToggleUnlockCode(ACCESS_CODE_TEACHER), false);
assert.equal(isToggleUnlockCode(""), false);

// ---------------------------------------------------------------------------
// resolveEnteredCode — one entry, one outcome
// ---------------------------------------------------------------------------

// A version code switches straight to that version.
assert.deepEqual(resolveEnteredCode(ACCESS_CODE_TEACHER), {
  kind: "version",
  version: "teacher",
});
assert.deepEqual(resolveEnteredCode("learn-orbit-7395"), {
  kind: "version",
  version: "student",
});
assert.deepEqual(resolveEnteredCode(ACCESS_CODE_FREE), {
  kind: "version",
  version: "free",
});

// The unlock code only unlocks — it never switches.
assert.deepEqual(resolveEnteredCode(VERSION_TOGGLE_UNLOCK_CODE), {
  kind: "unlock",
});

// Anything else is invalid — and an invalid code must never unlock
// the switcher or switch the version.
assert.deepEqual(resolveEnteredCode("NOPE-NOPE-0000"), { kind: "invalid" });
assert.deepEqual(resolveEnteredCode(""), { kind: "invalid" });

// ---------------------------------------------------------------------------
// Version transitions — stored values and routes
// ---------------------------------------------------------------------------

// Stored profile values resolve to a version; null / unknown /
// missing values fall back to student, never to a dead version.
assert.equal(resolveSiteVersion("teacher"), "teacher");
assert.equal(resolveSiteVersion("student"), "student");
assert.equal(resolveSiteVersion("free"), "free");
assert.equal(resolveSiteVersion(null), "student");
assert.equal(resolveSiteVersion(undefined), "student");
assert.equal(resolveSiteVersion("admin"), "student");
assert.equal(resolveSiteVersion(""), "student");
assert.equal(isSiteVersion("teacher"), true);
assert.equal(isSiteVersion("principal"), false);
assert.equal(isSiteVersion(null), false);

// Version transitions are reversible: switching teacher -> student
// -> free -> teacher is just the stored value changing; the resolver
// accepts every version at every step.
for (const from of SITE_VERSIONS) {
  for (const to of SITE_VERSIONS) {
    assert.equal(resolveSiteVersion(to), to, `${from} -> ${to} resolves`);
  }
}

// Routes: teacher lives on /school-admin; student and free are the
// main app (there is no separate free site).
assert.equal(routeForVersion("teacher"), "/school-admin");
assert.equal(routeForVersion("student"), "/");
assert.equal(routeForVersion("free"), "/");

// ---------------------------------------------------------------------------
// routeAfterVersionSwitch — all 9 transitions (Wave 7, bug (a))
// ---------------------------------------------------------------------------
//
// Switching version ALWAYS navigates to that version's home — the
// old code only navigated to teacher, so switching back to Student
// from the portal changed the modal text and left the user on
// /school-admin. Null exactly when already on the target route
// (student <-> free is a same-route state change on "/").

const NAV_CASES: Array<{
  from: string;
  to: SiteVersion;
  expect: string | null;
}> = [
  { from: "/", to: "student", expect: null },
  { from: "/", to: "free", expect: null },
  { from: "/", to: "teacher", expect: "/school-admin" },
  { from: "/school-admin", to: "teacher", expect: null },
  { from: "/school-admin", to: "student", expect: "/" },
  { from: "/school-admin", to: "free", expect: "/" },
  { from: "/guide/x", to: "student", expect: "/" },
  { from: "/guide/x", to: "free", expect: "/" },
  { from: "/guide/x", to: "teacher", expect: "/school-admin" },
];
assert.equal(NAV_CASES.length, 9, "3 paths x 3 versions");
for (const c of NAV_CASES) {
  assert.equal(
    routeAfterVersionSwitch(c.from, c.to),
    c.expect,
    `${c.from} -> ${c.to}`,
  );
}

// ---------------------------------------------------------------------------
// Effective reads — one path for both surfaces (Wave 7, bug (b))
// ---------------------------------------------------------------------------
//
// A profile WITH the version columns wins over localStorage; a
// profile WITHOUT the columns (a narrow select, or no profile at
// all) falls back to localStorage. Node has no window, so the device
// store is stubbed on globalThis for these assertions only.

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
  };
}

const globalWithWindow = globalThis as { window?: unknown };
globalWithWindow.window = {
  localStorage: fakeStorage({
    [SITE_VERSION_STORAGE_KEY]: "student",
    [VERSION_TOGGLE_UNLOCKED_STORAGE_KEY]: "1",
  }),
};

// Profile carries the columns: it wins, even when localStorage says
// something else.
assert.equal(
  resolveEffectiveSiteVersion({
    site_version: "teacher",
    version_toggle_unlocked: true,
  }),
  "teacher",
  "profile version wins over stored version",
);
assert.equal(
  resolveEffectiveToggleUnlocked({
    site_version: "teacher",
    version_toggle_unlocked: true,
  }),
  true,
);
// Profile says locked while the device says unlocked: the profile
// still wins — a stale device mirror must never re-unlock.
assert.equal(
  resolveEffectiveToggleUnlocked({
    site_version: "student",
    version_toggle_unlocked: false,
  }),
  false,
  "profile locked wins over stored unlock",
);

// Profile WITHOUT the columns (the old narrow select): the device
// fallback applies.
assert.equal(
  resolveEffectiveSiteVersion({}),
  "student",
  "column-less profile falls back to stored version",
);
assert.equal(
  resolveEffectiveToggleUnlocked({}),
  true,
  "column-less profile falls back to stored unlock",
);
assert.equal(resolveEffectiveSiteVersion(null), "student");
assert.equal(resolveEffectiveToggleUnlocked(null), true);

// No profile and an empty device store: student, locked.
globalWithWindow.window = { localStorage: fakeStorage() };
assert.equal(resolveEffectiveSiteVersion(null), "student");
assert.equal(resolveEffectiveToggleUnlocked(null), false);
assert.equal(resolveEffectiveSiteVersion(undefined), "student");

// An invalid stored profile value never strands the user on a
// version that does not exist.
globalWithWindow.window = {
  localStorage: fakeStorage({ [SITE_VERSION_STORAGE_KEY]: "free" }),
};
assert.equal(
  resolveEffectiveSiteVersion({ site_version: "principal" }),
  "student",
  "invalid profile version resolves to student, not the fallback",
);

// Wave 19 Job C — the account's school role sits between the
// stored choice and the device mirror. Reset the device store to
// "student" first (the block above left it saying "free"): a
// teacher-role account with no stored choice must still read
// Teacher, and it must keep reading Teacher no matter what the
// shared mirror says (the mirror is per-device, not per-account
// — it was the flip). An explicit stored choice still wins over
// the role.
globalWithWindow.window = {
  localStorage: fakeStorage({
    [SITE_VERSION_STORAGE_KEY]: "student",
    [VERSION_TOGGLE_UNLOCKED_STORAGE_KEY]: "1",
  }),
};
assert.equal(
  resolveEffectiveSiteVersion({ site_version: null }, "teacher"),
  "teacher",
  "teacher role reads Teacher with no stored choice",
);
assert.equal(
  resolveEffectiveSiteVersion({}, "admin"),
  "teacher",
  "admin role reads Teacher",
);
assert.equal(
  resolveEffectiveSiteVersion({}, "tech"),
  "teacher",
  "tech role reads Teacher",
);
assert.equal(
  resolveEffectiveSiteVersion(null, "student"),
  "student",
  "student role reads Student",
);
assert.equal(
  resolveEffectiveSiteVersion({ site_version: "student" }, "teacher"),
  "student",
  "explicit stored choice still wins over the role",
);
assert.equal(
  resolveEffectiveSiteVersion({ site_version: "teacher" }, "student"),
  "teacher",
  "explicit stored choice wins the other way too",
);
assert.equal(
  resolveEffectiveSiteVersion(null, null),
  "student",
  "no role and no choice falls back to the device mirror",
);
assert.equal(siteVersionForRole("teacher"), "teacher");
assert.equal(siteVersionForRole("admin"), "teacher");
assert.equal(siteVersionForRole("tech"), "teacher");
assert.equal(siteVersionForRole("student"), "student");
assert.equal(siteVersionForRole(null), null);
assert.equal(siteVersionForRole(undefined), null);
assert.equal(siteVersionForRole("principal"), null);

// The mirror flip, pinned: device says "teacher" but the account
// is a student — the role wins over the mirror, so a student never
// inherits a teacher's device value (and vice versa).
globalWithWindow.window = {
  localStorage: fakeStorage({ [SITE_VERSION_STORAGE_KEY]: "teacher" }),
};
assert.equal(
  resolveEffectiveSiteVersion(null, "student"),
  "student",
  "student role beats a teacher device mirror",
);
assert.equal(
  resolveEffectiveSiteVersion(null, undefined),
  "teacher",
  "no role falls through to the device mirror",
);

delete globalWithWindow.window;

console.log("accessCodes: all assertions passed");
