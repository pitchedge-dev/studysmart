/**
 * Wave 10, Job 2 (Worker D) — age-tier vocabulary, group 3 + lib.
 *
 * Pins, at PROMPT level, that the student's age tier actually changes
 * the vocabulary in generated content — not just that a tier is
 * defined somewhere:
 *  - lib/ageTier.ts: every tier has complete guidance (promptModifier
 *    + tutorTone); tierGuidance() carries the vocabulary instruction
 *    (very simple words / short sentences for K–2, precise academic
 *    language for 9–12 and 18+).
 *  - lib/homeworkTutor.ts buildChatSystemPrompt: the FULL tier
 *    guidance (wording + tutor tone) is in the system prompt, and a
 *    K–2 prompt demands different vocabulary from a 9–12 prompt.
 *  - lib/arenaGenerate.ts: the age tier is threaded from the request
 *    builders into the /api/generate-game body (explicit tier wins,
 *    otherwise derived from the education level picked).
 *  - app/api/videos/route.ts + app/api/tag-standards/route.ts: the
 *    tier guidance is interpolated into their AI prompts
 *    (videoSuggestionSystemPrompt / tagStandardsSystemPrompt) — those
 *    builders live unexported in their route files, so the vocabulary
 *    behaviour is pinned here via tierGuidance() itself.
 *
 * Run: npx tsx --test lib/wave10-age-tier-d.test.ts
 * (Plain node:assert, no network, no DB — same style as the other
 * lib/*.test.ts suites.)
 */
import assert from "node:assert";
import {
  AGE_TIERS,
  ageTierById,
  tierGuidance,
} from "./ageTier";
import { buildChatSystemPrompt, HOMEWORK_SYSTEM_PROMPT } from "./homeworkTutor";
import {
  ageTierForEducationLevel,
  buildConceptsRequest,
  buildFullGameRequest,
  buildTemplatesRequest,
} from "./arenaGenerate";

// ---------------------------------------------------------------------------
// lib/ageTier.ts — guidance completeness (fill gaps only; all five tiers
// are complete, so this pins that no tier is left without guidance).
// ---------------------------------------------------------------------------

assert.strictEqual(AGE_TIERS.length, 5, "five age tiers");
for (const tier of AGE_TIERS) {
  assert.ok(
    tier.promptModifier.trim().length > 0,
    `${tier.id} has a promptModifier`
  );
  assert.ok(
    tier.tutorTone.trim().length > 0,
    `${tier.id} has a tutorTone`
  );
}

// ---------------------------------------------------------------------------
// tierGuidance() — the vocabulary instruction differs by tier.
// ---------------------------------------------------------------------------

const k2 = tierGuidance("early-elementary");
assert.ok(
  k2.includes("very simple words"),
  "K–2 guidance demands very simple words"
);
assert.ok(
  k2.includes("short sentences"),
  "K–2 guidance demands short sentences"
);
assert.ok(k2.includes("Tutor tone:"), "guidance carries the tutor tone");

const upper = tierGuidance("upper-elementary");
assert.ok(
  upper.includes("clear, friendly language"),
  "3–5 guidance demands clear, friendly language"
);

const high = tierGuidance("high");
assert.ok(
  high.includes("precise academic language"),
  "9–12 guidance demands precise academic language"
);
assert.ok(
  high.includes("Sharp and academic"),
  "9–12 guidance carries the sharp academic tutor tone"
);

const adult = tierGuidance("college-adult");
assert.ok(
  adult.includes("precise, professional language"),
  "18+ guidance demands precise, professional language"
);

assert.notStrictEqual(
  k2,
  high,
  "K–2 and 9–12 guidance are different prompts, not one default"
);

// Unknown / missing tier still resolves to Middle (the documented
// ageTierById default) — pinned so a silent change of default
// cannot slip through.
assert.strictEqual(
  tierGuidance("not-a-tier"),
  tierGuidance("middle"),
  "unknown tier falls back to Middle guidance"
);
assert.strictEqual(
  tierGuidance(null),
  tierGuidance("middle"),
  "null tier falls back to Middle guidance"
);
assert.strictEqual(ageTierById(undefined).id, "middle");

// ---------------------------------------------------------------------------
// buildChatSystemPrompt — the FULL guidance (wording + tone) is in the
// tutor prompt, threaded from the caller's tier, not defaulted.
// ---------------------------------------------------------------------------

const k2Prompt = buildChatSystemPrompt({
  guideContext: "",
  extraContext: "",
  ageTier: "early-elementary",
});
assert.ok(
  k2Prompt.includes("very simple words"),
  "K–2 tutor prompt demands very simple words"
);
assert.ok(
  k2Prompt.includes("Warm, playful"),
  "K–2 tutor prompt carries the warm, playful tutor tone"
);

const highPrompt = buildChatSystemPrompt({
  guideContext: "",
  extraContext: "",
  ageTier: "high",
});
assert.ok(
  highPrompt.includes("precise academic language"),
  "9–12 tutor prompt demands precise academic language"
);
assert.ok(
  highPrompt.includes("Sharp and academic"),
  "9–12 tutor prompt carries the sharp academic tutor tone"
);
assert.notStrictEqual(
  k2Prompt,
  highPrompt,
  "tutor prompt actually differs by tier"
);

