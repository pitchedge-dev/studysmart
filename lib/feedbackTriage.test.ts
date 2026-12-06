/**
 * Logic tests for the feedback triage verdict (lib/feedbackTriage.ts):
 * the deterministic rating-only verdict, the mechanical guard that
 * stops a self-contradictory AI verdict from ever reaching the queue,
 * and the rule that a rating with no text never calls the AI.
 *
 * Run: npx tsx lib/feedbackTriage.test.ts
 * (Plain node:assert, no network, no DB. Only the empty-text path of
 * triageSuggestion is exercised — a real suggestion would call the
 * provider chain, which is live-verified, not unit-tested here.)
 */
import assert from "node:assert";
import {
  isConsistentTriage,
  ratingOnlyTriage,
  triageSuggestion,
  type FeedbackTriage,
} from "./feedbackTriage";

function verdict(overrides: Partial<FeedbackTriage>): FeedbackTriage {
  return {
    verdict: "worth_doing",
    serious: true,
    fitsPurpose: true,
    reasoning: "Logical, serious, fits, and would help students.",
    implementation: "Add a theme toggle in settings.",
    ...overrides,
  };
}

// --- ratingOnlyTriage: deterministic, no AI call, honest wording -------
const ratingOnly = ratingOnlyTriage();
assert.equal(ratingOnly.verdict, "needs_more_info");
assert.equal(ratingOnly.serious, true);
assert.equal(ratingOnly.fitsPurpose, true);
assert.equal(ratingOnly.implementation, "");
assert.ok(
  ratingOnly.reasoning.includes("no suggestion was written"),
  "the reasoning says plainly there was nothing to judge"
);

// triageSuggestion with no text returns that same verdict — and never
// reaches the provider chain (no network, no budget spent).
// (Top-level await is not supported under this repo's CJS output, so
// the async checks run inside main() below.)
async function main(): Promise<void> {
  assert.deepEqual(
    await triageSuggestion({ text: "", rating: 5 }),
    ratingOnlyTriage(),
    "empty text triages deterministically"
  );
  assert.deepEqual(
    await triageSuggestion({ text: "   ", rating: 3 }),
    ratingOnlyTriage(),
    "whitespace-only text triages deterministically too"
  );
}

main()
  .then(() => {
    console.log("feedbackTriage.test.ts: all assertions passed");
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

// --- isConsistentTriage: the guard on the AI's own verdict -------------
// A coherent "worth doing": serious, fits, and names how to build it.
assert.equal(
  isConsistentTriage(verdict({})),
  true,
  "a coherent worth_doing verdict passes"
);
// A joke can never be "worth doing".
assert.equal(
  isConsistentTriage(verdict({ serious: false })),
  false,
  "a joke marked worth_doing is rejected"
);
// An off-purpose idea can never be "worth doing".
assert.equal(
  isConsistentTriage(verdict({ fitsPurpose: false })),
  false,
  "an off-purpose idea marked worth_doing is rejected"
);
// "Worth doing" must name how to build it.
assert.equal(
  isConsistentTriage(verdict({ implementation: "  " })),
  false,
  "a worth_doing verdict with no implementation is rejected"
);
// A coherent "not worth doing": a check failed, and no implementation
// is claimed.
assert.equal(
  isConsistentTriage(
    verdict({
      verdict: "not_worth_doing",
      serious: false,
      implementation: "",
      reasoning: "A joke — not a serious suggestion.",
    })
  ),
  true,
  "a joke marked not_worth_doing passes"
);
assert.equal(
  isConsistentTriage(
    verdict({
      verdict: "not_worth_doing",
      fitsPurpose: false,
      implementation: "",
      reasoning: "Belongs in a different kind of app.",
    })
  ),
  true,
  "an off-purpose idea marked not_worth_doing passes"
);
// "Not worth doing" must not claim an implementation, and must have a
// failed check to point at.
assert.equal(
  isConsistentTriage(
    verdict({
      verdict: "not_worth_doing",
      serious: false,
      implementation: "Add it anyway.",
    })
  ),
  false,
  "a not_worth_doing verdict naming an implementation is rejected"
);
assert.equal(
  isConsistentTriage(
    verdict({
      verdict: "not_worth_doing",
      serious: true,
      fitsPurpose: true,
      implementation: "",
      reasoning: "No check failed, but declined anyway.",
    })
  ),
  false,
  "a not_worth_doing verdict with no failed check is rejected"
);
// "Needs more info" claims nothing either way — always consistent
// when it carries reasoning.
assert.equal(
  isConsistentTriage(
    verdict({
      verdict: "needs_more_info",
      implementation: "",
      reasoning: "Too vague to judge.",
    })
  ),
  true
);
// No verdict without reasoning ever reaches the queue.
assert.equal(
  isConsistentTriage(verdict({ reasoning: "   " })),
  false,
  "an empty reasoning is rejected for every verdict"
);
assert.equal(
  isConsistentTriage(
    verdict({ verdict: "needs_more_info", reasoning: "", implementation: "" })
  ),
  false,
  "an empty reasoning is rejected even for needs_more_info"
);
