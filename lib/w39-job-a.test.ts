/**
 * Tests for Wave 39 Job A — reviews don't save.
 *
 * Root cause: migration 0058 is applied live as
 * public.study_reviews + public.review_popup_state, but the
 * Wave 38 code queried "reviews" / "review_prompt_state", so
 * every submit hit PostgREST PGRST205 and the route answered
 * "Reviews aren't set up yet — nothing was saved".
 *
 * Pins: the table-name constants match the live names, every
 * review route queries through them (never the old literals),
 * missing-table classification is narrow (only a genuinely
 * missing review table is not-set-up; grant/column/constraint
 * errors are plain retries), the server log shape carries code
 * + message only, a clean 5-star review passes validation +
 * safety and features with a real average, and a profane/link
 * review is safety-blocked with a plain message — never
 * not-set-up, never public.
 *
 * Run: npx tsx lib/w39-job-a.test.ts
 * (Plain node:assert.)
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  REVIEWS_TABLE,
  REVIEW_POPUP_STATE_TABLE,
  checkReviewSafety,
  isMissingReviewsTable,
  reviewAverage,
  reviewBlockMessage,
  reviewDbErrorLog,
  selectFeaturedReviews,
  validateReviewInput,
  type CuratableReview,
} from "./reviews";

// --- live table names -------------------------------------------------------

assert.strictEqual(REVIEWS_TABLE, "study_reviews");
assert.strictEqual(REVIEW_POPUP_STATE_TABLE, "review_popup_state");

// Every review route must query through the constants — a single
// .from("reviews") literal is exactly the bug that shipped.
for (const route of [
  "app/api/reviews/route.ts",
  "app/api/reviews/me/route.ts",
  "app/api/reviews/admin/route.ts",
]) {
  const src = readFileSync(join(process.cwd(), route), "utf8");
  assert.ok(
    !/\.from\(\s*"(?:reviews|review_prompt_state)"\s*\)/.test(src),
    `${route} must not query the old table-name literals`
  );
  assert.ok(
    src.includes("REVIEWS_TABLE"),
    `${route} must query via REVIEWS_TABLE`
  );
}
{
  const me = readFileSync(
    join(process.cwd(), "app/api/reviews/me/route.ts"),
    "utf8"
  );
  assert.ok(
    me.includes("REVIEW_POPUP_STATE_TABLE"),
    "me route must query popup state via REVIEW_POPUP_STATE_TABLE"
  );
}

// The reconciling migration names the live tables and reloads
// the PostgREST schema cache.
{
  const sql = readFileSync(
    join(
      process.cwd(),
      "supabase/migrations/0060_reviews_live_table_names.sql"
    ),
    "utf8"
  );
  assert.ok(sql.includes("public.study_reviews"));
  assert.ok(sql.includes("public.review_popup_state"));
  assert.ok(sql.includes("notify pgrst, 'reload schema'"));
  assert.ok(
    /grant select, insert, update on public\.study_reviews to authenticated/.test(
      sql
    ),
    "authenticated insert grant must be re-asserted"
  );
}

// --- missing-table classification: genuinely missing only -------------------

for (const missing of [
  { code: "42P01" },
  { code: "PGRST205" },
  {
    code: "42P01",
    message: 'relation "public.study_reviews" does not exist',
  },
  {
    code: "PGRST205",
    message:
      "Could not find the table 'public.study_reviews' in the schema cache",
  },
  {
    code: "PGRST205",
    message:
      "Could not find the table 'public.review_popup_state' in the schema cache",
  },
  { message: 'relation "public.review_popup_state" does not exist' },
]) {
  assert.strictEqual(
    isMissingReviewsTable(missing),
    true,
    `genuinely missing table should classify not-set-up: ${JSON.stringify(missing)}`
  );
}

// Real errors are NEVER not-set-up — they get the plain retry
// message (and a server log line with the code).
for (const realError of [
  { code: "42501", message: "permission denied for table study_reviews" },
  {
    code: "42501",
    message: "new row violates row-level security policy for table \"study_reviews\"",
  },
  { code: "23505", message: "duplicate key value violates unique constraint" },
  { code: "23514", message: "new row violates check constraint" },
  { code: "23503", message: "insert violates foreign key constraint" },
  // Missing COLUMN is schema drift, not a missing table.
  { code: "42703", message: "column study_reviews.milestone does not exist" },
  {
    code: "PGRST204",
    message: "Could not find the 'milestone' column of 'study_reviews' in the schema cache",
  },
  { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
  { code: "PGRST301", message: "JWT expired" },
  { message: "fetch failed" },
  // A missing table that is not one of ours must not masquerade
  // as reviews-not-set-up.
  { code: "42P01", message: 'relation "public.profiles" does not exist' },
  {
    code: "PGRST205",
    message: "Could not find the table 'public.profiles' in the schema cache",
  },
  { message: 'relation "public.school_memberships" does not exist' },
]) {
  assert.strictEqual(
    isMissingReviewsTable(realError),
    false,
    `real error must not classify not-set-up: ${JSON.stringify(realError)}`
  );
}
assert.strictEqual(isMissingReviewsTable(null), false);
assert.strictEqual(isMissingReviewsTable(undefined), false);
assert.strictEqual(isMissingReviewsTable({}), false);

// --- server log shape: code + message, never details/hint -------------------

assert.deepStrictEqual(
  reviewDbErrorLog({
    code: "42501",
    message: "permission denied for table study_reviews",
    // @ts-expect-error details must be dropped, not logged
    details: "Key (user_id)=(00000000-0000-0000-0000-000000000000) already exists",
  }),
  { code: "42501", message: "permission denied for table study_reviews" }
);
assert.deepStrictEqual(reviewDbErrorLog(null), {
  code: "unknown",
  message: "no message",
});

// --- clean 5-star review: saves, features, real average ---------------------

const cleanComment =
  "Battle Arena and the study guides helped me learn my science vocabulary, and my quiz score went up this week.";
assert.strictEqual(
  validateReviewInput({ rating: 5, comment: cleanComment }),
  null
);
assert.deepStrictEqual(checkReviewSafety(cleanComment), { ok: true });

const published: CuratableReview = {
  id: "w39-clean",
  rating: 5,
  comment: cleanComment,
  displayName: "Test T.",
  roleTag: "Middle School Student",
  roleGroup: "student",
  schoolName: null,
  pinned: false,
  createdAt: "2026-12-12T00:00:00Z",
  status: "published",
};
assert.deepStrictEqual(
  selectFeaturedReviews([published]).map((r) => r.id),
  ["w39-clean"],
  "a clean published 5-star review appears on the praise wall"
);
assert.deepStrictEqual(reviewAverage([published]), {
  average: 5,
  count: 1,
});

// --- profane / link review: blocked, plain message, never public ------------

for (const [comment, reason] of [
  ["This study app is shit, flashcards or not", "profanity"],
  ["Great homework helper, visit https://free-stuff.example.com", "spam-link"],
] as const) {
  assert.deepStrictEqual(checkReviewSafety(comment), {
    ok: false,
    reason,
  });
  const message = reviewBlockMessage(reason);
  assert.ok(
    !/aren't set up/i.test(message),
    "blocked message must never claim reviews aren't set up"
  );
  // Stored blocked = never featured, never counted in the average.
  const blocked: CuratableReview = {
    ...published,
    id: `w39-blocked-${reason}`,
    comment,
    status: "blocked",
    pinned: true,
  };
  assert.deepStrictEqual(selectFeaturedReviews([blocked]), []);
  assert.strictEqual(reviewAverage([blocked]), null);
}

console.log("w39-job-a.test.ts: all assertions passed");
