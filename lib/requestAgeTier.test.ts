/**
 * Tests for the request age-tier resolution (Wave 21 Job A, order
 * revised Wave 33 Job C).
 * Run: npx tsx lib/requestAgeTier.test.ts
 * (Plain node:assert, no network.)
 *
 * The property under test: the tier in the guide cache key is the
 * tier the request was actually made at. Order — an explicitly
 * picked education level first (its tier, passed in as levelTier),
 * then a valid body tier, then the signed-in user's profile tier,
 * then Middle. See lib/requestAgeTier.ts for why the level wins
 * (Dec 10: an Elementary form pick from a High-tier account was
 * keyed as High and served the High School guide) and why
 * body-first is the codebase's standing order (resolveAgeTierId,
 * the chat route, resolveGameAgeTier) even though Wave 21 Job A
 * had flipped this route to profile-first for the pre-profile
 * async race — that race now returns for the narrow case of a
 * blank education level AND a generation fired before the client's
 * profile state loads, and is documented in lib/requestAgeTier.ts.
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

// Wave 33 Job C — the level branch: an explicitly picked education
// level wins over BOTH the body tier and the profile tier, so a
// form-declared Elementary request is keyed as Elementary even
// when the account's profile tier is High (the Dec 10 bug).
assert.equal(
  resolveRequestAgeTier("high", "high", "upper-elementary"),
  "upper-elementary",
  "level tier must win over body and profile tiers"
);
assert.equal(
  resolveRequestAgeTier("middle", "high", "high"),
  "high",
  "level tier wins even when body and profile agree on another tier"
);
assert.equal(
  resolveRequestAgeTier("high", "high", "college-adult"),
  "college-adult"
);
// No level picked (null/undefined): the level branch does not fire
// — a missing level must never mask a real body/profile tier.
assert.equal(resolveRequestAgeTier("high", "middle", null), "high");
assert.equal(resolveRequestAgeTier("high", "middle"), "high");
assert.equal(resolveRequestAgeTier("high", "middle", undefined), "high");

// Wave 33 Job C — the standing order: a valid body tier wins over
// the profile tier (resolveAgeTierId, the chat route,
// resolveGameAgeTier all resolve body-first). The body tier is the
// tier the request was made at — the client sends the loaded
// profile tier (or the school-derived tier) as the body tier — so
// for a signed-in user with a loaded profile the two agree, and
// the order only matters when they disagree.
assert.equal(
  resolveRequestAgeTier("high", "middle"),
  "high",
  "valid body tier must win over the profile tier"
);
assert.equal(
  resolveRequestAgeTier("early-elementary", "high"),
  "early-elementary"
);
assert.equal(
  resolveRequestAgeTier("college-adult", "middle"),
  "college-adult"
);

// No valid body tier: the profile tier is the fallback —
// signed-out behaviour and the Assignment Builder path (which
// sends no tier) are unchanged.
assert.equal(resolveRequestAgeTier("", "high"), "high");
assert.equal(resolveRequestAgeTier("nonsense", "high"), "high");
assert.equal(resolveRequestAgeTier(undefined, "high"), "high");
assert.equal(resolveRequestAgeTier(null, "high"), "high");

// No profile tier either (signed out, or none stored): Middle.
assert.equal(resolveRequestAgeTier("high", null), "high");
assert.equal(resolveRequestAgeTier("", null), "middle");
assert.equal(resolveRequestAgeTier("nonsense", null), "middle");
assert.equal(resolveRequestAgeTier(undefined, null), "middle");
assert.equal(resolveRequestAgeTier(null, null), "middle");

console.log("requestAgeTier.test: OK");
