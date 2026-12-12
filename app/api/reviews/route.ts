import { NextRequest, NextResponse } from "next/server";
import { getSupabase, getSupabaseServiceRole } from "@/lib/supabase";
import {
  checkReviewSafety,
  filterGenuineReviews,
  isMissingReviewsTable,
  isTestReviewAccount,
  reviewDbErrorLog,
  REVIEWS_TABLE,
  isReviewMilestone,
  reviewAverage,
  reviewBlockMessage,
  selectFeaturedReviews,
  TEST_ACCOUNT_REVIEW_MESSAGE,
  validateReviewInput,
  type CuratableReview,
  type ReviewRoleGroup,
  type ReviewStatus,
} from "@/lib/reviews";
import {
  authenticateReviewCaller,
  deriveReviewIdentity,
  resolveReviewAuthorIdentities,
} from "@/lib/reviewsServer";

/**
 * /api/reviews — Leave a Review + "Praise for StudySMART"
 * (Wave 38 Job B).
 *
 * GET → { featured, average } — the curated praise wall from REAL
 * published reviews only (lib/reviews.ts selectFeaturedReviews /
 * reviewAverage). The response carries public columns only —
 * never user_id, email, or username. When migration 0058 is not
 * applied live yet: { featured: [], average: null,
 * needsMigration: true } — the wall shows its honest not-ready
 * state, never invented praise or a fake average.
 *
 * Genuine-review guard (Wave 43, owner order): QA/test accounts
 * can never publish a review. POST blocks known throwaway/test
 * identities (disposable email domains, grouptest-prefixed / signup<digits>)
 * using the email off the caller's auth token + the profile
 * username/display name — all server-derived, never client-sent.
 * GET is the backstop for anything already stored: author
 * identities are resolved server-side (lib/reviewsServer.ts) and
 * test-account reviews are filtered out of BOTH the featured wall
 * and the average before curation, pinned or not.
 *
 * POST { rating, comment, milestone?, showSchool?, accessToken } —
 * submit the signed-in account's ONE review. Auth is required: the
 * verified role tag / byline / school are derived server-side from
 * the real account (lib/reviewsServer.ts), so an anonymous review
 * with an unverifiable tag is never accepted. The safety filter
 * runs here (never trust the client): a blocked comment is stored
 * as 'blocked' — never public — and the reviewer is told honestly
 * and may edit + resend (the one resend path). A second published
 * review is refused (unique user_id in 0058 is the backstop).
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** Columns the public wall renders. user_id is selected alongside
 *  ONLY so the genuine-review backstop can resolve author
 *  identities server-side — it is stripped by toPublicReview in
 *  lib/reviews.ts and never reaches the response. */
const PUBLIC_COLUMNS =
  "id, user_id, rating, comment, status, display_name, role_tag, role_group, school_name, pinned, created_at";

type ReviewDbRow = {
  id: string;
  user_id: string;
  rating: number;
  comment: string;
  status: ReviewStatus;
  display_name: string;
  role_tag: string;
  role_group: ReviewRoleGroup;
  school_name: string | null;
  pinned: boolean;
  created_at: string;
};

/** Curatable review + its author id, server-side only. */
type WallRow = CuratableReview & { userId: string };

function toCuratable(row: ReviewDbRow): WallRow {
  return {
    id: row.id,
    userId: row.user_id,
    rating: row.rating,
    comment: row.comment ?? "",
    displayName: row.display_name,
    roleTag: row.role_tag,
    roleGroup: row.role_group,
    schoolName: row.school_name,
    pinned: row.pinned === true,
    createdAt: row.created_at,
    status: row.status,
  };
}

