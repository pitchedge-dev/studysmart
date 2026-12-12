import { NextRequest, NextResponse } from "next/server";
import { countUsageInWindow, getPlanContext, nextMondayResetUTC } from "@/lib/planServer";
import { TIER_LIMITS, type UsageKind } from "@/lib/pricing";

export const dynamic = "force-dynamic";

/**
 * GET /api/usage — Wave 45 live remaining allowances for the
 * header pill + /upgrade-pricing card. Real server counts from
 * usage_events (the enforcement ledger). Signed-out or
 * pre-migration: plan/remaining are honestly null (the client
 * falls back to its local usage record and says so) — counts are
 * never invented.
 */
export async function GET(req: NextRequest) {
  const ctx = await getPlanContext(req.headers);
  if (!ctx.user || !ctx.sb || !ctx.serverEnforced) {
    return NextResponse.json({ ok: false, plan: null, remaining: null,
      message: "Sign in to see your live allowances." });
  }
  const kinds: UsageKind[] = ["guide", "homework", "arena", "video", "music"];
  const limits = TIER_LIMITS[ctx.plan];
  const limitOf: Record<UsageKind, number | null> = {
    guide: limits.guidesPerWeek, homework: limits.homeworkPerDay,
    arena: limits.arenasPerWeek, video: limits.videoPreviews, music: limits.musicPreviews,
  };
  const remaining: Record<string, number | null> = {};
  for (const kind of kinds) {
    const limit = limitOf[kind];
    if (limit === null) { remaining[kind] = null; continue; }
    const used = await countUsageInWindow(ctx.sb, ctx.user.id, kind);
    remaining[kind] = used === null ? null : Math.max(0, limit - used);
  }
  return NextResponse.json({
    ok: true, plan: ctx.plan, remaining,
    weekResetTimestamp: nextMondayResetUTC().toISOString(),
  });
}
