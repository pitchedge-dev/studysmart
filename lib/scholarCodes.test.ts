/**
 * Tests for Scholar access codes (Wave 14 Job 1, Dec 7 2026):
 *  - lib/scholarCodes.ts — format, normalisation, generation
 *    (format, alphabet, uniqueness), redemption-outcome messages,
 *    pending-code storage mirror.
 * Run: npx tsx lib/scholarCodes.test.ts
 * (Plain node:assert, no network, no DB — the database half is
 * migration 0046, covered by the live re-test.)
 */
import assert from "node:assert";
import {
  SCHOLAR_CODE_ALPHABET,
  SCHOLAR_REDEEM_MESSAGES,
  classifyScholarRedeemResult,
  clearPendingScholarCode,
  generateScholarCode,
  isScholarCodeFormat,
  normalizeScholarCode,
  readPendingScholarCode,
  savePendingScholarCode,
  type ScholarCodeStorage,
} from "./scholarCodes";

// --- Format + normalisation -------------------------------------------
assert.strictEqual(isScholarCodeFormat("SCHOLAR-ABCD-1234"), true);
assert.strictEqual(isScholarCodeFormat("scholar-abcd-1234"), true);
assert.strictEqual(isScholarCodeFormat("  SCHOLAR-ABCD-1234  "), true);
assert.strictEqual(isScholarCodeFormat("SCHOLAR-ABCD-123"), false);
assert.strictEqual(isScholarCodeFormat("SCHOLAR-ABCDE-1234"), false);
assert.strictEqual(isScholarCodeFormat("SCHOLAR-ABCD1234"), false);
assert.strictEqual(isScholarCodeFormat("MENLO-STUDENT-7392"), false);
assert.strictEqual(isScholarCodeFormat(""), false);
assert.strictEqual(isScholarCodeFormat("SCHOLAR-0000-1111"), true);
// Format alone does not check the alphabet — a 0/O code parses as
// a format but is never generated (see generation below).
assert.strictEqual(normalizeScholarCode("  scholar-abcd-1234 "), "SCHOLAR-ABCD-1234");

// --- Generation ---------------------------------------------------------
const seen = new Set<string>();
for (let i = 0; i < 200; i++) {
  const code = generateScholarCode();
  assert.strictEqual(isScholarCodeFormat(code), true, code);
  assert.ok(!seen.has(code), `duplicate generated code: ${code}`);
  seen.add(code);
  // Only unambiguous alphabet chars, in the right places.
  const chars = code.replace("SCHOLAR-", "").replace("-", "");
  assert.strictEqual(chars.length, 8);
  for (const ch of chars) {
    assert.ok(
      SCHOLAR_CODE_ALPHABET.includes(ch),
      `generated char ${ch} outside the unambiguous alphabet`
    );
    assert.ok(ch !== "0" && ch !== "O" && ch !== "1" && ch !== "I");
  }
}

// --- Redemption outcomes --------------------------------------------------
assert.deepStrictEqual(classifyScholarRedeemResult({ ok: true }), {
  ok: true,
  message: "Welcome to Scholar — everything is unlimited now.",
});
for (const reason of [
  "not-recognised",
  "already-redeemed",
  "already-scholar",
  "already-school",
  "redeem-failed",
] as const) {
  const classified = classifyScholarRedeemResult({ ok: false, reason });
  assert.strictEqual(classified.ok, false);
  assert.strictEqual(
    (classified as { message: string }).message,
    SCHOLAR_REDEEM_MESSAGES[reason]
  );
}
// An unknown reason fails closed to the generic message, never a
// fake success.
assert.deepStrictEqual(
  classifyScholarRedeemResult({ ok: false, reason: "something-else" }),
  {
    ok: false,
    reason: "redeem-failed",
    message: SCHOLAR_REDEEM_MESSAGES["redeem-failed"],
  }
);
assert.strictEqual(
  classifyScholarRedeemResult({ ok: false }).ok,
  false
);

// --- Pending-code storage mirror ------------------------------------------
function fakeStorage(): ScholarCodeStorage & { store: Record<string, string> } {
  const store: Record<string, string> = {};
  return {
    store,
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: (k: string) => {
      delete store[k];
    },
  };
}

const storage = fakeStorage();
assert.strictEqual(readPendingScholarCode(storage), null);
assert.strictEqual(savePendingScholarCode(storage, "scholar-abcd-1234"), true);
assert.strictEqual(readPendingScholarCode(storage), "SCHOLAR-ABCD-1234");
// A typo is never stored.
assert.strictEqual(savePendingScholarCode(storage, "not-a-code"), false);
assert.strictEqual(readPendingScholarCode(storage), "SCHOLAR-ABCD-1234");
clearPendingScholarCode(storage);
assert.strictEqual(readPendingScholarCode(storage), null);
// Null storage is a no-op, never a crash.
assert.strictEqual(savePendingScholarCode(null, "SCHOLAR-ABCD-1234"), false);
assert.strictEqual(readPendingScholarCode(null), null);
clearPendingScholarCode(null);

console.log("scholarCodes.test.ts: all assertions passed");
