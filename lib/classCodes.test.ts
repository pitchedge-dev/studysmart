/**
 * Logic tests for the class codes (lib/classCodes.ts).
 *
 * Run: npx tsx lib/classCodes.test.ts
 * (Plain node:assert, no test runner, no network, no DB — same
 * convention as the other lib/*.test.ts files. Relative imports only.)
 *
 * Covered: class-code normalisation (ALGEBRA-P2, BIO-HONORS,
 * case/whitespace handling, rejects empty / too-long / illegal
 * characters) and building a code from a teacher-typed class name.
 */
import assert from "node:assert";
import { classCodeFromName, normalizeClassCode } from "./classCodes";

let checks = 0;
function check(ok: unknown, message: string): void {
  checks++;
  assert.ok(ok, message);
}
function eq(actual: unknown, expected: unknown, message?: string): void {
  checks++;
  assert.equal(actual, expected, message);
}

// ---------------------------------------------------------------------------
// normalizeClassCode — accepts
// ---------------------------------------------------------------------------

eq(normalizeClassCode("ALGEBRA-P2"), "ALGEBRA-P2");
eq(normalizeClassCode("BIO-HONORS"), "BIO-HONORS");
eq(normalizeClassCode("algebra-p2"), "ALGEBRA-P2", "lower-case upper-cased");
eq(normalizeClassCode("  Bio-Honors  "), "BIO-HONORS", "trims whitespace");
eq(normalizeClassCode("ABC"), "ABC", "3 chars is the minimum");
eq(normalizeClassCode("A1-2"), "A1-2", "digits and hyphens allowed");
eq(
  normalizeClassCode("A".repeat(24)),
  "A".repeat(24),
  "24 chars is the maximum",
);
eq(normalizeClassCode("PERIOD-3-MATH"), "PERIOD-3-MATH");

// ---------------------------------------------------------------------------
// normalizeClassCode — rejects (null, never silently fixed)
// ---------------------------------------------------------------------------

eq(normalizeClassCode(""), null, "empty rejected");
eq(normalizeClassCode("   "), null, "whitespace-only rejected");
eq(normalizeClassCode("AB"), null, "2 chars is too short");
eq(normalizeClassCode("A".repeat(25)), null, "25 chars is too long");
eq(normalizeClassCode("ALGEBRA P2"), null, "space rejected");
eq(normalizeClassCode("ALGEBRA_P2"), null, "underscore rejected");
eq(normalizeClassCode("ALGEBRA.P2"), null, "dot rejected");
eq(normalizeClassCode("ALGEBRA/P2"), null, "slash rejected");
eq(normalizeClassCode("BIO-HONORS!"), null, "bang rejected");
eq(normalizeClassCode("CAFÉ-1"), null, "non-ASCII rejected");

// ---------------------------------------------------------------------------
// classCodeFromName — teacher-typed name → code
// ---------------------------------------------------------------------------

eq(classCodeFromName("Algebra P2"), "ALGEBRA-P2");
eq(classCodeFromName("Bio Honors"), "BIO-HONORS");
eq(classCodeFromName("algebra p2"), "ALGEBRA-P2", "lower-case name works");
eq(classCodeFromName("  Algebra   P2  "), "ALGEBRA-P2", "extra spaces collapse");
eq(classCodeFromName("Period 3 Math"), "PERIOD-3-MATH");
eq(classCodeFromName("Bio (Honors)"), "BIO-HONORS", "parens stripped");
eq(classCodeFromName("English 9A!"), "ENGLISH-9A", "punctuation stripped");
eq(classCodeFromName("Algebra-P2"), "ALGEBRA-P2", "hyphen in the name kept");
eq(classCodeFromName("Bio"), "BIO", "single word works");

// ---------------------------------------------------------------------------
// classCodeFromName — rejects
// ---------------------------------------------------------------------------

eq(classCodeFromName(""), null, "empty name rejected");
eq(classCodeFromName("   "), null, "whitespace-only name rejected");
eq(classCodeFromName("!!!"), null, "no letters/digits left rejected");
eq(classCodeFromName("AB"), null, "too short after conversion rejected");
eq(
  classCodeFromName("A very long class name that goes on and on"),
  null,
  "too long after conversion rejected",
);

console.log(`classCodes.test.ts: ${checks} checks passed.`);
