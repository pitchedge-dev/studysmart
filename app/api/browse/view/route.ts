import { NextRequest, NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { isUuid, isValidViewerKey } from "@/lib/browseFeed";

/**
 * POST /api/browse/view { guideId, viewerKey }
 * Wave 78 — record one deduped view (per viewer per day) on a
 * PUBLIC item via record_browse_view (migration 0102). Signed-out
 * views count too (viewerKey = on-device random id). Pre-migration
 * returns ok:false quietly — a view counter must never break reading.
 */
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  const body: unknown = await req.json().catch(() => null);
  const rec = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (!isUuid(rec.guideId) || !isValidViewerKey(rec.viewerKey)) {
    return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400, headers: NO_STORE });
  }
  const sb = getSupabase();
  if (!sb) return NextResponse.json({ ok: false }, { status: 503, headers: NO_STORE });
  const { data, error } = await sb.rpc("record_browse_view", {
    p_guide_id: rec.guideId,
    p_viewer_key: rec.viewerKey,
  });
  if (error) {
    console.error("[browse/view] rpc failed:", error.message);
    return NextResponse.json({ ok: false, error: "views_unavailable" }, { status: 503, headers: NO_STORE });
  }
  const views = typeof data === "number" ? data : -1;
  return NextResponse.json({ ok: views >= 0, views: Math.max(0, views) }, { headers: NO_STORE });
}
