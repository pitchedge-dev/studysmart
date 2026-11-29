import { NextRequest, NextResponse } from "next/server";
import { getSupabase, getSupabaseWithToken } from "@/lib/supabase";
import {
  MAX_FEEDBACK_TEXT,
  isMissingFeedbackTable,
  validateFeedbackInput,
  type FeedbackRow,
} from "@/lib/feedback";

export const maxDuration = 60;

/**
 * GET /api/feedback — the public review queue, newest first.
 * Returns only the public columns (never user_id). Muse reads this
 * to review the queue; the in-app Suggestions board reads it too.
 * When migration 0012 is not applied live yet, it says so honestly
 * instead of failing: { feedback: [], needsMigration: true }.
 *
 * POST /api/feedback — send one suggestion. Inserts a row with status
 * 'pending' and no triage verdict; triage runs separately
 * (POST /api/feedback/triage, fire-and-forget from the modal), so a
 * slow provider never makes sending feel slow. Nothing here
 * auto-implements anything — a row only ever changes status when
 * Muse changes it by SQL (docs/feedback-owner-guide.md).
 */

const PUBLIC_COLUMNS =
  "id, rating, text, topic, status, triage_verdict, triage_reasoning, triage_implementation, triage_serious, triage_fits_purpose, triaged_at, created_at";

function isMissingRelation(error: { code?: string; message?: string }): boolean {
  // Shared with lib/feedback.ts so the UI and the route agree on what
  // "not ready yet" means (see isMissingFeedbackTable).
  return isMissingFeedbackTable(error);
}

export async function GET() {
  const sb = getSupabase();
  if (!sb) {
    return NextResponse.json(
      { error: "Accounts are not set up yet.", needsMigration: true },
      { status: 503 }
    );
  }
  const { data, error } = await sb
    .from("feedback")
    .select(PUBLIC_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) {
    if (isMissingRelation(error)) {
      return NextResponse.json({ feedback: [], needsMigration: true });
    }
    console.error("[/api/feedback] list failed:", error.message);
    return NextResponse.json(
      { error: "Could not load suggestions." },
      { status: 500 }
    );
  }
  return NextResponse.json({ feedback: (data ?? []) as FeedbackRow[] });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { rating, text, topic, userId, accessToken } = body as {
      rating?: unknown;
      text?: unknown;
      topic?: unknown;
      userId?: unknown;
      accessToken?: unknown;
    };

    const validation = validateFeedbackInput({
      rating: typeof rating === "number" ? rating : NaN,
      text: typeof text === "string" ? text : "",
      topic: typeof topic === "string" ? topic : undefined,
    });
    if (validation) {
      return NextResponse.json({ error: validation }, { status: 400 });
    }

    // Act AS the signed-in student when they sent a session token, so
    // the insert policy (a user may only attach their own id) sees the
    // real auth.uid(). Anonymous feedback uses the plain anon client
    // and stores user_id NULL.
    const token =
      typeof accessToken === "string" && accessToken.trim()
        ? accessToken.trim()
        : null;
    const sb = getSupabaseWithToken(token);
    if (!sb) {
      return NextResponse.json(
        { error: "Accounts are not set up yet.", needsMigration: true },
        { status: 503 }
      );
    }

    const cleanUserId =
      typeof userId === "string" && userId.trim().length > 0
        ? userId.trim()
        : null;

    const { data, error } = await sb
      .from("feedback")
      .insert({
        user_id: cleanUserId,
        rating,
        text: (text as string).trim(),
        topic:
          typeof topic === "string" && topic.trim()
            ? topic.trim().slice(0, 200)
            : null,
      })
      .select("id")
      .single();

    if (error) {
      if (isMissingRelation(error)) {
        return NextResponse.json(
          {
            error:
              "Feedback isn't ready to receive suggestions yet — please try again later.",
            needsMigration: true,
          },
          { status: 503 }
        );
      }
      console.error("[/api/feedback] insert failed:", error.message);
      return NextResponse.json(
        { error: "Could not save your suggestion. Try again." },
        { status: 500 }
      );
    }

    return NextResponse.json({ id: (data as { id: string }).id });
  } catch (err) {
    console.error("[/api/feedback] error:", err);
    return NextResponse.json(
      { error: "Could not save your suggestion. Try again." },
      { status: 500 }
    );
  }
}
