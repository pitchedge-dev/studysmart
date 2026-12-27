/**
 * Wave 98 — Help Center search/category/status tests.
 * Run: npx tsx lib/helpCenter.test.ts
 */
import assert from "node:assert";
import {
  HELP_ARTICLES,
  HELP_CATEGORIES,
  articlesInCategory,
  searchHelpArticles,
  summarizeAiHealth,
} from "./helpCenter";

// Every category has articles; ids unique.
const ids = new Set<string>();
for (const a of HELP_ARTICLES) {
  assert(!ids.has(a.id), `duplicate article id ${a.id}`);
  ids.add(a.id);
  assert(a.body.length >= 1 && a.body.every((p) => p.trim().length > 20), a.id);
}
for (const c of HELP_CATEGORIES) {
  assert(articlesInCategory(c.id).length >= 2, `category ${c.id} too thin`);
}

// Empty query = popular only.
const popular = searchHelpArticles("");
assert(popular.length >= 5 && popular.every((a) => a.popular));

// Keyword searches land on the right article first.
assert.equal(searchHelpArticles("school code")[0]?.id, "school-code");
assert.equal(searchHelpArticles("streak")[0]?.id, "streak-lost");
assert.equal(searchHelpArticles("invite scholar")[0]?.id, "invite-friend");
assert(searchHelpArticles("password").some((a) => a.id === "cant-sign-in"));
assert(searchHelpArticles("refund").some((a) => a.id === "refunds"));

// Wave 102: "pet" returns pet articles only — no body-mention noise.
const petResults = searchHelpArticles("pet");
assert(petResults.length >= 2 && petResults.every((a) => a.category === "pet"), petResults.map((a) => a.id).join(","));
assert.equal(petResults[0]?.id, "pet-basics");

// Every word must match — nonsense finds nothing, honestly.
assert.equal(searchHelpArticles("zzzzqqqq").length, 0);
assert.equal(searchHelpArticles("code zzzzqqqq").length, 0);

// Billing article stays honest about checkout.
const billing = HELP_ARTICLES.find((a) => a.id === "checkout-status");
assert(billing && /not switched on yet/.test(billing.body.join(" ")));

// Status summary.
assert.equal(summarizeAiHealth(null).state, "unknown");
assert.equal(summarizeAiHealth({ services: [] }).state, "unknown");
assert.equal(
  summarizeAiHealth({ services: [{ status: "up" }, { status: "up" }] }).state,
  "up",
);
assert.equal(
  summarizeAiHealth({ services: [{ status: "up" }, { status: "degraded" }] }).state,
  "degraded",
);
assert.equal(
  summarizeAiHealth({ services: [{ status: "down" }, { status: "down" }] }).state,
  "down",
);

console.log(`helpCenter.test: all assertions passed (${HELP_ARTICLES.length} articles, ${HELP_CATEGORIES.length} categories)`);
