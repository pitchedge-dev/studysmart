/**
 * Tests for lib/classCodeQr.ts (Wave 34 Job E).
 *
 * Run: npx tsx lib/classCodeQr.test.ts
 * (Plain node:assert.)
 */
import assert from "node:assert";
import {
  buildClassJoinUrl,
  classCodeFromQueryParam,
  CLASS_CODE_QUERY_PARAM,
} from "./classCodeQr";

// --- buildClassJoinUrl ---------------------------------------------------

assert.strictEqual(
  buildClassJoinUrl("https://studysmart-tau.vercel.app", "ALGEBRA-P2"),
  "https://studysmart-tau.vercel.app/?section=tasks&classCode=ALGEBRA-P2",
);
assert.strictEqual(
  buildClassJoinUrl("https://studysmart-tau.vercel.app/", "bio-honors"),
  "https://studysmart-tau.vercel.app/?section=tasks&classCode=BIO-HONORS",
);
assert.strictEqual(CLASS_CODE_QUERY_PARAM, "classCode");

// A class code is NOT the Arena join param: the URL must open
// Tasks, never ?join= (BattleArena consumes ?join= as a lobby code).
const url = buildClassJoinUrl("https://example.com", "ALGEBRA-P2");
assert.ok(url && !url.includes("join="), "class URL must not use ?join=");
assert.ok(url?.includes("section=tasks"), "class URL must open Tasks");

// Invalid codes never produce a QR URL.
assert.strictEqual(buildClassJoinUrl("https://example.com", ""), null);
assert.strictEqual(buildClassJoinUrl("https://example.com", "AB"), null);
assert.strictEqual(buildClassJoinUrl("https://example.com", "HAS SPACE"), null);
assert.strictEqual(buildClassJoinUrl("https://example.com", "a".repeat(25)), null);

// Invalid origins never produce a QR URL.
assert.strictEqual(buildClassJoinUrl("", "ALGEBRA-P2"), null);
assert.strictEqual(buildClassJoinUrl("not a url", "ALGEBRA-P2"), null);
assert.strictEqual(buildClassJoinUrl("ftp://example.com", "ALGEBRA-P2"), null);
assert.strictEqual(
  buildClassJoinUrl("http://localhost:3000", "ALGEBRA-P2"),
  "http://localhost:3000/?section=tasks&classCode=ALGEBRA-P2",
);

// --- classCodeFromQueryParam ---------------------------------------------

assert.strictEqual(classCodeFromQueryParam("ALGEBRA-P2"), "ALGEBRA-P2");
assert.strictEqual(classCodeFromQueryParam("algebra-p2"), "ALGEBRA-P2");
assert.strictEqual(classCodeFromQueryParam("  BIO-HONORS  "), "BIO-HONORS");
assert.strictEqual(classCodeFromQueryParam(null), null);
assert.strictEqual(classCodeFromQueryParam(undefined), null);
assert.strictEqual(classCodeFromQueryParam(""), null);
assert.strictEqual(classCodeFromQueryParam("AB"), null);
assert.strictEqual(classCodeFromQueryParam("HAS SPACE"), null);
assert.strictEqual(classCodeFromQueryParam("bad_code!"), null);

console.log("classCodeQr: all assertions passed");
