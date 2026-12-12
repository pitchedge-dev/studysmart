import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import { isOutreachAuthed, configuredPasscode } from "@/lib/outreachAuth";
import {
  isMissingReviewsTable,
  reviewDbErrorLog,
  REVIEWS_TABLE,
  type AdminReview,
  type ReviewMilestone,
  type ReviewRoleGroup,
  type ReviewStatus,
} from "@/lib/reviews";

/**
 * /api/reviews/admin — founder "Reviews & Praise" curation
 * (Wave 38 Job B). Gated by the SAME founder passcode cookie as
 * /admin/outreach (lib/outreachAuth.ts; OUTREACH_PASSCODE env).
 * Reads/writes through the service-role client because the founder
 * must see blocked/hidden rows too (RLS hides them from everyone
 * else) — the grant for that is in migration 0058.
 *
 * GET → { reviews: AdminReview[] } newest first, all statuses.
 * POST { id, action: "pin" | "unpin" | "hide" | "unhide" } — one
 * click each from /admin/reviews. Hide sets status 'hidden'
 * (never public, never deleted — the audit trail survives);
 * unhide returns a hidden review to 'published'. A blocked review
 * cannot be unhidden into public view: the safety filter's word
 * is final until the reviewer edits it.
 *
 * Unconfigured passcode / missing service key / missing table all
 * degrade honestly with a named reason — never an empty list
 * pretending there are no reviews.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

const ADMIN_COLUMNS =
  "id, rating, comment, status, block_reason, display_name, role_tag, role_group, school_name, milestone, pinned, created_at";

type AdminDbRow = {
  id: string;
  rating: number;
  comment: string;
  status: ReviewStatus;
  block_reason: string | null;
  display_name: string;
  role_tag: string;
  role_group: ReviewRoleGroup;
  school_name: string | null;
  milestone: ReviewMilestone | null;
  pinned: boolean;
  created_at: string;
};

function gate(req: NextRequest): NextResponse | null {
  if (!configuredPasscode()) {
    return NextResponse.json(
      {
        error:
          "Founder admin isn't configured yet — set OUTREACH_PASSCODE in the environment.",
        configured: false,
      },
      { status: 503, headers: NO_STORE }
    );
  }
  if (!isOutreachAuthed(req)) {
    return NextResponse.json(
      { error: "Founder passcode required." },
      { status: 401, headers: NO_STORE }
    );
  }
  return null;
}

export async function GET(req: NextRequest) {
  const denied = gate(req);
  if (denied) return denied;
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      {
        error:
          "The service-role key isn't configured, so the founder review list can't load.",
        needsServiceKey: true,
      },
      { status: 503, headers: NO_STORE }
    );
  }
  const { data, error } = await sb
    .from(REVIEWS_TABLE)
    .select(ADMIN_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) {
    if (isMissingReviewsTable(error)) {
      return NextResponse.json(
        { reviews: [], needsMigration: true },
        { headers: NO_STORE }
      );
    }
    console.error("[/api/reviews/admin] list failed:", reviewDbErrorLog(error));
    return NextResponse.json(
      { error: "Could not load reviews." },
      { status: 500, headers: NO_STORE }
    );
  }
  const reviews: AdminReview[] = ((data ?? []) as AdminDbRow[]).map((row) => ({
    id: row.id,
    rating: row.rating,
    comment: row.comment ?? "",
    displayName: row.display_name,
    roleTag: row.role_tag,
    roleGroup: row.role_group,
    schoolName: row.school_name,
    pinned: row.pinned === true,
    createdAt: row.created_at,
    status: row.status,
    blockReason: row.block_reason,
    milestone: row.milestone,
  }));
  return NextResponse.json({ reviews }, { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const denied = gate(req);
  if (denied) return denied;
  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Bad request." },
      { status: 400, headers: NO_STORE }
    );
  }
  const id = typeof body.id === "string" ? body.id : "";
  const action = typeof body.action === "string" ? body.action : "";
  if (!id || !["pin", "unpin", "hide", "unhide"].includes(action)) {
    return NextResponse.json(
      { error: "Send a review id and pin, unpin, hide, or unhide." },
      { status: 400, headers: NO_STORE }
    );
  }
  const sb = getSupabaseServiceRole();
  if (!sb) {
    return NextResponse.json(
      {
        error:
          "The service-role key isn't configured, so reviews can't be curated yet.",
        needsServiceKey: true,
      },
      { status: 503, headers: NO_STORE }
    );
  }

  const { data: current, error: readError } = await sb
    .from(REVIEWS_TABLE)
    .select("id, status, pinned")
    .eq("id", id)
    .maybeSingle();
  if (readError) {
    if (isMissingReviewsTable(readError)) {
      return NextResponse.json(
        { error: "Reviews aren't set up yet (migration 0058).", needsMigration: true },
        { status: 503, headers: NO_STORE }
      );
    }
    console.error("[/api/reviews/admin] read failed:", reviewDbErrorLog(readError));
    return NextResponse.json(
      { error: "Could not update that review." },
      { status: 500, headers: NO_STORE }
    );
  }
  if (!current) {
    return NextResponse.json(
      { error: "That review doesn't exist." },
      { status: 404, headers: NO_STORE }
    );
  }
  const status = (current as { status: ReviewStatus }).status;
  if (action === "unhide" && status === "blocked") {
    return NextResponse.json(
      {
        error:
          "That review was blocked by the safety filter — it can only go public if the reviewer edits it.",
      },
      { status: 422, headers: NO_STORE }
    );
  }

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (action === "pin") patch.pinned = true;
  if (action === "unpin") patch.pinned = false;
  if (action === "hide") patch.status = "hidden";
  if (action === "unhide") patch.status = "published";

  const { error } = await sb.from(REVIEWS_TABLE).update(patch).eq("id", id);
  if (error) {
    console.error("[/api/reviews/admin] update failed:", reviewDbErrorLog(error));
    return NextResponse.json(
      { error: "Could not update that review." },
      { status: 500, headers: NO_STORE }
    );
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
