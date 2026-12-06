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
  VERSION_TOGGLE_UNLOCK_CODE,
  constantTimeEqual,
  isSiteVersion,
  isToggleUnlockCode,
  resolveEnteredCode,
  resolveSiteVersion,
  routeForVersion,
  versionForAccessCode,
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

console.log("accessCodes: all assertions passed");
