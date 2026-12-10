/**
 * Wave 10, Job 2 (Worker B) — age-tier vocabulary, group 1.
 *
 * Pins, at prompt level, that the student's age tier actually changes
 * the vocabulary in generated content — not just that a tier is
 * defined somewhere:
 *
 *  1. tierGuidance() per tier: a K–2 prompt demands very simple words
 *     and short sentences, a 9–12 prompt demands precise academic
 *     language, and no two tiers share guidance (so no tier silently
 *     gets another tier's wording, and an unknown tier falls back to
 *     Middle's guidance, not to nothing).
 *  2. The generate-game fallback mapping: a picked education level
 *     maps to a tier (Elementary → upper-elementary, …), and an empty
 *     pick maps to "middle" — which is why the route must only use
 *     the mapped tier when a level was actually picked.
 *  3. Threading: each route in this group interpolates the full
 *     tierGuidance() (promptModifier + tutor tone) into the system
 *     prompt it actually sends — and the tier comes from the request
 *     body, or (where the route has an auth token) from the signed-in
 *     user's profile row, never from a hardcoded "middle". Route
 *     files cannot export helpers under Next.js, so the threading is
 *     pinned by reading the route sources — the same convention as
 *     lib/friends.test.ts / lib/wave6-chips.test.ts.
 *  4. The deliberately-unchanged cases: /api/mega-merge has no AI
 *     call at all (pure merge — nothing to tier), and the two client
 *     transports forward the tier they are given.
 *
 * Run: npx tsx --test lib/wave10-age-tier-b.test.ts
 * (Plain node:assert, no network, no DB. Run from the worktree root.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ageTierById,
  moderateText,
  tierGuidance,
  type AgeTierId,
} from "./ageTier";
import { ageTierForEducationLevel } from "./arenaGenerate";

const ROOT = process.cwd(); // run from the worktree root (see header)
const read = (rel: string): string =>
  readFileSync(join(ROOT, rel), "utf8");

/* ---- 1. tierGuidance() vocabulary contract, per tier ---- */

const K2 = tierGuidance("early-elementary");
const UPPER = tierGuidance("upper-elementary");
const MIDDLE = tierGuidance("middle");
const HIGH = tierGuidance("high");
const ADULT = tierGuidance("college-adult");

// K–2: very simple words, short sentences — the vocabulary a
// 6-year-old can read.
assert.ok(
  K2.includes("very simple words"),
  "K–2 guidance must demand very simple words"
);
assert.ok(
  K2.includes("short sentences"),
  "K–2 guidance must demand short sentences"
);
assert.ok(
  K2.includes("Explain everything like a kind teacher talking to a 6-year-old"),
  "K–2 guidance must demand 6-year-old-level explanations"
);

// 3–5: clear, friendly, short and concrete — simpler than middle,
// but a step up from K–2.
assert.ok(
  UPPER.includes("clear, friendly language"),
  "3–5 guidance must demand clear, friendly language"
);
assert.ok(
  UPPER.includes("Keep explanations short and concrete"),
  "3–5 guidance must demand short, concrete explanations"
);

// Middle: clear and age-appropriate, no baby talk, no jargon.
assert.ok(
  MIDDLE.includes("clear, age-appropriate language"),
  "middle guidance must demand clear, age-appropriate language"
);
assert.ok(
  MIDDLE.includes("no baby talk, no jargon"),
  "middle guidance must forbid baby talk and jargon"
);

// 9–12: precise academic language, exam-style rigour.
assert.ok(
  HIGH.includes("precise academic language"),
  "9–12 guidance must demand precise academic language"
);
assert.ok(
  HIGH.includes("exam-style rigour"),
  "9–12 guidance must demand exam-style rigour"
);

// 18+: precise, professional language.
assert.ok(
  ADULT.includes("precise, professional language"),
  "18+ guidance must demand precise, professional language"
);

// Tutor tone rides with the vocabulary instruction — the two halves
// of tierGuidance() — for every tier.
for (const tier of [
  "early-elementary",
  "upper-elementary",
  "middle",
  "high",
  "college-adult",
] as const) {
  const guidance = tierGuidance(tier);
  assert.ok(
    guidance.includes(ageTierById(tier).promptModifier),
    `${tier} guidance misses promptModifier`
  );
  assert.ok(
    guidance.includes(ageTierById(tier).tutorTone),
    `${tier} guidance misses tutorTone`
  );
  assert.ok(
    guidance.includes("Tutor tone:"),
    `${tier} guidance must label the tutor tone`
  );
}

