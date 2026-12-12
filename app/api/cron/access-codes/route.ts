import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServiceRole } from "@/lib/supabase";
import { isOutreachAuthed } from "@/lib/outreachAuth";
import { expireAccessCodes } from "@/lib/masterAccessCodesServer";

export const dynamic = "force-dynamic";

/**
 * GET/POST /api/cron/access-codes — pilot expiry sweep (Wave 47).
 * Vercel Hobby allows ONE cron/day, already used by the outreach
 * drip; that scheduled run calls expireAccessCodes() too. This
 * route exists for an external hourly pinger / manual founder run.
 * Exactness does not depend on sweep cadence: redeem/read checks
 * now() >= expires_at at the boundary.
 * Auth: CRON_SECRET bearer or founder passcode cookie.
 */
async function run(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const bearer = /^Bearer\s+(.+)$/i
    .exec(req.headers.get("authorization") ?? "")?.[1];
  if (!((secret && bearer === secret) || isOutreachAuthed(req))) {
    return NextResponse.json({ ok: false, error: "Not authorized." },
      { status: 401 });
  }
  const sb = getSupabaseServiceRole();
  if (!sb) return NextResponse.json(
    { ok: false, error: "Service role not configured." }, { status: 503 });
  const r = await expireAccessCodes(sb);
  return NextResponse.json({ ok: r.ok, expired: r.expired,
    ...(r.pending ? { pendingMigration: "0078" } : {}) });
}
export const GET = run;
export const POST = run;
