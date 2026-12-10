/**
 * Tests for the Wave 33 Job C guide-cache tier fix (Dec 10 re-test).
 * Run: npx tsx lib/w33-job-c.test.ts
 * (Plain node:assert, no network.)
 *
 * The Dec 10 bug: the study-guide cache was level-blind in
 * practice. The key builders (lib/guideCacheKey.ts) already carried
 * ageTier, but the tier fed into them was the ACCOUNT's profile
 * tier — /api/generate never consulted the form's education-level
 * pick, and (Wave 21 Job A) the profile tier overrode the body
 * tier. So a form-declared Elementary "Water Cycle" request from a
 * High-tier account was keyed (and generated) as High and served
 * the cached High School guide (3 modules, 27 questions, cubic-
 * metre conversions, "molecules gain energy"). The fix: the tier
 * resolves level-first (the form's pick is the request's declared
 * audience, as the Arena route already does), then valid body tier,
 * then profile tier, then Middle — and that resolved tier is what
 * both cache keys carry. A request that cannot be served from cache
 * at its own tier misses and generates fresh at that tier; it never
 * gets another tier's guide, so no wrong-tier serve can ever be
 * counted against the free-guide cap either.
 *
 * The probe below is a faithful miniature of the route's cache
 * behaviour: a Map keyed by the exact/topic key inputs, probed
 * exact-first then topic — the same order /api/generate uses with
 * getCached("guide-generation", …). It proves the KEY property
 * (cross-tier miss, same-tier hit) without a network or a database.
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ageTierForEducationLevel } from "./arenaGenerate";
import {
  canonicalCacheText,
  exactCacheKeyInput,
  topicCacheKeyInput,
  topicFromText,
  topicFromTitle,
  type GuideCacheKeyFields,
} from "./guideCacheKey";
import { resolveRequestAgeTier } from "./requestAgeTier";
import type { AgeTierId } from "./ageTier";

/** The key fields /api/generate builds for a typed topic request:
 *  canonical text, no attachments, quiz + concepts on, blank
 *  timing/hours — the form defaults — at the given tier, with the
 *  form's level pick when one was made (the pick is itself a key
 *  field, so the Dec 10 fields below carry it). */
function waterCycleFields(
  tier: AgeTierId,
  educationLevel = "",
): GuideCacheKeyFields {
  return {
    text: canonicalCacheText("Water Cycle"),
    images: [],
    files: null,
    includeQuiz: true,
    extractConcepts: true,
    educationLevel,
    testTiming: "",
    studyHours: "",
    ageTier: tier,
  };
}

/** The tier a form level pick resolves to — the same mapping
 *  /api/generate now applies (ageTierForEducationLevel) before the
 *  body/profile fallbacks. */
function tierForLevelPick(level: string): AgeTierId {
  return ageTierForEducationLevel(level);
}

/* ---- 1. The level -> tier mapping (the Dec 10 fix's first half) ---- */

// "Elementary School" cannot tell K–2 from 3–5 apart, so it maps
// to upper-elementary — the same documented choice the Arena route
// makes (lib/arenaGenerate.ts).
assert.equal(tierForLevelPick("Elementary School"), "upper-elementary");
assert.equal(tierForLevelPick("Middle School"), "middle");
assert.equal(tierForLevelPick("High School"), "high");
assert.equal(tierForLevelPick("College / University"), "college-adult");
assert.equal(tierForLevelPick("Adult learning"), "college-adult");
// A blank or unknown pick maps to "middle" — which is exactly why
// the route must only use the mapped tier when a level was actually
// picked (see the route-wiring check below): an unpicked form must
// never mask the profile tier with "middle".
assert.equal(tierForLevelPick(""), "middle");
assert.equal(tierForLevelPick("something else"), "middle");

/* ---- 2. Resolution: the level pick wins, then body, then profile ---- */

// The Dec 10 scenario, end to end at the resolver: a form-declared
// Elementary request from a High-tier account (body AND profile
// both "high") resolves to Elementary — the profile tier no longer
// overrides the request's declared level.
assert.equal(
  resolveRequestAgeTier("high", "high", tierForLevelPick("Elementary School")),
  "upper-elementary",
  "Elementary form pick must win over a High body and profile tier"
);
assert.equal(
  resolveRequestAgeTier("high", "high", tierForLevelPick("High School")),
  "high"
);
assert.equal(
  resolveRequestAgeTier("high", "high", tierForLevelPick("College / University")),
  "college-adult"
);
// No level picked: the level branch does not fire, and the standing
// body -> profile -> Middle order applies (preserved fallback
// behaviour).
assert.equal(resolveRequestAgeTier("high", "middle", null), "high");
assert.equal(resolveRequestAgeTier("", "high", null), "high");
assert.equal(resolveRequestAgeTier("", null, null), "middle");
assert.equal(resolveRequestAgeTier("nonsense", "early-elementary", null), "early-elementary");

/* ---- 3. Same topic, different tiers -> different cache keys ---- */

const elementaryFields = waterCycleFields(
  resolveRequestAgeTier("high", "high", tierForLevelPick("Elementary School")),
  "Elementary School",
);
const highFields = waterCycleFields(
  resolveRequestAgeTier("high", "high", tierForLevelPick("High School")),
  "High School",
);
const collegeFields = waterCycleFields(
  resolveRequestAgeTier("high", "high", tierForLevelPick("College / University")),
  "College / University",
);
const topic = topicFromText("Water Cycle");

