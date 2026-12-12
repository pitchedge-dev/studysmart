import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import {
  creatorMetaFromMemberships,
  favoriteCountsFromRows,
  sanitizeBrowseGuideIds,
} from "@/lib/browseMeta";

/**
 * POST /api/browse/meta { guideIds: string[] }
 *   -> { ok: true,
 *        favoriteCounts: { [guideId]: number },
 *        creators: { [userId]: { schoolVerified, teacher } } }
 *
 * Wave 43 Job C — the two Browse facts no client can read honestly
 * on its own:
 * - Popularity: favorites RLS lets a user read only their own rows,
 *   so a real favorite count per public guide needs the
 *   service-role client. This is the "Most Popular" signal. There
 *   is no per-guide rating / play / clone counter in the data, so
 *   no "Highest Rated" sort exists.
 * - Creator verification: approved school_memberships for the
 *   authors of public guides (teacher = approved staff role,
 *   schoolVerified = any approved membership). Membership RLS only
 *   exposes a caller's own school roster, so this also needs the
 *   service-role client.
 *
 * Privacy: only guides that are actually public are counted or
 * reported, only their authors appear in `creators`, and the
 * response carries booleans and counts only — no names, no school
 * names, no membership details. When the service-role key is not
 * configured the route answers 503 and the UI disables the
 * verified-only filter and Most Popular sort with a plain note,
 * rather than guessing.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function unavailable() {
  return NextResponse.json(
    {
      ok: false,
      error: "browse_meta_unavailable",
      message:
        "Creator verification and popularity counts aren't available right now.",
    },
    { status: 503, headers: NO_STORE }
  );
}

export async function POST(req: NextRequest) {
  const body: unknown = await req.json().catch(() => null);
  const guideIds = sanitizeBrowseGuideIds(
    body && typeof body === "object"
      ? (body as { guideIds?: unknown }).guideIds
      : null
  );
  if (guideIds.length === 0) {
    return NextResponse.json(
      { ok: true, favoriteCounts: {}, creators: {} },
      { headers: NO_STORE }
    );
  }

  const sb = getSupabaseServiceRole();
  if (!sb) return unavailable();

  // Only public guides count — re-check is_public server-side so a
  // client cannot probe favorite counts or author verification for
  // private guides by guessing ids.
  const { data: guides, error: guidesError } = await sb
    .from("study_guides")
    .select("id, user_id")
    .in("id", guideIds)
    .eq("is_public", true);
  if (guidesError) {
    console.error("[browse/meta] guides read failed:", guidesError.message);
    return unavailable();
  }
  const publicRows = (guides ?? []) as Array<{ id: string; user_id: string }>;
  const publicIds = new Set(publicRows.map((g) => g.id));
  const authorIds = new Set(publicRows.map((g) => g.user_id));

  const [favoritesRes, membershipsRes] = await Promise.all([
    publicIds.size
      ? sb
          .from("favorites")
          .select("guide_id")
          .in("guide_id", [...publicIds])
      : Promise.resolve({ data: [], error: null }),
    authorIds.size
      ? sb
          .from("school_memberships")
          .select("user_id, role, status")
          .in("user_id", [...authorIds])
          .eq("status", "approved")
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (favoritesRes.error || membershipsRes.error) {
    console.error(
      "[browse/meta] read failed:",
      favoritesRes.error?.message ?? membershipsRes.error?.message
    );
    return unavailable();
  }

  return NextResponse.json(
    {
      ok: true,
      favoriteCounts: favoriteCountsFromRows(
        (favoritesRes.data ?? []) as Array<{ guide_id?: unknown }>,
        publicIds
      ),
      creators: creatorMetaFromMemberships(
        (membershipsRes.data ?? []) as Array<{
          user_id?: unknown;
          role?: unknown;
          status?: unknown;
        }>,
        authorIds
      ),
    },
    { headers: NO_STORE }
  );
}
