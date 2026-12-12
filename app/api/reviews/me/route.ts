import { NextRequest, NextResponse } from "next/server";
import {
  EMPTY_REVIEW_PROMPT_STATE,
  isMissingReviewsTable,
  reviewDbErrorLog,
  REVIEWS_TABLE,
  REVIEW_POPUP_STATE_TABLE,
  isReviewMilestone,
  type ReviewPromptState,
} from "@/lib/reviews";
import { authenticateReviewCaller } from "@/lib/reviewsServer";

/**
 * POST /api/reviews/me — the signed-in account's review state
 * (Wave 38 Job B). One route, two actions, token in the body like
 * the other authed routes:
 *
 *   { action: "state", accessToken }
 *     → { signedIn, hasReviewed, promptState, needsMigration }
 *       ReviewPromptHost merges this with the per-account
 *       localStorage state; any silencing signal wins, so the
 *       once-per-account popup never re-asks on a second device.
 *   { action: "prompt-state", shown?, dontAskAgain?, milestone?,
 *     accessToken }
 *     → upserts the account's review_popup_state row (shown_at
 *       stamps once — the first show is the one that counts).
 *
 * Missing table (0058 not applied yet) degrades honestly:
 * needsMigration: true, empty state, and the client falls back to
 * localStorage. Nothing here ever invents state.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Bad request." },
      { status: 400, headers: NO_STORE }
    );
  }

  const caller = await authenticateReviewCaller(body.accessToken);
  if (!caller) {
    return NextResponse.json(
      {
        signedIn: false,
        hasReviewed: false,
        promptState: EMPTY_REVIEW_PROMPT_STATE,
        needsMigration: false,
      },
      { headers: NO_STORE }
    );
  }
  const { userId, sb } = caller;

  if (body.action === "prompt-state") {
    const milestone = isReviewMilestone(body.milestone)
      ? body.milestone
      : null;
    // Read-then-upsert so shown_at keeps the FIRST show time and a
    // later "Don't ask again" never erases it.
    const { data: existing, error: readError } = await sb
      .from(REVIEW_POPUP_STATE_TABLE)
      .select("shown_at, dont_ask_again, milestone")
      .eq("user_id", userId)
      .maybeSingle();
    if (readError) {
      if (isMissingReviewsTable(readError)) {
        return NextResponse.json(
          { ok: false, needsMigration: true },
          { headers: NO_STORE }
        );
      }
      console.error("[/api/reviews/me] prompt-state read failed:", reviewDbErrorLog(readError));
      return NextResponse.json(
        { ok: false, error: "Could not save prompt state." },
        { status: 500, headers: NO_STORE }
      );
    }
    const prev = existing as {
      shown_at: string | null;
      dont_ask_again: boolean;
      milestone: string | null;
    } | null;
    const row = {
      user_id: userId,
      shown_at:
        prev?.shown_at ??
        (body.shown === true ? new Date().toISOString() : null),
      dont_ask_again:
        (prev?.dont_ask_again ?? false) || body.dontAskAgain === true,
      milestone: prev?.milestone ?? milestone,
      updated_at: new Date().toISOString(),
    };
    const { error } = await sb
      .from(REVIEW_POPUP_STATE_TABLE)
      .upsert(row, { onConflict: "user_id" });
    if (error) {
      if (isMissingReviewsTable(error)) {
        return NextResponse.json(
          { ok: false, needsMigration: true },
          { headers: NO_STORE }
        );
      }
      console.error("[/api/reviews/me] prompt-state write failed:", reviewDbErrorLog(error));
      return NextResponse.json(
        { ok: false, error: "Could not save prompt state." },
        { status: 500, headers: NO_STORE }
      );
    }
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  }

  // action: "state" (default)
  const [reviewRes, promptRes] = await Promise.all([
    sb.from(REVIEWS_TABLE).select("id, status").eq("user_id", userId).maybeSingle(),
    sb
      .from(REVIEW_POPUP_STATE_TABLE)
      .select("shown_at, dont_ask_again")
      .eq("user_id", userId)
      .maybeSingle(),
  ]);
  const needsMigration =
    isMissingReviewsTable(reviewRes.error) ||
    isMissingReviewsTable(promptRes.error);
  // A blocked review is not "has reviewed" for prompt purposes —
  // the reviewer may still edit + resend from the manual link —
  // but the automatic popup has still had its one show.
  const hasReviewed =
    !!reviewRes.data &&
    (reviewRes.data as { status: string }).status !== "blocked";
  const promptRow = promptRes.data as {
    shown_at: string | null;
    dont_ask_again: boolean;
  } | null;
  const promptState: ReviewPromptState = {
    shownAt: promptRow?.shown_at ?? null,
    dontAskAgain: promptRow?.dont_ask_again === true,
    reviewed: hasReviewed,
  };
  return NextResponse.json(
    { signedIn: true, hasReviewed, promptState, needsMigration },
    { headers: NO_STORE }
  );
}
