import { NextRequest, NextResponse } from "next/server";
import { getSupabase, getSupabaseWithToken } from "@/lib/supabase";
import { isUuid } from "@/lib/browseFeed";

/**
 * POST /api/browse/like { guideId } + Authorization: Bearer <token>
 * Wave 78 — toggle the signed-in user's like on a PUBLIC item via
 * the toggle_browse_like RPC (migration 0102). 401 signed out,
 * 404 not public, 503 pre-migration (honest, button explains).
 */
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  const body: unknown = await req.json().catch(() => null);
  const guideId =
    body && typeof body === "object"
      ? (body as { guideId?: unknown }).guideId
      : null;
  if (!isUuid(guideId)) {
    return NextResponse.json({ ok: false, error: "bad_guide_id" }, { status: 400, headers: NO_STORE });
  }
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) {
    return NextResponse.json(
      { ok: false, error: "sign_in_required", message: "Sign in to like this." },
      { status: 401, headers: NO_STORE }
    );
  }
  const sb = getSupabaseWithToken(token) ?? getSupabase();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "unavailable" }, { status: 503, headers: NO_STORE });
  }
  const { data: userData } = await sb.auth.getUser(token);
  if (!userData?.user) {
    return NextResponse.json(
      { ok: false, error: "sign_in_required", message: "Sign in to like this." },
      { status: 401, headers: NO_STORE }
    );
  }
  const { data, error } = await sb.rpc("toggle_browse_like", { p_guide_id: guideId });
  if (error) {
    console.error("[browse/like] rpc failed:", error.message);
    return NextResponse.json(
      { ok: false, error: "likes_unavailable", message: "Likes aren't switched on yet." },
      { status: 503, headers: NO_STORE }
    );
  }
  if (!data) {
    return NextResponse.json({ ok: false, error: "not_public" }, { status: 404, headers: NO_STORE });
  }
  const rec = data as { liked?: unknown; likes?: unknown };
  return NextResponse.json(
    { ok: true, liked: rec.liked === true, likes: typeof rec.likes === "number" ? rec.likes : 0 },
    { headers: NO_STORE }
  );
}