// No two tiers share guidance: a K–2 student must never receive a
// high-school-worded prompt because two tiers collapsed to one.
const allGuidance = [K2, UPPER, MIDDLE, HIGH, ADULT];
assert.strictEqual(
  new Set(allGuidance).size,
  5,
  "each tier must have distinct guidance"
);
assert.ok(!K2.includes("precise academic language"));
assert.ok(!HIGH.includes("very simple words"));

// An unknown tier falls back to Middle's guidance, never to nothing.
assert.strictEqual(tierGuidance("nonsense"), MIDDLE);
assert.strictEqual(tierGuidance(null), MIDDLE);
assert.strictEqual(tierGuidance(undefined), MIDDLE);
assert.strictEqual(ageTierById("nonsense").id, "middle");

// The vocabulary ladder is ordered: the youngest tier's wording is
// the simplest, the oldest tiers' the most precise.
assert.ok(!UPPER.includes("very simple words"), "3–5 is a step up from K–2");
assert.ok(!MIDDLE.includes("precise academic language"));

/* ---- 2. generate-game fallback mapping ---- */

// A picked education level maps to the tier the game is written for.
assert.strictEqual(ageTierForEducationLevel("Elementary School"), "upper-elementary");
assert.strictEqual(ageTierForEducationLevel("Middle School"), "middle");
assert.strictEqual(ageTierForEducationLevel("High School"), "high");
assert.strictEqual(
  ageTierForEducationLevel("College / University"),
  "college-adult"
);
assert.strictEqual(ageTierForEducationLevel("Adult learning"), "college-adult");
// An empty pick maps to "middle" — so the route must only use the
// mapped tier when a level was actually picked, or an unpicked form
// (the BattleArena default) would mask the profile tier.
assert.strictEqual(ageTierForEducationLevel(""), "middle");
assert.strictEqual(ageTierForEducationLevel("something else"), "middle");

/* ---- 3. Threading: the tier reaches the prompt in each route ---- */

const generateRoute = read("app/api/generate/route.ts");
// Full tierGuidance (not promptModifier alone) in the guide prompt,
// resolved from the body or the signed-in user's profile row —
// and the cache key carries the tier actually used, so two students
// on different tiers never share a cached guide.
assert.ok(
  generateRoute.includes("const tierNote = tierGuidance(tier);"),
  "/api/generate must interpolate tierGuidance(tier)"
);
assert.ok(
  generateRoute.includes("resolveRequestAgeTierForRequest(ageTier, planGate.ctx, educationLevel)"),
  "/api/generate must resolve the tier from the form's level pick, the body or the profile (Wave 33 Job C)"
);
assert.ok(
  generateRoute.includes('from "@/lib/requestAgeTier"'),
  "/api/generate must resolve the tier through lib/requestAgeTier (level, then body, then profile — Wave 33 Job C)"
);
assert.ok(
  generateRoute.includes("ageTier: tier,"),
  "/api/generate cache key must carry the resolved tier"
);
assert.ok(
  generateRoute.includes("system: tieredSystem"),
  "/api/generate question top-up must carry the same tier wording"
);
assert.ok(
  generateRoute.includes("profileAgeTier"),
  "/api/generate must read the profile tier as fallback"
);

const chatRoute = read("app/api/chat/route.ts");
// The chat prompt is built by buildChatSystemPrompt (which carries
// the promptModifier half) plus the tutor-tone half appended here —
// together the full tierGuidance(). The tier resolves from the body
// or the signed-in user's profile (the Assignment Builder path
// sends no tier).
assert.ok(
  chatRoute.includes("resolveRequestAgeTier(ageTier, planGate.ctx)"),
  "/api/chat must resolve the tier from the body or the profile"
);
assert.ok(
  chatRoute.includes("Tutor tone: ${ageTierById(tier).tutorTone}."),
  "/api/chat must append the tier's tutor tone to the system prompt"
);
assert.ok(
  chatRoute.includes("profileAgeTier"),
  "/api/chat must read the profile tier as fallback"
);

const gameRoute = read("app/api/generate-game/route.ts");
// The game had NO tier at all: vocabulary followed only the
// per-game education-level pick, which defaults to empty. Now the
// tier resolves (picked level → body tier → profile tier → middle)
// and rides in optionGuidance, which all three prompt sites
// (templates, concepts, full game) interpolate.
assert.ok(
  gameRoute.includes("resolveGameAgeTier({"),
  "/api/generate-game must resolve an age tier"
);
assert.ok(
  gameRoute.includes("const tierNote = tierGuidance(tier);"),
  "/api/generate-game must build the full tier guidance"
);
assert.ok(
  gameRoute.includes("tierNote,\n      educationGuidance(educationLevel),"),
  "/api/generate-game optionGuidance must lead with the tier note"
);
assert.ok(
  gameRoute.includes("ageTier: tier,"),
  "/api/generate-game cache key must carry the resolved tier"
);
assert.ok(
  gameRoute.includes("ageTierForEducationLevel(args.educationLevel)"),
  "/api/generate-game must map a picked level to a tier"
);