export async function GET() {
  const sb = getSupabase();
  if (!sb) {
    return NextResponse.json(
      { featured: [], average: null, needsMigration: true },
      { headers: NO_STORE }
    );
  }
  // Published only — RLS enforces this for anon too; the explicit
  // filter keeps the average honest even if policies change.
  const { data, error } = await sb
    .from(REVIEWS_TABLE)
    .select(PUBLIC_COLUMNS)
    .eq("status", "published")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) {
    if (isMissingReviewsTable(error)) {
      return NextResponse.json(
        { featured: [], average: null, needsMigration: true },
        { headers: NO_STORE }
      );
    }
    console.error("[/api/reviews] list failed:", reviewDbErrorLog(error));
    return NextResponse.json(
      { error: "Could not load reviews." },
      { status: 500, headers: NO_STORE }
    );
  }
  const rows = ((data ?? []) as ReviewDbRow[]).map(toCuratable);
  // Genuine-review backstop (Wave 43): resolve author identities
  // server-side and drop test-account reviews BEFORE curation and
  // averaging — a pinned test review cannot reach the wall, and
  // the average never counts one. Identities (email/username)
  // stay on the server; the response is the public shape only.
  const authors = await resolveReviewAuthorIdentities({
    sb,
    service: rows.length > 0 ? getSupabaseServiceRole() : null,
    authorIds: rows.map((row) => row.userId),
  });
  const genuineRows = filterGenuineReviews(rows, authors);
  return NextResponse.json(
    {
      featured: selectFeaturedReviews(genuineRows),
      average: reviewAverage(genuineRows),
    },
    { headers: NO_STORE }
  );
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Send a star rating and your review." },
      { status: 400, headers: NO_STORE }
    );
  }

  const rating = typeof body.rating === "number" ? body.rating : NaN;
  const comment = typeof body.comment === "string" ? body.comment.trim() : "";
  const validation = validateReviewInput({ rating, comment });
  if (validation) {
    return NextResponse.json(
      { error: validation },
      { status: 400, headers: NO_STORE }
    );
  }
  const milestone = isReviewMilestone(body.milestone) ? body.milestone : null;

  const caller = await authenticateReviewCaller(body.accessToken);
  if (!caller) {
    return NextResponse.json(
      {
        error:
          "Sign in first — reviews carry your verified role tag, so they need a real account.",
      },
      { status: 401, headers: NO_STORE }
    );
  }
  const { userId, sb } = caller;

  // Genuine-review guard (Wave 43): a QA/test account can never
  // publish a review. Identity is server-derived only — the email
  // off the caller's auth token, the username/display name off the
  // profile row — so a client cannot talk its way past this by
  // sending a different identity. Refused plainly, nothing saved,
  // and checked before the one-per-account path so a test account
  // with a stored review still gets the plain refusal.
  const identity = await deriveReviewIdentity(sb, userId, {
    milestone,
    showSchool: body.showSchool === true,
  });
  if (
    isTestReviewAccount({
      email: caller.email,
      username: identity.username,
      displayName: identity.profileDisplayName,
    })
  ) {
    return NextResponse.json(
      { error: TEST_ACCOUNT_REVIEW_MESSAGE, testAccount: true },
      { status: 403, headers: NO_STORE }
    );
  }

  // One review per account. The only resend path is editing a
  // safety-blocked review (it was never public).
  const { data: existing, error: existingError } = await sb
    .from(REVIEWS_TABLE)
    .select("id, status")
    .eq("user_id", userId)
    .maybeSingle();
  if (existingError) {
    if (isMissingReviewsTable(existingError)) {
      return NextResponse.json(
        {
          error:
            "Reviews aren't set up yet — please try again later. Nothing was saved.",
          needsMigration: true,
        },
        { status: 503, headers: NO_STORE }
      );
    }
    console.error("[/api/reviews] existing check failed:", reviewDbErrorLog(existingError));
    return NextResponse.json(
      { error: "Could not save your review. Try again." },
      { status: 500, headers: NO_STORE }
    );
  }
  if (existing && (existing as { status: string }).status !== "blocked") {
    return NextResponse.json(
      {
        error: "You've already left a review — thank you!",
        alreadyReviewed: true,
      },
      { status: 409, headers: NO_STORE }
    );
  }

  const safety = checkReviewSafety(comment);
  const row = {
    user_id: userId,
    rating,
    comment,
    status: safety.ok ? "published" : "blocked",
    block_reason: safety.ok ? null : safety.reason,
    display_name: identity.displayName,
    role_tag: identity.roleTag,
    role_group: identity.roleGroup,
    school_name: identity.schoolName,
    milestone,
    updated_at: new Date().toISOString(),
  };

  const write = existing
    ? sb.from(REVIEWS_TABLE).update(row).eq("user_id", userId).select("id").single()
    : sb.from(REVIEWS_TABLE).insert(row).select("id").single();
  const { data, error } = await write;
  if (error) {
    if (isMissingReviewsTable(error)) {
      return NextResponse.json(
        {
          error:
            "Reviews aren't set up yet — please try again later. Nothing was saved.",
          needsMigration: true,
        },
        { status: 503, headers: NO_STORE }
      );
    }
    // Unique user_id race: two submits at once — the second is the
    // duplicate the one-per-account rule exists to stop.
    if (error.code === "23505") {
      return NextResponse.json(
        {
          error: "You've already left a review — thank you!",
          alreadyReviewed: true,
        },
        { status: 409, headers: NO_STORE }
      );
    }
    console.error("[/api/reviews] insert failed:", reviewDbErrorLog(error));
    return NextResponse.json(
      { error: "Could not save your review. Try again." },
      { status: 500, headers: NO_STORE }
    );
  }

  if (!safety.ok) {
    return NextResponse.json(
      {
        ok: false,
        blocked: true,
        reason: safety.reason,
        error: reviewBlockMessage(safety.reason),
        id: (data as { id: string }).id,
      },
      { status: 422, headers: NO_STORE }
    );
  }
  return NextResponse.json(
    { ok: true, status: "published", id: (data as { id: string }).id },
    { headers: NO_STORE }
  );
}
