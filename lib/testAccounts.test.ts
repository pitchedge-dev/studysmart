// Wave 101 — test-account patterns + boundary. Run per-file:
//   npx tsx lib/testAccounts.test.ts   (or sucrase-node)
import assert from "node:assert/strict";
import {
  isTestUsername,
  isTestProfile,
  canInteractAcrossTestBoundary,
  filterVisibleToViewer,
  REAL_ACCOUNT_ALLOWLIST,
} from "./testAccounts";

// The 7 real accounts are never flagged.
for (const u of REAL_ACCOUNT_ALLOWLIST)
  assert.equal(isTestUsername(u), false, `real account ${u} flagged`);

// Sample of the 104 test usernames (accounts report Dec 27 2026),
// covering every pattern family.
const testSamples = [
  "testuser_a1", "testuser_b2", "grouptest_b1129", "groupfriend",
  "grouptest_a1129", "grouptest1129", "grouptest71129", "testadmin8",
  "teststudent10", "testteacher12", "testscholar11", "testedu1",
  "scholar13test", "individual14test", "teacher16test", "edustudent1",
  "signup19teacher", "signup20student", "signup17admin", "edustudent1129",
  "signup21teacher", "edutest1129", "grouptest25", "grouptestedu",
  "grouptestedu29", "signup45teacher", "test1", "signup59", "signup67",
  "signup77_d1129", "signup82", "alex83tester", "sam84tester",
  "maya85tester", "noah86tester", "lena87tester", "w4546_12121705",
  "w51test1213", "w51fix1213", "signup84", "signup89",
];
for (const u of testSamples)
  assert.equal(isTestUsername(u), true, `test account ${u} not flagged`);

// Ordinary usernames containing "test" as part of a word stay real.
for (const u of ["greatest", "contest_kid", "protestant", "maya", "river_student", "signup", ""])
  assert.equal(isTestUsername(u), false, `ordinary ${u} flagged`);
assert.equal(isTestUsername(null), false);
assert.equal(isTestUsername(undefined), false);
assert.equal(isTestUsername("  TEST1 "), true); // case/space-insensitive

// DB flag wins over pattern in both directions (admin toggle).
assert.equal(isTestProfile({ username: "test1", is_test_account: false }), false);
assert.equal(isTestProfile({ username: "maya", is_test_account: true }), true);
assert.equal(isTestProfile({ username: "test1" }), true); // pre-migration
assert.equal(isTestProfile(null), false);

// Boundary: same world yes, cross-world never.
assert.equal(canInteractAcrossTestBoundary(false, false), true);
assert.equal(canInteractAcrossTestBoundary(true, true), true);
assert.equal(canInteractAcrossTestBoundary(false, true), false);
assert.equal(canInteractAcrossTestBoundary(true, false), false);

// Search visibility: real viewer never sees test101; test viewer
// still sees test accounts (testing keeps working) but not real ones.
const rows = [
  { username: "test101" },
  { username: "maya" },
  { username: "signup89" },
  { username: "admin_boss" },
];
assert.deepEqual(
  filterVisibleToViewer(rows, false).map((r) => r.username),
  ["maya", "admin_boss"]
);
assert.deepEqual(
  filterVisibleToViewer(rows, true).map((r) => r.username),
  ["test101", "signup89"]
);

console.log("testAccounts.test.ts: all assertions passed");