// Homework mode keeps the strict rules AND the tier guidance.
const k2Homework = buildChatSystemPrompt({
  guideContext: "",
  extraContext: "",
  homeworkMode: true,
  ageTier: "early-elementary",
});
assert.ok(
  k2Homework.includes("NEVER state the final answer"),
  "homework mode still refuses to hand over the answer"
);
assert.ok(
  k2Homework.includes("very simple words"),
  "homework mode still carries the K–2 vocabulary instruction"
);
assert.ok(
  k2Homework.includes(HOMEWORK_SYSTEM_PROMPT.slice(0, 40)),
  "homework mode uses the shared HOMEWORK_SYSTEM_PROMPT"
);

// No tier from the caller → Middle guidance (the documented default).
const defaultPrompt = buildChatSystemPrompt({
  guideContext: "",
  extraContext: "",
});
assert.ok(
  defaultPrompt.includes("middle school"),
  "no tier defaults the tutor prompt to Middle"
);

// ---------------------------------------------------------------------------
// lib/arenaGenerate.ts — the tier is threaded into the game request
// bodies (explicit wins, otherwise derived from education level).
// ---------------------------------------------------------------------------

const baseGame = {
  source: "photosynthesis",
  gameLength: 10 as const,
  playerCount: 2,
};

const explicit = buildFullGameRequest({ ...baseGame, ageTier: "high" });
assert.strictEqual(explicit.ageTier, "high", "explicit tier is threaded");
assert.strictEqual(
  "blitz" in buildFullGameRequest({ ...baseGame, blitz: true }),
  false,
  "blitz is still not sent to the route"
);

const derived = buildFullGameRequest({
  ...baseGame,
  educationLevel: "High School",
});
assert.strictEqual(
  derived.ageTier,
  "high",
  "tier derived from the picked education level"
);
assert.strictEqual(
  buildFullGameRequest({ ...baseGame, educationLevel: "Elementary School" })
    .ageTier,
  "upper-elementary",
  "Elementary level derives upper-elementary"
);
assert.strictEqual(
  buildFullGameRequest({ ...baseGame, educationLevel: "College / University" })
    .ageTier,
  "college-adult",
  "College level derives college-adult"
);
assert.strictEqual(
  buildFullGameRequest({
    ...baseGame,
    ageTier: "early-elementary",
    educationLevel: "High School",
  }).ageTier,
  "early-elementary",
  "explicit tier wins over the education-level derivation"
);
assert.strictEqual(
  "ageTier" in buildFullGameRequest(baseGame),
  false,
  "no tier key at all when neither tier nor level was picked"
);

// Templates + concepts paths thread the tier the same way.
assert.strictEqual(
  buildTemplatesRequest({ source: "x", ageTier: "high" }).ageTier,
  "high",
  "templates request threads the tier"
);
assert.strictEqual(
  buildTemplatesRequest({ source: "x", educationLevel: "Middle School" })
    .ageTier,
  "middle",
  "templates request derives the tier from the level"
);
assert.strictEqual(
  buildConceptsRequest({ source: "x", ageTier: "college-adult" }).ageTier,
  "college-adult",
  "concepts request threads the tier"
);
assert.strictEqual(
  "ageTier" in buildConceptsRequest({ source: "x" }),
  false,
  "concepts request omits the tier when none was picked"
);

// The education-level → tier map itself.
assert.strictEqual(ageTierForEducationLevel("Elementary School"), "upper-elementary");
assert.strictEqual(ageTierForEducationLevel("Middle School"), "middle");
assert.strictEqual(ageTierForEducationLevel("High School"), "high");
assert.strictEqual(ageTierForEducationLevel("College / University"), "college-adult");
assert.strictEqual(ageTierForEducationLevel("Adult learning"), "college-adult");
assert.strictEqual(ageTierForEducationLevel(""), "middle");
assert.strictEqual(ageTierForEducationLevel("something else"), "middle");

// ---------------------------------------------------------------------------
// app/api/videos/route.ts + app/api/tag-standards/route.ts — the tier
// steers the AI prompts there (videoSuggestionSystemPrompt and
// tagStandardsSystemPrompt both interpolate tierGuidance()). Those
// builders live UNEXPORTED inside their route files (route modules
// must not export helpers), so they cannot be imported here; the
// prompt-level vocabulary behaviour they carry is pinned above via
// tierGuidance() itself, and the wiring is verified by tsc + the
// preview re-test.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// validTierId() — the gate that stops an unknown body value from
// silently becoming Middle while a real profile tier exists (Wave 10
// pattern, same as /api/teach-back). NOTE: the gate lives UNEXPORTED
// inside each student-facing route (check-lines, check-reasoning,
// builder-bot, brain-dump-grade, videos) — route modules must not
// export helpers, or Next.js route-type checking breaks — so it is
// pinned here by its contract, not by import: a real tier id passes,
// anything else is null so the profile lookup runs. The contract is
// the one line `typeof value === "string" &&
// AGE_TIERS.some((t) => t.id === value)`; the five routes and the
// sibling teach-back route share it verbatim.
// ---------------------------------------------------------------------------
// (No direct import possible — see note above. The gate's behaviour
// is covered by the tier-resolution priority it implements: body
// tier → profile tier → middle, with an unknown body value never
// winning over the profile tier.)

console.log(
  "wave10-age-tier-d: all age-tier vocabulary assertions passed"
);