const morePracticeRoute = read("app/api/more-practice/route.ts");
// Both modes carry the tier: the single similar problem, and the
// top-up questions appended after a generation.
assert.ok(
  morePracticeRoute.includes("const tierNote = tierGuidance(tier);"),
  "/api/more-practice must build the full tier guidance"
);
assert.ok(
  morePracticeRoute.includes("system: tieredSystem"),
  "/api/more-practice top-up must carry the same tier wording"
);
assert.ok(
  morePracticeRoute.includes("cannot. ${tierNote} "),
  "/api/more-practice single problem must carry the tier wording"
);

const guideExtraRoute = read("app/api/guide-extra/route.ts");
// systemFor used promptModifier alone; now the full tierGuidance().
assert.ok(
  guideExtraRoute.includes("const tierNote = tierGuidance(tier);"),
  "/api/guide-extra must interpolate tierGuidance(tier)"
);

const enrichRoute = read("app/api/enrich/route.ts");
// Already correct before this job — regression pin: the finishing
// sections keep the tier wording, and the cache key keeps the tier.
assert.ok(
  enrichRoute.includes("const tierNote = tierGuidance(tier.id);"),
  "/api/enrich must keep interpolating tierGuidance(tier.id)"
);
assert.ok(
  enrichRoute.includes("ageTier: tier.id"),
  "/api/enrich cache key must carry the tier"
);

const personalizedRoute = read("app/api/personalized-practice/route.ts");
// Already correct before this job — regression pin: weak-concept
// practice keeps the tier wording.
assert.ok(
  personalizedRoute.includes("const tierNote = tierGuidance(tier.id);"),
  "/api/personalized-practice must keep interpolating tierGuidance(tier.id)"
);

/* ---- 4. The deliberately-unchanged cases ---- */

const megaMergeRoute = read("app/api/mega-merge/route.ts");
// N/A by design: no AI call, no prompt, no new wording — it only
// merges and dedupes the student's own already-generated questions,
// so there is no vocabulary to tier. Pin that it stays that way.
assert.ok(
  !megaMergeRoute.includes("generateObjectSafe"),
  "/api/mega-merge must stay a pure merge with no AI call"
);
assert.ok(
  !megaMergeRoute.includes("tierGuidance"),
  "/api/mega-merge has no prompt to tier"
);

// Client transports forward the tier they are given: generationStream
// passes the whole body (ageTier included) to /api/generate, and
// enrichGuide posts ageTier to /api/enrich on every attempt.
const generationStream = read("lib/generationStream.ts");
assert.ok(
  generationStream.includes("ageTier?: string;"),
  "generationStream request body must carry ageTier"
);
assert.ok(
  generationStream.includes("body: JSON.stringify(args.body),"),
  "generationStream must forward the whole body, tier included"
);
const enrichGuide = read("lib/enrichGuide.ts");
assert.ok(
  enrichGuide.includes("body: JSON.stringify({ text, images, ageTier }),"),
  "enrichGuide must post ageTier to /api/enrich"
);
assert.ok(
  enrichGuide.includes("ageTier?: string;"),
  "enrichGuide requestEnrichment must accept ageTier"
);

/* ---- 5. Moderation still gates per tier (regression guard) ---- */

assert.equal(
  moderateText("Photosynthesis is how plants make food.", "middle").ok,
  true
);
assert.equal(moderateText("This is shit.", "college-adult").ok, false);
assert.equal(moderateText("Let's talk about alcohol.", "middle").ok, false);
assert.equal(
  moderateText("Let's talk about alcohol.", "college-adult").ok,
  true
);
assert.equal(
  moderateText("See https://example.com for more.", "middle").ok,
  false
);

// The tiers themselves are unchanged: five, in order.
assert.deepStrictEqual(
  (["early-elementary", "upper-elementary", "middle", "high", "college-adult"] as AgeTierId[]).map(
    (id) => ageTierById(id).id
  ),
  ["early-elementary", "upper-elementary", "middle", "high", "college-adult"]
);

console.log("wave10-age-tier-b: all assertions passed");
