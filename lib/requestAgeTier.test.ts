/**
 * Tests for the request age-tier resolution (Wave 21 Job A).
 * Run: npx tsx lib/requestAgeTier.test.ts
 * (Plain node:assert, no network.)
 *
 * The property under test: for a signed-in user the resolved tier
 * is STABLE across requests, because the guide cache key carries
 * it. The client sends effectiveAgeTier from profile state that
 * loads asynchronously — a generation fired before the profile
 * lands sends the "middle" fallback, a later one sends the real
 * profile tier — so body-first resolution gave the SAME user two
 * different cache keys for the SAME form, and the Dec 8 "Water
 * Cycle" repeat rebuilt from scratch. Profile-first fixes that:
 * the server reads the profile tier authoritatively (through the
 * token the client already sends) and it wins over the body tier.
 */
import assert from "node:assert";
import { resolveRequestAgeTier, validTierId } from "./requestAgeTier";

// validTierId: only the five real ids count.
assert.equal(validTierId("middle"), "middle");
assert.equal(validTierId("high"), "high");
assert.equal(validTierId("early-elementary"), "early-elementary");
assert.equal(validTierId("upper-elementary"), "upper-elementary");
assert.equal(validTierId("college-adult"), "college-adult");
assert.equal(validTierId(""), null);
assert.equal(validTierId("nonsense"), null);
assert.equal(validTierId(null), null);
assert.equal(validTierId(undefined), null);
assert.equal(validTierId(42), null);

// THE fix: the profile tier wins over the body tier — even when
// the body carries the stale fallback the client sent before its
// profile state loaded. Both generations of the same signed-in
// user resolve to the same tier, so their cache keys agree.
assert.equal(
  resolveRequestAgeTier("middle", "high"),
  "high",
  "profile tier must win over a stale body tier"
);
assert.equal(
  resolveRequestAgeTier("middle", "early-elementary"),
  "early-elementary"
);
assert.equal(
  resolveRequestAgeTier("college-adult", "middle"),
  "middle",
  "profile tier wins even when the body names a different real tier"
);

// No profile tier (signed out, or none stored): the body tier is
// the fallback — signed-out behaviour is unchanged.
assert.equal(resolveRequestAgeTier("high", null), "high");
assert.equal(resolveRequestAgeTier("", null), "middle");
assert.equal(resolveRequestAgeTier("nonsense", null), "middle");
assert.equal(resolveRequestAgeTier(undefined, null), "middle");
assert.equal(resolveRequestAgeTier(null, null), "middle");

// The repeat scenario, end to end at the resolver level: the first
// generation's body tier is the pre-profile fallback ("middle"),
// the repeat's body tier is the loaded profile tier ("high"), the
// stored profile tier is "high" both times — the resolved tier is
// "high" both times, so the exact and topic cache keys agree.
assert.equal(
  resolveRequestAgeTier("middle", "high"),
  resolveRequestAgeTier("high", "high"),
  "same user + same form must resolve to the same tier on both generations"
);

console.log("requestAgeTier.test: OK");