assert.notEqual(
  exactCacheKeyInput(elementaryFields),
  exactCacheKeyInput(highFields),
  "exact key must differ between Elementary and High School"
);
assert.notEqual(
  topicCacheKeyInput(elementaryFields, topic),
  topicCacheKeyInput(highFields, topic),
  "topic key must differ between Elementary and High School"
);
assert.notEqual(
  exactCacheKeyInput(highFields),
  exactCacheKeyInput(collegeFields),
  "exact key must differ between High School and College"
);
assert.notEqual(
  topicCacheKeyInput(highFields, topic),
  topicCacheKeyInput(collegeFields, topic),
  "topic key must differ between High School and College"
);
// Same tier, same request -> same keys (the repeat still hits).
assert.equal(
  exactCacheKeyInput(elementaryFields),
  exactCacheKeyInput(
    waterCycleFields("upper-elementary", "Elementary School"),
  ),
);
assert.equal(
  topicCacheKeyInput(elementaryFields, topic),
  topicCacheKeyInput(
    waterCycleFields("upper-elementary", "Elementary School"),
    topic,
  ),
);
// The tier ALONE separates the keys: with the level pick blank on
// both sides, only the resolved tier differs — and the keys still
// differ. (This is the property the Dec 10 serve violated: the
// tier fed into the key was the profile tier, not the requested
// one, so two different levels collapsed onto one key.)
assert.notEqual(
  exactCacheKeyInput(waterCycleFields("upper-elementary")),
  exactCacheKeyInput(waterCycleFields("high")),
  "exact key must differ on tier alone"
);
assert.notEqual(
  topicCacheKeyInput(waterCycleFields("upper-elementary"), topic),
  topicCacheKeyInput(waterCycleFields("high"), topic),
  "topic key must differ on tier alone"
);
// Store/lookup symmetry at a tier (Wave 19 property, now tiered):
// the topic key written from the guide's title at Elementary equals
// the topic key looked up from the retyped topic at Elementary.
assert.equal(
  topicCacheKeyInput(elementaryFields, topicFromTitle("The Water Cycle Study Guide")),
  topicCacheKeyInput(elementaryFields, topicFromText("Water Cycle"))
);

/* ---- 4. The probe: cross-tier misses, same-tier hits ---- */

// A miniature of the route's cache: exact key first, then the
// topic key — the same lookup order /api/generate uses.
const cacheStore = new Map<string, string>();
function storeGuide(fields: GuideCacheKeyFields, marker: string): void {
  cacheStore.set(exactCacheKeyInput(fields), marker);
  const topicKey = topicCacheKeyInput(fields, topicFromText("Water Cycle"));
  if (topicKey) cacheStore.set(topicKey, marker);
}
function probeGuide(fields: GuideCacheKeyFields): string | null {
  const exact = cacheStore.get(exactCacheKeyInput(fields));
  if (exact) return exact;
  const topicKey = topicCacheKeyInput(fields, topicFromText("Water Cycle"));
  if (topicKey) return cacheStore.get(topicKey) ?? null;
  return null;
}

// The High School Water Cycle guide is cached (as B's repeat was).
storeGuide(highFields, "hs-water-cycle-guide");

// An Elementary request NEVER gets the High School guide —
// exact and topic probes both miss, so the route generates fresh
// at Elementary instead of serving the wrong level.
assert.equal(
  probeGuide(elementaryFields),
  null,
  "Elementary probe must NOT hit the High School entry"
);
// And vice versa: a High School request never gets an Elementary
// guide.
storeGuide(elementaryFields, "elementary-water-cycle-guide");
assert.equal(probeGuide(highFields), "hs-water-cycle-guide");
assert.equal(probeGuide(collegeFields), null);
// A same-tier probe DOES hit — the global cache still serves a
// repeat at its own tier (the "Loaded from your saved guide" chip).
assert.equal(probeGuide(elementaryFields), "elementary-water-cycle-guide");

// The fresh-user case (Dec 10 signup72): a new account asking for
// a topic at its own tier, where only another tier's guide is
// cached, misses — it generates fresh at its tier, and no
// wrong-tier serve is ever recorded against its free-guide cap.
const freshCellDivisionStore = new Map<string, string>();
const cellHighKey = exactCacheKeyInput({
  ...waterCycleFields("high"),
  text: canonicalCacheText("Cell Division"),
});
freshCellDivisionStore.set(cellHighKey, "hs-cell-division-guide");
const freshExactKey = exactCacheKeyInput({
  ...waterCycleFields("middle"),
  text: canonicalCacheText("Cell Division"),
});
assert.equal(
  freshCellDivisionStore.get(freshExactKey) ?? null,
  null,
  "a fresh Middle-tier Cell Division request must NOT hit the High-tier entry"
);

/* ---- 5. Route wiring: the tier in the key is the resolved tier ---- */

// The route must pass the form's education level into the tier
// resolution, guard the mapping to real picks only (a blank pick
// must not win), and carry the resolved tier in the cache key —
// the composition this fix depends on, pinned the way
// lib/wave10-age-tier-b.test.ts pins route threading.
const generateRoute = readFileSync(
  join(process.cwd(), "app/api/generate/route.ts"),
  "utf8",
);
assert.ok(
  generateRoute.includes(
    "resolveRequestAgeTierForRequest(ageTier, planGate.ctx, educationLevel)",
  ),
  "/api/generate must pass the form's education level into tier resolution",
);
assert.ok(
  generateRoute.includes('levelGuidance(educationLevel) !== ""'),
  "/api/generate must only use the mapped level tier for a level the form actually offers",
);
assert.ok(
  generateRoute.includes("ageTierForEducationLevel"),
  "/api/generate must map the level pick through ageTierForEducationLevel",
);
assert.ok(
  generateRoute.includes("ageTier: tier,"),
  "/api/generate cache key must carry the resolved tier",
);

console.log("w33-job-c.test: OK");
